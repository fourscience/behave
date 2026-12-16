// Harness sessions without MCP: the REST twin of the MCP tools, and the helion CLI on top of it,
// including a session run in a local checkout (your machine, a sandbox, a CI job).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { sql, migrate } from '../src/db.ts';
import { seedBuiltins } from '../src/library.ts';
import { buildApp } from '../src/app.ts';
import { buildReport, harnessCommand, parseArgs } from '../cli/helion.mjs';

const CLI = path.resolve(import.meta.dirname, '../cli/helion.mjs');
let app: FastifyInstance;
let url = '';
let token = '';
let viewerToken = '';
const jar: Record<string, string> = {};
async function call(who: string, method: string, u: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url: u, payload: payload as never, headers: jar[who] ? { cookie: jar[who] } : {} });
  const set = res.headers['set-cookie'];
  if (set) jar[who] = (Array.isArray(set) ? set[0] : set).split(';')[0];
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}
const api = (method: string, u: string, payload?: unknown, t = token) =>
  app.inject({ method: method as never, url: u, payload: payload as never, headers: { authorization: `Bearer ${t}` } });
const cli = (args: string[], o: { cwd?: string; t?: string } = {}) => new Promise<{ code: number; out: string; err: string }>((resolve) => {
  execFile(process.execPath, [CLI, ...args], { cwd: o.cwd, env: { ...process.env, HELION_URL: url, HELION_TOKEN: o.t ?? token, XDG_CONFIG_HOME: os.tmpdir() } }, (e, out, err) =>
    resolve({ code: e ? (e as { code?: number }).code ?? 1 : 0, out, err }));
});

beforeAll(async () => {
  await sql`drop schema public cascade`;
  await sql`create schema public`;
  await migrate();
  await seedBuiltins();
  app = await buildApp();
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address() as { port: number };
  url = `http://127.0.0.1:${addr.port}`;
  await call('d', 'POST', '/api/auth/signup', { email: 'd@example.com', name: 'Dev', password: 'password1' });
  await call('d', 'POST', '/api/projects', { key: 'CLI', name: 'CLI', roles: ['po', 'dev'] });
  await call('d', 'POST', '/api/projects/CLI/work-items', { title: 'Add a health check', summary: 'GET /health says ok' });
  token = (await call('d', 'POST', '/api/auth/tokens', { name: 'cli' })).body.token;
  const inv = await call('d', 'POST', '/api/projects/CLI/invites', { access: 'viewer', roles: [] });
  await call('v', 'POST', '/api/auth/signup', { email: 'v@example.com', name: 'Viewer', password: 'password1' });
  await call('v', 'POST', `/api/invites/${inv.body.token}/accept`);
  viewerToken = (await call('v', 'POST', '/api/auth/tokens', { name: 'cli' })).body.token;
});
afterAll(async () => {
  await app?.close();
  await sql.end();
});

