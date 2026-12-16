import { assertAreas, effectiveAreas, referencesFor } from '../sources.ts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql } from '../db.ts';
import { httpError, projectIdFromKey, requireProject } from '../auth.ts';
import { HARNESS_INFO } from '../runners/jobs.ts';
import { AGENTS, PHASES, STAGES, GATES, LEVELS, LEVEL_KEYS, type Level } from '../domain.ts';
import { getFlow } from '../library.ts';
import { presetRoles } from '../roles.ts';
import { releaseId } from '../releases.ts';
import { MATURITY, cut, grow, revive, startProof } from '../growth.ts';
import { ancestors, reparent, createSlices, createWorkItem, getWorkItem, iterate, moveToStage, recompute, setStepStatus } from '../workitems.ts';
import { gateChecks, gatesForItem, signGate } from '../gates.ts';
import { CONTEXT_POLICY, startRun } from '../agents/runner.ts';
import { publish } from '../hub.ts';
import { logActivity } from '../activity.ts';
import { getOrCreateArtifact, resolvePath, writeVersion } from '../artifacts.ts';
import { assertCanWriteDoc } from '../context.ts';

export async function loadItem(req: FastifyRequest, id: string, min: 'viewer' | 'editor' | 'admin' = 'viewer') {
  const w = await getWorkItem(id);
  const { user, member } = await requireProject(req, w.project_id, min);
  return { w, user, member };
}

