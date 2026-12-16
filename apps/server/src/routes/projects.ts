import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { logActivity } from '../activity.ts';
import { httpError, membership, projectIdFromKey, requireProject, requireUser } from '../auth.ts';
import { randomToken } from '../crypto.ts';
import { sql } from '../db.ts';
import { CONTEXT_INCLUDE, EMPTY_RULES, ROLE_COLORS, ROLE_KEY, STAGES } from '../domain.ts';
import { publish } from '../hub.ts';
import { ensureProjectDocs } from '../artifacts.ts';
import { CONTEXT_DOC_PATH, contextPath, assertRoles, assertRules, builtinRoles, listRoles, presetRoles, roleSuggestions, roleUsage, seedRoles } from '../roles.ts';
import { contextDocs, ensureContextArtifacts, seedContextDocs } from '../context.ts';

const roleList = z.array(z.string()).default([]);
const roleFields = z.object({
  label: z.string().trim().min(1).max(16),
  name: z.string().trim().min(1).max(60),
  description: z.string().max(500).default(''),
  color: z.enum(ROLE_COLORS).default('stone'),
  card: z.string().max(20000).optional(),
  rules: z.object({
    signs: z.array(z.string().trim().min(1)).default([]),
    maySign: z.array(z.string().trim().min(1)).default([]),
    ownsStages: z.array(z.enum(STAGES)).default([]),
    produces: z.array(z.object({ path: z.string().trim().min(1), stage: z.enum(STAGES), title: z.string().optional(), optional: z.boolean().optional() })).default([]),
    flows: z.array(z.string()).default([]),
    context: z.array(z.object({ path: z.string().trim().min(1).transform(contextPath), title: z.string().optional(), include: z.enum(CONTEXT_INCLUDE).optional() })).default([]),
  }).optional(),
});
const access = z.enum(['admin', 'editor', 'viewer']);

