#!/usr/bin/env node
// helion: the Helion harness API from a terminal, and harness sessions on your own machine. No MCP needed.
// One dependency-free file (Node 20+). Get it from your Helion server:
//   curl -fsSL https://helion.example.com/cli.mjs -o ~/.local/bin/helion.mjs && chmod +x ~/.local/bin/helion.mjs
//   alias helion="node ~/.local/bin/helion.mjs"      (keep the .mjs extension: it is an ES module)
// Sign in with a personal API token (Profile > API tokens):
//   helion login --url https://helion.example.com --token hln_…     (or set HELION_URL and HELION_TOKEN)
// Everything it does goes through /api/v1 with that token, so it acts as you, with your project permissions.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

export const VERSION = '1';
const HELP = `helion ${VERSION}: work with Helion from a terminal, a script or CI.

Setup
  helion login --url <helion url> --token <hln_…>   save them in ~/.config/helion/config.json (or use HELION_URL, HELION_TOKEN)

Read
  helion projects                                  your projects
  helion items <KEY> [--stage s] [--level l]       open work items
  helion show <KEY-n>                              a work item as markdown: steps, docs, glossary, feedback, sources
  helion task <KEY-n> [--step id]                  a self-contained task for a fresh session (pipe it into any agent)
  helion skill <KEY> <name>                        a skill's SKILL.md
  helion release <KEY@version>                     a release: notes and the work found in, fixed in, shipped in it
  helion context <PROJECT>                         the context docs (project, house rules, role docs): who keeps each
  helion doc <PROJECT> <path> [--follow N]         a doc by path (context/architecture.md, work/12-x/spec.md); --follow adds linked docs
  helion sources <KEY> | read <KEY> <source> <ref> | search <KEY> <source> <query>

Write
  helion write <KEY-n> <path> [file]               write a doc as a new version (stdin when no file)
  helion post <KEY-n> <message>                    post to the item's thread
  helion done <KEY-n> <step> [--note …]            complete a step (never a gate or a review: those are human)

Run a session here, in this repository
  helion session <KEY-n> [--step id] [--harness claude|codex|copilot|"<cmd with {task_file}>"] [--headless] [--no-report] [--yes]
    Fetches the task, runs the harness in the current directory, then writes build.md (unless the
    harness already did), posts a note and, when you agree (or --yes), completes the step.
    Works anywhere you can run the harness: your laptop, a dev container, a sandbox VM, a CI job.
`;

// ---------- config and HTTP ----------
const CONFIG = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'helion', 'config.json');
function loadConfig() {
  let file = {};
  try { file = JSON.parse(fs.readFileSync(CONFIG, 'utf8')); } catch { /* none yet */ }
  return { url: (process.env.HELION_URL || file.url || '').replace(/\/+$/, ''), token: process.env.HELION_TOKEN || file.token || '' };
}

export function client({ url, token }, fetchImpl = fetch) {
  if (!url || !token) throw new Error('Not signed in: run `helion login --url <helion url> --token <hln_…>` or set HELION_URL and HELION_TOKEN');
  return async (method, p, body, { raw = false } = {}) => {
    const res = await fetchImpl(`${url}${p}`, {
      method, headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    if (!res.ok) {
      let msg = text;
      try { msg = JSON.parse(text).error ?? text; } catch { /* plain text */ }
      throw new Error(`${res.status}: ${msg}`);
    }
    return raw ? text : text ? JSON.parse(text) : null;
  };
}

// ---------- args ----------
export function parseArgs(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=', 2);
      if (v !== undefined) flags[k] = v;
      else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') && !['headless', 'no-report', 'yes', 'json', 'help'].includes(k)) flags[k] = argv[++i];
      else flags[k] = true;
    } else pos.push(a);
  }
  return { pos, flags };
}
const need = (v, what) => { if (!v) throw new Error(`Missing ${what}. See: helion help`); return v; };
const enc = encodeURIComponent;
const readStdin = async () => { let s = ''; for await (const c of process.stdin) s += c; return s; };

// ---------- harness sessions ----------
const git = (args, cwd) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : '';
};

/** How to start a harness on a task file. Interactive sessions get the terminal; headless ones run to the end. */
export function harnessCommand(harness, taskFile, headless) {
  const pointer = `Read the task in ${taskFile} and do it. Follow its rules and report back the way it says.`;
  switch (harness) {
    case 'claude': case 'claude-code':
      return headless ? ['claude', ['-p', pointer, '--permission-mode', 'acceptEdits']] : ['claude', [pointer]];
    case 'codex':
      return headless ? ['codex', ['exec', '--full-auto', pointer]] : ['codex', [pointer]];
    case 'copilot':
      return headless ? ['copilot', ['-p', pointer, '--allow-all-tools']] : ['copilot', ['-i', pointer]];
    default:
      if (!harness.includes('{task_file}')) throw new Error('A custom harness is a command containing {task_file}, e.g. "aider --yes --message-file {task_file}"');
      return [process.platform === 'win32' ? 'cmd' : 'sh', process.platform === 'win32' ? ['/c', harness.replaceAll('{task_file}', taskFile)] : ['-c', harness.replaceAll('{task_file}', JSON.stringify(taskFile))]];
  }
}

