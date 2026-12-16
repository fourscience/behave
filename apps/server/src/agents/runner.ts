// Agent runs. The important part is the context policy: an agent is a context
// boundary, so each agent only gets what its role allows. The goldfish never
// sees the author's thread, plans or handoffs; the builder gets one ticket.
// What each run saw is stored as a manifest on the run, for audit.
import { openFeedback, formatFeedback, FEEDBACK_RULES } from '../feedback.ts';
import { sql } from '../db.ts';
import { publish } from '../hub.ts';
import { logActivity } from '../activity.ts';
import { httpError } from '../auth.ts';
import { getFlow, getLibraryItem, parseFrontmatter, skillBody } from '../library.ts';
import { SKILL_ARTIFACT, type AgentName, type FlowStep } from '../domain.ts';
import { getOrCreateArtifact, resolvePath, writeVersion } from '../artifacts.ts';
import { generate, modelFor, type ChatTurn, type ProviderRow, type Tier } from './providers.ts';
import { ancestors, getWorkItem, type WorkItem } from '../workitems.ts';
import { prDiffForWorkItem } from '../integrations/index.ts';
import { referencesFor, sourcesBrief } from '../sources.ts';
import { slugify } from '../artifacts.ts';
import { enqueueJob, postReviewOnPR } from '../runners/jobs.ts';
import { actionsPrompt, parseActions } from '../actions.ts';
import { assertCanWriteDoc } from '../context.ts';
import { contextDocs, followLinks, fullPath } from '../context.ts';

const MAX_REFS = 300_000;

type Doc = { path: string; content: string; version?: number };

export const CONTEXT_POLICY: Record<AgentName, { sees: string; never: string; thread: boolean; writes: boolean }> = {
  elephant: { sees: 'every artifact of the work item, references attached for agents (Confluence, repo files, issues) here, on its parents or the project, the glossary, ADR titles, the context docs (project, house rules, role docs), docs linked from all of these, and the thread', never: '-', thread: true, writes: true },
  scout: { sees: 'glossary, ADRs, the context docs, the work item artifacts, docs they link to and attached references (read-only research)', never: 'the thread', thread: false, writes: true },
  builder: { sees: 'its ticket, the parent spec and examples, the glossary, the context docs (house rules, coding guidelines…) and project docs they link to, attached references, the repositories it works in, and why earlier iterations were sent back (iterations.md)', never: 'the thread, other slices, reviews', thread: false, writes: true },
  goldfish: { sees: 'only the artifacts under review, the glossary, ADRs, the context docs and project docs linked from these, and (verify) the PR diff', never: "the author's thread, plans, handoffs, build notes, earlier reviews, human comments, external references (import a page as a doc to have it reviewed)", thread: false, writes: true },
  scribe: { sees: 'all artifacts, the context docs, linked docs, attached references and the activity log (facts only)', never: 'the thread', thread: false, writes: true },
};

async function projectDocs(projectId: string, opts: { adrBodies: boolean }) {
  const rows = await sql<Doc[]>`select path, content, version from artifacts where project_id = ${projectId} and work_item_id is null order by path`;
  return rows
    .filter((r) => !r.path.includes('0000-template'))
    .map((r) => (r.path.startsWith('docs/adr/') && !opts.adrBodies ? { ...r, content: r.content.split('\n').slice(0, 3).join('\n') + '\n…' } : r));
}

async function itemDocs(w: WorkItem) {
  return sql<Doc[]>`select path, content, version from artifacts where work_item_id = ${w.id} and content <> '' order by path`;
}