export function workRoutes(app: FastifyInstance) {
  app.get('/api/meta', async () => ({ levels: LEVELS, rolePreset: presetRoles(), agents: AGENTS, phases: PHASES, stages: STAGES, gates: GATES, contextPolicy: CONTEXT_POLICY, harnesses: HARNESS_INFO }));

  app.get('/api/projects/:key/work-items', async (req) => {
    const id = await projectIdFromKey((req.params as { key: string }).key);
    await requireProject(req, id);
    const q = req.query as { status?: string; parent?: string };
    return sql`
      select w.*, u.name as assignee_name, p.number as parent_number,
        (select count(*)::int from work_items c where c.parent_id = w.id) as children,
        (select count(*)::int from work_items c where c.parent_id = w.id and c.status = 'done') as children_done,
        (select json_agg(json_build_object('step_id', g.step_id, 'gate_key', g.gate_key, 'status', g.status)) from gates g where g.work_item_id = w.id) as gates,
        (select s.step_id from work_item_steps s where s.work_item_id = w.id and s.status = 'active' limit 1) as active_step,
        (select json_agg(json_build_object('kind', l.kind, 'external_id', l.external_id, 'url', l.url, 'state', l.state)) from external_links l where l.work_item_id = w.id) as links,
        (select count(*)::int from agent_runs r where r.work_item_id = w.id and r.status = 'running') as running,
        (select version from releases x where x.id = w.found_in) as found_in_version,
        (select version from releases x where x.id = w.fixed_in) as fixed_in_version,
        (select version from releases x where x.id = w.shipped_in) as shipped_in_version
      from work_items w left join users u on u.id = w.assignee_id left join work_items p on p.id = w.parent_id
      where w.project_id = ${id}
        ${q.status === 'all' ? sql`` : q.status ? sql`and w.status = ${q.status}` : sql`and w.status <> 'dropped'`}
      order by w.position, w.number`;
  });

  app.post('/api/projects/:key/work-items', async (req) => {
    const pid = await projectIdFromKey((req.params as { key: string }).key);
    const { user } = await requireProject(req, pid, 'editor');
    const body = z.object({
      title: z.string().min(1).max(200),
      summary: z.string().default(''),
      flow_key: z.string().default(''),
      tier: z.enum(['lite', 'standard', 'risky']).optional(),
      parent_id: z.string().uuid().nullish(),
      level: z.enum(LEVEL_KEYS as [Level, ...Level[]]).optional(),
      areas: z.array(z.string()).default([]),
      maturity: z.enum(MATURITY).optional(),
    }).parse(req.body);
    await assertAreas(pid, body.areas);
    const w = await createWorkItem({ projectId: pid, userId: user.id, title: body.title, summary: body.summary, flowKey: body.flow_key, tier: body.tier, parentId: body.parent_id, level: body.level, maturity: body.maturity });
    if (body.areas.length) await sql`update work_items set areas = ${body.areas} where id = ${w.id}`;
    return { ...w, areas: body.areas };
  });

  app.get('/api/work-items/:id', async (req) => {
    const { w, member } = await loadItem(req, (req.params as { id: string }).id);
    const flow = await getFlow(w.project_id, w.flow_key);
    const steps = await sql`select s.*, u.name as updated_by_name from work_item_steps s left join users u on u.id = s.updated_by where work_item_id = ${w.id}`;
    const artifacts = await sql`
      select a.id, a.path, a.kind, a.title, a.version, a.updated_at, a.work_item_id, length(a.content)::int as size,
        (select version from artifact_reads r where r.artifact_id = a.id and r.user_id = ${req.user!.id}) as my_read_version
      from artifacts a where a.work_item_id = ${w.id} or (a.project_id = ${w.project_id} and a.work_item_id is null and a.path not like 'docs/adr/0000%')
      order by a.work_item_id nulls last, a.path`;
    const children = await sql`
      select c.id, c.number, c.title, c.stage, c.status, c.flow_key, c.level, u.name as assignee_name,
        (select count(*)::int from work_items g where g.parent_id = c.id and g.status <> 'dropped') as children,
        (select count(*)::int from work_items g where g.parent_id = c.id and g.status = 'done') as children_done
      from work_items c left join users u on u.id = c.assignee_id where c.parent_id = ${w.id} and c.status <> 'dropped' order by c.position, c.number`;
    const parent = w.parent_id ? (await sql`select id, number, title from work_items where id = ${w.parent_id}`)[0] : null;
    const links = await sql`
      select l.id, l.kind, l.external_id, l.url, l.title, l.state, l.in_context, l.fetched_at, l.artifact_path, length(l.content)::int as chars, s.name as source
      from external_links l left join integrations s on s.id = l.source_id where l.work_item_id = ${w.id} order by l.updated_at desc`;
    const inherited = (await referencesFor(w, { content: false, onlyInContext: false })).filter((r) => r.origin !== 'this item');
    const sources = await sql`select id, kind, name, purposes from integrations where project_id = ${w.project_id} order by kind, name`;
    const [project] = await sql`select key, name from projects where id = ${w.project_id}`;
    const [assignee] = w.assignee_id ? await sql`select id, name from users where id = ${w.assignee_id}` : [null];
    const rel = async (rid: string | null) => (rid ? (await sql`select version, status from releases where id = ${rid}`)[0] ?? null : null);
    const releases = { found_in: await rel(w.found_in), fixed_in: await rel(w.fixed_in), shipped_in: await rel(w.shipped_in) };
    return { ...w, releases, project, assignee, flow, steps, gates: await gatesForItem(w.id), artifacts, children, parent, ancestors: await ancestors(w), links, inherited_refs: inherited, sources, effective_areas: await effectiveAreas(w), me: member };
  });

  app.patch('/api/work-items/:id', async (req) => {
    const { w, user } = await loadItem(req, (req.params as { id: string }).id, 'editor');
    const body = z.object({
      title: z.string().min(1).optional(),
      summary: z.string().optional(),
      assignee_id: z.string().uuid().nullable().optional(),
      tier: z.enum(['lite', 'standard', 'risky']).optional(),
      status: z.enum(['active', 'dropped', 'done']).optional(),
      position: z.number().optional(),
      parent_id: z.string().uuid().nullable().optional(),
      areas: z.array(z.string()).optional(),
      // Releases by version ("1.4.0"); null clears.
      found_in: z.string().nullable().optional(),
      fixed_in: z.string().nullable().optional(),
      shipped_in: z.never({ message: 'Shipped in is stamped when the release ships; set Fixed in instead' }).optional(),
    }).parse(req.body);
    if (body.areas) await assertAreas(w.project_id, body.areas);
    const found = await releaseId(w.project_id, body.found_in);
    const fixed = await releaseId(w.project_id, body.fixed_in);
    if (body.status === 'done' && w.level !== 'spark') throw httpError(400, 'Only sparks are ticked done; everything else finishes through its flow or its children');
    if (body.parent_id !== undefined) await reparent(w, body.parent_id, user.id);
    await sql`
      update work_items set title = coalesce(${body.title ?? null}, title), summary = coalesce(${body.summary ?? null}, summary),
        assignee_id = ${body.assignee_id === undefined ? sql`assignee_id` : body.assignee_id},
        tier = coalesce(${body.tier ?? null}, tier), status = coalesce(${body.status ?? null}, status),
        position = coalesce(${body.position ?? null}, position), areas = coalesce(${body.areas ?? null}, areas),
        found_in = ${found === undefined ? sql`found_in` : found}, fixed_in = ${fixed === undefined ? sql`fixed_in` : fixed}, updated_at = now()
      where id = ${w.id}`;
    if (body.status) await recompute(w.id);
    const changed = Object.keys(body).filter((k) => k !== 'position' && k !== 'parent_id');
    if (changed.length) await logActivity({ projectId: w.project_id, workItemId: w.id, userId: user.id, action: 'work_item.updated', summary: `updated ${changed.join(', ')} of #${w.number}` });
    if (body.tier === 'risky' && w.tier !== 'risky') await logActivity({ projectId: w.project_id, workItemId: w.id, userId: user.id, action: 'work_item.escalated', summary: `#${w.number} is now tier risky: use the risky-release flow for its release` });
    publish({ projectId: w.project_id, type: 'work_item.updated', id: w.id });
    return { ok: true };
  });

  app.post('/api/work-items/:id/steps/:stepId', async (req) => {
    const { id, stepId } = req.params as { id: string; stepId: string };
    const { w, user } = await loadItem(req, id, 'editor');
    const { status, note } = z.object({ status: z.enum(['todo', 'active', 'done', 'skipped']), note: z.string().optional() }).parse(req.body);
    const flow = await getFlow(w.project_id, w.flow_key);
    const step = flow.steps.find((s) => s.id === stepId);
    if (!step) throw httpError(404, 'Unknown step');
    return setStepStatus(w, step, status, user.id, note);
  });

  app.post('/api/work-items/:id/move', async (req) => {
    const { w, user } = await loadItem(req, (req.params as { id: string }).id, 'editor');
    const { stage } = z.object({ stage: z.string() }).parse(req.body);
    return moveToStage(w, await getFlow(w.project_id, w.flow_key), stage, user.id);
  });

  // Ideas grow: idea -> proof -> committed, proofs of concept under an idea, and cut with a reason.
  app.post('/api/work-items/:id/grow', async (req) => {
    const { w, user } = await loadItem(req, (req.params as { id: string }).id, 'editor');
    const { to } = z.object({ to: z.enum(MATURITY) }).parse(req.body);
    return grow(w, to, user.id);
  });
  app.post('/api/work-items/:id/proofs', async (req) => {
    const { w, user } = await loadItem(req, (req.params as { id: string }).id, 'editor');
    const body = z.object({ title: z.string().trim().min(1).max(200), summary: z.string().optional() }).parse(req.body);
    return startProof(w, body, user.id);
  });
  app.post('/api/work-items/:id/cut', async (req) => {
    const { w, user } = await loadItem(req, (req.params as { id: string }).id, 'editor');
    const { reason } = z.object({ reason: z.string().trim().min(3, 'Say why it is cut: the reason is what we keep') }).parse(req.body);
    return cut(w, reason, user.id);
  });
  app.post('/api/work-items/:id/revive', async (req) => {
    const { w, user } = await loadItem(req, (req.params as { id: string }).id, 'editor');
    return revive(w, user.id);
  });

  // Noon loop: send the work back from verify to build with a reason everyone (and the builder) can read.
  app.post('/api/work-items/:id/iterate', async (req) => {
    const { w, user, member } = await loadItem(req, (req.params as { id: string }).id, 'editor');
    const { reason } = z.object({ reason: z.string().trim().min(3, 'Say why it goes back') }).parse(req.body);
    const roles = member?.roles?.length ? ` (${member.roles.join('/').toUpperCase()})` : '';
    return iterate(w, await getFlow(w.project_id, w.flow_key), reason, user.id, `${user.name}${roles}`);
  });

  app.post('/api/work-items/:id/slices', async (req) => {
    const { w, user } = await loadItem(req, (req.params as { id: string }).id, 'editor');
    const created = await createSlices(w, user.id);
    await recompute(w.id);
    return { created: created.length };
  });

  // Gates
  app.get('/api/work-items/:id/gates/:stepId/checks', async (req) => {
    const { id, stepId } = req.params as { id: string; stepId: string };
    const { w, user } = await loadItem(req, id);
    const step = (await getFlow(w.project_id, w.flow_key)).steps.find((s) => s.id === stepId);
    if (!step?.gate) throw httpError(404, 'Not a gate');
    return gateChecks(w, step, user.id);
  });

  app.post('/api/work-items/:id/gates/:stepId', async (req, reply) => {
    const { id, stepId } = req.params as { id: string; stepId: string };
    const { w, user, member } = await loadItem(req, id, 'editor');
    const body = z.object({ role: z.string(), decision: z.enum(['approve', 'reject']), comment: z.string().optional(), override_reason: z.string().optional() }).parse(req.body);
    const step = (await getFlow(w.project_id, w.flow_key)).steps.find((s) => s.id === stepId);
    if (!step) throw httpError(404, 'Unknown step');
    try {
      return await signGate({ w, step, userId: user.id, userName: user.name, userRoles: member.roles, role: body.role, decision: body.decision, comment: body.comment, overrideReason: body.override_reason });
    } catch (e) {
      const err = e as Error & { statusCode?: number; checks?: unknown };
      if (err.checks) return reply.code(412).send({ error: err.message, checks: err.checks });
      throw e;
    }
  });

  // Thread: humans and the elephant
  app.get('/api/work-items/:id/messages', async (req) => {
    const { w } = await loadItem(req, (req.params as { id: string }).id);
    return sql`
      select m.*, u.name as user_name from messages m left join users u on u.id = m.user_id
      where m.work_item_id = ${w.id} order by m.created_at`;
  });

  app.post('/api/work-items/:id/messages', async (req) => {
    const { w, user } = await loadItem(req, (req.params as { id: string }).id, 'editor');
    const body = z.object({ body: z.string().min(1), ask: z.object({ skill: z.string().optional(), providerId: z.string().optional() }).optional() }).parse(req.body);
    const [m] = await sql`insert into messages (work_item_id, user_id, body) values (${w.id}, ${user.id}, ${body.body}) returning *`;
    publish({ projectId: w.project_id, type: 'message.created', id: m.id, workItemId: w.id });
    if (body.ask) await startRun({ projectId: w.project_id, workItemId: w.id, agent: 'elephant', skill: body.ask.skill, providerId: body.ask.providerId, chat: true, userId: user.id });
    return m;
  });

  app.post('/api/messages/:id/save', async (req) => {
    const [m] = await sql`select * from messages where id = ${(req.params as { id: string }).id}`;
    if (!m) throw httpError(404, 'Message not found');
    if (!m.work_item_id) throw httpError(400, 'Chat messages are not saved by hand: ask the elephant to write the doc, then apply its proposal');
    const { w, user } = await loadItem(req, m.work_item_id, 'editor');
    const { path, mode } = z.object({ path: z.string().min(1), mode: z.enum(['append', 'replace']).default('append') }).parse(req.body);
    const r = await resolvePath(w.project_id, w, path);
    await assertCanWriteDoc(w.project_id, r.workItemId, r.path, user.id);
    const a = await getOrCreateArtifact(w.project_id, r.workItemId, r.path, user.id);
    const [cur] = await sql`select content from artifacts where id = ${a.id}`;
    const content = mode === 'append' && cur.content.trim() ? `${cur.content.trimEnd()}\n\n${m.body}\n` : `${m.body}\n`;
    await writeVersion(a.id, content, { userId: user.id, source: 'human', note: 'saved from thread' });
    return { artifactId: a.id };
  });

  // Agent runs
  app.post('/api/work-items/:id/runs', async (req) => {
    const { w, user } = await loadItem(req, (req.params as { id: string }).id, 'editor');
    const body = z.object({
      stepId: z.string().optional(),
      agent: z.enum(AGENTS).default('elephant'),
      skill: z.string().optional(),
      modes: z.array(z.string()).optional(),
      providerId: z.string().uuid().optional(),
      instructions: z.string().optional(),
      target: z.string().optional(),
      harness: z.string().optional(),
      runnerId: z.string().uuid().optional(),
      source: z.string().optional(),
    }).parse(req.body);
    return startRun({ projectId: w.project_id, workItemId: w.id, ...body, userId: user.id });
  });

  app.get('/api/projects/:key/runs', async (req) => {
    const pid = await projectIdFromKey((req.params as { key: string }).key);
    await requireProject(req, pid);
    const q = req.query as { workItem?: string };
    return sql`
      select r.id, r.work_item_id, r.step_id, r.agent, r.skill, r.mode, r.provider_label, r.model, r.status, r.verdict, r.error, r.harness, r.result,
        r.tokens_in, r.tokens_out, r.created_at, r.finished_at, r.artifact_id, r.context, u.name as created_by_name, w.number as work_item_number, w.title as work_item_title,
        a.path as artifact_path
      from agent_runs r left join users u on u.id = r.created_by left join work_items w on w.id = r.work_item_id left join artifacts a on a.id = r.artifact_id
      where r.project_id = ${pid} ${q.workItem ? sql`and r.work_item_id = ${q.workItem}` : sql``}
        and (r.context->>'chat' is null or r.created_by = ${req.user!.id})
      order by r.created_at desc limit 100`;
  });

  app.get('/api/runs/:id', async (req) => {
    const [r] = await sql`select * from agent_runs where id = ${(req.params as { id: string }).id}`;
    if (!r) throw httpError(404, 'Run not found');
    const { user } = await requireProject(req, r.project_id);
    // A chat is private: so is what the elephant read and answered in it.
    if (r.context?.chat && r.created_by !== user.id) throw httpError(404, 'Run not found');
    return r;
  });

  // Inbox: what is waiting for me across projects (gates for my roles, runs to accept, assigned items)
  app.get('/api/inbox', async (req) => {
    const user = req.user;
    if (!user) throw httpError(401, 'Sign in first');
    const gates = await gatesWaitingFor(user.id);
    const assigned = await sql`
      select w.id, w.number, w.title, w.stage, p.key as project_key from work_items w join projects p on p.id = w.project_id
      where w.assignee_id = ${user.id} and w.status = 'active' order by w.updated_at desc limit 50`;
    const myRuns = await sql`
      select r.id, r.agent, r.skill, r.status, r.verdict, r.created_at, w.number, w.title, p.key as project_key, r.work_item_id
      from agent_runs r join projects p on p.id = r.project_id left join work_items w on w.id = r.work_item_id
      where r.created_by = ${user.id} order by r.created_at desc limit 10`;
    return { gates, assigned, runs: myRuns };
  });

  // Workspace sidebar: every open work item I am involved in (created, assigned, wrote in its thread, or a gate waits for my role).
  app.get('/api/my-work', async (req) => {
    const user = req.user;
    if (!user) throw httpError(401, 'Sign in first');
    const all = (req.query as { status?: string }).status === 'all';
    const gates = await gatesWaitingFor(user.id);
    const gateItems = [...new Set(gates.map((g) => g.work_item_id))];
    const rows = await sql`
      select w.id, w.number, w.title, w.level, w.stage, w.status, w.flow_key, w.parent_id, w.updated_at,
        p.id as project_id, p.key as project_key, p.name as project_name,
        coalesce(w.assignee_id = ${user.id}, false) as assigned,
        coalesce(w.created_by = ${user.id}, false) as created,
        exists (select 1 from messages m where m.work_item_id = w.id and m.user_id = ${user.id}) as in_thread,
        (select json_build_object('body', left(m.body, 200), 'author', coalesce(u.name, m.agent), 'agent', m.user_id is null, 'at', m.created_at)
           from messages m left join users u on u.id = m.user_id where m.work_item_id = w.id order by m.created_at desc limit 1) as last_message
      from work_items w
      join projects p on p.id = w.project_id
      join project_members pm on pm.project_id = w.project_id and pm.user_id = ${user.id}
      where ${all ? sql`w.status <> 'dropped'` : sql`w.status = 'active'`}
        and (w.assignee_id = ${user.id} or w.created_by = ${user.id} or w.id = any(${gateItems}::uuid[])
          or exists (select 1 from messages m where m.work_item_id = w.id and m.user_id = ${user.id}))
      order by greatest(w.updated_at, (select max(m.created_at) from messages m where m.work_item_id = w.id)) desc
      limit 300`;
    const out = rows.map((r) => {
      const at = r.last_message ? new Date(r.last_message.at) : new Date(0);
      const last = new Date(Math.max(at.getTime(), new Date(r.updated_at).getTime()));
      return { ...r, needs_me: gates.filter((g) => g.work_item_id === r.id).map((g) => ({ step_id: g.step_id, title: g.title_step, roles: g.my_roles })), last_activity: last.toISOString() };
    });
    return out.sort((a, b) => b.last_activity.localeCompare(a.last_activity));
  });
}

