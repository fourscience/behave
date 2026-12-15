// GitHub App, slice 1 (work/0001-github-app-connect, E1.1 to E1.8): an instance admin creates the app from a manifest.
// GitHub is a small local server that only answers the manifest conversion.
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { sql, migrate } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { sha256 } from '../src/crypto.ts';
import { config } from '../src/config.ts';

let app: FastifyInstance;
const jar: Record<string, string> = {};
const SECRETS = ['CLIENT-SECRET-VALUE', 'WEBHOOK-SECRET-VALUE', 'PRIVATE-KEY-VALUE'];
const seen: string[] = []; // every response body and redirect, to prove no secret leaks
const converted: string[] = [];

async function call(who: string, method: string, url: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: jar[who] ? { cookie: jar[who] } : {} });
  const set = res.headers['set-cookie'];
  if (set) jar[who] = (Array.isArray(set) ? set[0] : set).split(';')[0];
  seen.push(res.body, String(res.headers.location ?? ''));
  return { status: res.statusCode, body: res.body && res.headers['content-type']?.toString().includes('json') ? JSON.parse(res.body) : null, location: String(res.headers.location ?? '') };
}

const fake = http.createServer((req, res) => {
  const u = new URL(req.url!, 'http://x');
  const m = u.pathname.match(/^\/app-manifests\/([^/]+)\/conversions$/);
  res.setHeader('content-type', 'application/json');
  if (req.method === 'POST' && m && m[1] === 'good-code') {
    converted.push(m[1]);
    res.writeHead(201);
    return res.end(JSON.stringify({ id: 99, slug: 'helion-test', name: 'Helion', owner: { login: 'acme' }, html_url: 'https://x/apps/helion-test', client_id: 'Iv1.abc', client_secret: SECRETS[0], webhook_secret: SECRETS[1], pem: SECRETS[2] }));
  }
  res.writeHead(404);
  res.end(JSON.stringify({ message: 'Not Found' }));
});

/** Ask for a manifest as `who` and return the raw state. */
async function newState(who: string, body: unknown = {}) {
  const r = await call(who, 'POST', '/api/github-app/manifest', body);
  expect(r.status).toBe(200);
  return r.body as { action: string; manifest: any; state: string };
}
const callback = (who: string, code: string, state: string) => call(who, 'GET', `/api/github-app/manifest/callback?code=${code}&state=${encodeURIComponent(state)}`);
const stored = async () => (await sql`select key from instance_secrets`).length;
const code = (loc: string, c: string) => expect(new URL(loc).searchParams.get('code')).toBe(c);

beforeAll(async () => {
  await sql`drop schema public cascade`;
  await sql`create schema public`;
  await migrate();
  app = await buildApp();
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  process.env.GITHUB_API_URL = `http://127.0.0.1:${(fake.address() as { port: number }).port}`;
  process.env.PUBLIC_API_URL = 'https://helion.example.com';
  await call('admin', 'POST', '/api/auth/signup', { email: 'admin@x.io', name: 'Admin', password: 'password1' });
  await call('other', 'POST', '/api/auth/signup', { email: 'other@x.io', name: 'Other', password: 'password1' });
  await call('admin2', 'POST', '/api/auth/signup', { email: 'admin2@x.io', name: 'Admin2', password: 'password1' });
  await sql`update users set is_admin = true where email = 'admin2@x.io'`;
});
afterAll(async () => {
  delete process.env.GITHUB_API_URL;
  delete process.env.PUBLIC_API_URL;
  fake.close();
  await app?.close();
  await sql.end();
});

describe('E1.5 only instance admins', () => {
  it('refuses everyone else with 403', async () => {
    expect((await call('other', 'POST', '/api/github-app/manifest', {})).status).toBe(403);
    expect((await call('other', 'GET', '/api/github-app')).status).toBe(403);
    expect((await call('other', 'DELETE', '/api/github-app')).status).toBe(403);
    expect(await sql`select 1 from oauth_states`).toHaveLength(0);
  });
  it('sends a non admin and an anonymous callback back to the admin page with code forbidden, without converting the code', async () => {
    const { state } = await newState('admin');
    for (const who of ['other', 'nobody']) {
      const r = await callback(who, 'good-code', state);
      expect(r.status).toBe(302);
      code(r.location, 'forbidden');
    }
    expect(await sql`select 1 from oauth_states where hash = ${sha256(state)} and used_at is null`).toHaveLength(1);
    expect(converted).toHaveLength(0);
    expect(await stored()).toBe(0);
  });
});

