// End-to-end API test of the core loop: humans orchestrate, agents work, humans review.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { sql, migrate } from '../src/db.ts';
import { seedBuiltins } from '../src/library.ts';
import { buildApp } from '../src/app.ts';
import { parseSlices } from '../src/workitems.ts';
import { confluenceToMarkdown } from '../src/integrations/index.ts';

let app: FastifyInstance;
const jar: Record<string, string> = {};

async function call(who: string, method: string, url: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: jar[who] ? { cookie: jar[who] } : {} });
  const set = res.headers['set-cookie'];
  if (set) jar[who] = (Array.isArray(set) ? set[0] : set).split(';')[0];
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}
const waitFor = async (fn: () => Promise<boolean>) => {
  for (let i = 0; i < 100; i++) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('timeout');
};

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

describe('helion core loop', () => {
  let itemId = '';
  let pmUserId = '';

  it('first user becomes admin, others join by invite with roles', async () => {
    const a = await call('po', 'POST', '/api/auth/signup', { email: 'po@example.com', name: 'Pat PO', password: 'password1' });
    expect(a.status).toBe(200);
    expect(a.body.user.is_admin).toBe(true);
    const p = await call('po', 'POST', '/api/projects', { key: 'hel', name: 'Helion', roles: ['po'] });
    expect(p.body.key).toBe('HEL');
    const inv = await call('po', 'POST', '/api/projects/HEL/invites', { access: 'editor', roles: ['dev', 'qa'] });
    const b = await call('dev', 'POST', '/api/auth/signup', { email: 'dev@example.com', name: 'Dana Dev', password: 'password1' });
    expect(b.body.user.is_admin).toBe(false);
    pmUserId = b.body.user.id;
    expect((await call('dev', 'POST', `/api/invites/${inv.body.token}/accept`)).body.key).toBe('HEL');
    const m = await call('po', 'GET', '/api/projects/HEL/members');
    expect(m.body.members).toHaveLength(2);
  });

  it('outsiders cannot see the project', async () => {
    await call('x', 'POST', '/api/auth/signup', { email: 'x@example.com', name: 'X', password: 'password1' });
    expect((await call('x', 'GET', '/api/projects/HEL')).status).toBe(404);
  });

  it('creates a feature work item with its flow steps and gates', async () => {
    const w = await call('po', 'POST', '/api/projects/HEL/work-items', { title: 'Offline mode', summary: 'Field staff lose work', flow_key: 'flow-feature' });
    expect(w.status).toBe(200);
    itemId = w.body.id;
    const d = await call('po', 'GET', `/api/work-items/${itemId}`);
    expect(d.body.stage).toBe('discover');
    expect(d.body.gates.map((g: { gate_key: string }) => g.gate_key)).toEqual(expect.arrayContaining(['G1', 'G2', 'G3', 'G4', 'G5'].filter((g) => g !== 'G3')));
    expect(d.body.artifacts.some((a: { path: string }) => a.path === 'brief.md')).toBe(true);
  });

  it('runs an agent on a step and writes the artifact as a new version', async () => {
    const r = await call('po', 'POST', `/api/work-items/${itemId}/runs`, { stepId: 'frame' });
    expect(r.status).toBe(200);
    await waitFor(async () => (await call('po', 'GET', `/api/runs/${r.body.id}`)).body.status !== 'running');
    const run = (await call('po', 'GET', `/api/runs/${r.body.id}`)).body;
    expect(run.status).toBe('succeeded');
    expect(run.context.target).toBe('brief.md');
  });

  it('the goldfish never sees the thread or unrelated artifacts', async () => {
    await call('po', 'POST', `/api/work-items/${itemId}/messages`, { body: 'secret author reasoning' });
    await call('po', 'POST', '/api/projects/HEL/artifacts', { path: 'handoff.md', work_item_id: itemId, content: '# handoff' });
    const r = await call('po', 'POST', `/api/work-items/${itemId}/runs`, { stepId: 'review-brief' });
    await waitFor(async () => (await call('po', 'GET', `/api/runs/${r.body.id}`)).body.status !== 'running');
    const run = (await call('po', 'GET', `/api/runs/${r.body.id}`)).body;
    expect(run.agent).toBe('goldfish');
    expect(run.context.thread).toBe(0);
    expect(run.context.documents.map((d: { path: string }) => d.path)).not.toContain('handoff.md');
    expect(run.context.excluded).toContain('handoff.md');
    expect(run.verdict).toBeTruthy();
  });

  it('board cannot move past an unapproved gate', async () => {
    const r = await call('po', 'POST', `/api/work-items/${itemId}/move`, { stage: 'specify' });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/G1 Bet/);
  });

  it('gate needs the role, and the signer must have read the evidence', async () => {
    const wrongRole = await call('dev', 'POST', `/api/work-items/${itemId}/gates/g1`, { role: 'po', decision: 'approve' });
    expect(wrongRole.status).toBe(403);
    const unread = await call('po', 'POST', `/api/work-items/${itemId}/gates/g1`, { role: 'po', decision: 'approve' });
    expect(unread.status).toBe(412);
    expect(unread.body.error).toMatch(/read brief.md/);
    const d = await call('po', 'GET', `/api/work-items/${itemId}`);
    for (const a of d.body.artifacts.filter((x: { path: string }) => ['brief.md', 'review/brief.md'].includes(x.path))) await call('po', 'POST', `/api/artifacts/${a.id}/read`);
    const ok = await call('po', 'POST', `/api/work-items/${itemId}/gates/g1`, { role: 'po', decision: 'approve', comment: 'worth a 6-week bet' });
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('approved');
  });

  it('after G1 the item can move to specify, but not past G2', async () => {
    expect((await call('po', 'POST', `/api/work-items/${itemId}/move`, { stage: 'specify' })).body.stage).toBe('specify');
    expect((await call('po', 'POST', `/api/work-items/${itemId}/move`, { stage: 'plan' })).status).toBe(409);
  });

  it('gates cannot be marked done directly; required steps cannot be skipped', async () => {
    expect((await call('po', 'POST', `/api/work-items/${itemId}/steps/g2`, { status: 'done' })).status).toBe(400);
    expect((await call('po', 'POST', `/api/work-items/${itemId}/steps/spec`, { status: 'skipped' })).status).toBe(400);
    expect((await call('po', 'POST', `/api/work-items/${itemId}/steps/ux-states`, { status: 'skipped' })).status).toBe(200);
  });

  it('slices.md becomes child lite work items', async () => {
    const d = await call('dev', 'GET', `/api/work-items/${itemId}`);
    expect(d.status).toBe(200);
    await call('dev', 'POST', '/api/projects/HEL/artifacts', { path: 'slices.md', work_item_id: itemId, content: '# Slices\n\n## Cache the last form\nGiven offline When I save Then it is queued\n\n## Sync on reconnect\nGiven queued forms When online Then they upload\n' });
    const r = await call('dev', 'POST', `/api/work-items/${itemId}/slices`);
    expect(r.body.created).toBe(2);
    const again = await call('dev', 'POST', `/api/work-items/${itemId}/slices`);
    expect(again.body.created).toBe(0);
    expect(parseSlices('1. First thing - do it\n2. Second')).toHaveLength(2);
  });

  it('G4 requires a peer: the rollout author cannot approve it', async () => {
    const lite = await call('dev', 'POST', '/api/projects/HEL/work-items', { title: 'Risky thing', flow_key: 'flow-risky-release' });
    const a = await call('dev', 'POST', '/api/projects/HEL/artifacts', { path: 'rollout.md', work_item_id: lite.body.id, content: '# Rollout' });
    await call('dev', 'POST', `/api/artifacts/${a.body.id}/read`);
    const r = await call('dev', 'POST', `/api/work-items/${lite.body.id}/gates/g4`, { role: 'dev', decision: 'approve' });
    expect(r.status).toBe(412);
    expect(r.body.error).toMatch(/peer/);
    const o = await call('dev', 'POST', `/api/work-items/${lite.body.id}/gates/g4`, { role: 'dev', decision: 'approve', override_reason: 'solo team, accepted risk' });
    expect(o.status).toBe(200);
    const act = await call('po', 'GET', '/api/projects/HEL/activity');
    expect(act.body.some((x: { summary: string }) => x.summary.includes('override: solo team'))).toBe(true);
  });

  it('library items can be customized per project and validated', async () => {
    const bad = await call('po', 'PUT', '/api/projects/HEL/library/skill/grill', { content: '---\nname: other\ndescription: x\n---\nbody' });
    expect(bad.status).toBe(400);
    const good = await call('po', 'PUT', '/api/projects/HEL/library/skill/grill', { content: '---\nname: grill\ndescription: Our grill\n---\n# grill\nAsk about money first.' });
    expect(good.status).toBe(200);
    const lib = await call('po', 'GET', '/api/projects/HEL/library?type=skill');
    const grill = lib.body.find((s: { name: string }) => s.name === 'grill');
    expect(grill.builtin).toBe(false);
    expect(grill.overridden).toBe(true);
    expect((await call('dev', 'PUT', '/api/projects/HEL/library/skill/grill', { content: 'x' })).status).toBe(403);
  });

  it('exports skills and agents for Claude Code and Copilot', async () => {
    const files = (await call('po', 'GET', '/api/projects/HEL/export/files')).body as string[];
    expect(files).toEqual(expect.arrayContaining(['AGENTS.md', 'CLAUDE.md', '.claude/agents/goldfish.md', '.github/agents/goldfish.agent.md', '.claude/skills/grill/SKILL.md', '.mcp.json', 'GLOSSARY.md']));
    expect(files.some((f) => f.startsWith('work/1-offline-mode/'))).toBe(true);
  });

  it('API tokens authenticate the MCP endpoint', async () => {
    const t = await call('dev', 'POST', '/api/auth/tokens', { name: 'claude code' });
    const res = await app.inject({
      method: 'POST', url: '/mcp',
      headers: { authorization: `Bearer ${t.body.token}`, accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_work_item', arguments: { key: 'HEL-1' } } },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('Offline mode');
    expect(pmUserId).toBeTruthy();
  });

  it('open comments reach working agents and harnesses, never the goldfish', async () => {
    const d = await call('po', 'GET', `/api/work-items/${itemId}`);
    const brief = d.body.artifacts.find((a: { path: string }) => a.path === 'brief.md');
    const c = await call('dev', 'POST', `/api/artifacts/${brief.id}/comments`, { body: 'Say who loses data today.', quote: 'Problem' });
    expect(c.status).toBe(200);

    const r = await call('po', 'POST', `/api/work-items/${itemId}/runs`, { agent: 'elephant', target: 'brief.md', instructions: 'Address the comments.' });
    await waitFor(async () => (await call('po', 'GET', `/api/runs/${r.body.id}`)).body.status !== 'running');
    const run = (await call('po', 'GET', `/api/runs/${r.body.id}`)).body;
    expect(run.context.feedback).toEqual([expect.objectContaining({ path: 'brief.md', author: 'Dana Dev' })]);
    expect(run.output).toContain('Say who loses data today.');

    const g = await call('po', 'POST', `/api/work-items/${itemId}/runs`, { stepId: 'review-brief' });
    await waitFor(async () => (await call('po', 'GET', `/api/runs/${g.body.id}`)).body.status !== 'running');
    expect((await call('po', 'GET', `/api/runs/${g.body.id}`)).body.context.feedback).toEqual([]);

    const t = await call('dev', 'POST', '/api/auth/tokens', { name: 'copilot' });
    const res = await app.inject({
      method: 'POST', url: '/mcp',
      headers: { authorization: `Bearer ${t.body.token}`, accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
      payload: { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_work_item', arguments: { key: 'HEL-1' } } },
    });
    expect(res.body).toContain('Say who loses data today.');

    // Resolved comments stop being sent.
    await call('po', 'PATCH', `/api/comments/${c.body.id}`, { resolved: true });
    const r2 = await call('po', 'POST', `/api/work-items/${itemId}/runs`, { agent: 'elephant', target: 'brief.md' });
    expect(r2.body.context.feedback).toEqual([]);
  });

  it('lifecycle: morning holds specify and plan, noon holds build and verify', async () => {
    const meta = (await call('po', 'GET', '/api/meta')).body;
    expect(meta.phases.map((p: { key: string }) => p.key)).toEqual(['sunrise', 'morning', 'noon', 'sunset', 'midnight']);
    expect(meta.phases.find((p: { key: string }) => p.key === 'morning').stages).toEqual(['specify', 'plan']);
    expect(meta.phases.find((p: { key: string }) => p.key === 'noon').stages).toEqual(['build', 'verify']);
  });

  it('noon loops: a rejected G3 sends the work back to build with the reason for the builder', async () => {
    const w = (await call('dev', 'POST', '/api/projects/HEL/work-items', { title: 'Retry button', flow_key: 'flow-lite' })).body;
    expect(w.stage).toBe('discover');
    await call('dev', 'POST', `/api/work-items/${w.id}/steps/why`, { status: 'done' });
    await call('dev', 'POST', `/api/work-items/${w.id}/steps/ticket`, { status: 'done' });
    const built = await call('dev', 'POST', `/api/work-items/${w.id}/steps/build`, { status: 'done' });
    expect(built.body.stage).toBe('verify');
    const v = await call('dev', 'POST', `/api/work-items/${w.id}/runs`, { stepId: 'verify' });
    await waitFor(async () => (await call('dev', 'GET', `/api/runs/${v.body.id}`)).body.status !== 'running');

    const rej = await call('dev', 'POST', `/api/work-items/${w.id}/gates/g3`, { role: 'dev', decision: 'reject', comment: 'No test for the offline case.' });
    expect(rej.body.status).toBe('iterated');
    const after = (await call('dev', 'GET', `/api/work-items/${w.id}`)).body;
    expect(after.stage).toBe('build');
    expect(after.iteration).toBe(2);
    expect(after.gates.find((g: { step_id: string }) => g.step_id === 'g3')).toMatchObject({ status: 'pending', signoffs: [] });
    const log = after.artifacts.find((a: { path: string }) => a.path === 'iterations.md');
    const content = (await call('dev', 'GET', `/api/artifacts/${log.id}`)).body.content;
    expect(content).toContain('## Iteration 2');
    expect(content).toContain('No test for the offline case.');

    const b = await call('dev', 'POST', `/api/work-items/${w.id}/runs`, { stepId: 'build' });
    expect(b.body.context.documents.map((d: { path: string }) => d.path)).toContain('iterations.md');
  });

  it('lite has a small sunrise and sunset: why first, done only once it was checked in use', async () => {
    const w = (await call('dev', 'POST', '/api/projects/HEL/work-items', { title: 'Copy fix', flow_key: 'flow-lite' })).body;
    const d = (await call('dev', 'GET', `/api/work-items/${w.id}`)).body;
    expect(d.steps.find((s: { step_id: string }) => s.step_id === 'why').status).toBe('active');
    const ticket = d.artifacts.find((a: { path: string }) => a.path === 'ticket.md');
    const content = (await call('dev', 'GET', `/api/artifacts/${ticket.id}`)).body.content;
    expect(content).toContain('## Why');
    expect(content).toContain('## Checked in use');
    await sql`update work_item_steps set status = 'done' where work_item_id = ${w.id} and step_id in ('why', 'ticket', 'build', 'verify', 'g3')`;
    await sql`update gates set status = 'approved' where work_item_id = ${w.id}`;
    const merged = await call('dev', 'POST', `/api/work-items/${w.id}/steps/build`, { status: 'done' });
    expect(merged.body).toMatchObject({ stage: 'learn', status: 'active' });
    const checked = await call('dev', 'POST', `/api/work-items/${w.id}/steps/check`, { status: 'done' });
    expect(checked.body).toMatchObject({ stage: 'done', status: 'done' });
  });

  it('iterating a sliced feature adds a fix slice instead of reopening finished slices', async () => {
    expect((await call('dev', 'POST', `/api/work-items/${itemId}/iterate`, { reason: 'too early' })).status).toBe(409);
    // A feature whose slices are built: everything up to verify is done and its gates approved.
    const f = (await call('po', 'POST', '/api/projects/HEL/work-items', { title: 'Sync engine', flow_key: 'flow-feature' })).body;
    const kid = (await call('po', 'POST', '/api/projects/HEL/work-items', { title: 'Slice 1', flow_key: 'flow-lite', parent_id: f.id })).body;
    await sql`update work_items set status = 'done', stage = 'done' where id = ${kid.id}`;
    const order = ['discover', 'shape', 'specify', 'plan', 'build'];
    const flow = (await call('po', 'GET', `/api/work-items/${f.id}`)).body.flow;
    const early = flow.steps.filter((s: { stage: string }) => order.includes(s.stage)).map((s: { id: string }) => s.id);
    await sql`update work_item_steps set status = 'done' where work_item_id = ${f.id} and step_id = any(${early})`;
    await sql`update gates set status = 'approved' where work_item_id = ${f.id} and step_id = any(${early})`;
    const moved = await call('po', 'POST', `/api/work-items/${f.id}/steps/verify-whole`, { status: 'active' });
    expect(moved.body.stage).toBe('verify');

    const r = await call('dev', 'POST', `/api/work-items/${f.id}/iterate`, { reason: 'Sync conflict loses the newer edit.' });
    expect(r.status).toBe(200);
    const after = (await call('po', 'GET', `/api/work-items/${f.id}`)).body;
    expect(after.children).toHaveLength(2);
    expect(after.children.at(-1).title).toMatch(/^Iteration 2: Sync conflict/);
    expect(after.stage).toBe('build');
    expect((await call('dev', 'POST', `/api/work-items/${f.id}/iterate`, { reason: '' })).status).toBe(400);
  });

  it('hierarchy: horizon > arc > ray > slice > spark, rolled up bottom-up', async () => {
    const post = async (body: object) => (await call('po', 'POST', '/api/projects/HEL/work-items', body)).body;
    const horizon = await post({ title: 'Teams trust what ships', level: 'horizon', flow_key: 'none' });
    expect(horizon).toMatchObject({ level: 'horizon', flow_key: 'none' });
    const arc = await post({ title: 'Offline-first editing', parent_id: horizon.id, flow_key: 'none' });
    expect(arc.level).toBe('arc');
    const ray = await post({ title: 'Queue edits while offline', flow_key: 'flow-feature', parent_id: arc.id });
    expect(ray.level).toBe('ray');
    const slice = await post({ title: 'Persist the queue', flow_key: 'flow-lite', parent_id: ray.id });
    expect(slice.level).toBe('slice');
    const spark = await post({ title: 'Pick a storage key', parent_id: slice.id });
    expect(spark).toMatchObject({ level: 'spark', flow_key: 'none', stage: 'build' });

    // Levels only go down.
    expect((await call('po', 'POST', '/api/projects/HEL/work-items', { title: 'x', level: 'arc', parent_id: ray.id })).status).toBe(400);
    // Containers roll up: the horizon is as far along as its least advanced open child.
    let h = (await call('po', 'GET', `/api/work-items/${horizon.id}`)).body;
    expect(h.stage).toBe('discover');
    expect(h.children.map((c: { id: string }) => c.id)).toEqual([arc.id]);
    // Only sparks are ticked; ticking it rolls up.
    expect((await call('po', 'PATCH', `/api/work-items/${ray.id}`, { status: 'done' })).status).toBe(400);
    expect((await call('po', 'PATCH', `/api/work-items/${spark.id}`, { status: 'done' })).status).toBe(200);
    expect((await call('po', 'GET', `/api/work-items/${spark.id}`)).body).toMatchObject({ status: 'done', stage: 'done' });
    // Bottom-up: a spark knows its whole why chain.
    const s = (await call('po', 'GET', `/api/work-items/${spark.id}`)).body;
    expect(s.ancestors.map((a: { level: string }) => a.level)).toEqual(['horizon', 'arc', 'ray', 'slice']);
    // Re-parenting checks levels and cycles.
    expect((await call('po', 'PATCH', `/api/work-items/${arc.id}`, { parent_id: slice.id })).status).toBe(400);
    expect((await call('po', 'PATCH', `/api/work-items/${ray.id}`, { parent_id: horizon.id })).status).toBe(200);
    h = (await call('po', 'GET', `/api/work-items/${horizon.id}`)).body;
    expect(h.children).toHaveLength(2);
    // Roll-up containers have no board stage of their own.
    expect((await call('po', 'POST', `/api/work-items/${arc.id}/move`, { stage: 'build' })).status).toBe(400);
    // Agents get the why chain.
    const r = await call('po', 'POST', `/api/work-items/${slice.id}/runs`, { agent: 'elephant', target: 'notes.md' });
    await waitFor(async () => (await call('po', 'GET', `/api/runs/${r.body.id}`)).body.status !== 'running');
    expect((await call('po', 'GET', `/api/runs/${r.body.id}`)).body.status).toBe('succeeded');
  });

  it('roles: each project starts from the preset and defines its own', async () => {
    const r = await call('po', 'GET', '/api/projects/HEL/roles');
    expect(r.body.roles.map((x: { key: string }) => x.key)).toEqual(['po', 'pm', 'ba', 'ux', 'qa', 'dev']);
    expect(r.body.usage.qa.flows.some((u: { title: string; as: string }) => u.title === 'G2 Ready' && u.as === 'signer')).toBe(true);
    expect(r.body.suggestions.some((x: { key: string }) => x.key === 'sec')).toBe(true);

    expect((await call('dev', 'POST', '/api/projects/HEL/roles', { key: 'sec', label: 'Sec', name: 'Security' })).status).toBe(403);
    expect((await call('po', 'POST', '/api/projects/HEL/roles', { key: 'Bad Key', label: 'x', name: 'x' })).status).toBe(400);
    expect((await call('po', 'POST', '/api/projects/HEL/roles', { key: 'sec', label: 'Sec', name: 'Security', color: 'rose' })).status).toBe(200);
    expect((await call('po', 'POST', '/api/projects/HEL/roles', { key: 'sec', label: 'Sec', name: 'Security' })).status).toBe(409);
    expect((await call('po', 'PATCH', '/api/projects/HEL/roles/po', { label: 'Owner', name: 'Product lead' })).body.label).toBe('Owner');

    // Members, invites and flows may only use roles the project has.
    const dev = (await call('dev', 'GET', '/api/auth/me')).body.user.id;
    expect((await call('po', 'PUT', `/api/projects/HEL/members/${dev}`, { access: 'editor', roles: ['dev', 'wizard'] })).status).toBe(400);
    expect((await call('po', 'PUT', `/api/projects/HEL/members/${dev}`, { access: 'editor', roles: ['dev', 'qa', 'sec'] })).status).toBe(200);
    expect((await call('po', 'POST', '/api/projects/HEL/invites', { access: 'viewer', roles: ['wizard'] })).status).toBe(400);
    const flow = (signer: string) => ({ content: JSON.stringify({ key: 'x', name: 'Security review', when: 'auth changes', steps: [{ id: 'sec', stage: 'release', title: 'Security sign-off', kind: 'gate', owners: [signer], gate: { key: 'sec', signers: [signer], evidence: [] } }] }) });
    expect((await call('po', 'PUT', '/api/projects/HEL/library/flow/flow-security', flow('wizard'))).status).toBe(400);
    expect((await call('po', 'PUT', '/api/projects/HEL/library/flow/flow-security', flow('sec'))).status).toBe(200);

    // A role a flow still signs with cannot be removed; once free, it leaves members too.
    expect((await call('po', 'DELETE', '/api/projects/HEL/roles/qa')).status).toBe(409);
    expect((await call('po', 'DELETE', '/api/projects/HEL/roles/sec')).status).toBe(409);
    expect((await call('po', 'DELETE', '/api/projects/HEL/library/flow/flow-security')).status).toBe(200);
    // Its card keeps context/security.md: hand that off first, so no context doc opens up or locks unnoticed.
    expect((await call('po', 'DELETE', '/api/projects/HEL/roles/sec')).status).toBe(409);
    expect((await call('po', 'PATCH', '/api/projects/HEL/roles/sec', { rules: { context: [] } })).status).toBe(200);
    expect((await call('po', 'DELETE', '/api/projects/HEL/roles/sec')).status).toBe(200);
    const m = await call('po', 'GET', '/api/projects/HEL/members');
    expect(m.body.members.find((x: { id: string }) => x.id === dev).roles).toEqual(['dev', 'qa']);
    expect((await call('po', 'GET', '/api/projects/HEL')).body.roles.find((x: { key: string }) => x.key === 'po').label).toBe('Owner');
  });

  it('every level lives a sunrise-to-midnight: horizons and arcs run their own flows', async () => {
    const post = async (body: object) => (await call('po', 'POST', '/api/projects/HEL/work-items', body)).body;
    const h = await post({ title: 'Field teams work anywhere', level: 'horizon' });
    expect(h).toMatchObject({ level: 'horizon', flow_key: 'flow-horizon', stage: 'discover' });
    const d = (await call('po', 'GET', `/api/work-items/${h.id}`)).body;
    expect(d.artifacts.some((a: { path: string }) => a.path === 'horizon.md')).toBe(true);
    expect(d.flow.steps.map((x: { id: string }) => x.id)).toEqual(expect.arrayContaining(['g1', 'arcs', 'build', 'accept', 'g5']));
    // The plan doc turns into children one level down, each with its own flow.
    await call('po', 'POST', '/api/projects/HEL/artifacts', { path: 'arcs.md', work_item_id: h.id, content: '# Arcs\n\n## Offline sync\nQueue and replay.\n\n## Mobile app\nNative shell.\n' });
    const made = await call('po', 'POST', `/api/work-items/${h.id}/slices`);
    expect(made.body.created).toBe(2);
    const arcs = (await call('po', 'GET', `/api/work-items/${h.id}`)).body.children;
    expect(arcs.map((c: { level: string; flow_key: string }) => [c.level, c.flow_key])).toEqual([['arc', 'flow-arc'], ['arc', 'flow-arc']]);
    const arc = (await call('po', 'GET', `/api/work-items/${arcs[0].id}`)).body;
    expect(arc.stage).toBe('shape');
    expect(arc.artifacts.find((a: { path: string }) => a.path === 'arc.md')).toBeTruthy();
    // A flowing arc moves on the board like any other item; sparks still never run a flow.
    expect((await call('po', 'POST', `/api/work-items/${arc.id}/move`, { stage: 'specify' })).status).toBe(409);
    expect((await post({ title: 'tiny', level: 'spark', parent_id: arc.id, flow_key: 'flow-lite' })).flow_key).toBe('none');
  });

  it('converts Confluence storage format to markdown', () => {
    const md = confluenceToMarkdown('<h2>Rules</h2><p>Use <strong>UTC</strong>.</p><ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[a < b]]></ac:plain-text-body></ac:structured-macro><table><tbody><tr><th>Field</th><th>Type</th></tr><tr><td>id</td><td>uuid</td></tr></tbody></table><ac:task-list><ac:task><ac:task-status>complete</ac:task-status><ac:task-body>Agree names</ac:task-body></ac:task></ac:task-list>');
    expect(md).toContain('## Rules');
    expect(md).toContain('**UTC**');
    expect(md).toContain('```\na < b\n```');
    expect(md).toMatch(/\| Field \| Type \|/);
    expect(md).toContain('[x] Agree names');
  });

  it('sources: a Data Center Jira needs no account email; a Cloud one still does', async () => {
    const add = (config: Record<string, string>) => call('po', 'POST', '/api/projects/HEL/sources', { kind: 'jira', name: 'jira-dc', purposes: ['context'], config, secret: 't' });
    expect((await add({ base_url: 'https://acme.atlassian.net', project_key: 'SHOP' })).status).toBe(400);
    const dc = await add({ hosting: 'datacenter', base_url: 'https://jira.acme.test', project_key: 'SHOP' });
    expect(dc.status).toBe(200);
    expect((await add({ hosting: 'dc', base_url: 'https://jira.acme.test', project_key: 'SHOP' })).status).toBe(400);
    const put = (config: Record<string, string>) => call('po', 'PUT', `/api/projects/HEL/sources/${dc.body.id}`, { kind: 'jira', name: 'jira-dc', purposes: ['context'], config });
    expect((await put({ base_url: 'https://jira.acme.test', project_key: 'SHOP' })).status).toBe(400);
    expect((await put({ hosting: 'datacenter', base_url: 'https://jira.acme.test/', project_key: 'SHOP' })).status).toBe(200);
    expect((await call('po', 'DELETE', `/api/projects/HEL/sources/${dc.body.id}`)).status).toBe(200);
  });

  it('sources: a self-hosted Bitbucket is named by base URL, project key and slug', async () => {
    const add = (config: Record<string, string>) => call('po', 'POST', '/api/projects/HEL/sources', { kind: 'bitbucket', name: 'bb-dc', purposes: ['context'], config, secret: 't' });
    expect((await add({ hosting: 'datacenter', workspace: 'acme', repo_slug: 'api' })).status).toBe(400);
    const dc = await add({ hosting: 'datacenter', base_url: 'https://git.acme.test', project_key: 'SHOP', repo_slug: 'api' });
    expect(dc.status).toBe(200);
    expect((await call('po', 'POST', '/api/projects/HEL/sources', { kind: 'bitbucket', name: 'bb-dc-tracker', purposes: ['tracker'], config: { hosting: 'datacenter', base_url: 'https://git.acme.test', project_key: 'SHOP', repo_slug: 'api' } })).status).toBe(400);
    // A PR pasted as its overview URL links by its number.
    const w = (await call('po', 'POST', '/api/projects/HEL/work-items', { title: 'Self-hosted PR link' })).body;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ id: 4, title: 'Refunds', state: 'OPEN', fromRef: { displayId: 'feat/refunds' } }), { status: 200 }));
    try {
      const l = await call('po', 'POST', `/api/work-items/${w.id}/links`, { kind: 'bitbucket_pr', source: 'bb-dc', ref: 'https://git.acme.test/projects/SHOP/repos/api/pull-requests/4/overview' });
      expect(l.status).toBe(200);
      expect(String(fetchSpy.mock.calls[0][0])).toBe('https://git.acme.test/rest/api/1.0/projects/SHOP/repos/api/pull-requests/4');
      expect(l.body).toMatchObject({ kind: 'bitbucket_pr', external_id: '4', title: 'Refunds' });
    } finally {
      fetchSpy.mockRestore();
    }
    expect((await call('po', 'DELETE', `/api/projects/HEL/sources/${dc.body.id}`)).status).toBe(200);
  });

  it('sources: many repos and a wiki; references reach agents (not the goldfish) and import as docs', async () => {
    const add = (body: object) => call('po', 'POST', '/api/projects/HEL/sources', body);
    expect((await add({ kind: 'github', name: 'backend', purposes: ['context', 'work'], config: { owner: 'acme', repo: 'api' }, secret: 't' })).status).toBe(200);
    expect((await add({ kind: 'github', name: 'frontend', purposes: ['work'], config: { owner: 'acme', repo: 'web' }, secret: 't' })).status).toBe(200);
    expect((await add({ kind: 'github', name: 'backend', purposes: ['work'], config: { owner: 'acme', repo: 'x' } })).status).toBe(409);
    expect((await add({ kind: 'confluence', name: 'Specs Wiki', purposes: ['context'], config: { base_url: 'https://acme.atlassian.net' } })).status).toBe(400);
    const wiki = await add({ kind: 'confluence', name: 'specs', purposes: ['context'], notes: 'BA specs', config: { base_url: 'https://acme.atlassian.net/wiki', email: 'ba@acme.test', space_key: 'SPEC' }, secret: 't' });
    expect(wiki.status).toBe(200);
    expect((await call('dev', 'POST', '/api/projects/HEL/sources', { kind: 'github', name: 'mobile', purposes: ['work'], config: { owner: 'a', repo: 'b' } })).status).toBe(403);
    // With two GitHub sources, a bare "github" is ambiguous.
    const h = (await call('po', 'POST', '/api/projects/HEL/work-items', { title: 'Shared checkout', level: 'horizon', areas: ['backend', 'frontend'] })).body;
    expect((await call('po', 'POST', `/api/work-items/${h.id}/links`, { kind: 'github_pr', ref: '1' })).status).toBe(400);
    // Areas name work sources only, and children inherit them.
    expect((await call('po', 'POST', '/api/projects/HEL/work-items', { title: 'x', areas: ['specs'] })).status).toBe(400);
    const ray = (await call('po', 'POST', '/api/projects/HEL/work-items', { title: 'Pay with saved card', flow_key: 'flow-feature', parent_id: h.id, level: 'ray' })).body;
    let d = (await call('po', 'GET', `/api/work-items/${ray.id}`)).body;
    expect(d.effective_areas).toEqual({ areas: ['backend', 'frontend'], from: `horizon #${h.number}` });

    // A BA's Confluence page, attached to the horizon, is read by agents working on the ray below it.
    const page = { id: '123', title: 'Checkout rules', version: { number: 7 }, space: { key: 'SPEC' }, _links: { webui: '/spaces/SPEC/pages/123/Checkout+rules' },
      body: { storage: { value: '<h2>Rules</h2><p>Cards are saved only with consent.</p>' } } };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      expect(String(url)).toBe('https://acme.atlassian.net/wiki/rest/api/content/123?expand=body.storage,version,space');
      return new Response(JSON.stringify(page), { status: 200 });
    });
    try {
      const l = await call('po', 'POST', `/api/work-items/${h.id}/links`, { source: 'specs', ref: 'https://acme.atlassian.net/wiki/spaces/SPEC/pages/123/Checkout+rules' });
      expect(l.status).toBe(200);
      expect(l.body).toMatchObject({ kind: 'confluence_page', external_id: '123', title: 'Checkout rules', state: 'v7', in_context: true });
      d = (await call('po', 'GET', `/api/work-items/${ray.id}`)).body;
      expect(d.inherited_refs.map((r: { title: string; origin: string }) => [r.title, r.origin])).toEqual([['Checkout rules', `horizon #${h.number}`]]);

      const run = await call('po', 'POST', `/api/work-items/${ray.id}/runs`, { stepId: 'frame' });
      await waitFor(async () => (await call('po', 'GET', `/api/runs/${run.body.id}`)).body.status !== 'running');
      const ctx = (await call('po', 'GET', `/api/runs/${run.body.id}`)).body.context;
      expect(ctx.documents.map((x: { path: string }) => x.path)).toContain('ref/specs/checkout-rules.md');
      const gf = await call('po', 'POST', `/api/work-items/${ray.id}/runs`, { stepId: 'review-brief' });
      await waitFor(async () => (await call('po', 'GET', `/api/runs/${gf.body.id}`)).body.status !== 'running');
      const gctx = (await call('po', 'GET', `/api/runs/${gf.body.id}`)).body.context;
      expect(gctx.documents.map((x: { path: string }) => x.path)).not.toContain('ref/specs/checkout-rules.md');
      expect(gctx.excluded).toContain('ref/specs/checkout-rules.md');

      // Attach to the ray too and import it as the ray's spec: now it is a Helion doc the goldfish may review.
      const dl = await call('po', 'POST', `/api/work-items/${ray.id}/links`, { source: 'specs', ref: '123' });
      const imp = await call('po', 'POST', `/api/links/${dl.body.id}/import`, { path: 'spec.md' });
      expect(imp.body.path).toBe('spec.md');
      d = (await call('po', 'GET', `/api/work-items/${ray.id}`)).body;
      const spec = d.artifacts.find((a: { path: string; work_item_id: string }) => a.path === 'spec.md' && a.work_item_id === ray.id);
      const content = (await call('po', 'GET', `/api/artifacts/${spec.id}`)).body.content as string;
      expect(content).toContain('Imported from https://acme.atlassian.net/wiki/spaces/SPEC/pages/123/Checkout+rules (v7)');
      expect(content).toContain('## Rules');
      expect(d.links.find((x: { id: string }) => x.id === dl.body.id).artifact_path).toBe('spec.md');
      // Agents can be told to ignore a reference.
      expect((await call('po', 'PATCH', `/api/links/${l.body.id}`, { in_context: false })).body.in_context).toBe(false);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