async function buildContext(agent: AgentName, w: WorkItem | null, projectId: string, step: FlowStep | undefined, target: string | undefined, modes: string[]) {
  const docs: Doc[] = [];
  const excluded: string[] = [];
  const warnings: string[] = [];
  const project = await projectDocs(projectId, { adrBodies: agent === 'goldfish' || agent === 'scout' });
  const glossary = project.filter((d) => d.path === 'GLOSSARY.md');
  if (!w) return { docs: project, excluded, warnings };
  const mine = await itemDocs(w);
  switch (agent) {
    case 'elephant':
    case 'scout':
    case 'scribe':
      docs.push(...glossary, ...project.filter((d) => d.path.startsWith('docs/adr/')), ...mine);
      break;
    case 'builder': {
      const wanted = new Set(['ticket.md', 'report.md', 'debug-log.md', 'spec.md', 'examples.md', 'iterations.md', target ?? '']);
      docs.push(...glossary, ...mine.filter((d) => wanted.has(d.path)));
      excluded.push(...mine.filter((d) => !wanted.has(d.path)).map((d) => d.path));
      if (w.parent_id) {
        const parent = await getWorkItem(w.parent_id);
        const pdocs = await itemDocs(parent);
        docs.push(...pdocs.filter((d) => ['spec.md', 'examples.md', 'ux.md'].includes(d.path)).map((d) => ({ ...d, path: `parent/${d.path}` })));
      }
      break;
    }
    case 'goldfish': {
      const reviews = new Set(step?.reviews ?? (target ? [] : []));
      docs.push(...glossary, ...project.filter((d) => d.path.startsWith('docs/adr/')));
      for (const d of mine) {
        if (reviews.has(d.path)) docs.push(d);
        else excluded.push(d.path);
      }
      if (w.parent_id && modes.includes('verify')) {
        const parent = await getWorkItem(w.parent_id);
        const pdocs = await itemDocs(parent);
        docs.push(...pdocs.filter((d) => ['spec.md', 'examples.md'].includes(d.path)).map((d) => ({ ...d, path: `parent/${d.path}` })));
      }
      if (modes.includes('verify')) {
        const diff = await prDiffForWorkItem(w).catch((e) => {
          warnings.push(`Could not fetch the PR diff: ${(e as Error).message}`);
          return undefined;
        });
        if (diff) docs.push({ path: `diff/${diff.name}`, content: diff.diff });
        else warnings.push('No pull request is linked, so the goldfish cannot see the diff. Link one under Links.');
      }
      break;
    }
  }
  // Context docs: every agent gets the ones marked "always" and an index of all of them (with who keeps each).
  const context = await contextDocs(projectId);
  const index = ['# Context docs', 'The docs that define this project. Kept by the roles named; read the ones marked "on demand" when you need them.', '',
    ...context.map((c) => `- [${c.title}](${c.path.replace(/^context\//, '')})${c.purpose ? `: ${c.purpose}` : ''} · kept by ${c.editors.join(', ') || 'the team'} · ${c.include === 'always' ? 'included below' : 'on demand'}${c.artifact?.size ? '' : ' (empty)'}`)].join('\n');
  docs.unshift({ path: 'context/INDEX (generated).md', content: index });
  const have = new Set(docs.map((d) => d.path));
  for (const c of context) {
    if (c.include !== 'always' || !c.artifact?.size || have.has(c.path)) continue;
    const d = project.find((x) => x.path === c.path);
    if (d) docs.splice(1, 0, d);
  }
  // Links: follow the .md links out of what the agent sees (2 hops), so it has the docs those point to.
  // Project docs are open to every agent; other work items' docs only to the elephant, scout and scribe.
  const parent = w.parent_id ? await getWorkItem(w.parent_id) : null;
  const full = (d: Doc) => d.path.startsWith('parent/') ? fullPath(parent, d.path.slice(7)) : project.some((p) => p.path === d.path) || d.path.startsWith('context/') || d.path.startsWith('docs/') || d.path === 'GLOSSARY.md' ? d.path : fullPath(w, d.path);
  const own = (target: string) => target.startsWith(fullPath(w, '')) || (!!parent && target.startsWith(fullPath(parent, '')));
  // The generated index is left out: its links would pull in every "on demand" doc.
  const linked = await followLinks(projectId, docs.filter((d) => !d.path.startsWith('diff/') && d.path !== 'context/INDEX (generated).md').map((d) => ({ path: full(d), content: d.content })), {
    allow: (target, isItem) => {
      if (['elephant', 'scout', 'scribe'].includes(agent)) return true;
      // The goldfish reads only the project's standards (context docs, glossary, ADRs), never plans or handoffs.
      if (agent === 'goldfish') return !isItem && (target.startsWith('context/') || target === 'GLOSSARY.md' || target.startsWith('docs/adr/'));
      // The builder: project docs, and the spec, examples, UX or ticket at the top of its own or its parent's folder.
      return !isItem || (own(target) && /^work\/\d+-[^/]+\/(spec|examples|ux|ticket)\.md$/.test(target));
    },
  });
  for (const l of linked.docs) if (!docs.some((d) => full(d) === l.path)) docs.push({ path: l.path, content: l.content, version: l.version });
  excluded.push(...linked.skipped);
  if (linked.missing.length) warnings.push(`Broken links: ${linked.missing.slice(0, 5).join('; ')}${linked.missing.length > 5 ? ` and ${linked.missing.length - 5} more` : ''}`);
  // External references (Confluence pages, repo files, issues) marked "for agents", inherited down the hierarchy.
  const refs = await referencesFor(w, { content: true, onlyInContext: true });
  let budget = MAX_REFS;
  for (const r of refs) {
    const path = `ref/${r.source ?? 'web'}/${slugify(r.title).slice(0, 60) || r.id.slice(0, 8)}.md`;
    if (agent === 'goldfish') { excluded.push(path); continue; }
    const body = `Source: ${r.url}${r.state ? ` (${r.state})` : ''}, attached to ${r.origin}\n\n${r.content}`;
    if (body.length > budget) { warnings.push(`Reference "${r.title}" left out: over the ${MAX_REFS} character budget for references`); continue; }
    budget -= body.length;
    docs.push({ path, content: body });
  }
  return { docs, excluded: [...new Set(excluded)], warnings };
}

