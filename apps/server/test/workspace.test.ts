// The workspace: one chat per work item, with a sidebar of the work items a person is involved in.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { sql, migrate } from '../src/db.ts';
import { seedBuiltins } from '../src/library.ts';
import { buildApp } from '../src/app.ts';

let app: FastifyInstance;
const jar: Record<string, string> = {};

async function call(who: string, method: string, url: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: jar[who] ? { cookie: jar[who] } : {} });
  const set = res.headers['set-cookie'];
  if (set) jar[who] = (Array.isArray(set) ? set[0] : set).split(';')[0];
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

beforeAll(async () => {
  await sql`drop schema public cascade`;
  await sql`create schema public`;
  await migrate();
  await seedBuiltins();
  app = await buildApp();
});
afterAll(async () => {
  await app?.close();
  await sql.end();
});

describe('my work (workspace sidebar)', () => {
  const ids: Record<string, string> = {};

  it('lists the work items I created, am assigned to or wrote in, with why and the last message', async () => {
    await call('po', 'POST', '/api/auth/signup', { email: 'po@example.com', name: 'Pat PO', password: 'password1' });
    await call('po', 'POST', '/api/projects', { key: 'ws', name: 'Workspace', roles: ['po'] });
    const inv = await call('po', 'POST', '/api/projects/WS/invites', { access: 'editor', roles: ['dev'] });
    const dev = await call('dev', 'POST', '/api/auth/signup', { email: 'dev@example.com', name: 'Dana Dev', password: 'password1' });
    await call('dev', 'POST', `/api/invites/${inv.body.token}/accept`);

    for (const t of ['Mine', 'Assigned', 'Talked', 'Untouched', 'Dropped']) {
      ids[t] = (await call('po', 'POST', '/api/projects/WS/work-items', { title: t, flow_key: 'flow-lite' })).body.id;
    }
    ids.DevOwn = (await call('dev', 'POST', '/api/projects/WS/work-items', { title: 'Dev own', flow_key: 'flow-lite' })).body.id;
    await call('po', 'PATCH', `/api/work-items/${ids.Assigned}`, { assignee_id: dev.body.user.id });
    await call('dev', 'POST', `/api/work-items/${ids.Talked}/messages`, { body: 'What about retries?' });
    await call('po', 'PATCH', `/api/work-items/${ids.Dropped}`, { assignee_id: dev.body.user.id });
    await call('po', 'PATCH', `/api/work-items/${ids.Dropped}`, { status: 'dropped' });

    const r = await call('dev', 'GET', '/api/my-work');
    expect(r.status).toBe(200);
    const titles = r.body.map((w: { title: string }) => w.title);
    expect(titles.sort()).toEqual(['Assigned', 'Dev own', 'Talked']);

    const talked = r.body.find((w: { title: string }) => w.title === 'Talked');
    expect(talked).toMatchObject({ project_key: 'WS', in_thread: true, assigned: false, created: false });
    expect(talked.last_message).toMatchObject({ body: 'What about retries?', author: 'Dana Dev' });
    // The one with the latest conversation comes first.
    expect(r.body[0].title).toBe('Talked');
    expect(r.body.find((w: { title: string }) => w.title === 'Assigned')).toMatchObject({ assigned: true, last_message: null });
    expect(r.body.find((w: { title: string }) => w.title === 'Dev own')).toMatchObject({ created: true });
  });

  it('flags a work item whose active gate one of my roles signs', async () => {
    const bet = (await call('po', 'POST', '/api/projects/WS/work-items', { title: 'Bet', flow_key: 'flow-feature' })).body;
    await sql`update work_item_steps set status = 'active' where work_item_id = ${bet.id} and step_id = 'g1'`;
    // Dana holds dev, an optional G1 signer, and never touched this item: the gate alone brings it in.
    const r = await call('dev', 'GET', '/api/my-work');
    const item = r.body.find((w: { title: string }) => w.title === 'Bet');
    expect(item.needs_me).toEqual([{ step_id: 'g1', title: 'G1 Bet', roles: ['dev'] }]);
    expect(item).toMatchObject({ assigned: false, created: false, in_thread: false });
  });

  it('shows only my projects and needs a sign-in', async () => {
    const x = await call('x', 'POST', '/api/auth/signup', { email: 'x@example.com', name: 'X', password: 'password1' });
    expect((await call('x', 'GET', '/api/my-work')).body).toEqual([]);
    // Assigned to and created by X, but in a project X is not a member of: never shown.
    await sql`update work_items set assignee_id = ${x.body.user.id}, created_by = ${x.body.user.id} where id = ${ids.Untouched}`;
    await sql`insert into messages (work_item_id, user_id, body) values (${ids.Untouched}, ${x.body.user.id}, 'hi')`;
    expect((await call('x', 'GET', '/api/my-work')).body).toEqual([]);
    expect((await call('nobody', 'GET', '/api/my-work')).status).toBe(401);
  });

  it('can include finished work', async () => {
    await sql`update work_items set status = 'done' where id = ${ids.Assigned}`;
    expect((await call('dev', 'GET', '/api/my-work')).body.map((w: { title: string }) => w.title)).not.toContain('Assigned');
    const all = await call('dev', 'GET', '/api/my-work?status=all');
    expect(all.body.find((w: { title: string }) => w.title === 'Assigned')).toMatchObject({ status: 'done' });
    expect(all.body.map((w: { title: string }) => w.title)).not.toContain('Dropped');
  });
});