export function projectRoutes(app: FastifyInstance) {
  app.get('/api/projects', async (req) => {
    const user = requireUser(req);
    return sql`
      select p.id, p.key, p.name, p.description, p.created_at, m.access, m.roles,
        (select coalesce(json_agg(json_build_object('key', r.key, 'label', r.label, 'name', r.name, 'color', r.color) order by r.position), '[]') from project_roles r where r.project_id = p.id) as role_defs,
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
    await seedRoles(p.id);
    await assertRoles(p.id, body.roles);
    await sql`insert into project_members (project_id, user_id, access, roles) values (${p.id}, ${user.id}, 'admin', ${body.roles.length ? body.roles : ['po', 'dev']})`;
    await sql`insert into ai_providers (project_id, name, kind, models) values (${p.id}, 'Offline mock', 'mock', ${sql.json({ strong: 'mock-strong', mid: 'mock-mid', fast: 'mock-fast' })})`;
    await ensureProjectDocs(p.id, user.id);
    await seedContextDocs(p.id);
    await logActivity({ projectId: p.id, userId: user.id, action: 'project.created', summary: `created project ${key}` });
    return p;
  });

  app.get('/api/projects/:key', async (req) => {
    const id = await projectIdFromKey((req.params as { key: string }).key);
    const { member } = await requireProject(req, id);
    const [p] = await sql`select * from projects where id = ${id}`;
    return { ...p, me: member, roles: await listRoles(id) };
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

  // Roles: each project defines its own hats, starting from the preset.
  // ---- context docs: the project's own list; role-owned ones come from role rules ----
  app.get('/api/projects/:key/context', async (req) => {
    const id = await projectIdFromKey((req.params as { key: string }).key);
    const { user, member } = await requireProject(req, id);
    const docs = await contextDocs(id);
    return docs.map((d) => ({ ...d, can_edit: member.access !== 'viewer' && (!d.editors.length || member.roles.some((r) => d.editors.includes(r))) && !!user }));
  });

  app.put('/api/projects/:key/context', async (req) => {
    const id = await projectIdFromKey((req.params as { key: string }).key);
    const { user } = await requireProject(req, id, 'admin');
    const docs = z.array(z.object({
      path: z.string().trim().min(1).transform(contextPath).refine((p) => CONTEXT_DOC_PATH.test(p), 'A markdown path under context/, like context/project.md'),
      title: z.string().trim().max(80).default(''),
      purpose: z.string().trim().max(300).default(''),
      editors: z.array(z.string()).default([]),
      include: z.enum(CONTEXT_INCLUDE).default('always'),
    })).max(50).parse(req.body);
    if (new Set(docs.map((d) => d.path)).size !== docs.length) throw httpError(400, 'Each context doc once');
    await assertRoles(id, [...new Set(docs.flatMap((d) => d.editors))]);
    const before = await sql`select path, editors from context_docs where project_id = ${id}`;
    await sql.begin(async (tx) => {
      await tx`delete from context_docs where project_id = ${id}`;
      for (const [i, d] of docs.entries())
        await tx`insert into context_docs (project_id, path, title, purpose, editors, include, position) values (${id}, ${d.path}, ${d.title}, ${d.purpose}, ${d.editors}, ${d.include}, ${i})`;
    });
    await ensureContextArtifacts(id);
    // Who may change which doc is a policy change: log it in full.
    const changes = docs.filter((d) => JSON.stringify(before.find((b) => b.path === d.path)?.editors ?? null) !== JSON.stringify(d.editors))
      .map((d) => `${d.path} editors: ${d.editors.join(', ') || 'anyone with edit access'}`);
    const removed = before.filter((b) => !docs.some((d) => d.path === b.path)).map((b) => `${b.path} is no longer a context doc`);
    await logActivity({ projectId: id, userId: user.id, action: 'context.updated', summary: `updated the context docs${[...changes, ...removed].length ? `: ${[...changes, ...removed].join('; ')}` : ''}` });
    publish({ projectId: id, type: 'project.updated' });
    return contextDocs(id);
  });

  app.get('/api/projects/:key/roles', async (req) => {
    const id = await projectIdFromKey((req.params as { key: string }).key);
    await requireProject(req, id);
    const roles = await listRoles(id);
    return { roles, usage: await roleUsage(id), suggestions: roleSuggestions(roles), preset: presetRoles().map((r) => r.key), stages: STAGES };
  });

  app.post('/api/projects/:key/roles', async (req) => {
    const id = await projectIdFromKey((req.params as { key: string }).key);
    const { user } = await requireProject(req, id, 'admin');
    const body = roleFields.extend({ color: z.enum(ROLE_COLORS).optional(), key: z.string().trim().toLowerCase().regex(ROLE_KEY, 'Key: a lowercase letter, then letters, digits or dashes (max 24)') }).parse(req.body);
    const [dupe] = await sql`select 1 from project_roles where project_id = ${id} and key = ${body.key}`;
    if (dupe) throw httpError(409, `Role ${body.key} already exists`);
    // A built-in role brings its card and rules along, unless the request gives its own.
    const builtin = builtinRoles().find((b) => b.key === body.key);
    const card = body.card ?? builtin?.card ?? `# ${body.name}\n\n${body.description}\n`;
    const rules = { ...EMPTY_RULES, ...(body.rules ?? builtin?.rules ?? {}) };
    const description = body.description || builtin?.description || '';
    const color = body.color ?? builtin?.color ?? 'stone';
    assertRules(rules);
    const [{ next }] = await sql`select coalesce(max(position) + 1, 0)::int as next from project_roles where project_id = ${id}`;
    const [r] = await sql`
      insert into project_roles (project_id, key, label, name, description, color, card, rules, position)
      values (${id}, ${body.key}, ${body.label}, ${body.name}, ${description}, ${color}, ${card}, ${sql.json(rules as never)}, ${next})
      returning key, label, name, description, color, card, rules, position`;
    await logActivity({ projectId: id, userId: user.id, action: 'role.created', summary: `added the ${body.name} role (${body.key})${rules.context.length ? `, keeper of ${rules.context.map((c) => c.path).join(', ')}` : ''}` });
    await ensureContextArtifacts(id);
    // A role that comes with rules changes the effective flows, so open work picks it up now.
    if (Object.values(rules).some((v) => Array.isArray(v) && v.length)) {
      const { recompute } = await import('../workitems.ts');
      for (const { id: wid } of await sql`select id from work_items where project_id = ${id} and status = 'active' and flow_key <> 'none'`) await recompute(wid);
    }
    publish({ projectId: id, type: 'project.updated' });
    return r;
  });

  app.patch('/api/projects/:key/roles/:role', async (req) => {
    const { key, role } = req.params as { key: string; role: string };
    const id = await projectIdFromKey(key);
    const { user } = await requireProject(req, id, 'admin');
    const body = roleFields.partial().extend({ position: z.number().int().optional() }).parse(req.body);
    if (body.rules) assertRules({ ...EMPTY_RULES, ...body.rules });
    const [prev] = await sql`select rules from project_roles where project_id = ${id} and key = ${role}`;
    const keptBefore: string[] = (prev?.rules?.context ?? []).map((c: { path: string }) => c.path);
    const keptAfter = body.rules ? body.rules.context.map((c) => c.path) : keptBefore;
    const keeperChange = [...keptAfter.filter((p) => !keptBefore.includes(p)).map((p) => `now keeps ${p}`), ...keptBefore.filter((p) => !keptAfter.includes(p)).map((p) => `no longer keeps ${p}`)];
    const [r] = await sql`
      update project_roles set label = coalesce(${body.label ?? null}, label), name = coalesce(${body.name ?? null}, name),
        description = coalesce(${body.description ?? null}, description), color = coalesce(${body.color ?? null}, color),
        position = coalesce(${body.position ?? null}, position), card = coalesce(${body.card ?? null}, card),
        rules = coalesce(${body.rules ? sql.json(body.rules as never) : null}, rules)
      where project_id = ${id} and key = ${role} returning key, label, name, description, color, card, rules, position`;
    if (r && body.rules) await ensureContextArtifacts(id);
    if (r && body.rules) {
      // New required steps or signers apply to open work at once: bring its steps up to date.
      const { recompute } = await import('../workitems.ts');
      for (const { id: wid } of await sql`select id from work_items where project_id = ${id} and status = 'active' and flow_key <> 'none'`) await recompute(wid);
    }
    if (!r) throw httpError(404, `No role ${role}`);
    await logActivity({ projectId: id, userId: user.id, action: 'role.updated', summary: `updated the ${r.name} role (${role})${body.rules ? ', including its flow rules' : ''}${keeperChange.length ? `; ${keeperChange.join(', ')}` : ''}` });
    publish({ projectId: id, type: 'project.updated' });
    return r;
  });

  // A role a flow still signs with cannot go: its gates could never be approved.
  app.delete('/api/projects/:key/roles/:role', async (req) => {
    const { key, role } = req.params as { key: string; role: string };
    const id = await projectIdFromKey(key);
    const { user } = await requireProject(req, id, 'admin');
    const use = (await roleUsage(id))[role];
    const signs = (use?.flows ?? []).filter((u) => u.as === 'signer');
    if (signs.length)
      throw httpError(409, `${role} still signs ${signs.map((u) => `${u.title} in ${u.flow}`).join(', ')}. Change those flows in the Library first.`);
    // Removing a keeper could leave a context doc nobody may change, or open it to everyone: change its keepers first.
    const keeps = await sql`select path from context_docs where project_id = ${id} and ${role} = any(editors)`;
    if (keeps.length) throw httpError(409, `${role} still keeps ${keeps.map((k) => k.path).join(', ')}. Change the keepers under Settings → Context docs first.`);
    const [own] = await sql`select rules from project_roles where project_id = ${id} and key = ${role}`;
    const carded: string[] = (own?.rules?.context ?? []).map((c: { path: string }) => c.path);
    if (carded.length) throw httpError(409, `${role} keeps ${carded.join(', ')} through its card. Hand those to another role (or the project's list) first, so no doc opens up or locks.`);
    const [r] = await sql`delete from project_roles where project_id = ${id} and key = ${role} returning name`;
    if (!r) throw httpError(404, `No role ${role}`);
    await sql`update project_members set roles = array_remove(roles, ${role}) where project_id = ${id}`;
    await sql`update invites set roles = array_remove(roles, ${role}) where project_id = ${id} and accepted_by is null`;
    await logActivity({ projectId: id, userId: user.id, action: 'role.deleted', summary: `removed the ${r.name} role (${role})` });
    publish({ projectId: id, type: 'project.updated' });
    publish({ projectId: id, type: 'members.updated' });
    return { ok: true };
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
    await assertRoles(id, body.roles);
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
    await assertRoles(id, body.roles);
    const token = randomToken(18);
    const [inv] = await sql`insert into invites (project_id, email, access, roles, token, created_by) values (${id}, ${body.email ?? null}, ${body.access}, ${body.roles}, ${token}, ${user.id}) returning *`;
    await logActivity({ projectId: id, userId: user.id, action: 'invite.created', summary: `invited ${body.email ?? 'someone'} as ${body.roles.join(', ') || body.access}` });
    publish({ projectId: id, type: 'members.updated' });
    return inv;
  });

  app.get('/api/invites/:token', async (req) => {
    const [inv] = await sql`
      select i.access, i.roles, i.email, p.name as project_name, p.key as project_key, i.accepted_by,
        (select coalesce(json_agg(json_build_object('key', r.key, 'label', r.label, 'name', r.name, 'color', r.color) order by r.position), '[]') from project_roles r where r.project_id = p.id) as role_defs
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
