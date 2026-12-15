// AI providers. Each streams text deltas and reports token usage.
// - anthropic: official SDK, Claude models by tier
// - openai / openai_compatible: Chat Completions over fetch (OpenAI, Azure, Ollama, OpenRouter, LM Studio...)
// - copilot: GitHub Copilot through @github/copilot-sdk, authenticated with a Copilot-enabled GitHub token
// - mock: offline, deterministic drafts and lint-style reviews so the whole flow works without keys
import os from 'node:os';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { config } from '../config.ts';
import { decrypt } from '../crypto.ts';

export type Tier = 'strong' | 'mid' | 'fast';
export type ProviderRow = {
  id: string;
  name: string;
  kind: 'anthropic' | 'openai' | 'openai_compatible' | 'copilot' | 'mock';
  base_url: string | null;
  models: Partial<Record<Tier, string>>;
  api_key_enc: string | null;
};
export type ChatTurn = { role: 'user' | 'assistant'; content: string };
export type GenerateInput = {
  tier: Tier;
  system: string;
  messages: ChatTurn[];
  maxTokens?: number;
  onDelta: (text: string) => void;
  mock?: MockHints;
};
export type GenerateResult = { text: string; model: string; tokensIn?: number; tokensOut?: number };
export type MockHints = {
  agent: string;
  skill?: string;
  skillBody?: string;
  modes?: string[];
  documents: { path: string; content: string }[];
  target?: string;
  lastUserMessage?: string;
  feedback?: { author: string; quote: string | null; body: string }[];
  /** In a conversation where the elephant may propose changes (see actions.ts). */
  canPropose?: boolean;
  projectKey?: string;
};

export const DEFAULT_MODELS: Record<ProviderRow['kind'], Record<Tier, string>> = {
  anthropic: { strong: 'claude-opus-5-5', mid: 'claude-sonnet-5-5', fast: 'claude-haiku-5-5' },
  openai: { strong: 'gpt-5', mid: 'gpt-5-mini', fast: 'gpt-5-nano' },
  openai_compatible: { strong: 'llama3.1', mid: 'llama3.1', fast: 'llama3.1' },
  // "auto" lets Copilot route within the models the token's plan allows; set explicit ids per tier to pin one.
  copilot: { strong: 'auto', mid: 'auto', fast: 'auto' },
  mock: { strong: 'mock-strong', mid: 'mock-mid', fast: 'mock-fast' },
};

export function modelFor(p: ProviderRow, tier: Tier) {
  return p.models?.[tier] || DEFAULT_MODELS[p.kind][tier];
}

const EFFORT: Record<Tier, 'high' | 'medium' | 'low'> = { strong: 'high', mid: 'medium', fast: 'low' };

export async function generate(p: ProviderRow, input: GenerateInput): Promise<GenerateResult> {
  const model = modelFor(p, input.tier);
  if (p.kind === 'mock') return mockGenerate(model, input);
  if (p.kind === 'anthropic') return anthropicGenerate(p, model, input);
  if (p.kind === 'copilot') return copilotGenerate(p, model, input);
  return openaiGenerate(p, model, input);
}

async function anthropicGenerate(p: ProviderRow, model: string, input: GenerateInput): Promise<GenerateResult> {
  const apiKey = decrypt(p.api_key_enc) ?? config.anthropicApiKey;
  const client = new Anthropic({ apiKey, baseURL: p.base_url || undefined });
  // Server-side refusal fallbacks are on: a declined request is re-run on a fallback model in the same call.
  const stream = client.beta.messages.stream({
    model,
    max_tokens: input.maxTokens ?? 32000,
    system: input.system,
    messages: input.messages,
    output_config: { effort: EFFORT[input.tier] },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
  } as Anthropic.Beta.Messages.MessageCreateParamsStreaming);
  stream.on('text', (t) => input.onDelta(t));
  const msg = await stream.finalMessage();
  if (msg.stop_reason === 'refusal') throw new Error(`The model declined this request (${msg.stop_details?.category ?? 'no category'})`);
  const text = msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  return { text, model: msg.model, tokensIn: msg.usage.input_tokens, tokensOut: msg.usage.output_tokens };
}