describe('REST harness API (the MCP tools without MCP)', () => {
  it('needs a token', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/projects' })).statusCode).toBe(401);
  });

  it('lists projects and items, and shows an item as markdown, like get_work_item', async () => {
    expect((await api('GET', '/api/v1/projects')).json()[0]).toMatchObject({ key: 'CLI', access: 'admin' });
    expect((await api('GET', '/api/v1/projects/CLI/items')).json()[0]).toMatchObject({ key: 'CLI-1', level: 'ray', maturity: 'committed' });
    const show = await api('GET', '/api/v1/items/CLI-1');
    expect(show.headers['content-type']).toMatch(/text\/markdown/);
    expect(show.body).toMatch(/^# CLI-1 \(ray\): Add a health check/);
    expect(show.body).toContain('<document path="ticket.md"');
    expect((await api('GET', '/api/v1/items/NOPE-1')).statusCode).toBe(404);
  });

  it('a task is self-contained: skill, rules, the item, and how to report back without MCP', async () => {
    const t = (await api('GET', '/api/v1/items/CLI-1/task')).body;
    expect(t).toMatch(/^# Task: CLI-1 Add a health check — step "Build \(do-less \+ tdd-cycle\)"/);
    expect(t).toContain('## Skill: tdd-cycle');
    expect(t).toContain('helion done CLI-1 build');
    expect(t).toContain('PUT /api/v1/items/<KEY-n>/artifacts/<path>');
    expect((await api('GET', '/api/v1/items/CLI-1/task?step=g3')).statusCode).toBe(400);
  });

  it('never jumps a gate: a step after an open gate is refused', async () => {
    await call('d', 'POST', '/api/projects/CLI/work-items', { title: 'Bigger feature', flow_key: 'flow-feature' });
    expect((await api('GET', '/api/v1/items/CLI-2/task?step=build')).json().error).toMatch(/Waiting on G1 Bet/);
    expect((await api('POST', '/api/v1/items/CLI-2/steps/build/complete', {})).statusCode).toBe(409);
    expect((await api('GET', '/api/v1/items/CLI-2/task?step=review-brief')).statusCode).toBe(400);
    // With no step named, the task is the one that is actually next, not the build behind G1.
    expect((await api('GET', '/api/v1/items/CLI-2/task')).body).toMatch(/^# Task: CLI-2 Bigger feature — step "Frame the problem"/);
  });

  it('writes, posts and completes like the MCP tools; gates, reviews and viewers are refused', async () => {
    const w = await api('PUT', '/api/v1/items/CLI-1/artifacts/notes/plan.md', { content: '# Plan' });
    expect(w.json()).toEqual({ path: 'notes/plan.md', version: 1 });
    expect((await api('POST', '/api/v1/items/CLI-1/messages', { body: 'on it' })).statusCode).toBe(200);
    expect((await api('POST', '/api/v1/items/CLI-1/steps/g3/complete', {})).json().error).toMatch(/human gate/);
    expect((await api('POST', '/api/v1/items/CLI-1/steps/verify/complete', {})).statusCode).toBe(403);
    expect((await api('PUT', '/api/v1/items/CLI-1/artifacts/x.md', { content: 'x' }, viewerToken)).statusCode).toBe(403);
    const act = (await call('d', 'GET', '/api/projects/CLI/activity')).body;
    expect(JSON.stringify(act)).toContain('harness wrote notes/plan.md v1 on CLI-1');
  });

  it('MCP and REST answer from the same code', async () => {
    const res = await app.inject({
      method: 'POST', url: '/mcp',
      headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_task', arguments: { key: 'CLI-1' } } },
    });
    expect(res.body).toContain('# Task: CLI-1 Add a health check');
  });

  it('serves the CLI file', async () => {
    const r = await app.inject({ method: 'GET', url: '/cli.mjs' });
    expect(r.headers['content-type']).toMatch(/javascript/);
    expect(r.body).toContain('helion: the Helion harness API from a terminal');
  });
});

describe('helion CLI', () => {
  it('parses flags and builds harness commands', () => {
    expect(parseArgs(['session', 'CLI-1', '--step', 'build', '--headless', '--harness=codex'])).toEqual({ pos: ['session', 'CLI-1'], flags: { step: 'build', headless: true, harness: 'codex' } });
    expect(harnessCommand('claude', '/t/task.md', true)).toEqual(['claude', ['-p', expect.stringContaining('/t/task.md'), '--permission-mode', 'acceptEdits']]);
    expect(harnessCommand('claude', '/t/task.md', false)[1]).toHaveLength(1);
    expect(() => harnessCommand('aider --yes', '/t', true)).toThrow(/\{task_file\}/);
    expect(buildReport({ key: 'X-1', harness: 'codex', host: 'box', exit: 0, ch: { log: 'abc fix', stat: '', untracked: '' }, tail: 'done' })).toContain('## Commits\n```\nabc fix\n```');
  });

  it('reads and writes through the API with your token', async () => {
    expect((await cli(['projects'])).out).toMatch(/^CLI\tCLI\tadmin/);
    expect((await cli(['items', 'CLI'])).out).toMatch(/CLI-1\tray\tdiscover\twhy\tAdd a health check/);
    expect((await cli(['show', 'CLI-1'])).out).toMatch(/^# CLI-1/);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helion-cli-'));
    fs.writeFileSync(path.join(dir, 'g.md'), '# Glossary\n');
    expect((await cli(['write', 'CLI-1', '/GLOSSARY.md', path.join(dir, 'g.md')])).out).toMatch(/Saved GLOSSARY.md v\d+/);
    expect((await cli(['post', 'CLI-1', 'hello', 'from', 'the', 'cli'])).out).toContain('Posted');
    const bad = await cli(['done', 'CLI-1', 'g3']);
    expect(bad.code).toBe(1);
    expect(bad.err).toMatch(/helion: 403: .*human gate/);
    expect((await cli(['projects'], { t: 'hln_wrong' })).err).toMatch(/401/);
  });

  it('lists the context docs and reads a doc with the docs it links to', async () => {
    expect((await cli(['context', 'CLI'])).out).toMatch(/context\/project.md\tProject\tkept by po, pm\tyou can edit\ncontext\/house-rules.md\tHouse rules\tkept by po, dev\tyou can edit/);
    const d = await cli(['doc', 'CLI', 'context/project.md', '--follow']);
    expect(d.out).toMatch(/^<document path="context\/project.md" version="1">/);
    expect(d.out).toContain('<document path="context/house-rules.md"');
  });

  it('runs a session in a local checkout with any harness, then reports back and completes the step', async () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'helion-session-'));
    const g = (...a: string[]) => execFileSync('git', a, { cwd: repo, env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
    g('init', '-q'); fs.writeFileSync(path.join(repo, 'README.md'), 'x\n'); g('add', '.'); g('commit', '-qm', 'init');
    // A "harness" that reads the task and changes the repository, like any coding agent would.
    const harness = 'grep -q "CLI-1" {task_file} && echo "ok" > health.txt && git add health.txt && git -c user.name=t -c user.email=t@t commit -qm "CLI-1: health check" && echo "Added health.txt"';
    const r = await cli(['session', 'CLI-1', '--harness', harness, '--yes'], { cwd: repo });
    expect(r.err).toContain('wrote build.md v');
    expect(r.err).toMatch(/Build \(do-less \+ tdd-cycle\) marked done/);
    expect(r.out).toContain('Added health.txt');
    const item = (await api('GET', '/api/v1/items/CLI-1')).body;
    expect(item).toMatch(/- \[done\] build:/);
    expect(item).toMatch(/<document path="build.md"[^>]*>\n# Build: CLI-1\n\nSession on .* with grep/);
    expect(item).toContain('CLI-1: health check');
    expect(item).toContain('Added health.txt');
  });
});