async function pickProvider(projectId: string, agent: AgentName, providerId?: string) {
  const [p] = await sql<{ settings: Record<string, string> }[]>`select settings from projects where id = ${projectId}`;
  const preferred = providerId ?? (agent === 'goldfish' ? p.settings.goldfish_provider_id : undefined) ?? p.settings.default_provider_id;
  const rows = await sql<ProviderRow[]>`select * from ai_providers where project_id = ${projectId} order by created_at`;
  const chosen = rows.find((r) => r.id === preferred) ?? rows.find((r) => r.kind !== 'mock') ?? rows[0];
  if (!chosen) throw httpError(400, 'No AI provider configured for this project (Settings > AI providers)');
  return chosen;
}

const VERDICT = /verdict\s*[:\-]?\s*\**\s*(PASS|FAIL|GO|NO-GO|NEEDS-HUMAN)/i;

export type StartRun = {
  projectId: string;
  workItemId?: string | null;
  stepId?: string;
  agent: AgentName;
  skill?: string;
  modes?: string[];
  providerId?: string;
  instructions?: string;
  target?: string;
  chat?: boolean;
  /** A workspace chat: a conversation in the project, not tied to one work item. */
  chatId?: string;
  userId: string;
  /** Run the builder in a coding harness on a runner instead of writing a document (ADR 0002). */
  harness?: string;
  runnerId?: string;
  source?: string;
};