const docVersion = (md, p) => Number(md.match(new RegExp(`<document path="${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}" version="(\\d+)"`))?.[1] ?? 0);

/** What changed in this checkout since `base`: commits, then the working tree. */
export function changes(cwd, base) {
  const log = base ? git(['log', '--oneline', `${base}..HEAD`], cwd) : '';
  const stat = git(['diff', '--stat', base || 'HEAD'], cwd);
  const untracked = git(['ls-files', '--others', '--exclude-standard'], cwd);
  return { log, stat, untracked };
}

export function buildReport({ key, harness, host, exit, ch, tail }) {
  return [
    `# Build: ${key}`,
    '',
    `Session on ${host} with ${harness}${exit === 0 ? '' : ` (exited with ${exit})`}.`,
    '',
    '## Commits', ch.log ? '```\n' + ch.log + '\n```' : '_None._',
    '',
    '## Changed files', ch.stat ? '```\n' + ch.stat + '\n```' : '_No uncommitted changes._',
    ch.untracked ? `\nNew, untracked:\n${ch.untracked.split('\n').map((f) => `- ${f}`).join('\n')}` : '',
    '',
    '## Harness report', tail?.trim() ? tail.trim() : '_Interactive session: see the commits and the pull request._',
    '',
  ].join('\n');
}

async function session(api, ref, flags) {
  const harness = String(flags.harness || process.env.HELION_HARNESS || 'claude');
  const headless = !!flags.headless || !process.stdin.isTTY;
  const cwd = process.cwd();
  const task = await api('GET', `/api/v1/items/${enc(ref)}/task${flags.step ? `?step=${enc(flags.step)}` : ''}`, undefined, { raw: true });
  const step = flags.step || task.match(/helion done \S+ (\S+)/)?.[1];
  const artifact = task.match(/2\. Write (\S+):/)?.[1] ?? 'build.md';
  const before = docVersion(await api('GET', `/api/v1/items/${enc(ref)}`, undefined, { raw: true }), artifact);
  const taskFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'helion-')), `${ref}-task.md`);
  fs.writeFileSync(taskFile, task);
  const base = git(['rev-parse', 'HEAD'], cwd);
  if (!base) console.error('helion: not in a git repository; the report will not list changes.');
  console.error(`helion: ${ref}${step ? ` step ${step}` : ''} with ${harness}${headless ? ' (headless)' : ''}. Task: ${taskFile}`);

  const [cmd, args] = harnessCommand(harness, taskFile, headless);
  let tail = '';
  const exit = await new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, stdio: headless ? ['ignore', 'pipe', 'inherit'] : 'inherit', env: { ...process.env, HELION_TASK_FILE: taskFile } });
    child.stdout?.on('data', (d) => { process.stdout.write(d); tail = (tail + d).slice(-6000); });
    child.on('error', (e) => { console.error(`helion: could not start ${cmd}: ${e.message}`); resolve(127); });
    child.on('close', (code) => resolve(code ?? 1));
  });

  if (flags['no-report']) return;
  const after = docVersion(await api('GET', `/api/v1/items/${enc(ref)}`, undefined, { raw: true }), artifact);
  const ch = changes(cwd, base);
  if (after === before) {
    const r = await api('PUT', `/api/v1/items/${enc(ref)}/artifacts/${artifact}`, { content: buildReport({ key: ref, harness, host: os.hostname(), exit, ch, tail }), note: `helion session (${harness})` });
    console.error(`helion: wrote ${r.path} v${r.version}`);
  } else console.error(`helion: the harness wrote ${artifact} itself (v${after}); left it as is`);
  await api('POST', `/api/v1/items/${enc(ref)}/messages`, { body: `Harness session (${harness}) on ${os.hostname()} ${exit === 0 ? 'finished' : `exited with ${exit}`}. ${ch.log ? `${ch.log.split('\n').length} commit(s). ` : ''}See ${artifact}.` });
  if (!step || exit !== 0) return void (exit !== 0 && (process.exitCode = exit));
  let ok = !!flags.yes;
  if (!ok && process.stdin.isTTY) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
    ok = /^y/i.test(await rl.question(`Mark step "${step}" of ${ref} done? [y/N] `));
    rl.close();
  }
  if (ok) console.error(`helion: ${(await api('POST', `/api/v1/items/${enc(ref)}/steps/${enc(step)}/complete`, { note: `helion session (${harness})` })).title} marked done`);
}