async function openaiGenerate(p: ProviderRow, model: string, input: GenerateInput): Promise<GenerateResult> {
  const apiKey = decrypt(p.api_key_enc) ?? (p.kind === 'openai' ? config.openaiApiKey : undefined);
  const base = (p.base_url || 'https://api.openai.com/v1').replace(/\/$/, '');
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
    body: JSON.stringify({
      model,
      stream: true,
      stream_options: { include_usage: true },
      messages: [{ role: 'system', content: input.system }, ...input.messages],
    }),
  });
  if (!res.ok || !res.body) throw new Error(`${p.name}: HTTP ${res.status} ${await res.text().catch(() => '')}`.slice(0, 500));
  let text = '';
  let usage: { prompt_tokens?: number; completion_tokens?: number } = {};
  const decoder = new TextDecoder();
  let buf = '';
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    buf += decoder.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') continue;
      try {
        const j = JSON.parse(data);
        const d = j.choices?.[0]?.delta?.content;
        if (d) {
          text += d;
          input.onDelta(d);
        }
        if (j.usage) usage = j.usage;
      } catch {
        /* partial line */
      }
    }
  }
  return { text, model, tokensIn: usage.prompt_tokens, tokensOut: usage.completion_tokens };
}

// ---------- GitHub Copilot (SDK) ----------

// One Copilot runtime per token and GitHub host, started on first use and kept for later calls.
const copilotClients = new Map<string, Promise<import('@github/copilot-sdk').CopilotClient>>();

/** The GitHub Enterprise host (e.g. octocorp.ghe.com) from the provider's base URL; none means github.com. */
export function copilotHost(baseUrl: string | null) {
  if (!baseUrl) return undefined;
  const host = new URL(/^https?:\/\//i.test(baseUrl) ? baseUrl : `https://${baseUrl}`).host;
  return host === 'github.com' || host === 'api.github.com' ? undefined : host;
}

function copilotClient(token: string, host: string | undefined) {
  const key = `${host ?? ''}\n${token}`;
  let c = copilotClients.get(key);
  if (!c) {
    c = (async () => {
      const { CopilotClient } = await import('@github/copilot-sdk');
      // "empty" mode: no ~/.copilot defaults, no logged-in user; this is a multi-user server.
      const client = new CopilotClient({
        mode: 'empty',
        baseDirectory: path.join(os.tmpdir(), 'helion-copilot'),
        gitHubToken: token,
        useLoggedInUser: false,
        logLevel: 'error',
        // The runtime reads the GitHub host from the environment; COPILOT_GH_HOST on the server is the fallback.
        ...(host ? { env: { ...process.env, COPILOT_GH_HOST: host } } : {}),
      });
      await client.start();
      return client;
    })();
    c.catch(() => copilotClients.delete(key));
    copilotClients.set(key, c);
  }
  return c;
}

/** Folds earlier turns into one prompt: each call is a fresh session, so the transcript has to travel with it. */
export function copilotPrompt(messages: ChatTurn[]) {
  if (messages.length === 1) return messages[0].content;
  const earlier = messages.slice(0, -1).map((m) => `<${m.role}>\n${m.content}\n</${m.role}>`).join('\n\n');
  return `<conversation>\n${earlier}\n</conversation>\n\n${messages[messages.length - 1].content}`;
}

const AUTO_TIER: Record<Tier, 'intelligence' | 'balance' | 'efficiency'> = { strong: 'intelligence', mid: 'balance', fast: 'efficiency' };

async function copilotGenerate(p: ProviderRow, model: string, input: GenerateInput): Promise<GenerateResult> {
  const token = decrypt(p.api_key_enc) ?? config.copilotGithubToken;
  if (!token) throw new Error(`${p.name}: no GitHub token. Add a Copilot-enabled token to the provider or set COPILOT_GITHUB_TOKEN.`);
  const client = await copilotClient(token, copilotHost(p.base_url));
  // A plain chat turn: our system prompt replaces Copilot's, and no tools, so it cannot touch the server's files.
  const session = await client.createSession({
    model,
    streaming: true,
    systemMessage: { mode: 'replace', content: input.system },
    availableTools: [],
    infiniteSessions: { enabled: false },
    enableSessionStore: false,
    ...(model === 'auto' ? { capi: { autoTier: AUTO_TIER[input.tier] } } : { reasoningEffort: EFFORT[input.tier] }),
  });
  let tokensIn = 0;
  let tokensOut = 0;
  let served = model;
  try {
    session.on('assistant.message_delta', (e) => input.onDelta(e.data.deltaContent));
    session.on('assistant.usage', (e) => {
      tokensIn += e.data.inputTokens ?? 0;
      tokensOut += e.data.outputTokens ?? 0;
      if (e.data.model) served = e.data.model;
    });
    const msg = await session.sendAndWait({ prompt: copilotPrompt(input.messages) }, 10 * 60_000);
    return { text: msg?.data.content ?? '', model: served, tokensIn, tokensOut };
  } finally {
    await session.disconnect().catch(() => undefined);
  }
}

// ---------- offline mock ----------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function mockGenerate(model: string, input: GenerateInput): Promise<GenerateResult> {
  const h = input.mock!;
  const text = h.agent === 'goldfish' ? mockReview(h) : h.target ? mockDraft(h) : mockChat(h);
  for (const piece of text.match(/[\s\S]{1,40}/g) ?? []) {
    input.onDelta(piece);
    await sleep(8);
  }
  return { text, model, tokensIn: 0, tokensOut: 0 };
}

