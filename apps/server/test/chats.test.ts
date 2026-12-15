// Workspace chats: talk to the elephant in a project, and apply the horizons, arcs and doc changes it proposes.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { sql, migrate } from '../src/db.ts';
import { seedBuiltins } from '../src/library.ts';
import { buildApp } from '../src/app.ts';
import { parseActions } from '../src/actions.ts';

let app: FastifyInstance;
const jar: Record<string, string> = {};

async function call(who: string, method: string, url: string, payload?: unknown) {
  const res = await app.inject({ method: method as never, url, payload: payload as never, headers: jar[who] ? { cookie: jar[who] } : {} });
  const set = res.headers['set-cookie'];
  if (set) jar[who] = (Array.isArray(set) ? set[0] : set).split(';')[0];
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

/** The elephant answers in the background; wait until nothing runs, then return the newest elephant message. */
async function elephantReply(where: { chatId?: string; workItemId?: string }) {
  for (let i = 0; i < 200; i++) {
    const [r] = await sql`select count(*)::int as n from agent_runs where status = 'running'`;
    if (r.n === 0) break;
    await new Promise((ok) => setTimeout(ok, 25));
  }
  const [m] = where.chatId
    ? await sql`select * from messages where chat_id = ${where.chatId} and agent is not null order by created_at desc limit 1`
    : await sql`select * from messages where work_item_id = ${where.workItemId!} and agent is not null order by created_at desc limit 1`;
  return m;
}

beforeAll(async () => {
  await sql`drop schema public cascade`;
  await sql`create schema public`;
  await migrate();
  await seedBuiltins();
  app = await buildApp();
  await call('po', 'POST', '/api/auth/signup', { email: 'po@example.com', name: 'Pat PO', password: 'password1' });
  await call('po', 'POST', '/api/projects', { key: 'ws', name: 'Workspace', roles: ['po'] });
  for (const [who, access] of [['dev', 'editor'], ['viewer', 'viewer']] as const) {
    const inv = await call('po', 'POST', '/api/projects/WS/invites', { access, roles: ['dev'] });
    await call(who, 'POST', '/api/auth/signup', { email: `${who}@example.com`, name: who, password: 'password1' });
    await call(who, 'POST', `/api/invites/${inv.body.token}/accept`);
  }
});
afterAll(async () => {
  await app?.close();
  await sql.end();
});

describe('workspace chats', () => {
  let chatId = '';

  it('starts a chat in a project; the first message names it and the elephant proposes, nothing changes yet', async () => {
    const c = await call('po', 'POST', '/api/projects/WS/chats', {});
    expect(c.status).toBe(200);
    chatId = c.body.id;
    const sent = await call('po', 'POST', `/api/chats/${chatId}/messages`, {
      body: 'create horizon: Teams run delivery in Helion\ncreate arc: Onboarding without help\nwrite /GLOSSARY.md: | Chat | A conversation with the elephant in a project. | | | All |',
    });
    expect(sent.status).toBe(200);
    const reply = await elephantReply({ chatId });
    expect(reply.actions_status).toBe('proposed');
    expect(reply.body).not.toContain('helion-actions');
    expect(reply.actions.map((a: { do: string; status: string }) => `${a.do}:${a.status}`)).toEqual(['create:proposed', 'create:proposed', 'write_doc:proposed']);
    expect((await sql`select count(*)::int as n from work_items`)[0].n).toBe(0);

    const chat = await call('po', 'GET', `/api/chats/${chatId}`);
    expect(chat.body).toMatchObject({ title: 'create horizon: Teams run delivery in Helion create arc:…', running_run_id: null, project: { key: 'WS' } });
    const list = await call('po', 'GET', '/api/chats');
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ id: chatId, project_key: 'WS', has_proposals: true });
  });

  it('applies the proposal with the human’s rights: the arc lands under the new horizon, the glossary gains a line', async () => {
    const [reply] = await sql`select id from messages where chat_id = ${chatId} and actions_status = 'proposed'`;
    const r = await call('po', 'POST', `/api/messages/${reply.id}/actions`, { decision: 'apply' });
    expect(r.status).toBe(200);
    expect(r.body.actions.map((a: { status: string; result?: { key?: string } }) => [a.status, a.result?.key])).toEqual([['applied', 'WS-1'], ['applied', 'WS-2'], ['applied', undefined]]);
    const items = await sql`select number, level, title, parent_id, created_by from work_items order by number`;
    expect(items.map((w) => [w.number, w.level, w.title])).toEqual([[1, 'horizon', 'Teams run delivery in Helion'], [2, 'arc', 'Onboarding without help']]);
    const [horizon] = await sql`select id from work_items where number = 1`;
    expect(items[1].parent_id).toBe(horizon.id);
    const [glossary] = await sql`select content from artifacts where path = 'GLOSSARY.md' and work_item_id is null`;
    expect(glossary.content).toContain('| Chat | A conversation with the elephant in a project.');

    // Once decided, it stays decided.
    expect((await call('po', 'POST', `/api/messages/${reply.id}/actions`, { decision: 'apply' })).status).toBe(409);
    expect((await call('po', 'GET', '/api/chats')).body[0].has_proposals).toBe(false);
  });

  it('reads the docs of the work items the conversation mentions', async () => {
    await call('po', 'POST', `/api/chats/${chatId}/messages`, { body: 'What does WS-1 still miss?' });
    await elephantReply({ chatId });
    const [run] = await sql`select context from agent_runs where chat_id = ${chatId} order by created_at desc limit 1`;
    expect(run.context.documents.map((d: { path: string }) => d.path)).toContain('WS-1/horizon.md');
    // WS-2 was never typed, but the note on the applied proposal names it, so it is in the conversation too.
    expect(run.context.documents.map((d: { path: string }) => d.path)).toContain('WS-2/arc.md');
    expect(run.context.chat).toBe(chatId);
  });

  it('applies what it can: a bad parent fails that action only, and is reported', async () => {
    await call('po', 'POST', `/api/chats/${chatId}/messages`, { body: 'create ray: Invite by link under WS-99\ncreate ray: Invite by email under WS-2' });
    const reply = await elephantReply({ chatId });
    const r = await call('po', 'POST', `/api/messages/${reply.id}/actions`, { decision: 'apply' });
    expect(r.body.actions[0]).toMatchObject({ status: 'failed', error: 'WS-99 not found' });
    expect(r.body.actions[1]).toMatchObject({ status: 'applied', result: { key: 'WS-3' } });
    // The elephant hears how its proposal went, so it does not propose it again.
    await call('po', 'POST', `/api/chats/${chatId}/messages`, { body: 'ok' });
    await elephantReply({ chatId });
  });

  it('dismissing changes nothing', async () => {
    await call('po', 'POST', `/api/chats/${chatId}/messages`, { body: 'create horizon: Not this one' });
    const reply = await elephantReply({ chatId });
    const r = await call('po', 'POST', `/api/messages/${reply.id}/actions`, { decision: 'dismiss' });
    expect(r.body.status).toBe('dismissed');
    expect((await sql`select 1 from work_items where title = 'Not this one'`).length).toBe(0);
  });

  it('is private to whoever started it, and needs edit access', async () => {
    expect((await call('dev', 'GET', `/api/chats/${chatId}`)).status).toBe(404);
    expect((await call('dev', 'GET', `/api/chats/${chatId}/messages`)).status).toBe(404);
    expect((await call('dev', 'GET', '/api/chats')).body).toEqual([]);
    const [m] = await sql`select id from messages where chat_id = ${chatId} limit 1`;
    expect((await call('dev', 'POST', `/api/messages/${m.id}/actions`, { decision: 'apply' })).status).toBe(404);
    expect((await call('viewer', 'POST', '/api/projects/WS/chats', {})).status).toBe(403);
    expect((await call('nobody', 'GET', '/api/chats')).status).toBe(401);
  });

  it('keeps its runs private too: not in the project run list, not readable by id', async () => {
    const [run] = await sql`select id from agent_runs where chat_id = ${chatId} limit 1`;
    expect((await call('dev', 'GET', `/api/runs/${run.id}`)).status).toBe(404);
    expect((await call('po', 'GET', `/api/runs/${run.id}`)).status).toBe(200);
    const listed = (who: string) => call(who, 'GET', '/api/projects/WS/runs').then((r) => r.body.map((x: { id: string }) => x.id));
    expect(await listed('dev')).not.toContain(run.id);
    expect(await listed('po')).toContain(run.id);
  });

  it('answers one message at a time, and a claim left by a crash expires', async () => {
    await sql`update chats set answering_since = now() where id = ${chatId}`;
    expect((await call('po', 'POST', `/api/chats/${chatId}/messages`, { body: 'hello?' })).status).toBe(409);
    await sql`update chats set answering_since = now() - interval '1 hour' where id = ${chatId}`;
    expect((await call('po', 'POST', `/api/chats/${chatId}/messages`, { body: 'hello?' })).status).toBe(200);
    await elephantReply({ chatId });
    expect((await sql`select answering_since from chats where id = ${chatId}`)[0].answering_since).toBeNull();
  });

  it('can be deleted with its messages', async () => {
    const c = await call('po', 'POST', '/api/projects/WS/chats', { title: 'Scratch' });
    expect((await call('po', 'DELETE', `/api/chats/${c.body.id}`)).status).toBe(200);
    expect((await call('po', 'GET', `/api/chats/${c.body.id}`)).status).toBe(404);
  });
});