describe('E1.1 and E1.6 the manifest', () => {
  it('builds the form target and the manifest for a personal app', async () => {
    const r = await newState('admin');
    expect(r.action).toBe(`https://github.com/settings/apps/new?state=${encodeURIComponent(r.state)}`);
    const base = 'https://helion.example.com';
    expect(r.manifest).toMatchObject({
      url: base,
      redirect_url: `${base}/api/github-app/manifest/callback`,
      callback_urls: [`${base}/api/github-app/oauth/callback`],
      setup_url: `${base}/api/github-app/setup`,
      setup_on_update: true,
      request_oauth_on_install: false,
      hook_attributes: { url: `${base}/api/hooks/github-app` },
      default_events: ['pull_request'],
      default_permissions: { metadata: 'read', contents: 'write', pull_requests: 'write', issues: 'write', actions: 'write' },
      public: true,
    });
    expect(Object.keys(r.manifest).sort()).toEqual(['callback_urls', 'default_events', 'default_permissions', 'hook_attributes', 'name', 'public', 'redirect_url', 'request_oauth_on_install', 'setup_on_update', 'setup_url', 'url']);
    expect(typeof r.manifest.name).toBe('string');
  });
  it('stores only the hash of the state, for the step manifest and 10 minutes', async () => {
    const r = await newState('admin');
    const [row] = await sql`select hash, step, project_id, used_at, expires_at > now() + interval '9 minutes' and expires_at <= now() + interval '10 minutes' as ten from oauth_states where hash = ${sha256(r.state)}`;
    expect(row).toMatchObject({ step: 'manifest', project_id: null, used_at: null, ten: true });
    expect(await sql`select 1 from oauth_states where hash = ${r.state}`).toHaveLength(0);
  });
  it('sends an organization app to the organization page, not public', async () => {
    const r = await newState('admin', { organization: 'acme' });
    expect(r.action).toBe(`https://github.com/organizations/acme/settings/apps/new?state=${encodeURIComponent(r.state)}`);
    expect(r.manifest.public).toBe(false);
  });
  it('reads GITHUB_URL at call time', async () => {
    process.env.GITHUB_URL = 'http://127.0.0.1:9999/';
    try {
      expect((await newState('admin')).action).toMatch(/^http:\/\/127\.0\.0\.1:9999\/settings\/apps\/new\?state=/);
    } finally {
      delete process.env.GITHUB_URL;
    }
  });
  it('rejects an organization that is not a login', async () => {
    expect((await call('admin', 'POST', '/api/github-app/manifest', { organization: '../evil?x=' })).status).toBe(400);
  });
});

describe('E1.3 the state', () => {
  it('shows "This link expired" and stores nothing for unknown, used, expired, other user and other step', async () => {
    const fail = async (who: string, state: string) => {
      const r = await callback(who, 'good-code', state);
      expect(r.status).toBe(302);
      expect(r.location).toContain('github_app=error');
      code(r.location, 'expired');
      expect(await stored()).toBe(0);
      expect(converted).toHaveLength(0);
    };
    await fail('admin', 'never-issued');
    // used
    const used = await newState('admin');
    await sql`update oauth_states set used_at = now() where hash = ${sha256(used.state)}`;
    await fail('admin', used.state);
    // expired
    const old = await newState('admin');
    await sql`update oauth_states set expires_at = now() - interval '1 second' where hash = ${sha256(old.state)}`;
    await fail('admin', old.state);
    // another user (also an instance admin)
    const mine = await newState('admin');
    await fail('admin2', mine.state);
    // another step
    const oauth = await newState('admin');
    await sql`update oauth_states set step = 'oauth' where hash = ${sha256(oauth.state)}`;
    await fail('admin', oauth.state);
  });
});

describe('E1.4 APP_SECRET guard', () => {
  it('refuses to create the app in production with the default secret', async () => {
    const before = (await sql`select 1 from oauth_states`).length;
    process.env.NODE_ENV = 'production';
    try {
      const r = await call('admin', 'POST', '/api/github-app/manifest', {});
      expect(r.status).toBe(400);
      expect(r.body.error).toBe('Set APP_SECRET before using the GitHub App');
      expect(await sql`select 1 from oauth_states`).toHaveLength(before);
    } finally {
      delete process.env.NODE_ENV;
    }
  });
  it('refuses the callback too, before converting the code', async () => {
    const { state } = await newState('admin');
    process.env.NODE_ENV = 'production';
    try {
      const r = await callback('admin', 'good-code', state);
      expect(r.status).toBe(302);
      code(r.location, 'secret');
      expect(converted).toHaveLength(0);
      expect(await stored()).toBe(0);
      // the guard runs before the state is used up
      expect(await sql`select 1 from oauth_states where hash = ${sha256(state)} and used_at is null`).toHaveLength(1);
    } finally {
      delete process.env.NODE_ENV;
    }
  });
  it('treats an empty or whitespace-only APP_SECRET like the default', async () => {
    const saved = config.appSecret;
    process.env.NODE_ENV = 'production';
    try {
      for (const v of ['', '   ']) {
        config.appSecret = v;
        const r = await call('admin', 'POST', '/api/github-app/manifest', {});
        expect(r.status).toBe(400);
        expect(r.body.error).toBe('Set APP_SECRET before using the GitHub App');
      }
      config.appSecret = 'a-real-long-secret';
      expect((await call('admin', 'POST', '/api/github-app/manifest', {})).status).toBe(200);
    } finally {
      config.appSecret = saved;
      delete process.env.NODE_ENV;
    }
  });
});