// ---------- commands ----------
export async function main(argv, io = { out: (s) => process.stdout.write(s.endsWith('\n') ? s : s + '\n') }) {
  const { pos, flags } = parseArgs(argv);
  const [cmd, ...rest] = pos;
  if (!cmd || cmd === 'help' || flags.help) return io.out(HELP);
  if (cmd === 'version') return io.out(VERSION);
  if (cmd === 'login') {
    const url = String(need(flags.url, '--url')).replace(/\/+$/, '');
    const token = String(need(flags.token, '--token'));
    const projects = await client({ url, token })('GET', '/api/v1/projects');
    fs.mkdirSync(path.dirname(CONFIG), { recursive: true });
    fs.writeFileSync(CONFIG, JSON.stringify({ url, token }, null, 2), { mode: 0o600 });
    return io.out(`Signed in to ${url}: ${projects.length} project(s). Saved to ${CONFIG}`);
  }
  const api = client(loadConfig());
  const print = (v) => io.out(typeof v === 'string' ? v : JSON.stringify(v, null, 2));
  switch (cmd) {
    case 'projects': {
      const ps = await api('GET', '/api/v1/projects');
      return print(flags.json ? ps : ps.map((p) => `${p.key}\t${p.name}\t${p.access}\t${(p.roles ?? []).join(',')}`).join('\n'));
    }
    case 'items': {
      const q = new URLSearchParams(Object.entries({ stage: flags.stage, level: flags.level }).filter(([, v]) => v));
      const items = await api('GET', `/api/v1/projects/${enc(need(rest[0], 'project key'))}/items${q.size ? `?${q}` : ''}`);
      return print(flags.json ? items : items.map((w) => `${w.key}\t${w.level}${w.maturity !== 'committed' ? `/${w.maturity}` : ''}\t${w.stage}\t${w.active_step ?? '-'}\t${w.title}`).join('\n'));
    }
    case 'show': return print(await api('GET', `/api/v1/items/${enc(need(rest[0], 'work item key'))}`, undefined, { raw: true }));
    case 'task': return print(await api('GET', `/api/v1/items/${enc(need(rest[0], 'work item key'))}/task${flags.step ? `?step=${enc(flags.step)}` : ''}`, undefined, { raw: true }));
    case 'skill': return print(await api('GET', `/api/v1/projects/${enc(need(rest[0], 'project key'))}/skills/${enc(need(rest[1], 'skill name'))}`, undefined, { raw: true }));
    case 'context': return print((await api('GET', `/api/v1/projects/${enc(need(rest[0], 'project key'))}/context`))
      .map((d) => `${d.path}\t${d.title}\tkept by ${d.editors.join(', ') || 'the team'}${d.you_can_edit ? '\tyou can edit' : ''}`).join('\n') || 'No context docs.');
    case 'doc': return print(await api('GET', `/api/v1/projects/${enc(need(rest[0], 'project key'))}/docs/${need(rest[1], 'doc path').replace(/^\/+/, '').split('/').map(enc).join('/')}${flags.follow ? `?follow=${enc(flags.follow === true ? '2' : flags.follow)}` : ''}`, undefined, { raw: true }));
    case 'release': return print(await api('GET', `/api/v1/releases/${enc(need(rest[0], 'KEY@version'))}`));
    case 'sources': return print((await api('GET', `/api/v1/projects/${enc(need(rest[0], 'project key'))}/sources`)).map((s) => `- ${s}`).join('\n') || 'No sources connected.');
    case 'read': return print(await api('GET', `/api/v1/projects/${enc(need(rest[0], 'project key'))}/sources/${enc(need(rest[1], 'source'))}?ref=${enc(need(rest[2], 'ref'))}`, undefined, { raw: true }));
    case 'search': return print(await api('GET', `/api/v1/projects/${enc(need(rest[0], 'project key'))}/sources/${enc(need(rest[1], 'source'))}/search?q=${enc(need(rest.slice(2).join(' '), 'query'))}`));
    case 'write': {
      const [ref, p, file] = [need(rest[0], 'work item key'), need(rest[1], 'path'), rest[2]];
      const content = file && file !== '-' ? fs.readFileSync(file, 'utf8') : await readStdin();
      const r = await api('PUT', `/api/v1/items/${enc(ref)}/artifacts/${p.replace(/^\/+/, (m) => (m ? '%2F' : ''))}`, { content, note: flags.note });
      return print(`Saved ${r.path} v${r.version}`);
    }
    case 'post': {
      await api('POST', `/api/v1/items/${enc(need(rest[0], 'work item key'))}/messages`, { body: need(rest.slice(1).join(' ') || (await readStdin()), 'message') });
      return print('Posted');
    }
    case 'done': return print(`${(await api('POST', `/api/v1/items/${enc(need(rest[0], 'work item key'))}/steps/${enc(need(rest[1], 'step id'))}/complete`, { note: flags.note })).title} marked done`);
    case 'session': return session(api, need(rest[0], 'work item key'), flags);
    default: throw new Error(`Unknown command ${cmd}. See: helion help`);
  }
}

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
if (isMain) main(process.argv.slice(2)).catch((e) => { console.error(`helion: ${e.message}`); process.exit(1); });
