#!/usr/bin/env node
// Helion runner (ADR 0002). Claims builder jobs from a Helion server, checks out the repository,
// lets a harness change it, commits, pushes a branch and reports back. The server opens the PR.
// One dependency-free file, used everywhere: inside the server (local runner), on your machine
// (self-hosted), in GitHub Actions and behind a webhook.
//
//   node helion-runner.mjs --url https://helion.example.com --token hlr_…        # poll for jobs
//   node helion-runner.mjs --url … --token … --job <id>                          # run one job and exit
//
// Env instead of flags: HELION_URL, HELION_RUNNER_TOKEN, HELION_JOB_ID, HELION_WORKDIR, HELION_HARNESSES.
// Harness logins live on this machine: CLAUDE_CODE_OAUTH_TOKEN (claude setup-token) or ANTHROPIC_API_KEY,
// `codex login` or OPENAI_API_KEY, COPILOT_GITHUB_TOKEN/GH_TOKEN; HELION_HARNESS_CMD for "command".
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const VERSION = '1';
export const HARNESSES = ['claude-code', 'codex', 'copilot', 'builtin', 'command'];
const TASK_FILE = '.helion-task.md';

/** Which harnesses this machine can run. builtin always works; the others need their CLI on PATH. */
export function detectHarnesses(env = process.env) {
  const has = (cmd) => spawnSync(cmd, ['--version'], { stdio: 'ignore', timeout: 10_000, env }).status === 0;
  const out = ['builtin'];
  if (has(env.HELION_CLAUDE_BIN || 'claude')) out.push('claude-code');
  if (has(env.HELION_CODEX_BIN || 'codex')) out.push('codex');
  if (has(env.HELION_COPILOT_BIN || 'copilot')) out.push('copilot');
  if (env.HELION_HARNESS_CMD) out.push('command');
  return out;
}