describe('proposals in a work item thread', () => {
  it('"this" is the thread’s work item, and a doc write lands on it', async () => {
    const [arc] = await sql`select id from work_items where number = 2`;
    await call('po', 'POST', `/api/work-items/${arc.id}/messages`, { body: 'create ray: Welcome tour under this\nwrite rays.md on this: - Welcome tour', ask: {} });
    const reply = await elephantReply({ workItemId: arc.id });
    expect(reply.actions_status).toBe('proposed');
    const r = await call('dev', 'POST', `/api/messages/${reply.id}/actions`, { decision: 'apply' });
    expect(r.body.actions.map((a: { status: string }) => a.status)).toEqual(['applied', 'applied']);
    const [ray] = await sql`select parent_id, level from work_items where title = 'Welcome tour'`;
    expect(ray).toMatchObject({ parent_id: arc.id, level: 'ray' });
    const [rays] = await sql`select content from artifacts where work_item_id = ${arc.id} and path = 'rays.md'`;
    expect(rays.content).toContain('- Welcome tour');
    // Viewers read but cannot apply.
    expect((await call('viewer', 'POST', `/api/messages/${reply.id}/actions`, { decision: 'dismiss' })).status).toBe(403);
  });
});

describe('what a proposal may change', () => {
  async function propose(chatId: string, actions: unknown[]) {
    const [run] = await sql`select id from agent_runs where chat_id = ${chatId} order by created_at desc limit 1`;
    const [m] = await sql`insert into messages (chat_id, agent, run_id, body, actions, actions_status)
      values (${chatId}, 'elephant', ${run.id}, 'proposal', ${sql.json(actions.map((a) => ({ ...(a as object), status: 'proposed' })) as never)}, 'proposed') returning id`;
    return m.id as string;
  }

  it('replaces only a doc the elephant saw in full at its current version; new items’ docs are fine', async () => {
    const [chat] = await sql`select id from chats limit 1`;
    // The glossary was in the last run's context, but a person has edited it since.
    await call('po', 'POST', `/api/chats/${chat.id}/messages`, { body: 'Tidy the glossary' });
    await elephantReply({ chatId: chat.id });
    const [g] = await sql`select id, content from artifacts where path = 'GLOSSARY.md' and work_item_id is null`;
    await sql`update artifacts set content = ${g.content + '\nedited'}, version = version + 1 where id = ${g.id}`;
    const stale = await propose(chat.id, [{ do: 'write_doc', path: '/GLOSSARY.md', content: '# Glossary', mode: 'replace' }]);
    const r1 = await call('po', 'POST', `/api/messages/${stale}/actions`, { decision: 'apply' });
    expect(r1.body.actions[0]).toMatchObject({ status: 'failed' });
    expect(r1.body.actions[0].error).toContain('did not see the current GLOSSARY.md in full');

    await call('po', 'POST', `/api/chats/${chat.id}/messages`, { body: 'Tidy the glossary again' });
    await elephantReply({ chatId: chat.id });
    const fresh = await propose(chat.id, [
      { do: 'write_doc', path: '/GLOSSARY.md', content: '# Glossary\n\n| Term |', mode: 'replace' },
      { do: 'create', ref: 'x', level: 'arc', title: 'Fresh arc' },
      { do: 'write_doc', item: '#x', path: 'arc.md', content: '# Arc: Fresh arc\n\nGoal: x', mode: 'replace' },
    ]);
    const r2 = await call('po', 'POST', `/api/messages/${fresh}/actions`, { decision: 'apply' });
    expect(r2.body.actions.map((a: { status: string }) => a.status)).toEqual(['applied', 'applied', 'applied']);
  });

  it('resumes an apply a crash cut short, skipping what is done', async () => {
    const [chat] = await sql`select id from chats limit 1`;
    const id = await propose(chat.id, [{ do: 'create', ref: 'r', level: 'horizon', title: 'Resumed horizon' }, { do: 'create', level: 'arc', parent: '#r', title: 'Resumed arc' }]);
    // As if the server died after the first action: progress saved, claim left behind.
    const h = (await call('po', 'POST', '/api/projects/WS/work-items', { title: 'Resumed horizon', level: 'horizon', flow_key: 'none' })).body;
    await sql`update messages set actions_status = 'applying', actions_claimed_at = now(),
      actions = jsonb_set(jsonb_set(actions, '{0,status}', '"applied"'), '{0,result}', ${sql.json({ key: `WS-${h.number}`, workItemId: h.id })}) where id = ${id}`;
    expect((await call('po', 'POST', `/api/messages/${id}/actions`, { decision: 'apply' })).status).toBe(409);
    await sql`update messages set actions_claimed_at = now() - interval '1 hour' where id = ${id}`;
    const r = await call('po', 'POST', `/api/messages/${id}/actions`, { decision: 'apply' });
    expect(r.body.actions.map((a: { status: string }) => a.status)).toEqual(['applied', 'applied']);
    expect((await sql`select count(*)::int as n from work_items where title = 'Resumed horizon'`)[0].n).toBe(1);
    expect((await sql`select parent_id from work_items where title = 'Resumed arc'`)[0].parent_id).toBe(h.id);
  });
});