describe('E1.2 converting the code', () => {
  it('shows none before, then stores the app encrypted and never returns a secret', async () => {
    expect((await call('admin', 'GET', '/api/github-app')).body).toEqual({ status: 'none' });
    const { state } = await newState('admin');
    const r = await callback('admin', 'good-code', state);
    expect(r.status).toBe(302);
    expect(r.location).toContain('/admin/github-app');
    // single use: replaying the same state converts nothing more
    const replay = await callback('admin', 'good-code', state);
    expect(replay.status).toBe(302);
    code(replay.location, 'expired');
    expect(converted).toHaveLength(1);
    expect(r.location).toContain('github_app=ready');
    expect(converted).toEqual(['good-code']);

    const [row] = await sql`select value_enc, meta from instance_secrets where key = 'github_app'`;
    for (const s of SECRETS) expect(row.value_enc).not.toContain(s);
    expect(JSON.stringify(row.meta)).not.toMatch(/SECRET|KEY-VALUE/);
    const { decrypt } = await import('../src/crypto.ts');
    expect(JSON.parse(decrypt(row.value_enc)!)).toMatchObject({ id: 99, slug: 'helion-test', owner: 'acme', client_id: 'Iv1.abc', client_secret: SECRETS[0], webhook_secret: SECRETS[1], pem: SECRETS[2] });

    const got = await call('admin', 'GET', '/api/github-app');
    expect(got.status).toBe(200);
    expect(got.body).toMatchObject({ status: 'ready', slug: 'helion-test', owner: 'acme' });
    expect(got.body.html_url).toContain('helion-test');
    expect(Object.keys(got.body).sort()).toEqual(['html_url', 'owner', 'slug', 'status']);
  });
  it('refuses a second app: 409 on the manifest, and a callback that finds a row stores nothing', async () => {
    await sql`delete from instance_secrets`;
    const { state } = await newState('admin'); // issued while no app exists
    const first = await newState('admin');
    expect((await callback('admin', 'good-code', first.state)).location).toContain('github_app=ready');
    const [before] = await sql`select value_enc, updated_at from instance_secrets`;
    const r = await call('admin', 'POST', '/api/github-app/manifest', {});
    expect(r.status).toBe(409);
    expect(r.body.error).toBe('Delete the current GitHub App settings first');
    const late = await callback('admin', 'good-code', state);
    code(late.location, 'exists');
    const [after] = await sql`select value_enc, updated_at from instance_secrets`;
    expect(after).toEqual(before);
    // an unreadable row blocks too
    await sql`update instance_secrets set value_enc = 'AAAA.AAAA.AAAA'`;
    expect((await call('admin', 'POST', '/api/github-app/manifest', {})).status).toBe(409);
    await sql`delete from instance_secrets`;
  });
  it('reports a failed conversion and stores nothing new', async () => {
    await sql`delete from instance_secrets`;
    const { state } = await newState('admin');
    const r = await callback('admin', 'bad-code', state);
    expect(r.status).toBe(302);
    expect(r.location).toContain('github_app=error');
    code(r.location, 'conversion');
    expect(await stored()).toBe(0);
  });
});

describe('E1.7 settings that cannot be decrypted', () => {
  it('shows the error state', async () => {
    await sql`insert into instance_secrets (key, value_enc, meta) values ('github_app', 'AAAA.AAAA.AAAA', '{"slug":"helion-test"}')`;
    const r = await call('admin', 'GET', '/api/github-app');
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('unreadable');
    expect(r.body.error).toBe("Helion can't read the GitHub App settings. Delete them and create the app again");
    expect(Object.keys(r.body).sort()).toEqual(['error', 'status']);
  });
});

describe('E1.8 deleting the app settings', () => {
  it('removes them (also when unreadable) and the page goes back to none', async () => {
    expect((await call('admin', 'DELETE', '/api/github-app')).status).toBe(200);
    expect(await stored()).toBe(0);
    expect((await call('admin', 'GET', '/api/github-app')).body).toEqual({ status: 'none' });
  });
});

describe('E1.2 no secret in any response', () => {
  it('never leaked a secret value', () => {
    const all = seen.join('\n');
    for (const s of SECRETS) expect(all).not.toContain(s);
  });
});
