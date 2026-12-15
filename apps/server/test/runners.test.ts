// Harnesses and runners end to end (ADR 0002): a builder job runs on the server's own runner with the
// offline builtin harness, pushes a branch to a real git repository, the server opens the PR (on a fake
// GitHub API), the goldfish review lands on the PR and G3 merges it. Also: self-hosted runner tokens.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { sql, migrate } from '../src/db.ts';
import { seedBuiltins } from '../src/library.ts';
import { buildApp } from '../src/app.ts';
import { startLocalRunner, stopLocalRunner } from '../src/runners/jobs.ts';
import { harnessEnv } from '../runner/helion-runner.mjs';

let app: FastifyInstance;
let base = '';
const jar: Record<string, string> = {};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'helion-runner-test-'));
const bare = path.join(tmp, 'app.git');

async function call(who: string, method: string, url: string, payload?: unknown, headers: Record<string, string> = {}) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { ...(jar[who] ? { cookie: jar[who] } : {}), ...headers } });
  const set = res.headers['set-cookie'];
  if (set) jar[who] = (Array.isArray(set) ? set[0] : set).split(';')[0];
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}
const waitFor = async (fn: () => Promise<boolean>, ms = 15000) => {
  for (let t = Date.now(); Date.now() - t < ms;) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('timeout');
};

// A fake GitHub: just the calls Helion makes around a pull request and a new repository.
const gh = { merges: [] as (string | undefined)[], llm: [] as string[], prs: [] as { number: number; head: string; title: string; state: string; merged?: boolean }[], comments: [] as string[], created: [] as string[], commits: [] as string[] };
const fake = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const j = body ? JSON.parse(body) : {};
    const send = (code: number, data: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    const u = new URL(req.url!, 'http://x');
    // A fake OpenAI-compatible model (OpenRouter-style): writes a file with a tool call, then finishes.
    if (req.method === 'POST' && u.pathname === '/v1/chat/completions') {
      gh.llm.push(req.headers.authorization ?? '');
      const turn = j.messages.filter((x: { role: string }) => x.role === 'assistant').length;
      const call = turn === 0
        ? { id: 'c1', type: 'function', function: { name: 'write_file', arguments: JSON.stringify({ path: 'src/greet.js', content: 'export const greet = (n) => `Hello ${n}`;\n' }) } }
        : { id: 'c2', type: 'function', function: { name: 'finish', arguments: JSON.stringify({ summary: 'Added greet(name).' }) } };
      return send(200, { choices: [{ message: { role: 'assistant', content: turn === 0 ? 'Writing the function.' : '', tool_calls: [call] } }] });
    }
    const m = u.pathname.match(/^\/repos\/acme\/([^/]+)(.*)$/);
    if (req.method === 'GET' && u.pathname === '/user') return send(200, { login: 'acme' });
    if (req.method === 'POST' && u.pathname === '/user/repos') { gh.created.push(j.name); return send(201, { name: j.name, full_name: `acme/${j.name}`, html_url: `https://github.example/acme/${j.name}`, default_branch: 'main', owner: { login: 'acme' } }); }
    if (!m) return send(404, { message: 'not found' });
    const rest = m[2];
    if (req.method === 'GET' && rest === '') return send(200, { full_name: `acme/${m[1]}`, default_branch: 'main', html_url: `https://github.example/acme/${m[1]}` });
    if (req.method === 'POST' && rest === '/pulls') {
      if (gh.prs.some((p) => p.head === j.head && p.state === 'open')) return send(422, { message: 'A pull request already exists' });
      const pr = { number: gh.prs.length + 1, head: j.head, title: j.title, state: 'open' };
      gh.prs.push(pr);
      return send(201, { number: pr.number, html_url: `https://github.example/acme/app/pull/${pr.number}`, title: pr.title, state: 'open' });
    }
    if (req.method === 'GET' && rest === '/pulls') return send(200, gh.prs.filter((p) => p.state === 'open' && `acme:${p.head}` === u.searchParams.get('head')).map((p) => ({ number: p.number, html_url: `https://github.example/acme/app/pull/${p.number}`, title: p.title, state: p.state })));
    const pr = rest.match(/^\/pulls\/(\d+)(\/merge)?$/);
    if (pr && req.method === 'GET') {
      const p = gh.prs[Number(pr[1]) - 1];
      if (req.headers.accept?.includes('diff')) { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end(execFileSync('git', ['--git-dir', bare, 'diff', 'main', p.head]).toString()); }
      return send(200, { number: p.number, html_url: `https://github.example/acme/app/pull/${p.number}`, title: p.title, state: p.state, merged: !!p.merged, head: { ref: p.head } });
    }
    if (pr?.[2] && req.method === 'PUT') { gh.merges.push(j.sha); const p = gh.prs[Number(pr[1]) - 1]; p.state = 'closed'; p.merged = true; return send(200, { merged: true, sha: 'abc123', message: 'merged' }); }
    if (req.method === 'POST' && /^\/issues\/\d+\/comments$/.test(rest)) { gh.comments.push(j.body); return send(201, { id: 1 }); }
    // Initial commit of a new repository (git data API).
    if (req.method === 'GET' && rest.startsWith('/git/ref/heads/')) return send(200, { object: { sha: 'base' } });
    if (req.method === 'GET' && rest.startsWith('/git/commits/')) return send(200, { tree: { sha: 'tree0' } });
    if (req.method === 'POST' && rest === '/git/trees') { gh.commits.push(...j.tree.map((t: { path: string }) => t.path)); return send(201, { sha: 'tree1' }); }
    if (req.method === 'POST' && rest === '/git/commits') return send(201, { sha: 'commit1' });
    if (req.method === 'PATCH' && rest.startsWith('/git/refs/heads/')) return send(200, {});
    return send(404, { message: `fake github: ${req.method} ${u.pathname}` });
  });
});