describe('reading a proposal', () => {
  it('takes one or more helion-actions blocks out of the reply', () => {
    const out = parseActions('Here you go.\n\n```helion-actions\n[{"do":"create","level":"arc","title":"A"}]\n```');
    expect(out.body).toBe('Here you go.');
    expect(out.actions).toEqual([{ do: 'create', level: 'arc', title: 'A', status: 'proposed' }]);
    expect(parseActions('No changes.').actions).toBeNull();
  });

  it('keeps a block it cannot read visible, with the reason', () => {
    const bad = parseActions('```helion-actions\n[{"do":"sign_gate","gate":"G1"}]\n```');
    expect(bad.actions).toBeNull();
    expect(bad.body).toContain('Helion could not read the proposed actions');
    expect(parseActions('```helion-actions\nnot json\n```').body).toContain('could not read');
    expect(parseActions('```helion-actions\n[{"do":"update","item":"WS-1"}]\n```').body).toContain('an update changes the title, summary or parent');
    expect(parseActions('```helion-actions\n[{"do":"create","level":"epic","title":"A"}]\n```').body).toContain('0.level');
    expect(parseActions('```helion-actions\n[{"do":"create","ref":"a","title":"A"},{"do":"create","ref":"a","title":"B"}]\n```').actions).toBeNull();
  });

  it('survives code fences inside doc content', () => {
    const content = '# Spec\n\n```ts\nconst x = 1;\n```\n';
    const text = `Writing it.\n\n\`\`\`helion-actions\n${JSON.stringify([{ do: 'write_doc', item: 'WS-1', path: 'spec.md', content }], null, 2)}\n\`\`\`\n\nDone.`;
    const out = parseActions(text);
    expect(out.actions?.[0]).toMatchObject({ do: 'write_doc', content, mode: 'append' });
    expect(out.body).toBe('Writing it.\n\n\n\nDone.');
  });

  it('never writes outside work item docs, the glossary and docs/', () => {
    const write = (path: string, item?: string) => parseActions(`\`\`\`helion-actions\n${JSON.stringify([{ do: 'write_doc', path, content: 'x', ...(item ? { item } : {}) }])}\n\`\`\``).actions;
    for (const bad of ['/docs/METHOD.md', '/AGENTS.md', '/CLAUDE.md', '/.claude/agents/builder.md', '/docs/../AGENTS.md', '/skills/grill/SKILL.md']) expect(write(bad), bad).toBeNull();
    expect(write('../../AGENTS.md', 'WS-1')).toBeNull();
    expect(write('.hidden.md', 'WS-1')).toBeNull();
    expect(write('/GLOSSARY.md')).not.toBeNull();
    expect(write('/docs/adr/0003-chats.md')).not.toBeNull();
    expect(write('notes/brief.md', 'WS-1')).not.toBeNull();
  });
});
