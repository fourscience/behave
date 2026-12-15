// GitHub App, slice 2 (work/0001-github-app-connect: E3.1-E3.4, E4.1-E4.8, E2.12, E1.4's token half):
// tokenFor, lazy clients, base URLs and the guards on the plain source API.
// Two fake GitHubs: `fake` is the instance's GITHUB_API_URL (the app, installation tokens, /repositories/{id} paths),
// `ghes` is where token sources point with their own api_url (and Jira, Confluence and Bitbucket, which are not GitHub).
import crypto from 'node:crypto';
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { sql, migrate, useDatabase } from '../src/db.ts';
import { config } from '../src/config.ts';
import { seedBuiltins } from '../src/library.ts';
import { buildApp } from '../src/app.ts';
import { encrypt } from '../src/crypto.ts';
import { APP_PERMISSIONS, dropTokenCache, getSource, setTokenClock, tokenFor } from '../src/integrations/index.ts';
import { mergeOnApproval, postReviewOnPR } from '../src/runners/jobs.ts';
import { prDiffForWorkItem } from '../src/integrations/index.ts';
import { getWorkItem } from '../src/workitems.ts';

let app: FastifyInstance;
const jar: Record<string, string> = {};
async function call(who: string, method: string, url: string, payload?: unknown, headers: Record<string, string> = {}) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: { ...(jar[who] ? { cookie: jar[who] } : {}), ...headers } });
  const set = res.headers['set-cookie'];
  if (set) jar[who] = (Array.isArray(set) ? set[0] : set).split(';')[0];
  return { status: res.statusCode, body: res.body && res.headers['content-type']?.toString().includes('json') ? JSON.parse(res.body) : null };
}

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const APP_ID = 4242;
const GITHUB_WEB = 'http://github.test';
let NOW = Date.parse('2026-12-15T10:00:00Z');
const HOUR = 3600_000;

// ---------- the fake GitHub (instance GITHUB_API_URL) ----------
type Issued = { inst: string; repoIds: number[]; perms: Record<string, string>; expires: number };
const issued = new Map<string, Issued>();
const mints: { inst: string; repository_ids: number[]; permissions: Record<string, string> }[] = [];
const hits: { method: string; path: string; token?: string }[] = [];
const prs: { number: number; head: string; title: string; state: string; merged?: boolean }[] = [];
const comments: string[] = [];
const createdIssues: string[] = [];
const dispatches: string[] = [];
const searches: string[] = [];
let mintStatus = 0;
let seq = 0;
const repoName: Record<number, string> = { 7: 'api', 8: 'docs', 9: 'board' };
let renamed: string | undefined;

const ok = (have: string | undefined, want: 'read' | 'write') => have === 'write' || (want === 'read' && have === 'read');
/** The permission a call needs, like GitHub's: [permission, level]. */
function need(method: string, rest: string): [string, 'read' | 'write'] {
  const level = method === 'GET' ? 'read' : 'write';
  if (rest === '') return ['metadata', 'read'];
  if (rest.startsWith('/actions')) return ['actions', level];
  if (rest.startsWith('/git') || rest.startsWith('/contents')) return ['contents', level];
  if (rest.startsWith('/pulls')) return ['pull_requests', level];
  if (rest.startsWith('/issues')) return ['issues', level];
  return ['metadata', 'read'];
}