function outputSection(skillBody = '') {
  const m = skillBody.match(/## Output\n([\s\S]*?)(\n## |$)/);
  return m?.[1].trim() ?? '';
}

function mockDraft(h: MockHints) {
  const current = h.documents.find((d) => d.path === h.target)?.content ?? '';
  const sources = h.documents.filter((d) => d.path !== h.target);
  const steps = (h.skillBody?.match(/## Steps\n([\s\S]*?)(\n## |$)/)?.[1] ?? '').trim();
  const title = h.target?.split('/').pop()?.replace('.md', '') ?? 'draft';
  return [
    current.trim() ? current.trim() + '\n\n---\n' : `# ${title.replace(/^\w/, (c) => c.toUpperCase())}\n`,
    `\n> Offline mock draft by **${h.agent}** using \`${h.skill ?? 'no skill'}\`. Connect a real AI provider in Settings to get a real draft.`,
    `\n\n## What this skill asks for\n${outputSection(h.skillBody) || '_see skill_'}`,
    steps ? `\n\n## Steps to work through\n${steps}` : '',
    `\n\n## Inputs read\n${sources.length ? sources.map((d) => `- \`${d.path}\` (${d.content.length} chars)`).join('\n') : '- none'}`,
    h.lastUserMessage ? `\n\n## Instructions given\n${h.lastUserMessage}` : '',
    h.feedback?.length ? `\n\n## Feedback to address\n${h.feedback.map((f) => `- [ ] ${f.author}: ${f.body}${f.quote ? ` (on "${f.quote.slice(0, 60)}")` : ''}`).join('\n')}` : '',
    '\n\n## Open questions\n- _Fill in with the team._\n',
  ].join('');
}

/** The mock goldfish is a deterministic linter: it cannot judge meaning, so it never says PASS on its own. */
function mockReview(h: MockHints) {
  const findings: string[] = [];
  const docs = h.documents.filter((d) => d.path !== 'GLOSSARY.md' && !d.path.startsWith('docs/adr/'));
  if (!docs.length) findings.push('- **block**: nothing to review - the artifacts this review looks at are empty or missing.');
  for (const d of docs) {
    if (!d.content.trim()) findings.push(`- **block** \`${d.path}\`: empty.`);
    const placeholders = (d.content.match(/(_[^_\n]{3,}_|TODO|TBD|…)/g) ?? []).length;
    if (placeholders) findings.push(`- **should** \`${d.path}\`: ${placeholders} placeholder(s) left (TODO, TBD, … or _italic prompts_). A builder would have to guess.`);
    if (/Offline mock draft/.test(d.content)) findings.push(`- **block** \`${d.path}\`: still an offline mock draft; a human or a real model must write it.`);
    const open = d.content.match(/## Open questions\n([\s\S]*?)(\n## |$)/)?.[1].trim();
    if (open && !/^(none|-\s*none)$/i.test(open)) findings.push(`- **should** \`${d.path}\`: open questions are not empty.`);
  }
  const wantsExamples = h.modes?.some((m) => m === 'ready' || m === 'verify');
  if (wantsExamples && !docs.some((d) => /Given .+When .+Then/is.test(d.content))) findings.push('- **block**: no Given/When/Then acceptance example found; nothing to verify against.');
  if (h.modes?.includes('verify') && !docs.some((d) => d.path.startsWith('diff/'))) findings.push('- **block**: no diff attached. Link the pull request to this work item so the goldfish can read the change.');
  const blocking = findings.some((f) => f.includes('**block**'));
  const verdict = h.modes?.includes('ready') ? (blocking ? 'NO-GO' : 'NEEDS-HUMAN') : blocking ? 'FAIL' : 'NEEDS-HUMAN';
  return [
    `# Goldfish review (${(h.modes ?? []).join(', ')})`,
    `\nVerdict: ${verdict}`,
    `\n> Offline mock reviewer: structural checks only. It cannot understand intent, so it never passes work by itself. Use a real model (ideally a different one from the author's) for a real review.`,
    `\n## Read\n${h.documents.map((d) => `- \`${d.path}\``).join('\n') || '- nothing'}`,
    `\n## Findings\n${findings.join('\n') || '- No structural problems found.'}`,
    '\n## What I had to guess\n- Everything about meaning: the mock cannot explain the artifact back.\n',
  ].join('\n');
}

