import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { logActivity } from '../activity.ts';
import { httpError, membership, projectIdFromKey, requireProject, requireUser } from '../auth.ts';
import { randomToken } from '../crypto.ts';
import { sql } from '../db.ts';
import { ROLES } from '../domain.ts';
import { publish } from '../hub.ts';
import { ensureProjectDocs } from '../artifacts.ts';

const roleList = z.array(z.enum(ROLES)).default([]);
const access = z.enum(['admin', 'editor', 'viewer']);

export function projectRoutes(app: FastifyInstance) {
  app.get('/api/projects', async (req) => {
    const user = requireUser(req);
    return sql`
      select p.id, p.key, p.name, p.description, p.created_at, m.access, m.roles,
        (select count(*)::int from work_items w where w.project_id = p.id and w.status = 'active') as active_items
      from projects p left join project_members m on m.project_id = p.id and m.user_id = ${user.id}
      where m.user_id is not null or ${user.is_admin}
      order by p.created_at`;
  });

  app.post('/api/projects', async (req) => {
    const user = requireUser(req);
    const body = z.object({
      key: z.string().regex(/^[A-Za-z][A-Za-z0-9]{1,9}$/, '2-10 letters/digits, starting with a letter'),
      name: z.string().min(1),
      description: z.string().default(''),
      roles: roleList,
    }).parse(req.body);
    const key = body.key.toUpperCase();
    const [dupe] = await sql`select 1 from projects where key = ${key}`;
    if (dupe) throw httpError(409, `Key ${key} is taken`);
    const [p] = await sql`insert into projects (key, name, description, created_by) values (${key}, ${body.name}, ${body.description}, ${user.id}) returning *`;
    await sql`insert into project_members (project_id, user_id, access, roles) values (${p.id}, ${user.id}, 'admin', ${body.roles.length ? body.roles : ['po', 'dev']})`;
    await sql`insert into ai_providers (project_id, name, kind, models) values (${p.id}, 'Offline mock', 'mock', ${sql.json({ strong: 'mock-strong', mid: 'mock-mid', fast: 'mock-fast' })})`;
    await ensureProjectDocs(p.id, user.id);
    await logActivity({ projectId: p.id, userId: user.id, action: 'project.created', summary: `created project ${key}` });
    return p;
  });

  app.get('/api/projects/:key', async (req) => {
    const id = await projectIdFromKey((req.params as { key: string }).key);
    const { member } = await requireProject(req, id);
    const [p] = await sql`select * from projects where id = ${id}`;
    return { ...p, me: member };
  });

  app.patch('/api/projects/:key', async (req) => {
    const id = await projectIdFromKey((req.params as { key: string }).key);
    const { user } = await requireProject(req, id, 'admin');
    const body = z.object({ name: z.string().min(1).optional(), description: z.string().optional(), settings: z.record(z.unknown()).optional() }).parse(req.body);
    const [p] = await sql`
      update projects set name = coalesce(${body.name ?? null}, name), description = coalesce(${body.description ?? null}, description),
        settings = settings || ${sql.json((body.settings ?? {}) as never)}
      where id = ${id} returning *`;
    await logActivity({ projectId: id, userId: user.id, action: 'project.updated', summary: 'updated project settings' });
    publish({ projectId: id, type: 'project.updated' });
    return p;
  });

  // Members and roles
  app.get('/api/projects/:key/members', async (req) => {
    const id = await projectIdFromKey((req.params as { key: string }).key);
    await requireProject(req, id);
    const members = await sql`
      select u.id, u.name, u.email, m.access, m.roles from project_members m join users u on u.id = m.user_id
      where m.project_id = ${id} order by u.name`;
    const invites = await sql`select id, email, access, roles, token, created_at from invites where project_id = ${id} and accepted_by is null order by created_at desc`;
    return { members, invites };
  });

  app.put('/api/projects/:key/members/:userId', async (req) => {
    const { key, userId } = req.params as { key: string; userId: string };
    const id = await projectIdFromKey(key);
    const { user } = await requireProject(req, id, 'admin');
    const body = z.object({ access, roles: roleList }).parse(req.body);
    if (userId === user.id && body.access !== 'admin') {
      const [{ admins }] = await sql`select count(*)::int as admins from project_members where project_id = ${id} and access = 'admin'`;
      if (admins <= 1) throw httpError(400, 'A project needs at least one admin');
    }
    await sql`
      insert into project_members (project_id, user_id, access, roles) values (${id}, ${userId}, ${body.access}, ${body.roles})
      on conflict (project_id, user_id) do update set access = excluded.access, roles = excluded.roles`;
    const [u] = await sql`select name from users where id = ${userId}`;
    await logActivity({ projectId: id, userId: user.id, action: 'member.updated', summary: `set ${u?.name ?? 'member'} to ${body.access} (${body.roles.join(', ') || 'no roles'})` });
    publish({ projectId: id, type: 'members.updated' });
    return { ok: true };
  });

  app.delete('/api/projects/:key/members/:userId', async (req) => {
    const { key, userId } = req.params as { key: string; userId: string };
    const id = await projectIdFromKey(key);
    const { user } = await requireProject(req, id, 'admin');
    await sql`delete from project_members where project_id = ${id} and user_id = ${userId}`;
    await logActivity({ projectId: id, userId: user.id, action: 'member.removed', summary: 'removed a member' });
    publish({ projectId: id, type: 'members.updated' });
    return { ok: true };
  });

  app.post('/api/projects/:key/invites', async (req) => {
    const id = await projectIdFromKey((req.params as { key: string }).key);
    const { user } = await requireProject(req, id, 'admin');
    const body = z.object({ email: z.string().email().optional(), access, roles: roleList }).parse(req.body);
    const token = randomToken(18);
    const [inv] = await sql`insert into invites (project_id, email, access, roles, token, created_by) values (${id}, ${body.email ?? null}, ${body.access}, ${body.roles}, ${token}, ${user.id}) returning *`;
    await logActivity({ projectId: id, userId: user.id, action: 'invite.created', summary: `invited ${body.email ?? 'someone'} as ${body.roles.join(', ') || body.access}` });
    publish({ projectId: id, type: 'members.updated' });
    return inv;
  });

  app.get('/api/invites/:token', async (req) => {
    const [inv] = await sql`
      select i.access, i.roles, i.email, p.name as project_name, p.key as project_key, i.accepted_by
      from invites i join projects p on p.id = i.project_id where i.token = ${(req.params as { token: string }).token}`;
    if (!inv) throw httpError(404, 'Invite not found');
    return inv;
  });

  app.post('/api/invites/:token/accept', async (req) => {
    const user = requireUser(req);
    const [inv] = await sql`select * from invites where token = ${(req.params as { token: string }).token} and accepted_by is null`;
    if (!inv) throw httpError(404, 'Invite not found or already used');
    const existing = await membership(inv.project_id, user.id);
    if (!existing) await sql`insert into project_members (project_id, user_id, access, roles) values (${inv.project_id}, ${user.id}, ${inv.access}, ${inv.roles})`;
    await sql`update invites set accepted_by = ${user.id} where id = ${inv.id}`;
    const [p] = await sql`select key from projects where id = ${inv.project_id}`;
    await logActivity({ projectId: inv.project_id, userId: user.id, action: 'invite.accepted', summary: `${user.name} joined` });
    publish({ projectId: inv.project_id, type: 'members.updated' });
    return { key: p.key };
  });

  app.get('/api/projects/:key/activity', async (req) => {
    const id = await projectIdFromKey((req.params as { key: string }).key);
    await requireProject(req, id);
    const q = req.query as { workItem?: string; before?: string };
    return sql`
      select a.*, u.name as actor_name, w.number as work_item_number, w.title as work_item_title
      from activity a left join users u on u.id = a.actor_user_id left join work_items w on w.id = a.work_item_id
      where a.project_id = ${id}
        ${q.workItem ? sql`and a.work_item_id = ${q.workItem}` : sql``}
        ${q.before ? sql`and a.id < ${q.before}` : sql``}
      order by a.id desc limit 100`;
  });
}