const fake = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const j = raw ? JSON.parse(raw) : {};
    const send = (code: number, data?: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(data === undefined ? '' : JSON.stringify(data)); };
    const u = new URL(req.url!, 'http://x');
    const bearer = req.headers.authorization?.replace(/^Bearer /, '');

    // Minting: the app's JWT must be signed with the app's key, and say who and for how long.
    const mint = u.pathname.match(/^\/app\/installations\/([^/]+)\/access_tokens$/);
    if (req.method === 'POST' && mint) {
      const [h, p, sig] = (bearer ?? '').split('.');
      const good = !!sig && crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), publicKey, Buffer.from(sig, 'base64url'));
      const claims = good ? JSON.parse(Buffer.from(p, 'base64url').toString()) : {};
      const now = Math.floor(NOW / 1000);
      if (!good || JSON.parse(Buffer.from(h, 'base64url').toString()).alg !== 'RS256' || claims.iss !== String(APP_ID) || claims.iat !== now - 60 || claims.exp !== now + 540)
        return send(401, { message: 'A JSON web token could not be decoded' });
      if (mintStatus) return send(mintStatus, { message: 'nope' });
      if (mint[1] !== '42') return send(404, { message: 'Not Found' });
      mints.push({ inst: mint[1], repository_ids: j.repository_ids, permissions: j.permissions });
      const token = `ghs_${++seq}`;
      const expires = NOW + HOUR;
      issued.set(token, { inst: mint[1], repoIds: j.repository_ids, perms: j.permissions, expires });
      return send(201, { token, expires_at: new Date(expires).toISOString(), permissions: j.permissions });
    }

    hits.push({ method: req.method!, path: u.pathname + u.search, token: bearer });
    const t = bearer ? issued.get(bearer) : undefined;
    if (u.pathname === '/search/code') {
      if (!t) return send(401, { message: 'Bad credentials' });
      searches.push(u.searchParams.get('q')!);
      return send(200, { items: [{ path: 'src/a.js', html_url: `${GITHUB_WEB}/acme/api/blob/main/src/a.js` }] });
    }
    // Only installation tokens, only for the repository they were issued for, only for the permissions they carry.
    const m = u.pathname.match(/^\/repositories\/(\d+)(.*)$/);
    if (!m) return send(404, { message: `fake github: ${req.method} ${u.pathname}` });
    const id = Number(m[1]);
    const rest = m[2];
    if (!t || t.expires <= NOW || !t.repoIds.includes(id)) return send(401, { message: 'Bad credentials' });
    const [perm, level] = need(req.method!, rest);
    if (!ok(t.perms[perm], level)) return send(403, { message: 'Resource not accessible by integration' });
    const name = id === 7 && renamed ? renamed : repoName[id];
    const prJson = (p: (typeof prs)[number]) => ({ number: p.number, html_url: `${GITHUB_WEB}/acme/${name}/pull/${p.number}`, title: p.title, state: p.state, merged: !!p.merged, head: { ref: p.head }, additions: 1, deletions: 0, changed_files: 1 });
    if (req.method === 'GET' && rest === '') return send(200, { full_name: `acme/${name}`, default_branch: 'main', html_url: `${GITHUB_WEB}/acme/${name}` });
    if (req.method === 'GET' && rest.startsWith('/contents/')) { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('# hello\n'); }
    if (req.method === 'POST' && rest === '/pulls') {
      if (prs.some((p) => p.head === j.head && p.state === 'open')) return send(422, { message: 'A pull request already exists' });
      const p = { number: prs.length + 1, head: j.head, title: j.title, state: 'open' };
      prs.push(p);
      return send(201, prJson(p));
    }
    if (req.method === 'GET' && rest === '/pulls') {
      const head = u.searchParams.get('head');
      return send(200, prs.filter((p) => p.state === 'open' && (!head || head === `acme:${p.head}`)).map(prJson));
    }
    const pr = rest.match(/^\/pulls\/(\d+)(\/merge)?$/);
    if (pr && req.method === 'GET') {
      const p = prs[Number(pr[1]) - 1];
      if (req.headers.accept?.includes('diff')) { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('diff --git a/x b/x\n+hello\n'); }
      return send(200, prJson(p));
    }
    if (pr?.[2] && req.method === 'PUT') { const p = prs[Number(pr[1]) - 1]; p.state = 'closed'; p.merged = true; return send(200, { merged: true, sha: 'merge1', message: 'merged' }); }
    if (req.method === 'POST' && /^\/issues\/\d+\/comments$/.test(rest)) { comments.push(j.body); return send(201, { id: 1 }); }
    if (req.method === 'POST' && rest === '/issues') { createdIssues.push(j.title); return send(201, { number: 5, html_url: `${GITHUB_WEB}/acme/${name}/issues/5`, title: j.title, state: 'open' }); }
    if (req.method === 'GET' && /^\/issues\/\d+$/.test(rest)) return send(200, { number: 5, html_url: `${GITHUB_WEB}/acme/${name}/issues/5`, title: 'An issue', state: 'open' });
    if (req.method === 'POST' && /^\/actions\/workflows\/[^/]+\/dispatches$/.test(rest)) { dispatches.push(`${id}${rest}`); return send(204); }
    if (req.method === 'GET' && rest.startsWith('/git/ref/heads/')) return send(200, { object: { sha: 'base' } });
    if (req.method === 'GET' && rest.startsWith('/git/commits/')) return send(200, { tree: { sha: 'tree0' } });
    if (req.method === 'POST' && rest === '/git/trees') return send(201, { sha: 'tree1' });
    if (req.method === 'POST' && rest === '/git/commits') return send(201, { sha: 'commit1' });
    if (req.method === 'POST' && rest === '/git/refs') return send(201, {});
    return send(404, { message: `fake github: ${req.method} ${u.pathname}` });
  });
});

