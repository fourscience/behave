// Releases: versions, notes, and the work found in, fixed in and shipped in each.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { sql, migrate } from '../src/db.ts';
import { seedBuiltins } from '../src/library.ts';
import { buildApp } from '../src/app.ts';
import { parseReleaseRef } from '../src/releases.ts';

let app: FastifyInstance;
const jar: Record<string, string> = {};
async function call(method: string, url: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: jar.a ? { cookie: jar.a } : {} });
  const set = res.headers['set-cookie'];
  if (set) jar.a = (Array.isArray(set) ? set[0] : set).split(';')[0];
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

beforeAll(async () => {
  await sql`drop schema public cascade`;
  await sql`create schema public`;
  await migrate();
  await seedBuiltins();
  app = await buildApp();
  await call('POST', '/api/auth/signup', { email: 'r@example.com', name: 'Rel', password: 'password1' });
  await call('POST', '/api/projects', { key: 'REL', name: 'Releases', roles: ['po', 'dev', 'qa'] });
});
afterAll(async () => {
  await app?.close();
  await sql.end();
});

describe('releases', () => {
  let feature = '', bug = '', late = '', open = '';

  it('a release is referred to as KEY@version', () => {
    expect(parseReleaseRef('hel@1.4.0')).toEqual({ project: 'HEL', version: '1.4.0' });
    expect(() => parseReleaseRef('1.4.0')).toThrow(/KEY@version/);
  });

  it('plans versions; versions are unique per project', async () => {
    expect((await call('POST', '/api/projects/REL/releases', { version: '1.0.0', name: 'First light' })).status).toBe(200);
    expect((await call('POST', '/api/projects/REL/releases', { version: '1.1.0' })).status).toBe(200);
    expect((await call('POST', '/api/projects/REL/releases', { version: '1.0.0' })).status).toBe(409);
    expect((await call('POST', '/api/projects/REL/releases', { version: 'not a version!' })).status).toBe(400);
  });

  it('work items carry found in, fixed in and shipped in by version', async () => {
    feature = (await call('POST', '/api/projects/REL/work-items', { title: 'Invite by link', summary: 'Share a link to join' })).body.id;
    bug = (await call('POST', '/api/projects/REL/work-items', { title: 'Login loops', flow_key: 'flow-bug' })).body.id;
    late = (await call('POST', '/api/projects/REL/work-items', { title: 'Not ready yet' })).body.id;
    open = (await call('POST', '/api/projects/REL/work-items', { title: 'Export breaks on emoji', flow_key: 'flow-bug' })).body.id;
    expect((await call('PATCH', `/api/work-items/${bug}`, { found_in: '1.0.0', fixed_in: '1.1.0' })).status).toBe(200);
    expect((await call('PATCH', `/api/work-items/${feature}`, { fixed_in: '1.1.0' })).status).toBe(200);
    expect((await call('PATCH', `/api/work-items/${late}`, { fixed_in: '1.1.0' })).status).toBe(200);
    expect((await call('PATCH', `/api/work-items/${open}`, { found_in: '1.1.0' })).status).toBe(200);
    expect((await call('PATCH', `/api/work-items/${open}`, { fixed_in: '9.9.9' })).status).toBe(404);
    const w = (await call('GET', `/api/work-items/${bug}`)).body;
    expect(w.releases.found_in.version).toBe('1.0.0');
    expect(w.releases.fixed_in).toMatchObject({ version: '1.1.0', status: 'planned' });
    const rows = (await call('GET', '/api/projects/REL/work-items')).body;
    expect(rows.find((x: { id: string }) => x.id === bug)).toMatchObject({ found_in_version: '1.0.0', fixed_in_version: '1.1.0' });
  });

  it('drafts notes from the work, as a project doc', async () => {
    const d = await call('POST', '/api/projects/REL/releases/1.1.0/notes', {});
    expect(d.body.path).toBe('releases/1.1.0.md');
    const r = (await call('GET', '/api/projects/REL/releases/1.1.0')).body;
    expect(r.notes.content).toMatch(/## New and changed\n- Invite by link \(REL-1\): Share a link to join/);
    expect(r.notes.content).toMatch(/## Fixed\n- Login loops \(REL-2\) · found in 1.0.0/);
    expect(r.notes.content).toMatch(/## Known issues\n- Export breaks on emoji \(REL-4\)/);
    expect((await call('POST', '/api/projects/REL/releases/1.1.0/notes', {})).status).toBe(409);
    expect((await call('POST', '/api/projects/REL/releases/1.1.0/notes', { replace: true })).status).toBe(200);
  });

  it('shipping stamps shipped in on merged or done work and leaves the rest planned', async () => {
    // The feature and the bug got past merge; "late" did not.
    await sql`update work_items set stage = 'release' where id = any(${[feature, bug]})`;
    const s = await call('POST', '/api/projects/REL/releases/1.1.0/ship', {});
    expect(s.body.shipped.sort()).toEqual([1, 2]);
    expect(s.body.left_behind.map((x: { title: string }) => x.title)).toEqual(['Not ready yet']);
    expect((await call('GET', `/api/work-items/${bug}`)).body.releases.shipped_in.version).toBe('1.1.0');
    expect((await call('GET', `/api/work-items/${late}`)).body.releases.shipped_in).toBeNull();
    expect((await call('POST', '/api/projects/REL/releases/1.1.0/ship', {})).status).toBe(409);
    expect((await call('DELETE', '/api/projects/REL/releases/1.1.0')).status).toBe(409);
    const list = (await call('GET', '/api/projects/REL/releases')).body;
    expect(list.find((r: { version: string }) => r.version === '1.1.0')).toMatchObject({ status: 'released', shipped: 2, planned: 3, found: 1, open_bugs: 1 });
    expect(list.find((r: { version: string }) => r.version === '1.0.0').found).toBe(1);
    // Shipped in comes only from shipping.
    expect((await call('PATCH', `/api/work-items/${late}`, { shipped_in: '1.1.0' })).status).toBe(400);
  });

  it('two ships at once stamp it once; deleting a planned release takes its draft notes along', async () => {
    await call('POST', '/api/projects/REL/releases', { version: '1.2.0' });
    // The claim is the guard: a ship that read "planned" but comes second still gets a 409.
    const { claimShip } = await import('../src/releases.ts');
    const [{ id: rid }] = await sql`select r.id from releases r join projects p on p.id = r.project_id where p.key = 'REL' and r.version = '1.2.0'`;
    const [{ id: uid }] = await sql`select id from users limit 1`;
    await claimShip(sql, rid, '1.2.0', uid);
    await expect(claimShip(sql, rid, '1.2.0', uid)).rejects.toThrow(/already shipped/);
    await call('POST', '/api/projects/REL/releases', { version: '1.3.0' });
    expect((await call('POST', '/api/projects/REL/releases/1.3.0/notes', {})).status).toBe(200);
    expect((await call('DELETE', '/api/projects/REL/releases/1.3.0')).status).toBe(200);
    await call('POST', '/api/projects/REL/releases', { version: '1.3.0' });
    expect((await call('GET', '/api/projects/REL/releases/1.3.0')).body.notes).toBeNull();
  });
});