function client(url, token) {
  const base = url.replace(/\/+$/, '');
  return async (method, p, body) => {
    const res = await fetch(`${base}${p}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${p}: ${res.status} ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : {};
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Poll for jobs until the signal aborts (or one job, with `job` or `once`). */
export async function startRunner(o) {
  const api = client(o.url, o.token);
  const harnesses = o.harnesses?.length ? o.harnesses : detectHarnesses();
  const log = o.log ?? ((m) => console.log(`[helion-runner] ${m}`));
  const hello = await api('POST', '/api/runner/hello', { harnesses, info: { host: os.hostname(), platform: process.platform, node: process.version, version: VERSION } });
  log(`connected as "${hello.runner.name}" (${hello.runner.kind}); harnesses: ${harnesses.join(', ')}`);
  while (!o.signal?.aborted) {
    let job;
    try {
      job = (await api('POST', '/api/runner/claim', { job_id: o.job ?? undefined })).job;
    } catch (e) {
      log(`claim failed: ${e.message}`);
      if (o.job || o.once) throw e;
      await sleep(5000);
      continue;
    }
    if (job) {
      log(`job ${job.id}: ${job.harness} on ${job.repo.name} → ${job.branch}`);
      await runJob(job, api, { workdir: o.workdir, env: o.env }).catch((e) => log(`job ${job.id} crashed: ${e.message}`));
    }
    if (o.job || o.once) return;
    if (!job) await sleep(o.pollMs ?? 2000);
  }
}

/** Run one claimed job and report the result. Never throws for job failures: they are reported. */
export async function runJob(job, api, o = {}) {
  const secrets = [job.repo.push_token, job.provider?.api_key].filter((s) => s && s.length > 4);
  const redact = (s) => secrets.reduce((acc, x) => acc.split(x).join('***'), String(s));
  let buf = '';
  let cancelled = false;
  let chain = Promise.resolve();
  const flush = () => (chain = chain.then(send));
  const send = async () => {
    if (!buf) return;
    const text = buf;
    buf = '';
    const r = await api('POST', `/api/runner/jobs/${job.id}/log`, { text: redact(text) }).catch(() => ({}));
    if (r.status === 'cancelled') cancelled = true;
  };
  const say = (t) => { buf += t.endsWith('\n') ? t : t + '\n'; };
  const timer = setInterval(() => void flush(), 700);
  const root = fs.mkdtempSync(path.join(o.workdir ?? os.tmpdir(), 'helion-job-'));
  const dir = path.join(root, 'repo');
  const env = { ...harnessEnv(process.env), ...(o.env ?? {}), GIT_TERMINAL_PROMPT: '0' };
  const deadline = Date.now() + (job.timeout_ms ?? 30 * 60_000);
  const git = (args, opts = {}) => sh('git', [...authArgs(job.repo.push_token), ...args], { cwd: dir, env, say, redact, ...opts });
  try {
    say(`$ git clone ${job.repo.name}`);
    if (/^-/.test(job.repo.clone_url)) throw new Error('Refusing a repository URL that starts with "-"');
    const remote = await sh('git', [...authArgs(job.repo.push_token), 'ls-remote', '--heads', '--', job.repo.clone_url, job.branch], { env, quiet: true, redact });
    if (remote.code !== 0) throw new Error(`Cannot read ${job.repo.name}: ${redact(remote.out).slice(0, 300) || 'git ls-remote failed (token or URL?)'}`);
    const exists = remote.out.trim().length > 0;
    const from = exists ? job.branch : job.repo.base_branch;
    const clone = await sh('git', [...authArgs(job.repo.push_token), 'clone', '--depth', '50', ...(from ? ['--branch', from] : []), '--', job.repo.clone_url, dir], { env, say, redact });
    if (clone.code !== 0) throw new Error('git clone failed');
    await git(['checkout', '-B', job.branch]);
    say(exists ? `Continuing on ${job.branch} (iteration).` : `New branch ${job.branch} from ${from || 'the default branch'}.`);
    const start = (await git(['rev-parse', 'HEAD'], { quiet: true })).out.trim();
    fs.writeFileSync(path.join(dir, TASK_FILE), job.prompt);
    fs.appendFileSync(path.join(dir, '.git', 'info', 'exclude'), `\n${TASK_FILE}\n`);

    const summary = await runHarness(job, dir, { env, say, redact, deadline, isCancelled: () => cancelled });
    say('Harness finished; committing.');
    await flush();
    if (cancelled) throw new Error('Cancelled in Helion');

    await git(['add', '-A']);
    const staged = (await git(['diff', '--cached', '--name-only'], { quiet: true })).out.trim();
    if (staged) await git(['-c', 'user.name=Helion builder', '-c', 'user.email=builder@helion.local', 'commit', '-q', '-m', job.commit_message]);
    const head = (await git(['rev-parse', 'HEAD'], { quiet: true })).out.trim();
    if (head === start) throw new Error(`The ${job.harness} harness made no changes, so there is nothing to push.`);
    const files = (await git(['diff', '--name-only', start, head], { quiet: true })).out.trim().split('\n').filter(Boolean);
    const push = await git(['push', '-q', 'origin', `HEAD:refs/heads/${job.branch}`]);
    if (push.code !== 0) throw new Error('git push failed');
    say(`Pushed ${files.length} changed file(s) to ${job.branch} at ${head.slice(0, 8)}.`);
    clearInterval(timer);
    await flush();
    await api('POST', `/api/runner/jobs/${job.id}/finish`, { ok: true, branch: job.branch, commit: head, files, summary: redact(summary || '') });
  } catch (e) {
    clearInterval(timer);
    say(`Failed: ${e.message}`);
    await flush();
    await api('POST', `/api/runner/jobs/${job.id}/finish`, { ok: false, error: redact(e.message) }).catch(() => {});
  } finally {
    clearInterval(timer);
    fs.rmSync(root, { recursive: true, force: true });
  }
}

/** What a harness may see of this machine's environment: its own logins, not the runner's or Helion's secrets. */
export function harnessEnv(env) {
  const hidden = /^(HELION_|APP_SECRET$|DATABASE_URL$|TEST_DATABASE_URL$|PG[A-Z]*$|GITHUB_TOKEN$|ACTIONS_)/;
  return Object.fromEntries(Object.entries(env).filter(([k]) => !hidden.test(k) || /^HELION_(CLAUDE|CODEX|COPILOT)_(BIN|ARGS)$|^HELION_HARNESS_CMD$/.test(k)));
}

/** Basic auth header for https remotes, so the token never sits in a URL or in .git/config. */
function authArgs(token) {
  return token ? ['-c', `http.extraHeader=Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`] : [];
}

function sh(cmd, args, o) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: o.cwd, env: o.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const onData = (d) => {
      const s = d.toString();
      out += s;
      if (!o.quiet) (o.onLine ?? o.say)?.(s);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', (d) => { if (!o.quiet) o.say?.(d.toString()); });
    const ms = o.deadline ? Math.max(1000, o.deadline - Date.now()) : 10 * 60_000;
    const kill = setTimeout(() => { o.say?.(`Timed out after ${Math.round(ms / 1000)}s`); child.kill('SIGTERM'); }, ms);
    const poll = o.isCancelled ? setInterval(() => { if (o.isCancelled()) child.kill('SIGTERM'); }, 1000) : null;
    child.on('error', (e) => { o.say?.(`${cmd}: ${e.message}`); });
    child.on('close', (code) => { clearTimeout(kill); if (poll) clearInterval(poll); resolve({ code: code ?? 1, out }); });
  });
}

const POINTER = `Your task is in ${TASK_FILE} at the root of this repository. Read it first and do exactly that. Do not commit or push: Helion commits and pushes for you. End with a short summary of what you changed, which examples are covered and what you skipped.`;

async function runHarness(job, dir, o) {
  const run = (cmd, args, extra = {}) => sh(cmd, args, { cwd: dir, env: o.env, say: o.say, deadline: o.deadline, isCancelled: o.isCancelled, ...extra });
  const tail = (s) => s.trim().slice(-4000);
  switch (job.harness) {
    case 'claude-code': {
      // stream-json: show the agent's text as it works; the final "result" event is the summary.
      let summary = '';
      let partial = '';
      const extra = (o.env.HELION_CLAUDE_ARGS ?? '').split(' ').filter(Boolean);
      const r = await run(o.env.HELION_CLAUDE_BIN || 'claude', ['-p', POINTER, '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits',
        '--allowedTools', 'Bash,Read,Edit,Write,Glob,Grep,TodoWrite', ...(job.model ? ['--model', job.model] : []), ...extra], {
        onLine: (s) => {
          partial += s;
          const lines = partial.split('\n');
          partial = lines.pop() ?? '';
          for (const line of lines) {
            try {
              const ev = JSON.parse(line);
              if (ev.type === 'assistant') for (const c of ev.message?.content ?? []) {
                if (c.type === 'text') o.say(c.text);
                if (c.type === 'tool_use') o.say(`→ ${c.name} ${JSON.stringify(c.input).slice(0, 200)}`);
              }
              if (ev.type === 'result') summary = ev.result ?? '';
            } catch { if (line.trim()) o.say(line); }
          }
        },
      });
      if (r.code !== 0) throw new Error(`claude exited with ${r.code}`);
      return summary;
    }
    case 'codex': {
      const last = path.join(dir, '.git', 'helion-last-message.txt');
      const r = await run(o.env.HELION_CODEX_BIN || 'codex', ['exec', '--full-auto', '--skip-git-repo-check', '--output-last-message', last, ...(job.model ? ['--model', job.model] : []), POINTER]);
      if (r.code !== 0) throw new Error(`codex exited with ${r.code}`);
      return fs.existsSync(last) ? fs.readFileSync(last, 'utf8') : tail(r.out);
    }
    case 'copilot': {
      const r = await run(o.env.HELION_COPILOT_BIN || 'copilot', ['-p', POINTER, '--allow-all-tools', ...(job.model ? ['--model', job.model] : [])]);
      if (r.code !== 0) throw new Error(`copilot exited with ${r.code}`);
      return tail(r.out);
    }
    case 'command': {
      const tpl = o.env.HELION_HARNESS_CMD;
      if (!tpl) throw new Error('Set HELION_HARNESS_CMD on the runner, e.g. "aider --yes --message-file {task_file}"');
      const r = await run('bash', ['-lc', tpl.replaceAll('{task_file}', TASK_FILE).replaceAll('{pointer}', JSON.stringify(POINTER))]);
      if (r.code !== 0) throw new Error(`command exited with ${r.code}`);
      return tail(r.out);
    }
    case 'builtin':
      return builtin(job, dir, o);
    default:
      throw new Error(`Unknown harness ${job.harness}`);
  }
}

// ---------- builtin harness: a small tool loop on any OpenAI-compatible API (OpenRouter, OpenAI, Anthropic, Ollama) ----------

const TOOLS = [
  { name: 'list_files', description: 'List files in the repository (git ls-files plus new files).', parameters: { type: 'object', properties: { dir: { type: 'string' } } } },
  { name: 'read_file', description: 'Read a file.', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
  { name: 'write_file', description: 'Create or overwrite a file with the full content.', parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } },
  { name: 'run', description: 'Run a shell command in the repository root (tests, builds). 3 minute limit.', parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] } },
  { name: 'finish', description: 'Stop and report: what changed, which examples are covered, what was skipped.', parameters: { type: 'object', properties: { summary: { type: 'string' } }, required: ['summary'] } },
].map((f) => ({ type: 'function', function: f }));

const BASES = { openai: 'https://api.openai.com/v1', anthropic: 'https://api.anthropic.com/v1' };

async function builtin(job, dir, o) {
  const p = job.provider;
  if (!p) throw new Error('The builtin harness needs an AI provider (Settings > AI providers)');
  if (p.kind === 'mock') return mockBuild(job, dir, o);
  if (p.kind === 'copilot') throw new Error('A Copilot provider has no Chat Completions API for the builtin harness: pick the copilot harness instead');
  const base = (p.base_url || BASES[p.kind] || BASES.openai).replace(/\/+$/, '');
  const inside = (f) => {
    const abs = path.resolve(dir, f ?? '.');
    if (abs !== dir && !abs.startsWith(dir + path.sep)) throw new Error(`${f} is outside the repository`);
    if (abs.split(path.sep).includes('.git')) throw new Error('.git is off limits');
    return abs;
  };
  const messages = [
    { role: 'system', content: 'You are a coding agent working in a git repository through tools. Make the smallest change that fully solves the task, test-first where there are tests. Use write_file with full file contents. Call finish when done.' },
    { role: 'user', content: `${POINTER}\n\n<task file="${TASK_FILE}">\n${job.prompt}\n</task>` },
  ];
  for (let turn = 0; turn < (job.max_turns ?? 60); turn++) {
    if (o.isCancelled()) throw new Error('Cancelled in Helion');
    if (Date.now() > o.deadline) throw new Error('Timed out');
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${p.api_key ?? ''}`, 'x-title': 'Helion builder' },
      body: JSON.stringify({ model: p.model, messages, tools: TOOLS, tool_choice: 'auto' }),
    });
    if (!res.ok) throw new Error(`${base}: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
    const msg = (await res.json()).choices?.[0]?.message;
    if (!msg) throw new Error('The model returned no message');
    messages.push({ role: 'assistant', content: msg.content ?? '', ...(msg.tool_calls?.length ? { tool_calls: msg.tool_calls } : {}) });
    if (msg.content) o.say(msg.content);
    if (!msg.tool_calls?.length) return msg.content ?? '';
    for (const call of msg.tool_calls) {
      let args = {};
      try { args = JSON.parse(call.function.arguments || '{}'); } catch { /* bad json */ }
      let out;
      try {
        switch (call.function.name) {
          case 'list_files': {
            const r = await sh('git', ['ls-files', '--cached', '--others', '--exclude-standard', ...(args.dir ? [args.dir] : [])], { cwd: dir, env: o.env, quiet: true });
            out = r.out.split('\n').slice(0, 2000).join('\n');
            break;
          }
          case 'read_file': out = fs.readFileSync(inside(args.path), 'utf8').slice(0, 100_000); break;
          case 'write_file':
            fs.mkdirSync(path.dirname(inside(args.path)), { recursive: true });
            fs.writeFileSync(inside(args.path), args.content ?? '');
            out = 'ok';
            break;
          case 'run': {
            const r = await sh('bash', ['-lc', args.command], { cwd: dir, env: o.env, quiet: true, deadline: Math.min(o.deadline, Date.now() + 180_000) });
            out = `exit ${r.code}\n${r.out.slice(-20_000)}`;
            break;
          }
          case 'finish': return args.summary ?? '';
          default: out = `Unknown tool ${call.function.name}`;
        }
      } catch (e) { out = `Error: ${e.message}`; }
      o.say(`→ ${call.function.name} ${call.function.name === 'write_file' ? args.path : JSON.stringify(args).slice(0, 160)}`);
      messages.push({ role: 'tool', tool_call_id: call.id, content: String(out) });
    }
  }
  throw new Error('Gave up after too many turns');
}

/** Offline: a deterministic change so the whole loop (branch, PR, review, merge) works without any AI. */
function mockBuild(job, dir, o) {
  const name = job.branch.split('/').pop();
  const ticket = job.prompt.match(/<document path="ticket\.md">\n([\s\S]*?)\n<\/document>/)?.[1]?.trim() ?? job.title;
  fs.mkdirSync(path.join(dir, 'docs', 'changes'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs', 'changes', `${name}.md`), `# ${job.title}\n\n> Written by the offline mock harness: connect a real harness (Claude Code, Codex, Copilot or the builtin one with OpenRouter) to get real code.\n\n${ticket}\n`);
  const log = path.join(dir, 'CHANGELOG.md');
  fs.appendFileSync(log, `${fs.existsSync(log) ? '' : '# Changelog\n\n'}- ${job.title} (${name})\n`);
  o.say(`(offline mock) wrote docs/changes/${name}.md and a CHANGELOG.md line`);
  return `Offline mock build: recorded the ticket in docs/changes/${name}.md and CHANGELOG.md. No real code was written.`;
}

// ---------- CLI ----------
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : undefined; };
  const url = arg('url') ?? process.env.HELION_URL;
  const token = arg('token') ?? process.env.HELION_RUNNER_TOKEN;
  if (!url || !token) {
    console.error('Usage: node helion-runner.mjs --url <helion url> --token <hlr_…> [--job <id>] [--once] [--harnesses claude-code,codex]');
    process.exit(2);
  }
  const ctrl = new AbortController();
  process.on('SIGINT', () => ctrl.abort());
  startRunner({
    url, token, signal: ctrl.signal,
    job: arg('job') ?? process.env.HELION_JOB_ID,
    once: process.argv.includes('--once'),
    workdir: arg('workdir') ?? process.env.HELION_WORKDIR,
    harnesses: (arg('harnesses') ?? process.env.HELION_HARNESSES)?.split(',').filter(Boolean),
  }).catch((e) => { console.error(e.message); process.exit(1); });
}
