// Ideas grow: idea -> proof -> committed, or cut with a reason that stays on record.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { sql, migrate } from '../src/db.ts';
import { seedBuiltins } from '../src/library.ts';
import { buildApp } from '../src/app.ts';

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
  await call('POST', '/api/auth/signup', { email: 'g@example.com', name: 'Gia', password: 'password1' });
  await call('POST', '/api/projects', { key: 'GRO', name: 'Growth', roles: ['po', 'dev'] });
});
afterAll(async () => {
  await app?.close();
  await sql.end();
});

describe('ideas grow', () => {
  let horizon = '';

  it('existing and default work is committed; a horizon can start as an idea', async () => {
    const plain = await call('POST', '/api/projects/GRO/work-items', { title: 'Plain ray' });
    expect(plain.body.maturity).toBe('committed');
    const h = await call('POST', '/api/projects/GRO/work-items', { title: 'Teams plan in Helion', level: 'horizon', maturity: 'idea' });
    expect(h.body.maturity).toBe('idea');
    horizon = h.body.id;
  });

  it('an idea cannot leave sunrise before it is committed', async () => {
    const r = await call('POST', `/api/work-items/${horizon}/move`, { stage: 'plan' });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/still an idea/);
    const lite = await call('POST', '/api/projects/GRO/work-items', { title: 'Tiny idea', maturity: 'idea' });
    expect((await call('POST', `/api/work-items/${lite.body.id}/steps/ticket`, { status: 'done' })).status).toBe(409);
    // A lite flow has no bet gate: growing it to committed is a plain decision.
    expect((await call('POST', `/api/work-items/${lite.body.id}/grow`, { to: 'committed' })).body.maturity).toBe('committed');
    expect((await call('POST', `/api/work-items/${lite.body.id}/steps/ticket`, { status: 'done' })).status).toBe(200);
  });

  it('finishing sunrise work does not carry an idea past shape; committing releases it', async () => {
    const idea = await call('POST', '/api/projects/GRO/work-items', { title: 'Held idea', maturity: 'idea' });
    expect((await call('POST', `/api/work-items/${idea.body.id}/steps/why`, { status: 'done' })).status).toBe(200);
    let w = (await call('GET', `/api/work-items/${idea.body.id}`)).body;
    expect(w.stage).toBe('discover');
    expect(w.steps.find((s: { step_id: string }) => s.step_id === 'ticket').status).toBe('todo');
    await call('POST', `/api/work-items/${idea.body.id}/grow`, { to: 'committed' });
    w = (await call('GET', `/api/work-items/${idea.body.id}`)).body;
    expect(w.stage).toBe('plan');
    expect(w.steps.find((s: { step_id: string }) => s.step_id === 'ticket').status).toBe('active');
    // A flow that starts past shape can't hold an idea at all.
    const r = await call('POST', '/api/projects/GRO/work-items', { title: 'Risky idea', flow_key: 'flow-risky-release', maturity: 'idea' });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/starts past shape/);
  });

  it('an idea that rolls up stays at shape and open, even when its proofs are done', async () => {
    const idea = await call('POST', '/api/projects/GRO/work-items', { title: 'Rolled idea', level: 'arc', flow_key: 'none', maturity: 'idea' });
    const proof = await call('POST', `/api/work-items/${idea.body.id}/proofs`, { title: 'quick check' });
    await sql`update work_item_steps set status = 'done' where work_item_id = ${proof.body.id}`;
    await sql`update gates set status = 'approved' where work_item_id = ${proof.body.id}`;
    const { recompute } = await import('../src/workitems.ts');
    await recompute(proof.body.id);
    expect((await call('GET', `/api/work-items/${proof.body.id}`)).body.status).toBe('done');
    const w = (await call('GET', `/api/work-items/${idea.body.id}`)).body;
    expect(w).toMatchObject({ stage: 'shape', status: 'active' });
  });

  it('a proof of concept is a spike under the idea, and makes the idea a proof', async () => {
    const p = await call('POST', `/api/work-items/${horizon}/proofs`, { title: 'Can a board hold 500 cards?' });
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ level: 'ray', flow_key: 'flow-spike', title: 'Proof: Can a board hold 500 cards?', parent_id: horizon });
    const h = await call('GET', `/api/work-items/${horizon}`);
    expect(h.body.maturity).toBe('proof');
    expect((await call('POST', `/api/work-items/${horizon}/grow`, { to: 'idea' })).status).toBe(400);
  });

  it('it is committed by approving its bet, not by a button', async () => {
    expect((await call('POST', `/api/work-items/${horizon}/grow`, { to: 'committed' })).body.error).toMatch(/approving G1 Bet/);
    const g = await call('POST', `/api/work-items/${horizon}/gates/g1`, { role: 'po', decision: 'approve', override_reason: 'test: evidence read offline' });
    expect(g.body.status).toBe('approved');
    expect((await call('GET', `/api/work-items/${horizon}`)).body.maturity).toBe('committed');
  });

  it('cutting drops it and the open work under it, and keeps the reason', async () => {
    const idea = await call('POST', '/api/projects/GRO/work-items', { title: 'Moonshot', level: 'horizon', maturity: 'idea' });
    const proof = await call('POST', `/api/work-items/${idea.body.id}/proofs`, { title: 'try it' });
    expect((await call('POST', `/api/work-items/${idea.body.id}/cut`, { reason: '' })).status).toBe(400);
    const c = await call('POST', `/api/work-items/${idea.body.id}/cut`, { reason: 'The proof showed users do not want it' });
    expect(c.body.cut).toBe(2);
    const w = (await call('GET', `/api/work-items/${idea.body.id}`)).body;
    expect(w).toMatchObject({ status: 'dropped', cut_reason: 'The proof showed users do not want it' });
    expect((await call('GET', `/api/work-items/${proof.body.id}`)).body.cut_reason).toMatch(/^cut with #\d+: The proof/);
    const all = (await call('GET', '/api/projects/GRO/work-items?status=all')).body;
    expect(all.find((x: { id: string }) => x.id === idea.body.id).cut_reason).toBeTruthy();
    const act = (await call('GET', '/api/projects/GRO/activity')).body;
    expect(JSON.stringify(act)).toMatch(/cut horizon #\d+ Moonshot and 1 open item/);
    // Revive brings back only the item itself.
    expect((await call('POST', `/api/work-items/${idea.body.id}/revive`)).status).toBe(200);
    expect((await call('GET', `/api/work-items/${idea.body.id}`)).body).toMatchObject({ status: 'active', cut_reason: null });
    expect((await call('GET', `/api/work-items/${proof.body.id}`)).body.status).toBe('dropped');
  });
});