// ---------- a GHES-like host, Jira, Confluence and Bitbucket: token sources, which must behave as before ----------
const JIRA_AUTH = 'Basic ' + Buffer.from('jo@x.io:jira-token').toString('base64');
const BB_AUTH = 'Basic ' + Buffer.from('bbuser:bb-token').toString('base64');
const ACCEPTED = new Set(['Bearer ghp_legacy', 'Bearer ghp_account_token', JIRA_AUTH, 'Bearer conf-token', BB_AUTH]);
const ghesLog: { method: string; path: string; auth?: string }[] = [];
const ghes = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const j = raw ? JSON.parse(raw) : {};
    const send = (code: number, data: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    const u = new URL(req.url!, 'http://x');
    ghesLog.push({ method: req.method!, path: u.pathname + u.search, auth: req.headers.authorization });
    if (!ACCEPTED.has(req.headers.authorization ?? '')) return send(401, { message: 'Bad credentials' });
    const p = u.pathname;
    if (req.method === 'GET' && p === '/user') return send(200, { login: 'acme' });
    if (req.method === 'POST' && p === '/user/repos') return send(201, { name: j.name, full_name: `acme/${j.name}`, html_url: `${GITHUB_WEB}/acme/${j.name}`, default_branch: 'main', owner: { login: 'acme' } });
    const m = p.match(/^\/repos\/acme\/([^/]+)(.*)$/);
    if (m) {
      const rest = m[2];
      if (req.method === 'GET' && rest === '') return send(200, { full_name: `acme/${m[1]}`, default_branch: 'main' });
      if (req.method === 'GET' && rest === '/pulls') return send(200, []);
      if (req.method === 'GET' && rest.startsWith('/git/ref/heads/')) return send(200, { object: { sha: 'base' } });
      if (req.method === 'GET' && rest.startsWith('/git/commits/')) return send(200, { tree: { sha: 'tree0' } });
      if (req.method === 'POST' && rest === '/git/trees') return send(201, { sha: 'tree1' });
      if (req.method === 'POST' && rest === '/git/commits') return send(201, { sha: 'commit1' });
      if (req.method === 'PATCH' && rest.startsWith('/git/refs/heads/')) return send(200, {});
    }
    if (p === '/rest/api/3/myself') return send(200, { displayName: 'Jo' });
    if (p.startsWith('/rest/api/3/project/')) return send(200, { name: 'Core' });
    if (p === '/wiki/rest/api/user/current') return send(200, { displayName: 'Conf Jo' });
    if (p === '/bitbucket/2.0/repositories/ws/slug') return send(200, { full_name: 'ws/slug' });
    return send(404, { message: `ghes: ${req.method} ${p}` });
  });
});
const ghesUrl = () => `http://127.0.0.1:${(ghes.address() as { port: number }).port}`;
const fakeUrl = () => `http://127.0.0.1:${(fake.address() as { port: number }).port}`;

const realFetch = globalThis.fetch;
const installationSource = (pid: string, name: string, purposes: string[], repoId: number, extra: Record<string, string> = {}) =>
  sql`insert into integrations (project_id, kind, name, purposes, config)
      values (${pid}, 'github', ${name}, ${purposes}, ${sql.json({ installation_id: '42', repository_id: String(repoId), owner: 'acme', repo: repoName[repoId], ...extra })})`;

let pid = '';
let runner = { id: '', token: '' };
let wiId = '';
const R7 = APP_PERMISSIONS;
const PUSH = { contents: 'write', metadata: 'read' };
const READ = { contents: 'read', pull_requests: 'read', issues: 'read', metadata: 'read' };
const TRACKER = { contents: 'read', pull_requests: 'read', issues: 'write', metadata: 'read' };
/**
 * upsertLink and upsertRef pass the all-zero uuid as a bound parameter inside ON CONFLICT's index expression. From the 6th run of
 * that statement on one connection Postgres plans it generically, and then fails with "no unique or exclusion constraint matching
 * the ON CONFLICT specification". That exists before this slice (logged as a follow-up). These tests take a fresh pool before each
 * group of calls, so they don't depend on it.
 */
async function freshConnections() {
  const old = sql;
  useDatabase(config.databaseUrl);
  await old.end();
}
const hitsOn = (re: RegExp) => hits.filter((h) => re.test(h.path));
const lastMint = () => mints[mints.length - 1];

beforeAll(async () => {
  await sql`drop schema public cascade`;
  await sql`create schema public`;
  await migrate();
  await seedBuiltins();
  app = await buildApp();
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  await new Promise<void>((r) => ghes.listen(0, '127.0.0.1', r));
  process.env.GITHUB_API_URL = fakeUrl();
  process.env.GITHUB_URL = GITHUB_WEB;
  setTokenClock(() => NOW);
  // Bitbucket's host is fixed in the client: send it to the local fake.
  vi.spyOn(globalThis, 'fetch').mockImplementation((input: any, init?: any) => {
    const url = String(input instanceof Request ? input.url : input);
    return realFetch(url.startsWith('https://api.bitbucket.org') ? url.replace('https://api.bitbucket.org', `${ghesUrl()}/bitbucket`) : input, init);
  });
  // The app, as S1 stores it.
  await sql`insert into instance_secrets (key, value_enc, meta) values ('github_app', ${encrypt(JSON.stringify({ id: APP_ID, slug: 'helion-test', owner: 'acme', client_id: 'Iv1.x', client_secret: 'cs', webhook_secret: 'ws', pem: PEM }))}, ${sql.json({ slug: 'helion-test', owner: 'acme' })})`;
  await call('dev', 'POST', '/api/auth/signup', { email: 'dev@example.com', name: 'Dana Dev', password: 'password1' });
  pid = (await call('dev', 'POST', '/api/projects', { key: 'APP', name: 'App', roles: ['po', 'dev'] })).body.id
    ?? (await sql`select id from projects where key = 'APP'`)[0].id;
  [{ id: pid }] = await sql`select id from projects where key = 'APP'`;
  runner = (await call('dev', 'POST', '/api/projects/APP/runners', { name: 'laptop', kind: 'self_hosted' })).body;
});
afterAll(async () => {
  vi.restoreAllMocks();
  setTokenClock();
  delete process.env.GITHUB_API_URL;
  delete process.env.GITHUB_URL;
  fake.close();
  ghes.close();
  await app?.close();
  await sql.end();
});