export async function startRun(input: StartRun) {
  const w = input.workItemId ? await getWorkItem(input.workItemId) : null;
  let step: FlowStep | undefined;
  if (w && input.stepId) {
    step = (await getFlow(w.project_id, w.flow_key)).steps.find((s) => s.id === input.stepId);
    if (!step) throw httpError(400, 'Unknown step');
  }
  const agent = (step?.agent ?? input.agent) as AgentName;
  const skill = input.skill ?? step?.skill;
  const modes = input.modes ?? step?.modes ?? [];
  const agentItem = await getLibraryItem(input.projectId, 'agent', agent);
  if (!agentItem) throw httpError(400, `Unknown agent ${agent}`);
  const skillItem = skill ? await getLibraryItem(input.projectId, 'skill', skill) : undefined;
  if (skill && !skillItem) throw httpError(400, `Unknown skill ${skill}`);
  const houseRules = await getLibraryItem(input.projectId, 'prompt', 'house-rules');
  const tier = (String(parseFrontmatter(agentItem.content).meta.tier ?? 'mid') as Tier);
  const provider = await pickProvider(input.projectId, agent, input.providerId);
  const model = modelFor(provider, tier);

  const rawTarget = input.chat ? undefined : input.target ?? step?.artifact ?? (skill ? SKILL_ARTIFACT[skill] : undefined);
  const resolved = rawTarget ? await resolvePath(input.projectId, w, rawTarget) : undefined;
  // An agent writes a context doc only for someone who may change it.
  if (resolved) await assertCanWriteDoc(input.projectId, resolved.workItemId, resolved.path, input.userId);
  const ctx = await buildContext(agent, w, input.projectId, step, resolved?.path, modes);

  // Model diversity: warn when the goldfish runs on the model that wrote what it reviews.
  if (agent === 'goldfish' && w) {
    const authors = await sql`
      select distinct r.model from agent_runs r join artifacts a on a.id = r.artifact_id
      where a.work_item_id = ${w.id} and a.path = any(${step?.reviews ?? []}) and r.status = 'succeeded'`;
    if (authors.some((a) => a.model === model)) ctx.warnings.push(`Same model (${model}) wrote the reviewed artifacts: correlated blind spots. Prefer a different provider for the goldfish (Settings).`);
  }

  // Open human comments on the documents this agent may see (never for the goldfish: it reviews cold).
  const feedback = w && agent !== 'goldfish'
    ? await openFeedback(w.id, ctx.docs.filter((d) => !d.path.startsWith('parent/')).map((d) => d.path).concat(resolved?.path ?? []))
    : [];

  let thread: ChatTurn[] = [];
  let lastHuman: string | undefined;
  if (CONTEXT_POLICY[agent].thread && (w || input.chatId)) {
    const msgs = await sql`
      select m.body, m.agent, m.actions, m.actions_status, u.name, coalesce(pm.roles, '{}') as roles from messages m
      left join users u on u.id = m.user_id left join project_members pm on pm.user_id = m.user_id and pm.project_id = ${input.projectId}
      where ${input.chatId ? sql`m.chat_id = ${input.chatId}` : sql`m.work_item_id = ${w!.id}`} order by m.created_at desc limit 40`;
    thread = msgs.reverse().map((m) => (m.agent
      ? { role: 'assistant', content: m.body + proposalNote(m.actions, m.actions_status) }
      : { role: 'user', content: `${m.name} (${(m.roles as string[]).join('/').toUpperCase() || 'member'}): ${m.body}` }));
    lastHuman = [...msgs].reverse().find((m) => !m.agent)?.body;
  }
  // In a conversation the elephant can propose changes, so it needs the project's work items and the docs of the ones mentioned.
  const conversing = !!input.chat && agent === 'elephant';
  const [proj] = await sql<{ key: string }[]>`select key from projects where id = ${input.projectId}`;
  const brief = conversing ? await projectBrief(input.projectId, proj.key, w, thread) : { tree: '', docs: [] as Doc[], left: [] as string[] };
  ctx.docs.push(...brief.docs);
  if (brief.left.length) ctx.warnings.push(`Left out over the budget for mentioned docs: ${brief.left.join(', ')}`);

  const system = [
    `You are the ${agent} agent in Helion, a workspace where humans orchestrate, agents work and humans review.`,
    parseFrontmatter(agentItem.content).body,
    skillItem ? `\n# Skill: ${skill}\n${skillBody(skillItem.content)}` : '',
    modes.length ? `\nReview modes for this run: ${modes.join(', ')}. Start the document with "Verdict: <PASS|FAIL|GO|NO-GO>".` : '',
    houseRules ? `\n# House rules (AGENTS.md)\n${houseRules.content}` : '',
    `\n# What you may see\n${CONTEXT_POLICY[agent].sees}. You never see: ${CONTEXT_POLICY[agent].never}.`,
    input.chat
      ? (input.chatId
        ? '\nYou are chatting with a human in the project workspace, not about one work item. Be brief. Ask at most one question at a time.'
        : '\nYou are replying in the work item thread with humans. Be brief. Ask at most one question at a time.')
        + (conversing ? await actionsPrompt(input.projectId, proj.key, !!w) : '')
      : `\n# Output\nReturn ONLY the complete markdown for \`${resolved?.path}\`. No preamble. If the document already exists, return the full revised document.`,
  ].filter(Boolean).join('\n');

  const docBlock = ctx.docs.map((d) => `<document path="${d.path}">\n${d.content}\n</document>`).join('\n\n');
  const why = w ? await ancestors(w) : [];
  const header = w ? [
    `${w.level[0].toUpperCase()}${w.level.slice(1)} #${w.number}: ${w.title}`,
    `Flow: ${w.flow_key}, tier ${w.tier}, stage ${w.stage}`,
    w.summary,
    why.length ? `\nWhy this exists (top first):\n${why.map((a) => `- ${a.level} #${a.number} ${a.title}${a.summary ? `: ${a.summary}` : ''}`).join('\n')}` : '',
    agent !== 'goldfish' ? `\n${await sourcesBrief(w)}` : '',
  ].filter((x) => x.trim()).join('\n') : '';
  const ask = [header, brief.tree, docBlock ? `\n${docBlock}` : '', step ? `\nCurrent step: ${step.title}` : '', feedback.length ? `\n# Open human feedback\n${FEEDBACK_RULES}\n${formatFeedback(feedback)}` : '', input.instructions ? `\nInstructions from the human: ${input.instructions}` : ''].join('\n');
  const messages: ChatTurn[] = input.chat ? [{ role: 'user', content: ask + '\n\n(Thread follows.)' }, { role: 'assistant', content: 'Understood.' }, ...thread] : [{ role: 'user', content: ask }];
  if (messages[messages.length - 1].role !== 'user') messages.push({ role: 'user', content: input.instructions ?? 'Continue.' });

  const manifest = {
    agent, tier, skill, modes, target: resolved?.path,
    documents: ctx.docs.map((d) => ({ path: d.path, version: d.version ?? null, chars: d.content.length })),
    excluded: ctx.excluded,
    thread: thread.length,
    chat: input.chatId ?? null,
    feedback: feedback.map((f) => ({ id: f.id, path: f.path, author: f.author })),
    warnings: ctx.warnings,
    policy: CONTEXT_POLICY[agent],
  };
  if (input.harness) {
    if (agent !== 'builder' || !w) throw httpError(400, 'Only the builder runs in a harness, on a work item');
    const prompt = [
      `# ${w.title}`,
      system,
      ask,
      '\n# How this run works\nYou are in a fresh checkout of the repository on a branch made for this work item. Change the code, add or update tests and run them.',
      'Do not commit, push or open a pull request: Helion does that and the goldfish reviews the diff. End with a short report: what changed, which examples are covered, what you skipped, open risks.',
    ].join('\n\n').replace(/\n# Output\nReturn ONLY the complete markdown[^\n]*\n?/, '\n');
    // A build writes its notes into this work item's folder, never into a project doc.
    if (resolved && !resolved.workItemId) throw httpError(400, `A build writes its notes in the work item (e.g. build.md), not to the project doc ${resolved.path}`);
    return enqueueJob({
      projectId: input.projectId, w, userId: input.userId, harness: input.harness, runnerId: input.runnerId, source: input.source,
      provider, tier, prompt, target: resolved?.path ?? 'build.md', manifest, stepId: step?.id, skill, instructions: input.instructions,
    });
  }
  const [run] = await sql`
    insert into agent_runs (project_id, work_item_id, chat_id, step_id, agent, skill, mode, provider_id, provider_label, model, status, context, instructions, created_by)
    values (${input.projectId}, ${w?.id ?? null}, ${input.chatId ?? null}, ${step?.id ?? null}, ${agent}, ${skill ?? null}, ${modes.join(',') || null}, ${provider.id},
            ${provider.name}, ${model}, 'running', ${sql.json(manifest as never)}, ${input.instructions ?? null}, ${input.userId})
    returning *`;
  publish({ projectId: input.projectId, type: 'run.updated', id: run.id, workItemId: w?.id, data: input.chatId ? { chatId: input.chatId } : undefined, userId: input.chatId ? input.userId : undefined });
  await logActivity({ projectId: input.projectId, workItemId: w?.id, userId: input.userId, agent, action: 'run.started', summary: `started ${agent}${skill ? ' · ' + skill : ''}${w ? ' on #' + w.number : input.chatId ? ' in a chat' : ''} (${provider.name} / ${model})` });

  void execute(run.id, provider, {
    tier, system, messages, w, resolved, chat: !!input.chat, chatId: input.chatId, userId: input.userId, projectId: input.projectId, agent, skill, modes,
    mock: { agent, skill, skillBody: skillItem ? skillBody(skillItem.content) : undefined, modes, documents: [...ctx.docs, { path: '#thread', content: thread.map((t) => t.content).join('\n') }], feedback: feedback.filter((f) => f.path === resolved?.path).map((f) => ({ author: f.author, quote: f.quote, body: f.body })), target: resolved?.path, lastUserMessage: input.instructions ?? lastHuman, projectKey: proj.key, canPropose: conversing },
  });
  return run;
}

async function execute(
  runId: string,
  provider: ProviderRow,
  o: {
    tier: Tier; system: string; messages: ChatTurn[]; w: WorkItem | null; resolved?: { workItemId: string | null; path: string };
    chat: boolean; chatId?: string; userId: string; projectId: string; agent: AgentName; skill?: string; modes: string[];
    mock: Parameters<typeof generate>[1]['mock'];
  },
) {
  let pending = '';
  let all = '';
  const flush = () => {
    if (!pending) return;
    publish({ projectId: o.projectId, type: 'run.delta', id: runId, workItemId: o.w?.id, data: pending, userId: o.chatId ? o.userId : undefined });
    pending = '';
  };
  const timer = setInterval(flush, 150);
  try {
    const result = await generate(provider, {
      tier: o.tier, system: o.system, messages: o.messages, mock: o.mock,
      onDelta: (t) => {
        pending += t;
        all += t;
      },
    });
    clearInterval(timer);
    flush();
    const text = result.text || all;
    const verdict = text.match(VERDICT)?.[1]?.toUpperCase() ?? null;
    let artifactId: string | null = null;
    if (o.chat && (o.w || o.chatId)) {
      const { body, actions } = o.agent === 'elephant' ? parseActions(text) : { body: text, actions: null };
      const [m] = await sql`
        insert into messages (work_item_id, chat_id, agent, run_id, body, actions, actions_status)
        values (${o.chatId ? null : o.w!.id}, ${o.chatId ?? null}, ${o.agent}, ${runId}, ${body}, ${actions ? sql.json(actions as never) : null}, ${actions ? 'proposed' : null})
        returning id`;
      if (o.chatId) await sql`update chats set updated_at = now() where id = ${o.chatId}`;
      publish({ projectId: o.projectId, type: 'message.created', id: m.id, workItemId: o.w?.id, data: o.chatId ? { chatId: o.chatId } : undefined, userId: o.chatId ? o.userId : undefined });
    } else if (o.resolved) {
      const a = await getOrCreateArtifact(o.projectId, o.resolved.workItemId, o.resolved.path, null);
      await writeVersion(a.id, text.trim() + '\n', { userId: null, source: 'agent', runId, note: `${o.agent}${o.skill ? ' · ' + o.skill : ''}` });
      artifactId = a.id;
    }
    await sql`
      update agent_runs set status = 'succeeded', output = ${text}, verdict = ${verdict}, artifact_id = ${artifactId}, model = ${result.model},
        tokens_in = ${result.tokensIn ?? null}, tokens_out = ${result.tokensOut ?? null}, finished_at = now()
      where id = ${runId} and status = 'running'`;
    if (o.agent === 'goldfish' && o.w && o.modes.includes('verify')) await postReviewOnPR(o.w, text, verdict).catch(() => undefined);
    await logActivity({
      projectId: o.projectId, workItemId: o.w?.id, agent: o.agent, action: 'run.succeeded',
      summary: `${o.agent} finished${o.resolved ? ' → ' + o.resolved.path : ''}${verdict ? ' · verdict ' + verdict : ''}`,
    });
  } catch (e) {
    clearInterval(timer);
    flush();
    await sql`update agent_runs set status = 'failed', error = ${(e as Error).message}, output = ${all}, finished_at = now() where id = ${runId}`;
    await logActivity({ projectId: o.projectId, workItemId: o.w?.id, agent: o.agent, action: 'run.failed', summary: `${o.agent} failed: ${(e as Error).message.slice(0, 200)}` });
  }
  if (o.chatId) await sql`update chats set answering_since = null where id = ${o.chatId}`.catch(() => undefined);
  publish({ projectId: o.projectId, type: 'run.updated', id: runId, workItemId: o.w?.id, data: o.chatId ? { chatId: o.chatId } : undefined, userId: o.chatId ? o.userId : undefined });
}

/** What became of an earlier proposal, so the elephant does not propose the same thing twice. */
function proposalNote(actions: unknown, status: string | null) {
  if (!Array.isArray(actions) || !actions.length) return '';
  const lines = (actions as { do: string; title?: string; path?: string; status: string; result?: { key?: string }; error?: string }[]).map((a) =>
    `- ${a.do} ${a.title ?? a.path ?? ''}: ${a.status}${a.result?.key ? ` (${a.result.key})` : ''}${a.error ? ` - ${a.error}` : ''}`);
  return `\n\n[Proposed ${actions.length} change(s), ${status === 'proposed' ? 'waiting for a human' : status}:\n${lines.join('\n')}]`;
}

const MAX_TREE = 300;
const MAX_MENTIONED_DOCS = 200_000;

/** The project's open work items as a tree, and the docs of every work item the conversation mentions by key. */
async function projectBrief(projectId: string, projectKey: string, w: WorkItem | null, thread: ChatTurn[]) {
  const items = await sql<{ id: string; number: number; level: string; title: string; stage: string; parent_id: string | null; flow_key: string }[]>`
    select id, number, level, title, stage, parent_id, flow_key from work_items
    where project_id = ${projectId} and status = 'active' order by position, number limit ${MAX_TREE}`;
  type Row = (typeof items)[number];
  const kids = new Map<string | null, Row[]>();
  const ids = new Set(items.map((i) => i.id));
  for (const i of items) {
    const p = i.parent_id && ids.has(i.parent_id) ? i.parent_id : null;
    kids.set(p, [...(kids.get(p) ?? []), i]);
  }
  const lines: string[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const i of kids.get(parent) ?? []) {
      lines.push(`${'  '.repeat(depth)}- ${projectKey}-${i.number} ${i.level} "${i.title}" (${i.stage}${i.flow_key === 'none' ? ', rolls up' : ''})${w?.id === i.id ? ' <- this thread' : ''}`);
      walk(i.id, depth + 1);
    }
  };
  walk(null, 0);
  const tree = `\n# Open work items in ${projectKey}${items.length >= MAX_TREE ? ` (first ${MAX_TREE})` : ''}\n${lines.join('\n') || '- none yet'}`;

  // Newest mentions first, so the budget goes to what is being talked about now.
  const keys: number[] = [];
  const pattern = new RegExp(`\\b${projectKey}-(\\d+)\\b`, 'gi');
  for (const t of [...thread].reverse()) for (const m of t.content.matchAll(pattern)) if (!keys.includes(Number(m[1]))) keys.push(Number(m[1]));
  const docs: Doc[] = [];
  const left: string[] = [];
  let budget = MAX_MENTIONED_DOCS;
  for (const n of keys) {
    const [item] = await sql<WorkItem[]>`select * from work_items where project_id = ${projectId} and number = ${n}`;
    if (!item || item.id === w?.id) continue;
    for (const d of await itemDocs(item)) {
      if (d.content.length > budget) { left.push(`${projectKey}-${n}/${d.path}`); continue; }
      budget -= d.content.length;
      docs.push({ ...d, path: `${projectKey}-${n}/${d.path}` });
    }
  }
  // Say what is missing, so the elephant appends instead of replacing a doc it has not read.
  const missing = left.length ? `\nNot shown (too long for this conversation; append to these, never replace): ${left.join(', ')}` : '';
  return { tree: tree + missing, docs, left };
}
