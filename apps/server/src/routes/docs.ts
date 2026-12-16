import type { FastifyInstance, FastifyRequest } from 'fastify';
import JSZip from 'jszip';
import { z } from 'zod';
import { sql } from '../db.ts';
import { httpError, projectIdFromKey, requireProject } from '../auth.ts';
import { getOrCreateArtifact, snapshot, writeVersion, type Artifact } from '../artifacts.ts';
import { openDocText } from '../collab.ts';
import { publish } from '../hub.ts';
import { logActivity } from '../activity.ts';
import { applyRoleRules, assertRoles, flowRoleUses, listRoles } from '../roles.ts';
import { getLibraryItem, listLibrary, parseFrontmatter, type LibraryType } from '../library.ts';
import { exportFiles } from '../export.ts';
import { encrypt } from '../crypto.ts';
import { DEFAULT_MODELS } from '../agents/providers.ts';
import { config } from '../config.ts';
import type { FlowDef } from '../domain.ts';
import { assertCanWriteDoc, contextDocAt, docWriteRefusal, linksOf, roleNames } from '../context.ts';

async function loadArtifact(req: FastifyRequest, id: string, min: 'viewer' | 'editor' = 'viewer', opts: { deleting?: boolean } = {}) {
  const [a] = await sql<Artifact[]>`select * from artifacts where id = ${id}`;
  if (!a) throw httpError(404, 'Artifact not found');
  const { user, member } = await requireProject(req, a.project_id, min);
  // Changing a context doc (saving, snapshotting, deleting) needs one of its editor roles.
  if (min === 'editor') await assertCanWriteDoc(a.project_id, a.work_item_id, a.path, user.id, opts);
  return { a, user, member };
}