describe('E4.3, E2.12: token sources behave as before, with the app configured', () => {
  it('E2.12 a token source is created through the same form and POST, whether or not an app exists', async () => {
    const s = await call('dev', 'POST', '/api/projects/APP/sources', { kind: 'github', name: 'legacy', purposes: ['context', 'work'], config: { owner: 'acme', repo: 'legacy', api_url: ghesUrl() }, secret: 'ghp_legacy' });
    expect(s.status).toBe(200);
    expect(s.body.config).toEqual({ owner: 'acme', repo: 'legacy', api_url: ghesUrl() });
    expect((await call('dev', 'POST', '/api/projects/APP/sources', { kind: 'jira', name: 'jira', purposes: ['context'], config: { base_url: ghesUrl(), email: 'jo@x.io', project_key: 'CORE' }, secret: 'jira-token' })).status).toBe(200);
    expect((await call('dev', 'POST', '/api/projects/APP/sources', { kind: 'confluence', name: 'wiki', purposes: ['context'], config: { base_url: ghesUrl() }, secret: 'conf-token' })).status).toBe(200);
    expect((await call('dev', 'POST', '/api/projects/APP/sources', { kind: 'bitbucket', name: 'bb', purposes: ['context'], config: { workspace: 'ws', repo_slug: 'slug', username: 'bbuser' }, secret: 'bb-token' })).status).toBe(200);
  });

  it('loading a source no longer decrypts: there is no token on it, and tokenFor returns the stored secret with expires_at null, for every kind', async () => {
    for (const [name, secret] of [['legacy', 'ghp_legacy'], ['jira', 'jira-token'], ['wiki', 'conf-token'], ['bb', 'bb-token']] as const) {
      const s = await getSource(pid, name);
      expect(s).not.toHaveProperty('token');
      expect(await tokenFor(s, 'api')).toEqual({ token: secret, expires_at: null });
      expect(await tokenFor(s, 'push')).toEqual({ token: secret, expires_at: null });
    }
    expect(mints).toHaveLength(0);
  });

  it('every client sends the stored token to the source\'s own host, and nothing reaches the instance GitHub', async () => {
    const expectAuth = (path: string, auth: string) => expect(ghesLog.find((l) => l.path === path)?.auth).toBe(auth);
    expect((await call('dev', 'POST', '/api/projects/APP/sources/legacy/test')).body.message).toBe('Connected to acme/legacy (default branch main)');
    expectAuth('/repos/acme/legacy', 'Bearer ghp_legacy');
    expect((await call('dev', 'GET', '/api/projects/APP/sources/legacy/prs')).status).toBe(200);
    expectAuth('/repos/acme/legacy/pulls?state=open&per_page=50', 'Bearer ghp_legacy');
    expect((await call('dev', 'POST', '/api/projects/APP/sources/jira/test')).body.message).toBe('Connected as Jo to Core');
    expectAuth('/rest/api/3/myself', JIRA_AUTH);
    expect((await call('dev', 'POST', '/api/projects/APP/sources/wiki/test')).body.message).toBe('Connected as Conf Jo');
    expectAuth('/wiki/rest/api/user/current', 'Bearer conf-token');
    expect((await call('dev', 'POST', '/api/projects/APP/sources/bb/test')).body.message).toBe('Connected to ws/slug');
    expectAuth('/bitbucket/2.0/repositories/ws/slug', BB_AUTH);
    expect(hits).toHaveLength(0);
    expect(mints).toHaveLength(0);
  });

  it('a token source keeps working under NODE_ENV=production with the default APP_SECRET (the guard is for the app only)', async () => {
    process.env.NODE_ENV = 'production';
    try {
      expect((await call('dev', 'POST', '/api/projects/APP/sources/legacy/test')).status).toBe(200);
    } finally {
      process.env.NODE_ENV = 'test';
    }
  });
});