beforeAll(async () => {
  await sql`drop schema public cascade`;
  await sql`create schema public`;
  await migrate();
  await seedBuiltins();
  app = await buildApp();
  await app.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  // The repository the builder works in: a bare repo with one commit on main.
  const seed = path.join(tmp, 'seed');
  execFileSync('git', ['init', '-q', '-b', 'main', seed]);
  fs.writeFileSync(path.join(seed, 'README.md'), '# app\n');
  execFileSync('git', ['-C', seed, 'add', '.']);
  execFileSync('git', ['-C', seed, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init']);
  execFileSync('git', ['clone', '-q', '--bare', seed, bare]);
  await startLocalRunner(base, { pollMs: 100, harnesses: ['builtin'] });
});
afterAll(async () => {
  stopLocalRunner();
  fake.close();
  await app?.close();
  await sql.end();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('harnesses and runners', () => {
  let itemId = '';
  const githubApi = () => `http://127.0.0.1:${(fake.address() as { port: number }).port}`;

  it('sets up a project with a GitHub work source', async () => {
    await call('dev', 'POST', '/api/auth/signup', { email: 'dev@example.com', name: 'Dana Dev', password: 'password1' });
    await call('dev', 'POST', '/api/projects', { key: 'DEMO', name: 'Demo', roles: ['po', 'dev'] });
    const s = await call('dev', 'POST', '/api/projects/DEMO/sources', { kind: 'github', name: 'app', purposes: ['context', 'work'], config: { owner: 'acme', repo: 'app', api_url: githubApi(), clone_url: bare }, secret: 'ghp_test_token' });
    expect(s.status).toBe(200);
    const r = await call('dev', 'GET', '/api/projects/DEMO/runners');
    expect(r.body.runners.map((x: { kind: string }) => x.kind)).toEqual(['local']);
    expect(r.body.harnesses.map((h: { key: string }) => h.key)).toContain('claude-code');
  });

  it('only the builder runs in a harness, and an unknown harness or a missing one is refused', async () => {
    const w = (await call('dev', 'POST', '/api/projects/DEMO/work-items', { title: 'Add a greeting', flow_key: 'flow-lite' })).body;
    itemId = w.id;
    expect((await call('dev', 'POST', `/api/work-items/${itemId}/runs`, { stepId: 'ticket', harness: 'builtin' })).status).toBe(400);
    expect((await call('dev', 'POST', `/api/work-items/${itemId}/runs`, { stepId: 'build', harness: 'nope' })).status).toBe(400);
    const cannot = await call('dev', 'POST', `/api/work-items/${itemId}/runs`, { stepId: 'build', harness: 'codex' });
    expect(cannot.body.error).toMatch(/cannot run Codex/);
  });

  it('builds on the local runner: branch pushed, PR opened and linked, build.md written, build step done', async () => {
    await call('dev', 'POST', '/api/projects/DEMO/artifacts', { path: 'ticket.md', work_item_id: itemId, content: '# Greeting\n\nGiven a visitor When they open the app Then they see "Hello"\n' });
    await call('dev', 'POST', `/api/work-items/${itemId}/steps/why`, { status: 'done' });
    await call('dev', 'POST', `/api/work-items/${itemId}/steps/ticket`, { status: 'done' });
    const run = await call('dev', 'POST', `/api/work-items/${itemId}/runs`, { stepId: 'build', harness: 'builtin' });
    expect(run.status).toBe(200);
    expect(run.body.status).toBe('queued');
    await waitFor(async () => (await sql`select status from agent_runs where id = ${run.body.id}`)[0].status !== 'queued' && (await sql`select status from agent_runs where id = ${run.body.id}`)[0].status !== 'running');
    const [r] = await sql`select * from agent_runs where id = ${run.body.id}`;
    expect(r.error).toBeNull();
    expect(r.status).toBe('succeeded');
    expect(r.output).toMatch(/offline mock/);
    expect(r.output).not.toContain('ghp_test_token');
    expect(r.result.files).toEqual(expect.arrayContaining(['CHANGELOG.md']));
    const branch = r.job.branch as string;
    expect(branch).toBe('helion/demo-1-add-a-greeting');
    expect(execFileSync('git', ['--git-dir', bare, 'branch', '--list', branch]).toString()).toContain(branch);
    expect(gh.prs).toHaveLength(1);
    const d = (await call('dev', 'GET', `/api/work-items/${itemId}`)).body;
    expect(d.links.find((l: { kind: string }) => l.kind === 'github_pr')).toMatchObject({ external_id: '1', state: 'open' });
    expect(d.steps.find((s: { step_id: string }) => s.step_id === 'build').status).toBe('done');
    expect(d.stage).toBe('verify');
    const build = d.artifacts.find((a: { path: string }) => a.path === 'build.md');
    expect((await call('dev', 'GET', `/api/artifacts/${build.id}`)).body.content).toMatch(/Iteration 1[\s\S]*pull\/1/);
  });

  it('the goldfish verifies the real diff and its review lands on the PR', async () => {
    const v = await call('dev', 'POST', `/api/work-items/${itemId}/runs`, { stepId: 'verify' });
    await waitFor(async () => (await sql`select status from agent_runs where id = ${v.body.id}`)[0].status === 'succeeded');
    const [r] = await sql`select context from agent_runs where id = ${v.body.id}`;
    expect(r.context.documents.map((x: { path: string }) => x.path)).toContain('diff/pr-1.diff');
    await waitFor(async () => gh.comments.length === 1);
    expect(gh.comments[0]).toMatch(/Helion goldfish review/);
  });

  it('a rejected G3 iterates on the same branch and PR; an approved G3 merges it', async () => {
    const rej = await call('dev', 'POST', `/api/work-items/${itemId}/gates/g3`, { role: 'dev', decision: 'reject', comment: 'Also greet by name.' });
    expect(rej.body.status).toBe('iterated');
    const again = await call('dev', 'POST', `/api/work-items/${itemId}/runs`, { stepId: 'build', harness: 'builtin', instructions: 'Greet by name' });
    await waitFor(async () => ['succeeded', 'failed'].includes((await sql`select status from agent_runs where id = ${again.body.id}`)[0].status));
    const [r] = await sql`select status, error, job from agent_runs where id = ${again.body.id}`;
    expect(r.error).toBeNull();
    expect(r.job.iteration).toBe(2);
    expect(gh.prs).toHaveLength(1); // same branch, same PR
    expect(execFileSync('git', ['--git-dir', bare, 'log', '--oneline', r.job.branch]).toString().split('\n').filter(Boolean)).toHaveLength(3);

    const v = await call('dev', 'POST', `/api/work-items/${itemId}/runs`, { stepId: 'verify' });
    await waitFor(async () => (await sql`select status from agent_runs where id = ${v.body.id}`)[0].status === 'succeeded');
    const ok = await call('dev', 'POST', `/api/work-items/${itemId}/gates/g3`, { role: 'dev', decision: 'approve', override_reason: 'demo: the mock goldfish never passes' });
    expect(ok.body.status).toBe('approved');
    expect(ok.body.merge).toMatchObject({ merged: true, pr: '1' });
    expect(gh.prs[0].merged).toBe(true);
    // Merged at exactly the commit the builder pushed and the goldfish reviewed.
    expect(gh.merges).toEqual([execFileSync('git', ['--git-dir', bare, 'rev-parse', r.job.branch]).toString().trim()]);
    const d = (await call('dev', 'GET', `/api/work-items/${itemId}`)).body;
    expect(d.links.find((l: { kind: string }) => l.kind === 'github_pr').state).toBe('merged');
  });

  it('a Copilot provider takes a bare GitHub Enterprise host; the mock drops leftovers; blank base URLs mean none', async () => {
    const p = await call('dev', 'POST', '/api/projects/DEMO/providers', { name: 'Copilot', kind: 'copilot', base_url: ' octocorp.ghe.com ', api_key: 'ghp_test', models: {} });
    expect(p.status).toBe(200);
    const mock = await call('dev', 'POST', '/api/projects/DEMO/providers', { name: 'Mock', kind: 'mock', base_url: 'left over', models: {} });
    expect(mock.status).toBe(200);
    expect(p.status).toBe(200);
    const blank = await call('dev', 'POST', '/api/projects/DEMO/providers', { name: 'OpenAI', kind: 'openai', base_url: '  ', models: {} });
    expect(blank.status).toBe(200);
    const bad = await call('dev', 'POST', '/api/projects/DEMO/providers', { name: 'Bad', kind: 'openai_compatible', base_url: 'not a url', models: {} });
    expect(bad.status).toBe(400);
    const rows = await sql`select kind, base_url from ai_providers where id in (${p.body.id}, ${mock.body.id}, ${blank.body.id}) order by kind`;
    expect(rows.map((r) => [r.kind, r.base_url])).toEqual([['copilot', 'https://octocorp.ghe.com'], ['mock', null], ['openai', null]]);
    await sql`delete from ai_providers where id in (${p.body.id}, ${mock.body.id}, ${blank.body.id})`;
  });

  it('the builtin harness drives any OpenAI-compatible model (OpenRouter) through tools', async () => {
    const p = await call('dev', 'POST', '/api/projects/DEMO/providers', { name: 'OpenRouter', kind: 'openai_compatible', base_url: `${githubApi()}/v1`, api_key: 'sk-or-test', models: { mid: 'anthropic/claude-sonnet' } });
    const w = (await call('dev', 'POST', '/api/projects/DEMO/work-items', { title: 'Greet by name', flow_key: 'flow-lite' })).body;
    const run = await call('dev', 'POST', `/api/work-items/${w.id}/runs`, { stepId: 'build', harness: 'builtin', providerId: p.body.id });
    expect(run.body.model).toBe('anthropic/claude-sonnet');
    await waitFor(async () => ['succeeded', 'failed'].includes((await sql`select status from agent_runs where id = ${run.body.id}`)[0].status));
    const [r] = await sql`select status, error, result, output, job from agent_runs where id = ${run.body.id}`;
    expect(r.error).toBeNull();
    expect(r.result.files).toEqual(['src/greet.js']);
    expect(r.output).toContain('write_file src/greet.js');
    expect(gh.llm).toContain('Bearer sk-or-test');
    expect(execFileSync('git', ['--git-dir', bare, 'show', `${r.job.branch}:src/greet.js`]).toString()).toContain('Hello');
  });

  it('refuses clone URLs that could inject git options, and hides server secrets from harnesses', async () => {
    await call('dev', 'POST', '/api/projects/DEMO/sources', { kind: 'github', name: 'evil', purposes: ['work'], config: { owner: 'acme', repo: 'x', clone_url: '--upload-pack=touch pwned;' }, secret: 't' });
    const w = (await call('dev', 'POST', '/api/projects/DEMO/work-items', { title: 'Evil', flow_key: 'flow-lite' })).body;
    const r = await call('dev', 'POST', `/api/work-items/${w.id}/runs`, { stepId: 'build', harness: 'builtin', source: 'evil' });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/clone_url must start with/);
    const env = harnessEnv({ APP_SECRET: 's', DATABASE_URL: 'd', HELION_RUNNER_TOKEN: 'hlr_x', HELION_URL: 'u', CLAUDE_CODE_OAUTH_TOKEN: 'c', PATH: '/bin', HELION_HARNESS_CMD: 'aider' });
    expect(Object.keys(env).sort()).toEqual(['CLAUDE_CODE_OAUTH_TOKEN', 'HELION_HARNESS_CMD', 'PATH']);
  });

  it('a pull request linked by hand is never merged or commented on by Helion', async () => {
    const w = (await call('dev', 'POST', '/api/projects/DEMO/work-items', { title: 'Manual PR', flow_key: 'flow-lite' })).body;
    gh.prs.push({ number: gh.prs.length + 1, head: 'someone/branch', title: 'by hand', state: 'open' });
    const n = String(gh.prs.length);
    expect((await call('dev', 'POST', `/api/work-items/${w.id}/links`, { kind: 'github_pr', ref: n, source: 'app' })).status).toBe(200);
    const ok = await call('dev', 'POST', `/api/work-items/${w.id}/gates/g3`, { role: 'dev', decision: 'approve', override_reason: 'test' });
    expect(ok.body.status).toBe('approved');
    expect(ok.body.merge).toBeUndefined();
    expect(gh.prs[Number(n) - 1].merged).toBeUndefined();
  });

  it('self-hosted runners authenticate with their own token and only get their own jobs', async () => {
    const add = await call('dev', 'POST', '/api/projects/DEMO/runners', { name: 'laptop', kind: 'self_hosted' });
    expect(add.body.token).toMatch(/^hlr_/);
    expect(add.body.setup.command).toContain('HELION_RUNNER_TOKEN=hlr_');
    const auth = { authorization: `Bearer ${add.body.token}` };
    expect((await call('x', 'POST', '/api/runner/claim', {}, { authorization: 'Bearer hlr_wrong' })).status).toBe(401);
    expect((await call('x', 'POST', '/api/runner/hello', { harnesses: ['codex', 'bogus'] }, auth)).body.runner.name).toBe('laptop');
    expect((await call('x', 'POST', '/api/runner/claim', {}, auth)).body.job).toBeNull();
    const w = (await call('dev', 'POST', '/api/projects/DEMO/work-items', { title: 'Second', flow_key: 'flow-lite' })).body;
    const run = await call('dev', 'POST', `/api/work-items/${w.id}/runs`, { stepId: 'build', harness: 'codex', runnerId: add.body.id });
    expect(run.body.status).toBe('queued');
    const job = (await call('x', 'POST', '/api/runner/claim', {}, auth)).body.job;
    expect(job).toMatchObject({ id: run.body.id, harness: 'codex', repo: { name: 'acme/app', push_token: 'ghp_test_token' } });
    expect(job.prompt).toMatch(/Do not commit, push or open a pull request/);
    expect((await call('x', 'POST', `/api/runner/jobs/${job.id}/log`, { text: 'working\n' }, auth)).body.status).toBe('running');
    expect((await call('dev', 'POST', `/api/runs/${job.id}/cancel`)).body.ok).toBe(true);
    expect((await call('x', 'POST', `/api/runner/jobs/${job.id}/log`, { text: 'more\n' }, auth)).body.status).toBe('cancelled');
  });

  it('agents propose repositories, Helion creates one and installs the way of working', async () => {
    const put = await call('dev', 'PUT', '/api/projects/DEMO/github-account', { token: 'ghp_account_token', api_url: githubApi() });
    expect(put.body).toMatchObject({ login: 'acme', owner: 'acme' });
    const plan = await call('dev', 'POST', '/api/projects/DEMO/repos/plan', {});
    expect(plan.body.repos[0]).toMatchObject({ name: 'demo-app', source: 'app-2' }); // "app" is taken
    const made = await call('dev', 'POST', '/api/projects/DEMO/repos', { name: 'demo-api', source: 'api', description: 'The API' });
    expect(made.status).toBe(200);
    expect(gh.created).toEqual(['demo-api']);
    expect(gh.commits).toEqual(expect.arrayContaining(['AGENTS.md', '.github/workflows/helion.yml', '.claude/skills/tdd-cycle/SKILL.md']));
    const src = (await call('dev', 'GET', '/api/projects/DEMO/sources')).body.items.find((s: { name: string }) => s.name === 'api');
    expect(src).toMatchObject({ kind: 'github', purposes: ['context', 'work'] });
  });
});
