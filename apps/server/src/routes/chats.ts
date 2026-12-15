// Workspace chats: start a conversation with the elephant in a project, not about one work item,
// and let it propose new horizons, arcs and rays or doc changes that you apply.
// A chat is personal: only the person who started it sees it.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql } from '../db.ts';
import { httpError, projectIdFromKey, requireProject, requireUser } from '../auth.ts';
import { startRun } from '../agents/runner.ts';
import { decideActions } from '../actions.ts';
import { publish } from '../hub.ts';
import { loadItem } from './work.ts';

async function loadChat(req: FastifyRequest, id: string, min: 'viewer' | 'editor' = 'viewer') {
  const user = requireUser(req);
  const [chat] = await sql`select * from chats where id = ${id}`;
  // Someone else's chat reads as missing, like a project you are not in.
  if (!chat || chat.created_by !== user.id) throw httpError(404, 'Chat not found');
  const { member } = await requireProject(req, chat.project_id, min);
  return { chat, user, member };
}

const STALE = '30 minutes';

const titleFrom = (body: string) => {
  const line = body.replace(/\s+/g, ' ').trim();
  return line.length > 60 ? `${line.slice(0, 57).trimEnd()}…` : line;
};

export function chatRoutes(app: FastifyInstance) {
  app.get('/api/chats', async (req) => {
    const user = requireUser(req);
    return sql`
      select c.id, c.title, c.created_at, c.updated_at, p.id as project_id, p.key as project_key, p.name as project_name,
        (select json_build_object('body', left(m.body, 200), 'agent', m.user_id is null, 'at', m.created_at)
           from messages m where m.chat_id = c.id order by m.created_at desc limit 1) as last_message,
        exists (select 1 from messages m where m.chat_id = c.id and m.actions_status = 'proposed') as has_proposals
      from chats c join projects p on p.id = c.project_id
      join project_members pm on pm.project_id = c.project_id and pm.user_id = ${user.id}
      where c.created_by = ${user.id} order by c.updated_at desc limit 100`;
  });

  app.post('/api/projects/:key/chats', async (req) => {
    const pid = await projectIdFromKey((req.params as { key: string }).key);
    const { user } = await requireProject(req, pid, 'editor');
    const body = z.object({ title: z.string().trim().max(200).optional() }).parse(req.body ?? {});
    const [chat] = await sql`insert into chats (project_id, created_by, title) values (${pid}, ${user.id}, ${body.title || 'New chat'}) returning *`;
    return chat;
  });

  app.get('/api/chats/:id', async (req) => {
    const { chat, member } = await loadChat(req, (req.params as { id: string }).id);
    const [project] = await sql`select id, key, name from projects where id = ${chat.project_id}`;
    const [running] = await sql`select id from agent_runs where chat_id = ${chat.id} and status = 'running' order by created_at desc limit 1`;
    return { ...chat, project, running_run_id: running?.id ?? null, me: member };
  });

  app.patch('/api/chats/:id', async (req) => {
    const { chat } = await loadChat(req, (req.params as { id: string }).id);
    const { title } = z.object({ title: z.string().trim().min(1).max(200) }).parse(req.body);
    await sql`update chats set title = ${title}, updated_at = now() where id = ${chat.id}`;
    return { ok: true };
  });

  app.delete('/api/chats/:id', async (req) => {
    const { chat } = await loadChat(req, (req.params as { id: string }).id);
    await sql`delete from chats where id = ${chat.id}`;
    return { ok: true };
  });

  app.get('/api/chats/:id/messages', async (req) => {
    const { chat } = await loadChat(req, (req.params as { id: string }).id);
    return sql`select m.*, u.name as user_name from messages m left join users u on u.id = m.user_id where m.chat_id = ${chat.id} order by m.created_at`;
  });

  // Every message in a chat goes to the elephant: it is a conversation with the agent, not the team.
  app.post('/api/chats/:id/messages', async (req) => {
    const { chat, user } = await loadChat(req, (req.params as { id: string }).id, 'editor');
    const body = z.object({ body: z.string().trim().min(1), ask: z.object({ skill: z.string().optional(), providerId: z.string().uuid().optional() }).optional() }).parse(req.body);
    // One answer at a time. Claimed atomically; a claim older than the longest answer is from a crash and expires.
    const [claimed] = await sql`
      update chats set answering_since = now(), updated_at = now()
      where id = ${chat.id} and (answering_since is null or answering_since < now() - ${STALE}::interval)
      returning id`;
    if (!claimed) throw httpError(409, 'The elephant is still answering');
    await sql`
      update agent_runs set status = 'failed', error = 'Interrupted (the server stopped before it finished)', finished_at = now()
      where chat_id = ${chat.id} and status = 'running' and harness is null`;
    const [m] = await sql`insert into messages (chat_id, user_id, body) values (${chat.id}, ${user.id}, ${body.body}) returning *`;
    if (chat.title === 'New chat') await sql`update chats set title = ${titleFrom(body.body)} where id = ${chat.id}`;
    publish({ projectId: chat.project_id, type: 'message.created', id: m.id, data: { chatId: chat.id }, userId: user.id });
    try {
      await startRun({ projectId: chat.project_id, chatId: chat.id, agent: 'elephant', skill: body.ask?.skill, providerId: body.ask?.providerId, chat: true, userId: user.id });
    } catch (e) {
      await sql`update chats set answering_since = null where id = ${chat.id}`;
      throw e;
    }
    return m;
  });

  // Apply or dismiss what the elephant proposed in one message, in a chat or a work item thread.
  app.post('/api/messages/:id/actions', async (req) => {
    const id = (req.params as { id: string }).id;
    const [m] = await sql`select id, chat_id, work_item_id, actions_status from messages where id = ${id}`;
    if (!m) throw httpError(404, 'Message not found');
    const { user } = m.chat_id ? await loadChat(req, m.chat_id, 'editor') : await loadItem(req, m.work_item_id, 'editor');
    if (!m.actions_status) throw httpError(400, 'This message proposes no changes');
    const { decision } = z.object({ decision: z.enum(['apply', 'dismiss']) }).parse(req.body);
    return decideActions(m.id, decision, user.id);
  });
}