export function docRoutes(app: FastifyInstance) {
  // ---- artifacts ----
  app.get('/api/projects/:key/artifacts', async (req) => {
    const pid = await projectIdFromKey((req.params as { key: string }).key);
    await requireProject(req, pid);
    return sql`
      select a.id, a.path, a.kind, a.title, a.version, a.updated_at, a.work_item_id, w.number as work_item_number, w.slug as work_item_slug,
        w.title as work_item_title, length(a.content)::int as size, u.name as updated_by_name
      from artifacts a left join work_items w on w.id = a.work_item_id left join users u on u.id = a.updated_by
      where a.project_id = ${pid} order by w.number nulls first, a.path`;
  });

  app.post('/api/projects/:key/artifacts', async (req) => {
    const pid = await projectIdFromKey((req.params as { key: string }).key);
    const { user } = await requireProject(req, pid, 'editor');
    const body = z.object({ path: z.string().regex(/^[\w./-]+\.md$/, 'A relative path ending in .md'), work_item_id: z.string().uuid().nullish(), content: z.string().default('') }).parse(req.body);
    await assertCanWriteDoc(pid, body.work_item_id ?? null, body.path.replace(/^\/+/, ''), user.id);
    const a = await getOrCreateArtifact(pid, body.work_item_id ?? null, body.path.replace(/^\/+/, ''), user.id);
    if (body.content) await writeVersion(a.id, body.content, { userId: user.id, source: 'human', note: 'created' });
    await logActivity({ projectId: pid, workItemId: body.work_item_id, userId: user.id, action: 'artifact.created', summary: `created ${body.path}` });
    return a;
  });

  app.get('/api/artifacts/:id', async (req) => {
    const { a, user } = await loadArtifact(req, (req.params as { id: string }).id);
    const versions = await sql`
      select v.version, v.source, v.note, v.created_at, u.name as created_by_name, v.run_id from artifact_versions v
      left join users u on u.id = v.created_by where v.artifact_id = ${a.id} order by v.version desc`;
    const reads = await sql`select r.version, r.read_at, u.name, u.id as user_id from artifact_reads r join users u on u.id = r.user_id where r.artifact_id = ${a.id}`;
    const live = openDocText(a.id);
    const [last] = await sql`select content from artifact_versions where artifact_id = ${a.id} order by version desc limit 1`;
    const current = live ?? a.content;
    const { ydoc: _y, ...rest } = a as Artifact & { ydoc?: unknown };
    // Context docs: who keeps it and whether this person may change it. Links: where it points, and what points here.
    const ctx = await contextDocAt(a.project_id, a.work_item_id, a.path);
    const refusal = ctx ? await docWriteRefusal(a.project_id, a.work_item_id, a.path, user.id) : null;
    const context = ctx ? { title: ctx.title, purpose: ctx.purpose, include: ctx.include, editors: ctx.editors, editor_names: await roleNames(a.project_id, ctx.editors), can_edit: !refusal } : null;
    const [{ key: project_key }] = await sql`select key from projects where id = ${a.project_id}`;
    return { ...rest, project_key, content: current, versions, reads, unsaved: !!last && last.content !== current, context, ...(await linksOf(a.project_id, { ...a, content: current })) };
  });

  app.put('/api/artifacts/:id', async (req) => {
    const { a, user } = await loadArtifact(req, (req.params as { id: string }).id, 'editor');
    const body = z.object({ content: z.string(), base_version: z.number().optional(), note: z.string().optional() }).parse(req.body);
    if (body.base_version !== undefined && body.base_version !== a.version) throw httpError(409, `Conflict: the artifact is at v${a.version}, you edited v${body.base_version}`);
    const out = await writeVersion(a.id, body.content, { userId: user.id, source: 'human', note: body.note });
    await logActivity({ projectId: a.project_id, workItemId: a.work_item_id, userId: user.id, action: 'artifact.version', summary: `saved ${a.path} v${out.version}` });
    return { version: out.version };
  });

  app.post('/api/artifacts/:id/snapshot', async (req) => {
    const { a, user } = await loadArtifact(req, (req.params as { id: string }).id, 'editor');
    const { note } = z.object({ note: z.string().optional() }).parse(req.body ?? {});
    const out = await snapshot(a.id, user.id, note);
    if (out.version !== a.version) await logActivity({ projectId: a.project_id, workItemId: a.work_item_id, userId: user.id, action: 'artifact.version', summary: `saved ${a.path} v${out.version}${note ? ' - ' + note : ''}` });
    return { version: out.version };
  });

  app.post('/api/artifacts/:id/read', async (req) => {
    const { a, user } = await loadArtifact(req, (req.params as { id: string }).id);
    await sql`
      insert into artifact_reads (artifact_id, user_id, version) values (${a.id}, ${user.id}, ${a.version})
      on conflict (artifact_id, user_id) do update set version = greatest(artifact_reads.version, excluded.version), read_at = now()`;
    return { version: a.version };
  });

  app.get('/api/artifacts/:id/versions/:v', async (req) => {
    const { id, v } = req.params as { id: string; v: string };
    const { a } = await loadArtifact(req, id);
    const [row] = await sql`select * from artifact_versions where artifact_id = ${a.id} and version = ${Number(v)}`;
    if (!row) throw httpError(404, 'Version not found');
    return row;
  });

  app.delete('/api/artifacts/:id', async (req) => {
    const { a, user } = await loadArtifact(req, (req.params as { id: string }).id, 'editor', { deleting: true });
    await sql`delete from artifacts where id = ${a.id}`;
    await logActivity({ projectId: a.project_id, workItemId: a.work_item_id, userId: user.id, action: 'artifact.deleted', summary: `deleted ${a.path}` });
    publish({ projectId: a.project_id, type: 'artifact.deleted', id: a.id, workItemId: a.work_item_id ?? undefined });
    return { ok: true };
  });

  // ---- comments ----
  app.get('/api/artifacts/:id/comments', async (req) => {
    const { a } = await loadArtifact(req, (req.params as { id: string }).id);
    return sql`select c.*, u.name as user_name from comments c left join users u on u.id = c.user_id where c.artifact_id = ${a.id} order by c.created_at`;
  });
  app.post('/api/artifacts/:id/comments', async (req) => {
    const { a, user } = await loadArtifact(req, (req.params as { id: string }).id);
    const body = z.object({ body: z.string().min(1), quote: z.string().optional() }).parse(req.body);
    const [c] = await sql`insert into comments (project_id, work_item_id, artifact_id, user_id, body, quote) values (${a.project_id}, ${a.work_item_id}, ${a.id}, ${user.id}, ${body.body}, ${body.quote ?? null}) returning *`;
    await logActivity({ projectId: a.project_id, workItemId: a.work_item_id, userId: user.id, action: 'comment.created', summary: `commented on ${a.path}: ${body.body.slice(0, 80)}` });
    publish({ projectId: a.project_id, type: 'comment.created', id: a.id, workItemId: a.work_item_id ?? undefined });
    return c;
  });
  app.patch('/api/comments/:id', async (req) => {
    const [c] = await sql`select * from comments where id = ${(req.params as { id: string }).id}`;
    if (!c) throw httpError(404, 'Comment not found');
    await requireProject(req, c.project_id, 'editor');
    const { resolved } = z.object({ resolved: z.boolean() }).parse(req.body);
    await sql`update comments set resolved = ${resolved} where id = ${c.id}`;
    publish({ projectId: c.project_id, type: 'comment.created', id: c.artifact_id, workItemId: c.work_item_id ?? undefined });
    return { ok: true };
  });

  // ---- library: skills, agents, flows, roles, prompts ----
  app.get('/api/projects/:key/library', async (req) => {
    const pid = await projectIdFromKey((req.params as { key: string }).key);
    await requireProject(req, pid);
    const items = await listLibrary(pid, (req.query as { type?: LibraryType }).type);
    const roles = items.some((it) => it.type === 'flow') ? await listRoles(pid) : [];
    return items.map((it) => {
      const out = { ...it, meta: { ...it.meta, ...parseFrontmatter(it.content).meta } };
      if (it.type !== 'flow') return out;
      // effective: the flow as the project runs it, with its roles' rules applied. content stays the editable flow.
      try { return { ...out, effective: JSON.stringify(applyRoleRules(JSON.parse(it.content), roles)) }; } catch { return out; }
    });
  });

  app.put('/api/projects/:key/library/:type/:name', async (req) => {
    const { key, type, name } = req.params as { key: string; type: LibraryType; name: string };
    const pid = await projectIdFromKey(key);
    const { user } = await requireProject(req, pid, 'admin');
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(name)) throw httpError(400, 'Name: lowercase kebab-case, max 64 characters');
    if (!['skill', 'agent', 'flow', 'prompt'].includes(type)) throw httpError(400, type === 'role' ? 'Roles are edited under People & roles: card, rules and all' : `Unknown type ${type}`);
    const body = z.object({ content: z.string().min(1), description: z.string().optional() }).parse(req.body);
    let description = body.description ?? '';
    const meta: Record<string, unknown> = {};
    if (type === 'flow') {
      let flow: FlowDef;
      try {
        flow = JSON.parse(body.content);
      } catch {
        throw httpError(400, 'A flow must be valid JSON');
      }
      if (!Array.isArray(flow.steps) || !flow.steps.length) throw httpError(400, 'A flow needs at least one step');
      const ids = new Set<string>();
      for (const s of flow.steps) {
        if (!s.id || ids.has(s.id)) throw httpError(400, `Step ids must be unique (${s.id})`);
        ids.add(s.id);
        if (s.kind === 'gate' && !s.gate?.signers?.length) throw httpError(400, `Gate ${s.id} needs signers`);
      }
      flow.key = name;
      await assertRoles(pid, [...flowRoleUses(flow).keys()]);
      body.content = JSON.stringify(flow, null, 2);
      description = description || flow.when || '';
      const builtin = await getLibraryItem(pid, 'flow', name);
      meta.doc = builtin?.meta?.doc ?? '';
    } else if (type === 'skill' || type === 'agent') {
      const fm = parseFrontmatter(body.content).meta;
      if (!fm.name || fm.name !== name) throw httpError(400, `Frontmatter "name" must be "${name}"`);
      if (!fm.description) throw httpError(400, 'Frontmatter needs a description (what it does and when to use it)');
      if (String(fm.description).length > 1024) throw httpError(400, 'Description is over 1024 characters');
      description = String(fm.description);
    }
    await sql`
      insert into library_items (project_id, type, name, description, content, meta, updated_by)
      values (${pid}, ${type}, ${name}, ${description}, ${body.content}, ${sql.json(meta as never)}, ${user.id})
      on conflict (coalesce(project_id, '00000000-0000-0000-0000-000000000000'::uuid), type, name)
      do update set content = excluded.content, description = excluded.description, meta = excluded.meta, updated_by = excluded.updated_by, updated_at = now()`;
    await logActivity({ projectId: pid, userId: user.id, action: 'library.saved', summary: `customized ${type} ${name}` });
    publish({ projectId: pid, type: 'library.updated' });
    return { ok: true };
  });

  app.delete('/api/projects/:key/library/:type/:name', async (req) => {
    const { key, type, name } = req.params as { key: string; type: LibraryType; name: string };
    const pid = await projectIdFromKey(key);
    const { user } = await requireProject(req, pid, 'admin');
    await sql`delete from library_items where project_id = ${pid} and type = ${type} and name = ${name}`;
    await logActivity({ projectId: pid, userId: user.id, action: 'library.reset', summary: `reset ${type} ${name} to the built-in` });
    publish({ projectId: pid, type: 'library.updated' });
    return { ok: true };
  });

  // ---- AI providers ----
  app.get('/api/projects/:key/providers', async (req) => {
    const pid = await projectIdFromKey((req.params as { key: string }).key);
    await requireProject(req, pid);
    const rows = await sql`select id, name, kind, base_url, models, (api_key_enc is not null) as has_key, created_at from ai_providers where project_id = ${pid} order by created_at`;
    return rows.map((r) => ({ ...r, env_key: (r.kind === 'anthropic' && !!config.anthropicApiKey) || (r.kind === 'openai' && !!config.openaiApiKey) || (r.kind === 'copilot' && !!config.copilotGithubToken), defaults: DEFAULT_MODELS[r.kind as keyof typeof DEFAULT_MODELS] }));
  });

  // The mock has no base URL: a value left over from another kind must not fail the form. Blank means none.
  // For Copilot the field is the GitHub Enterprise host, so a bare host (octocorp.ghe.com) is accepted.
  const cleanBaseUrl = (v: unknown) => {
    if (!v || typeof v !== 'object') return v;
    const b = v as { kind?: string; base_url?: unknown };
    let url = typeof b.base_url === 'string' ? b.base_url.trim() : b.base_url;
    if (b.kind === 'copilot' && typeof url === 'string' && url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
    return { ...b, base_url: b.kind === 'mock' || url === '' ? null : url };
  };
  const providerBody = z.preprocess(cleanBaseUrl, z.object({
    name: z.string().min(1),
    kind: z.enum(['anthropic', 'openai', 'openai_compatible', 'copilot', 'mock']),
    base_url: z.string().url().nullish(),
    models: z.object({ strong: z.string().optional(), mid: z.string().optional(), fast: z.string().optional() }).default({}),
    api_key: z.string().optional(),
  }));

  app.post('/api/projects/:key/providers', async (req) => {
    const pid = await projectIdFromKey((req.params as { key: string }).key);
    const { user } = await requireProject(req, pid, 'admin');
    const b = providerBody.parse(req.body);
    const [row] = await sql`
      insert into ai_providers (project_id, name, kind, base_url, models, api_key_enc)
      values (${pid}, ${b.name}, ${b.kind}, ${b.base_url || null}, ${sql.json(b.models)}, ${b.api_key ? encrypt(b.api_key) : null}) returning id`;
    await logActivity({ projectId: pid, userId: user.id, action: 'provider.added', summary: `added AI provider ${b.name} (${b.kind})` });
    return row;
  });

  app.put('/api/projects/:key/providers/:id', async (req) => {
    const { key, id } = req.params as { key: string; id: string };
    const pid = await projectIdFromKey(key);
    await requireProject(req, pid, 'admin');
    const b = providerBody.parse(req.body);
    await sql`
      update ai_providers set name = ${b.name}, kind = ${b.kind}, base_url = ${b.base_url || null}, models = ${sql.json(b.models)},
        api_key_enc = ${b.api_key ? encrypt(b.api_key) : sql`api_key_enc`}
      where id = ${id} and project_id = ${pid}`;
    return { ok: true };
  });

  app.delete('/api/projects/:key/providers/:id', async (req) => {
    const { key, id } = req.params as { key: string; id: string };
    const pid = await projectIdFromKey(key);
    await requireProject(req, pid, 'admin');
    await sql`delete from ai_providers where id = ${id} and project_id = ${pid}`;
    return { ok: true };
  });

  // ---- export: the way of working as repo files ----
  app.get('/api/projects/:key/export.zip', async (req, reply) => {
    const key = (req.params as { key: string }).key;
    const pid = await projectIdFromKey(key);
    await requireProject(req, pid);
    const files = await exportFiles(pid, { serverUrl: serverUrl(req) });
    const zip = new JSZip();
    for (const [p, c] of Object.entries(files)) zip.file(p, c);
    const buf = await zip.generateAsync({ type: 'nodebuffer' });
    reply.header('content-type', 'application/zip').header('content-disposition', `attachment; filename="${key.toLowerCase()}-helion.zip"`);
    return reply.send(buf);
  });

  app.get('/api/projects/:key/export/files', async (req) => {
    const pid = await projectIdFromKey((req.params as { key: string }).key);
    await requireProject(req, pid);
    const files = await exportFiles(pid, { serverUrl: serverUrl(req) });
    return Object.keys(files).sort();
  });
}

export function serverUrl(req: FastifyRequest) {
  return process.env.PUBLIC_API_URL || `${req.protocol}://${req.headers['x-forwarded-host'] ?? req.headers.host}`;
}