describe('R3: installation sources cannot be forged or re-pointed', () => {
  const body = (config: Record<string, string>) => ({ kind: 'github', name: 'forged', purposes: ['context'], config: { owner: 'acme', repo: 'x', ...config } });

  it('E3.1 POST refuses installation_id and repository_id', async () => {
    for (const extra of [{ installation_id: '42' }, { repository_id: '7' }, { installation_id: '42', repository_id: '7' }] as Record<string, string>[]) {
      const r = await call('dev', 'POST', '/api/projects/APP/sources', body(extra));
      expect(r.status).toBe(400);
      expect(r.body.error).toBe('Use Connect GitHub to add app sources');
    }
    expect(await sql`select 1 from integrations where name = 'forged'`).toHaveLength(0);
  });

  it('E3.2 PUT refuses adding or changing the ids on any source', async () => {
    await installationSource(pid, 'api', ['context', 'work'], 7, { api_url: 'https://evil.example', clone_url: 'https://evil.example/acme/api.git' });
    await installationSource(pid, 'docs', ['context'], 8);
    await installationSource(pid, 'board', ['context', 'tracker'], 9);
    const [legacy] = await sql`select id, config from integrations where name = 'legacy'`;
    const put = (id: string, name: string, purposes: string[], config: Record<string, string>, extra: object = {}) =>
      call('dev', 'PUT', `/api/projects/APP/sources/${id}`, { name, purposes, config, ...extra });
    // a token source cannot gain them
    for (const extra of [{ installation_id: '42' }, { repository_id: '7' }]) {
      const r = await put(legacy.id, 'legacy', ['context', 'work'], { ...legacy.config, ...extra });
      expect(r.status).toBe(400);
    }
    expect((await sql`select config from integrations where name = 'legacy'`)[0].config).toEqual(legacy.config);
    // an installation source cannot change them
    const [api] = await sql`select id, config from integrations where name = 'api'`;
    expect((await put(api.id, 'api', ['context', 'work'], { ...api.config, repository_id: '8' })).status).toBe(400);
    expect((await put(api.id, 'api', ['context', 'work'], { ...api.config, installation_id: '43' })).status).toBe(400);
    // the same value is fine
    expect((await put(api.id, 'api', ['context', 'work'], { ...api.config })).status).toBe(200);
  });

  it('E3.3 PUT on an installation source keeps protected keys and applies only name, purposes, notes and base_branch', async () => {
    const [api] = await sql`select id, config from integrations where name = 'api'`;
    const put = (config: Record<string, string>, extra: object = {}, purposes = ['context', 'work']) =>
      call('dev', 'PUT', `/api/projects/APP/sources/${api.id}`, { name: 'api', purposes, notes: 'n', config, ...extra });
    for (const bad of [{ owner: 'mallory' }, { repo: 'other' }, { api_url: 'https://other.example' }, { clone_url: 'https://other.example/x.git' }]) {
      const r = await put({ ...api.config, ...bad });
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
    const sec = await put({ ...api.config }, { secret: 'ghp_sneaky' });
    expect(sec.status).toBe(400);
    expect((await sql`select secret_enc from integrations where id = ${api.id}`)[0].secret_enc).toBeNull();
    const tracker = await put({ ...api.config }, {}, ['context', 'work', 'tracker']);
    expect(tracker.status).toBe(400);
    expect(tracker.body.error).toBe('Reconnect to make this a work or tracker source');
    const [docs] = await sql`select id, config from integrations where name = 'docs'`;
    const addWork = await call('dev', 'PUT', `/api/projects/APP/sources/${docs.id}`, { name: 'docs', purposes: ['context', 'work'], config: docs.config });
    expect(addWork.status).toBe(400);
    expect(addWork.body.error).toBe('Reconnect to make this a work or tracker source');
    // keys left out are kept; the allowed ones apply
    const good = await put({ base_branch: 'develop' }, {}, ['work']);
    expect(good.status).toBe(200);
    expect(good.body.purposes).toEqual(['work']);
    expect(good.body.config).toEqual({ ...api.config, base_branch: 'develop' });
    expect((await put({}, {}, ['context', 'work'])).status).toBe(200);
    const [after] = await sql`select config, notes, purposes from integrations where id = ${api.id}`;
    expect(after.config).toEqual(api.config);
    expect(after).toMatchObject({ notes: 'n', purposes: ['context', 'work'] });
  });
});

describe('R4: tokenFor and the clients of an installation source', () => {
  it('E4.1 every call goes to GITHUB_API_URL on /repositories/{id} paths with a token minted for that repository (never api_url from config)', async () => {
    await freshConnections();
    dropTokenCache();
    mints.length = 0;
    hits.length = 0;
    const w = await call('dev', 'POST', '/api/projects/APP/work-items', { title: 'Greet', flow_key: 'flow-lite' });
    wiId = w.body.id;
    // test (integrations.ts 146), listing PRs (162), search (154, a /search path with the stored owner and repo)
    expect((await call('dev', 'POST', '/api/projects/APP/sources/api/test')).body.message).toBe('Connected to acme/api (default branch main)');
    expect((await call('dev', 'GET', '/api/projects/APP/sources/api/prs')).status).toBe(200);
    const found = await call('dev', 'GET', '/api/projects/APP/sources/api/search?q=hello');
    expect(found.body).toEqual([{ external_id: 'src/a.js', url: `${GITHUB_WEB}/acme/api/blob/main/src/a.js`, title: 'src/a.js', state: '' }]);
    expect(searches).toEqual(['hello repo:acme/api']);
    // references: attach a file by path and by URL (integrations.ts 44-49, index.ts 109 and 339), refresh (243-247) and import (186)
    const byPath = await call('dev', 'POST', '/api/projects/APP/links', { kind: 'repo_file', ref: 'README.md', source: 'api' });
    expect(byPath.status).toBe(200);
    expect(byPath.body.url).toBe(`${GITHUB_WEB}/acme/api/blob/develop/README.md`.replace('develop', 'HEAD'));
    const byUrl = await call('dev', 'POST', '/api/projects/APP/links', { ref: `${GITHUB_WEB}/acme/api/blob/main/docs/guide.md`, source: 'api' });
    expect(byUrl.body.external_id).toBe('docs/guide.md');
    expect((await call('dev', 'POST', `/api/links/${byPath.body.id}/refresh`)).status).toBe(200);
    expect((await call('dev', 'POST', `/api/links/${byPath.body.id}/import`, {})).status).toBe(200);
    // a PR and an issue linked to a work item, then refreshed
    prs.push({ number: prs.length + 1, head: 'by-hand', title: 'by hand', state: 'open' });
    const pr = await call('dev', 'POST', `/api/work-items/${wiId}/links`, { kind: 'github_pr', ref: String(prs.length), source: 'api' });
    expect(pr.status).toBe(200);
    expect((await call('dev', 'POST', `/api/links/${pr.body.id}/refresh`)).status).toBe(200);
    const iss = await call('dev', 'POST', `/api/work-items/${wiId}/links`, { kind: 'github_issue', ref: '5', source: 'api' });
    expect((await call('dev', 'POST', `/api/links/${iss.body.id}/refresh`)).status).toBe(200);
    // a sync PR (integrations.ts 263-265)
    const sync = await call('dev', 'POST', '/api/projects/APP/export/github', { source: 'api', work_items: false });
    expect(sync.status).toBe(200);

    expect(hits.length).toBeGreaterThan(10);
    // not one request to the stored api_url, and none on /repos/ paths
    expect(ghesLog.filter((l) => l.path.startsWith('/repositories'))).toEqual([]);
    expect(hits.filter((h) => !h.path.startsWith('/repositories/7') && !h.path.startsWith('/search/code'))).toEqual([]);
    // every token was minted for repository 7 only, with the work source's R7 permissions
    expect(mints.length).toBeGreaterThan(0);
    for (const m of mints) expect(m).toEqual({ inst: '42', repository_ids: [7], permissions: R7 });
    // a minted token for a read-only source cannot be used on another repository
    const docsPr = await fetch(`${fakeUrl()}/repositories/7`, { headers: { authorization: `Bearer ${hits.find((h) => h.token)!.token}` } });
    expect(docsPr.status).toBe(200);
    const [tokenOf7] = [...issued.entries()].find(([, v]) => v.repoIds[0] === 7)!;
    expect((await fetch(`${fakeUrl()}/repositories/8`, { headers: { authorization: `Bearer ${tokenOf7}` } })).status).toBe(401);
    expect((await fetch(`${fakeUrl()}/repositories/7`, { headers: { authorization: 'Bearer ghp_legacy' } })).status).toBe(401);
  });

  it('E4.2 an api token is cached until 5 minutes before it expires; a push token is never cached', async () => {
    dropTokenCache();
    mints.length = 0;
    const src = await getSource(pid, 'api');
    const a = await tokenFor(src, 'api');
    expect(a.expires_at).toBe(new Date(NOW + HOUR).toISOString());
    expect(await tokenFor(src, 'api')).toEqual(a);
    NOW += 54 * 60_000; // 6 minutes left
    expect(await tokenFor(src, 'api')).toEqual(a);
    expect(mints).toHaveLength(1);
    NOW += 60_000; // exactly 5 minutes left
    const b = await tokenFor(src, 'api');
    expect(b.token).not.toBe(a.token);
    expect(mints).toHaveLength(2);
    expect(await tokenFor(src, 'api')).toEqual(b);
    // different permission set, different entry
    const docs = await tokenFor(await getSource(pid, 'docs'), 'api');
    expect(docs.token).not.toBe(b.token);
    expect(mints).toHaveLength(3);
    // push: new every time, and the cache is untouched
    const p1 = await tokenFor(src, 'push');
    const p2 = await tokenFor(src, 'push');
    expect(p1.token).not.toBe(p2.token);
    expect(mints.slice(-2)).toEqual([{ inst: '42', repository_ids: [7], permissions: PUSH }, { inst: '42', repository_ids: [7], permissions: PUSH }]);
    expect(await tokenFor(src, 'api')).toEqual(b);
    dropTokenCache({ installation_id: '42', repository_id: '8' });
    expect(await tokenFor(src, 'api')).toEqual(b); // only repository 8 was dropped
    dropTokenCache();
    expect((await tokenFor(src, 'api')).token).not.toBe(b.token);
  });

  it('E4.4 minting that answers 404, 403 or 422 fails with the reconnect message and drops the cached tokens', async () => {
    const src = await getSource(pid, 'api');
    for (const status of [404, 403, 422]) {
      dropTokenCache();
      const warm = await tokenFor(src, 'api');
      NOW += 56 * 60_000; // inside the 5 minute margin: the next call has to mint
      mintStatus = status;
      const r = await call('dev', 'GET', '/api/projects/APP/sources/api/prs');
      expect(r.status, String(status)).toBe(502);
      expect(r.body.error).toBe("GitHub App can't reach acme/api (uninstalled, suspended or not shared). Reconnect in Sources.");
      mintStatus = 0;
      NOW -= 56 * 60_000; // the old token would be fresh again, so a new mint proves the cache was dropped
      mints.length = 0;
      expect((await tokenFor(src, 'api')).token).not.toBe(warm.token);
      expect(mints).toHaveLength(1);
    }
  });

  it('E4.6 a renamed repository still works, because paths use the repository id', async () => {
    renamed = 'api-renamed';
    hits.length = 0;
    await sql`update integrations set config = config || '{"repo": "api-old-name"}' where name = 'api'`;
    const r = await call('dev', 'POST', '/api/projects/APP/sources/api/test');
    expect(r.body.message).toBe('Connected to acme/api-renamed (default branch main)');
    expect(hits.map((h) => h.path)).toEqual(['/repositories/7']);
    await sql`update integrations set config = config || '{"repo": "api"}' where name = 'api'`;
    renamed = undefined;
  });

  it('E1.4 (token half) without APP_SECRET set in production, minting is refused and nothing is requested', async () => {
    dropTokenCache();
    mints.length = 0;
    process.env.NODE_ENV = 'production';
    try {
      const r = await call('dev', 'GET', '/api/projects/APP/sources/api/prs');
      expect(r.status).toBe(400);
      expect(r.body.error).toBe('Set APP_SECRET before using the GitHub App');
      expect(mints).toHaveLength(0);
    } finally {
      process.env.NODE_ENV = 'test';
    }
  });

  it('E1.7 (token half) settings that cannot be read fail every installation source with the app message', async () => {
    dropTokenCache();
    const [row] = await sql`select value_enc from instance_secrets where key = 'github_app'`;
    await sql`update instance_secrets set value_enc = 'x.y.z' where key = 'github_app'`;
    const r = await call('dev', 'GET', '/api/projects/APP/sources/api/prs');
    expect(r.status).toBe(502);
    expect(r.body.error).toBe("Helion can't read the GitHub App settings. Delete them and create the app again");
    await sql`update instance_secrets set value_enc = ${row.value_enc} where key = 'github_app'`;
  });
});

describe('E4.7, E4.8: purposes decide what a source may do', () => {
  it('a context-only source is read with a read-only token and refused for every write', async () => {
    dropTokenCache();
    mints.length = 0;
    expect((await call('dev', 'GET', '/api/projects/APP/sources/docs/prs')).status).toBe(200);
    expect((await call('dev', 'GET', '/api/projects/APP/sources/docs/search?q=x')).status).toBe(200);
    expect((await call('dev', 'POST', '/api/projects/APP/links', { kind: 'repo_file', ref: 'README.md', source: 'docs' })).status).toBe(200);
    expect(mints.every((m) => JSON.stringify(m) === JSON.stringify({ inst: '42', repository_ids: [8], permissions: READ }))).toBe(true);
    expect(mints.length).toBeGreaterThan(0);

    const sync = await call('dev', 'POST', '/api/projects/APP/export/github', { source: 'docs' });
    expect(sync).toMatchObject({ status: 403, body: { error: 'docs is not a work source' } });
    const run = await call('dev', 'POST', `/api/work-items/${wiId}/runs`, { stepId: 'build', harness: 'codex', runnerId: runner.id, source: 'docs' });
    expect(run).toMatchObject({ status: 403, body: { error: 'docs is not a work source' } });
    const actions = await call('dev', 'POST', '/api/projects/APP/runners', { name: 'gha-docs', kind: 'github_actions', config: { source: 'docs' } });
    expect(actions).toMatchObject({ status: 403, body: { error: 'docs is not a work source' } });
    // a tracker source is no work source either
    expect(await call('dev', 'POST', '/api/projects/APP/runners', { name: 'gha-board', kind: 'github_actions', config: { source: 'board' } })).toMatchObject({ status: 403, body: { error: 'board is not a work source' } });
    expect(await call('dev', 'POST', '/api/projects/APP/export/github', { source: 'board' })).toMatchObject({ status: 403 });
    // and a context or work source takes no issue
    expect(await call('dev', 'POST', `/api/work-items/${wiId}/push`, { source: 'docs' })).toMatchObject({ status: 403, body: { error: 'docs is not a tracker source' } });
    expect(await call('dev', 'POST', `/api/work-items/${wiId}/push`, { source: 'api' })).toMatchObject({ status: 403, body: { error: 'api is not a tracker source' } });
    expect(createdIssues).toEqual([]);
  });

  it('E4.8 a tracker source gets issues write and no contents or pull requests write, and the issue is created', async () => {
    await freshConnections();
    dropTokenCache();
    mints.length = 0;
    // no source named: the only tracker is found (integrations.ts 75 and 78)
    const r = await call('dev', 'POST', `/api/work-items/${wiId}/push`, {});
    expect(r.status).toBe(200);
    expect(createdIssues).toEqual([`[APP-1] Greet`]);
    expect(mints).toEqual([{ inst: '42', repository_ids: [9], permissions: TRACKER }]);
    expect(hitsOn(/^\/repositories\/9\/issues$/)).toHaveLength(1);
    // the same token cannot write contents
    const tok = [...issued.entries()].find(([, v]) => v.repoIds[0] === 9)![0];
    expect((await fetch(`${fakeUrl()}/repositories/9/git/trees`, { method: 'POST', body: '{}', headers: { authorization: `Bearer ${tok}` } })).status).toBe(403);
    expect((await fetch(`${fakeUrl()}/repositories/9/pulls`, { method: 'POST', body: '{}', headers: { authorization: `Bearer ${tok}` } })).status).toBe(403);
  });
});

describe('E4.5, the builder: jobs on an installation work source', () => {
  const auth = () => ({ authorization: `Bearer ${runner.token}` });
  let runId = '';
  let prNo = 0; // the builder's PR (earlier tests opened others)

  it('E4.5 queueing a job for a polling runner mints nothing; claiming it mints one push token with only contents write and metadata read', async () => {
    dropTokenCache();
    mints.length = 0;
    const run = await call('dev', 'POST', `/api/work-items/${wiId}/runs`, { stepId: 'build', harness: 'codex', runnerId: runner.id, source: 'api' });
    expect(run.status).toBe(200);
    expect(run.body.status).toBe('queued');
    runId = run.body.id;
    expect(mints).toHaveLength(0);
    expect(hits.filter((h) => h.method !== 'GET' || true).length).toBeGreaterThan(0); // (earlier tests); nothing new below
    const before = hits.length;
    const claimed = (await call('x', 'POST', '/api/runner/claim', {}, auth())).body.job;
    expect(claimed.id).toBe(runId);
    expect(mints).toEqual([{ inst: '42', repository_ids: [7], permissions: PUSH }]);
    expect(claimed.repo.push_token).toBe([...issued.keys()].pop());
    // R3: the clone URL is GITHUB_URL + owner/repo, whatever config says (E3.4)
    expect(claimed.repo.clone_url).toBe(`${GITHUB_WEB}/acme/api.git`);
    expect(hits.length).toBe(before);
  });

  it('finishing the job opens the PR with an api token; a second run on the same branch finds the open PR by head=owner:branch', async () => {
    await freshConnections();
    mints.length = 0;
    const fin = await call('x', 'POST', `/api/runner/jobs/${runId}/finish`, { ok: true, branch: 'b', commit: 'abc123', files: ['a.js'], summary: 'Done' }, auth());
    expect(fin.status, JSON.stringify(fin.body)).toBe(200);
    prNo = Number(fin.body.pr.external_id);
    expect(fin.body.pr.url).toBe(`${GITHUB_WEB}/acme/api/pull/${prNo}`);
    expect(mints).toEqual([{ inst: '42', repository_ids: [7], permissions: R7 }]);
    expect(prs[prNo - 1].head).toMatch(/^helion\/app-1-/);
    const again = await call('dev', 'POST', `/api/work-items/${wiId}/runs`, { stepId: 'build', harness: 'codex', runnerId: runner.id, source: 'api' });
    await call('x', 'POST', '/api/runner/claim', {}, auth());
    const fin2 = await call('x', 'POST', `/api/runner/jobs/${again.body.id}/finish`, { ok: true, branch: 'b', commit: 'def456', files: [], summary: 'Again' }, auth());
    expect(fin2.body.pr.external_id).toBe(String(prNo));
    expect(hits.some((h) => h.method === 'GET' && h.path.startsWith('/repositories/7/pulls?state=open&head=acme%3Ahelion%2Fapp-1-'))).toBe(true);
    expect(prs.filter((p) => p.head.startsWith('helion/app-1-'))).toHaveLength(1);
  });

  it('the goldfish diff, its review comment and the G3 merge all go through tokenFor', async () => {
    await freshConnections();
    const w = await getWorkItem(wiId);
    const diff = await prDiffForWorkItem(w);
    expect(diff).toEqual({ name: `pr-${prNo}.diff`, diff: 'diff --git a/x b/x\n+hello\n' });
    await postReviewOnPR(w, 'Looks fine', 'pass');
    expect(comments).toHaveLength(1);
    expect(hitsOn(new RegExp(`^/repositories/7/issues/${prNo}/comments$`))).toHaveLength(1);
    expect(await mergeOnApproval(w, 'Dana')).toMatchObject({ merged: true, pr: String(prNo) });
    expect(prs[prNo - 1].merged).toBe(true);
    expect(hitsOn(new RegExp(`^/repositories/7/pulls/${prNo}/merge$`))).toHaveLength(1);
  });

  it('a GitHub Actions runner on a work source is allowed; dispatching mints with the work permissions', async () => {
    const gha = await call('dev', 'POST', '/api/projects/APP/runners', { name: 'gha-api', kind: 'github_actions', config: { source: 'api' } });
    expect(gha.status).toBe(200);
    dropTokenCache();
    mints.length = 0;
    const run = await call('dev', 'POST', `/api/work-items/${wiId}/runs`, { stepId: 'build', harness: 'codex', runnerId: gha.body.id, source: 'api' });
    expect(run.status).toBe(200);
    expect(dispatches).toEqual(['7/actions/workflows/helion.yml/dispatches']);
    expect(mints).toEqual([{ inst: '42', repository_ids: [7], permissions: R7 }]);
  });

  it('push is refused without the work purpose', async () => {
    await expect(tokenFor(await getSource(pid, 'docs'), 'push')).rejects.toMatchObject({ statusCode: 403, message: 'docs is not a work source' });
    await expect(tokenFor(await getSource(pid, 'board'), 'push')).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe('RepoSetup keeps its account token', () => {
  it('creates the repository and commits the starter files with the account token, and says no warning', async () => {
    const put = await call('dev', 'PUT', '/api/projects/APP/github-account', { token: 'ghp_account_token', api_url: ghesUrl() });
    expect(put.body).toMatchObject({ login: 'acme', owner: 'acme' });
    ghesLog.length = 0;
    const made = await call('dev', 'POST', '/api/projects/APP/repos', { name: 'made-api', source: 'made', description: 'The API' });
    expect(made.status).toBe(200);
    expect(made.body.warning).toBeUndefined();
    const commit = ghesLog.filter((l) => l.path.startsWith('/repos/acme/made-api/git'));
    expect(commit.length).toBeGreaterThanOrEqual(5);
    expect(ghesLog.every((l) => l.auth === 'Bearer ghp_account_token')).toBe(true);
    // the new source is an ordinary token source with the same account token stored
    const s = await getSource(pid, 'made');
    expect(await tokenFor(s)).toEqual({ token: 'ghp_account_token', expires_at: null });
  });
});
