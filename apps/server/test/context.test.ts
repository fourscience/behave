// Context docs (project.md, house rules, role docs): everyone and every agent reads them, only their keepers change them.
// Docs link to each other; agents and harnesses follow the links.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { sql, migrate } from '../src/db.ts';
import { seedBuiltins } from '../src/library.ts';
import { buildApp } from '../src/app.ts';
import { docWriteRefusal, extractLinks, resolveLink } from '../src/context.ts';

let app: FastifyInstance;
const jar: Record<string, string> = {};
async function call(who: string, method: string, url: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: jar[who] ? { cookie: jar[who] } : {} });
  const set = res.headers['set-cookie'];
  if (set) jar[who] = (Array.isArray(set) ? set[0] : set).split(';')[0];
  return { status: res.statusCode, body: res.body && res.headers['content-type']?.includes('json') ? JSON.parse(res.body) : res.body };
}
const waitFor = async (fn: () => Promise<boolean>) => { for (let i = 0; i < 100; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error('timeout'); };
const docId = async (path: string) => (await sql`select a.id from artifacts a join projects p on p.id = a.project_id where p.key = 'CTX' and a.work_item_id is null and a.path = ${path}`)[0]?.id as string | undefined;
const save = (who: string, path: string, content: string) => docId(path).then((id) => call(who, 'PUT', `/api/artifacts/${id}`, { content }));

async function join(who: string, access: string, roles: string[]) {
  const inv = await call('po', 'POST', '/api/projects/CTX/invites', { access, roles });
  await call(who, 'POST', '/api/auth/signup', { email: `${who}@example.com`, name: who, password: 'password1' });
  await call(who, 'POST', `/api/invites/${inv.body.token}/accept`);
}

beforeAll(async () => {
  await sql`drop schema public cascade`;
  await sql`create schema public`;
  await migrate();
  await seedBuiltins();
  app = await buildApp();
  await call('po', 'POST', '/api/auth/signup', { email: 'po@example.com', name: 'Paula', password: 'password1' });
  await call('po', 'POST', '/api/projects', { key: 'CTX', name: 'Context', roles: ['po'] });
  await join('qa', 'editor', ['qa']);
  await join('dev', 'admin', ['dev']);
  await join('viewer', 'viewer', []);
});
afterAll(async () => {
  await app?.close();
  await sql.end();
});

describe('context docs', () => {
  it('a project starts with project.md, house rules and the docs its roles keep', async () => {
    const list = (await call('qa', 'GET', '/api/projects/CTX/context')).body as { path: string; editors: string[]; can_edit: boolean; artifact: { version: number } | null }[];
    const byPath = Object.fromEntries(list.map((d) => [d.path, d]));
    expect(byPath['context/project.md']).toMatchObject({ editors: ['po', 'pm'], can_edit: false });
    expect(byPath['context/house-rules.md'].editors).toEqual(['po', 'dev']);
    expect(byPath['context/coding-guidelines.md']).toMatchObject({ editors: ['dev'], can_edit: false });
    expect(byPath['context/test-strategy.md']).toMatchObject({ editors: ['qa'], can_edit: true });
    for (const d of list) expect(d.artifact?.version).toBe(1); // started from a template
    expect((await call('qa', 'GET', `/api/artifacts/${await docId('context/project.md')}`)).body.content).toMatch(/^# Project/);
  });

  it('everyone reads them; only the keeping roles change them, admins included', async () => {
    expect((await call('viewer', 'GET', `/api/artifacts/${await docId('context/project.md')}`)).status).toBe(200);
    const qa = await save('qa', 'context/project.md', '# Project\n\nqa was here');
    expect(qa.status).toBe(403);
    expect(qa.body.error).toMatch(/kept by Product Owner or Project \/ delivery manager: everyone reads it/);
    expect((await save('po', 'context/project.md', '# Project\n\nWe build Helion.\n')).status).toBe(200);
    expect((await save('qa', 'context/test-strategy.md', '# Test strategy\n\nRisk first.\n')).status).toBe(200);
    expect((await save('dev', 'context/test-strategy.md', '# nope')).status).toBe(403); // an admin, but not QA
    expect((await call('qa', 'DELETE', `/api/artifacts/${await docId('context/project.md')}`)).status).toBe(403);
    // Work item docs and other project docs are not affected.
    expect((await call('qa', 'POST', '/api/projects/CTX/artifacts', { path: 'docs/notes.md', content: '# notes' })).status).toBe(200);
    const doc = (await call('qa', 'GET', `/api/artifacts/${await docId('context/project.md')}`)).body;
    expect(doc.context).toMatchObject({ editors: ['po', 'pm'], can_edit: false });
  });

  it('an admin changes who keeps a doc, and it is logged', async () => {
    const list = (await call('dev', 'GET', '/api/projects/CTX/context')).body as { path: string; title: string; purpose: string; editors: string[]; include: string; keepers: string[] }[];
    const own = list.filter((d) => d.keepers.includes('project')).map(({ path, title, purpose, editors, include }) => ({ path, title, purpose, editors, include }));
    const next = own.map((d) => (d.path === 'context/project.md' ? { ...d, editors: ['po', 'pm', 'qa'] } : d));
    expect((await call('qa', 'PUT', '/api/projects/CTX/context', next)).status).toBe(403); // admins only
    expect((await call('dev', 'PUT', '/api/projects/CTX/context', [...next, { path: 'roadmap.md', editors: ['nobody'] }])).status).toBe(400);
    expect((await call('dev', 'PUT', '/api/projects/CTX/context', [...next, { path: 'roadmap.md', title: 'Roadmap', editors: ['po'], include: 'index' }])).status).toBe(200);
    expect((await save('qa', 'context/project.md', '# Project\n\nWe build Helion. QA keeps it too now.\n')).status).toBe(200);
    expect(await docId('context/roadmap.md')).toBeTruthy();
    const act = (await call('dev', 'GET', '/api/projects/CTX/activity')).body;
    expect(JSON.stringify(act)).toContain('context/project.md editors: po, pm, qa');
  });

  it('a role added with a context rule brings its doc, kept by that role only', async () => {
    const add = await call('dev', 'POST', '/api/projects/CTX/roles', { key: 'architect', label: 'Arch', name: 'Architect' });
    expect(add.body.rules.context).toEqual([{ path: 'context/architecture.md', include: 'always' }]);
    expect(await docId('context/architecture.md')).toBeTruthy();
    expect((await save('dev', 'context/architecture.md', '# no')).status).toBe(403);
    // A lead shares the coding guidelines with dev: editors are merged.
    await call('dev', 'POST', '/api/projects/CTX/roles', { key: 'lead', label: 'Lead', name: 'Tech lead' });
    const cg = ((await call('dev', 'GET', '/api/projects/CTX/context')).body as { path: string; editors: string[] }[]).find((d) => d.path === 'context/coding-guidelines.md');
    expect(cg!.editors).toEqual(['dev', 'lead']);
    expect((await call('dev', 'PATCH', '/api/projects/CTX/roles/architect', { rules: { context: [{ path: '../etc.md' }] } })).status).toBe(400);
  });

  it('agents and the harness API are held to the same rule', async () => {
    const [p] = await sql`select id from projects where key = 'CTX'`;
    const [u] = await sql`select id from users where email = 'qa@example.com'`;
    expect(await docWriteRefusal(p.id, null, 'context/coding-guidelines.md', u.id)).toMatch(/kept by Developer or Tech lead/);
    expect(await docWriteRefusal(p.id, null, 'context/coding-guidelines.md', null)).toBeTruthy(); // no person, no write
    expect(await docWriteRefusal(p.id, null, 'docs/notes.md', u.id)).toBeNull();
    await call('qa', 'POST', '/api/projects/CTX/work-items', { title: 'Retry on timeout' });
    const token = (await call('qa', 'POST', '/api/auth/tokens', { name: 'cli' })).body.token;
    const put = (path: string) => app.inject({ method: 'PUT', url: `/api/v1/items/CTX-1/artifacts/${path}`, payload: { content: '# x' }, headers: { authorization: `Bearer ${token}` } });
    expect((await put('/context/coding-guidelines.md')).statusCode).toBe(403);
    expect((await put('/context/test-strategy.md')).statusCode).toBe(200);
  });
});

describe('no way around the keepers', () => {
  it('refuses aliases of a context doc path, and context/ inside a work item', async () => {
    const [w] = await sql`select w.id from work_items w join projects p on p.id = w.project_id where p.key = 'CTX' and w.number = 1`;
    const post = (who: string, body: object) => call(who, 'POST', '/api/projects/CTX/artifacts', body);
    expect((await post('qa', { path: './context/project.md', content: 'x' })).status).toBe(400);
    expect((await post('qa', { path: 'context//project.md', content: 'x' })).status).toBe(400);
    expect((await post('qa', { path: 'context/../context/project.md', content: 'x' })).status).toBe(400);
    expect((await post('qa', { path: 'Context/project.md', content: 'x' })).status).toBe(403);
    expect((await post('po', { path: 'Context/Project.md', content: 'x' })).body.error).toMatch(/Write it as context\/project.md/);
    expect((await post('qa', { path: 'context/new-thing.md', content: 'x' })).body.error).toMatch(/not one of the project's context docs/);
    expect((await post('qa', { path: 'context/project.md', work_item_id: w.id, content: 'shadow' })).status).toBe(400);
    const token = (await call('qa', 'POST', '/api/auth/tokens', { name: 'alias' })).body.token;
    const put = (path: string) => app.inject({ method: 'PUT', url: `/api/v1/items/CTX-1/artifacts/${path}`, payload: { content: '# x' }, headers: { authorization: `Bearer ${token}` } });
    // The URL layer folds "/./" away, so this reaches the real doc, which QA doesn't keep.
    expect((await put('/./context/coding-guidelines.md')).statusCode).toBe(403);
    expect((await put('context/project.md')).statusCode).toBe(400); // no leading slash: an item doc, and context/ isn't for those
    const n = await sql`select count(*)::int as n from artifacts a join projects p on p.id = a.project_id where p.key = 'CTX' and (lower(a.path) like '%context/project.md' or a.path like '%context/coding-guidelines.md')`;
    expect(n[0].n).toBe(2); // one of each, no aliases
    const { writeArtifact } = await import('../src/harness.ts');
    const [qa] = await sql<{ id: string; email: string; name: string; is_admin: boolean }[]>`select id, email, name, is_admin from users where email = 'qa@example.com'`;
    await expect(writeArtifact(qa, 'CTX-1', '/./context/coding-guidelines.md', '# x', 'MCP')).rejects.toThrow(/not a clean doc path/);
  });

  it('snapshots, saving a thread message, agent runs and elephant proposals are held to it too', async () => {
    const [w] = await sql`select w.id, w.project_id from work_items w join projects p on p.id = w.project_id where p.key = 'CTX' and w.number = 1`;
    const id = await docId('context/coding-guidelines.md');
    expect((await call('qa', 'POST', `/api/artifacts/${id}/snapshot`, {})).status).toBe(403);
    const m = await call('qa', 'POST', `/api/work-items/${w.id}/messages`, { body: 'always retry three times' });
    expect((await call('qa', 'POST', `/api/messages/${m.body.id}/save`, { path: '/context/coding-guidelines.md' })).status).toBe(403);
    expect((await call('qa', 'POST', `/api/work-items/${w.id}/runs`, { agent: 'elephant', target: '/context/coding-guidelines.md' })).status).toBe(403);
    const [u] = await sql`select id from users where email = 'qa@example.com'`;
    const [msg] = await sql`insert into messages (work_item_id, agent, body, actions, actions_status)
      values (${w.id}, 'elephant', 'proposal', ${sql.json([{ do: 'write_doc', path: '/context/coding-guidelines.md', content: 'retry forever', mode: 'append', status: 'proposed' }] as never)}, 'proposed') returning id`;
    const { decideActions } = await import('../src/actions.ts');
    await decideActions(msg.id, 'apply', u.id).catch(() => undefined);
    const [after] = await sql`select actions from messages where id = ${msg.id}`;
    expect(after.actions[0]).toMatchObject({ status: 'failed' });
    expect(after.actions[0].error).toMatch(/kept by Developer or Tech lead/);
    expect((await call('qa', 'GET', `/api/artifacts/${id}`)).body.content).not.toContain('retry forever');
  });

  it('a role that keeps a doc is not removed until the keepers change', async () => {
    const r = await call('dev', 'DELETE', '/api/projects/CTX/roles/pm');
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/still keeps context\/project.md/);
    const a = await call('dev', 'DELETE', '/api/projects/CTX/roles/architect');
    expect(a.status).toBe(409);
    expect(a.body.error).toMatch(/keeps context\/architecture.md through its card/);
  });

  it('a doc dropped from the list can be deleted, not written', async () => {
    const list = (await call('dev', 'GET', '/api/projects/CTX/context')).body as { path: string; title: string; purpose: string; list_editors: string[]; include: string; keepers: string[] }[];
    const own = list.filter((d) => d.keepers.includes('project')).map(({ path, title, purpose, list_editors, include }) => ({ path, title, purpose, editors: list_editors, include }));
    expect((await call('dev', 'PUT', '/api/projects/CTX/context', [...own, { path: 'context/scratch.md', editors: ['po'] }])).status).toBe(200);
    expect((await call('dev', 'PUT', '/api/projects/CTX/context', own)).status).toBe(200);
    expect((await save('po', 'context/scratch.md', '# still mine?')).status).toBe(403);
    expect((await call('qa', 'DELETE', `/api/artifacts/${await docId('context/scratch.md')}`)).status).toBe(200);
  });

  it('projects from before context docs get theirs started once at startup', async () => {
    const [p] = await sql`select id from projects where key = 'CTX'`;
    await sql`delete from artifacts where project_id = ${p.id} and path = 'context/house-rules.md'`;
    await sql`update projects set settings = settings - 'context_started' where id = ${p.id}`;
    await seedBuiltins();
    expect(await docId('context/house-rules.md')).toBeTruthy();
    await sql`delete from artifacts where project_id = ${p.id} and path = 'context/house-rules.md'`;
    await seedBuiltins(); // once only: a doc deleted afterwards stays deleted
    expect(await docId('context/house-rules.md')).toBeUndefined();
    const { ensureContextArtifacts } = await import('../src/context.ts');
    await ensureContextArtifacts(p.id); // put it back for the link tests
  });
});

describe('links between docs', () => {
  it('finds .md links, not images, web links or code', () => {
    expect(extractLinks('See [arch](architecture.md#layers), ![x](pic.md), [web](https://x.io/a.md), `[c](code.md)`, [g](../GLOSSARY.md) and [s](<work/1-x/spec.md>)'))
      .toEqual(['architecture.md', '../GLOSSARY.md', 'work/1-x/spec.md']);
  });

  it('resolves links like the exported repo does', () => {
    expect(resolveLink('context/project.md', 'house-rules.md')).toBe('context/house-rules.md');
    expect(resolveLink('context/project.md', '../GLOSSARY.md')).toBe('GLOSSARY.md');
    expect(resolveLink('work/3-retry/spec.md', '../../context/architecture.md')).toBe('context/architecture.md');
    expect(resolveLink('work/3-retry/spec.md', '/docs/adr/0001-x.md')).toBe('docs/adr/0001-x.md');
    expect(resolveLink('context/project.md', '../../etc/passwd.md')).toBeNull();
  });

  it('shows links and backlinks, and a doc read can follow them', async () => {
    const id = await docId('context/project.md');
    // project.md was rewritten above without links; give it some again.
    expect((await save('po', 'context/project.md', '# Project\n\nRead [the house rules](house-rules.md) and [missing](nowhere.md).\n')).status).toBe(200);
    const doc = (await call('po', 'GET', `/api/artifacts/${id}`)).body;
    expect(doc.path).toBe('context/project.md');
    expect(doc.links).toContainEqual({ href: 'house-rules.md', path: 'context/house-rules.md', id: await docId('context/house-rules.md') });
    expect(doc.links).toContainEqual({ href: 'nowhere.md', path: 'context/nowhere.md', id: null });
    const rules = (await call('po', 'GET', `/api/artifacts/${await docId('context/house-rules.md')}`)).body;
    expect(rules.backlinks).toContainEqual({ id, path: 'context/project.md' });
    const token = (await call('po', 'POST', '/api/auth/tokens', { name: 'cli' })).body.token;
    const read = await app.inject({ method: 'GET', url: '/api/v1/projects/CTX/docs/context/project.md?follow=2', headers: { authorization: `Bearer ${token}` } });
    expect(read.statusCode).toBe(200);
    expect(read.body).toContain('<document path="context/house-rules.md"');
    expect(read.body).toContain('linked-from="context/project.md"');
    expect(read.body).toContain('<document path="GLOSSARY.md"'); // two hops: project -> house rules -> glossary
    expect(read.body).toMatch(/Broken links: context\/nowhere.md/);
    const task = await app.inject({ method: 'GET', url: '/api/v1/items/CTX-1', headers: { authorization: `Bearer ${token}` } });
    expect(task.body).toContain('## Project context');
    expect(task.body).toContain('<document path="context/house-rules.md"');
    expect(task.body).toContain('context/roadmap.md: Roadmap · kept by Product Owner · on demand: helion doc CTX context/roadmap.md');
  });

  it('agents get the context docs, an index, and what the docs link to', async () => {
    const [w] = await sql`select w.id from work_items w join projects p on p.id = w.project_id where p.key = 'CTX' and w.number = 1`;
    await call('po', 'POST', '/api/projects/CTX/artifacts', { path: 'docs/retries.md', content: '# Retries\n\nBack off.' });
    await call('po', 'POST', '/api/projects/CTX/artifacts', { path: 'ticket.md', work_item_id: w.id, content: '# Ticket\n\nSee [retries](../../docs/retries.md).' });
    const r = await call('po', 'POST', `/api/work-items/${w.id}/runs`, { stepId: 'ticket' });
    expect(r.status).toBe(200);
    await waitFor(async () => (await call('po', 'GET', `/api/runs/${r.body.id}`)).body.status !== 'running');
    const ctx = (await call('po', 'GET', `/api/runs/${r.body.id}`)).body.context;
    const paths = ctx.documents.map((d: { path: string }) => d.path);
    expect(paths).toContain('context/INDEX (generated).md');
    expect(paths).toContain('context/project.md');
    expect(paths).toContain('context/test-strategy.md');
    expect(paths).not.toContain('context/roadmap.md'); // on demand: listed in the index only
    expect(paths).toContain('docs/retries.md'); // linked from the ticket
    expect(ctx.warnings.join(' ')).toMatch(/Broken links: context\/nowhere.md/);
  });

  it('the goldfish follows links only into the project standards, never plans', async () => {
    const f = (await call('po', 'POST', '/api/projects/CTX/work-items', { title: 'Bigger change', flow_key: 'flow-feature' })).body;
    await call('po', 'POST', '/api/projects/CTX/artifacts', { path: 'docs/plan.md', content: '# Plan\n\nsecret author plan' });
    await call('po', 'POST', '/api/projects/CTX/artifacts', { path: 'docs/adr/0001-retries.md', content: '# 0001. Retries' });
    await call('po', 'POST', '/api/projects/CTX/artifacts', { path: 'brief.md', work_item_id: f.id, content: '# Brief\n\n[plan](../../docs/plan.md), [adr](../../docs/adr/0001-retries.md)' });
    const r = await call('po', 'POST', `/api/work-items/${f.id}/runs`, { stepId: 'review-brief' });
    await waitFor(async () => (await call('po', 'GET', `/api/runs/${r.body.id}`)).body.status !== 'running');
    const ctx = (await call('po', 'GET', `/api/runs/${r.body.id}`)).body.context;
    const paths = ctx.documents.map((d: { path: string }) => d.path);
    expect(paths).toContain('docs/adr/0001-retries.md');
    expect(paths).not.toContain('docs/plan.md');
    expect(ctx.excluded).toContain('docs/plan.md');
  });
});