/** Gates on active steps that one of my roles signs and I have not signed yet, across my projects. */
async function gatesWaitingFor(userId: string) {
  const memberships = await sql`select m.project_id, m.roles, p.key, p.name from project_members m join projects p on p.id = m.project_id where m.user_id = ${userId}`;
  const gates: (Record<string, unknown> & { work_item_id: string; step_id: string; title_step?: string; my_roles: string[] })[] = [];
  for (const m of memberships) {
    const rows = await sql`
      select g.step_id, g.gate_key, g.status, w.id as work_item_id, w.number, w.title, w.flow_key, w.stage
      from gates g join work_items w on w.id = g.work_item_id join work_item_steps s on s.work_item_id = w.id and s.step_id = g.step_id
      where w.project_id = ${m.project_id} and w.status = 'active' and g.status <> 'approved' and s.status = 'active'`;
    for (const r of rows) {
      const flow = await getFlow(m.project_id, r.flow_key);
      const step = flow.steps.find((s) => s.id === r.step_id);
      const roles = [...(step?.gate?.signers ?? []), ...(step?.gate?.optionalSigners ?? [])].filter((x) => (m.roles as string[]).includes(x));
      if (!roles.length) continue;
      const [signed] = await sql`select 1 from gate_signoffs s join gates g on g.id = s.gate_id where g.work_item_id = ${r.work_item_id} and g.step_id = ${r.step_id} and s.user_id = ${userId}`;
      if (!signed) gates.push({ ...r, work_item_id: r.work_item_id, step_id: r.step_id, project_key: m.key, project_name: m.name, title_step: step?.title, my_roles: roles });
    }
  }
  return gates;
}