function mockChat(h: MockHints) {
  const q = h.lastUserMessage ?? '';
  if (h.skill === 'grill') {
    const questions = [
      'Who exactly has this problem, and what do they do today?',
      'What happens if we do nothing?',
      'What is explicitly out of scope?',
      'What observable signal proves it worked?',
      'What is the riskiest assumption, and how could we test it cheaply?',
    ];
    const asked = Number(h.documents.find((d) => d.path === '#thread')?.content.match(/\[q(\d)\]/g)?.length ?? 0);
    const next = questions[asked];
    return next
      ? `[q${asked + 1}] ${next}\n\n_My recommended answer: let's decide this together - reply "yes" to accept a recommendation once a real model is connected._ (offline mock)`
      : 'No open branches left from the standard list. Save the decisions to `brief.md` (use **Save to artifact**). (offline mock)';
  }
  if (h.canPropose) {
    const actions = mockActions(q);
    if (actions.length) return `(offline mock elephant) Here is what I would change. Apply it if it looks right.\n\n\`\`\`helion-actions\n${JSON.stringify(actions, null, 2)}\n\`\`\``;
  }
  return `(offline mock elephant) I read ${h.documents.length} artifact(s). You said: "${q.slice(0, 200)}". Connect a real provider in Settings > AI providers for real answers.`;
}

const MOCK_LEVELS = ['horizon', 'arc', 'day', 'slice', 'spark'];

/**
 * The mock cannot understand a request, so it follows a fixed phrasing, one per line:
 *   create horizon: Teams run delivery in Helion
 *   create arc: Onboarding without help            (goes under the horizon above it)
 *   create day: Invite by link under HEL-4
 *   write brief.md on HEL-4: text to append        (or /GLOSSARY.md for a project doc)
 */
export function mockActions(message: string) {
  const actions: Record<string, unknown>[] = [];
  const made: { ref: string; level: string }[] = [];
  for (const line of message.split('\n')) {
    const c = line.match(/^\s*(?:create|add|new)\s+(?:an?\s+)?(horizon|arc|day|slice|spark)\s*[:\-]?\s*(.+?)(?:\s+under\s+(\S+))?\s*$/i);
    if (c) {
      const level = c[1].toLowerCase();
      const ref = `n${made.length + 1}`;
      const above = [...made].reverse().find((m) => MOCK_LEVELS.indexOf(m.level) < MOCK_LEVELS.indexOf(level));
      const parent = c[3] ?? (above ? `#${above.ref}` : undefined);
      actions.push({ do: 'create', ref, level, title: c[2].trim(), ...(parent ? { parent } : {}) });
      made.push({ ref, level });
      continue;
    }
    const d = line.match(/^\s*(?:write|update)\s+(\/?[\w./-]+\.md)(?:\s+(?:on|of|for)\s+(\S+))?\s*:\s*(.+)$/i);
    if (d) actions.push({ do: 'write_doc', ...(d[2] ? { item: d[2] } : {}), path: d[1], content: d[3].trim(), mode: 'append' });
  }
  return actions;
}
