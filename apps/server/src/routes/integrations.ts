import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql } from '../db.ts';
import { httpError, projectIdFromKey, requireProject } from '../auth.ts';
import { encrypt } from '../crypto.ts';
import { logActivity } from '../activity.ts';
import { publish } from '../hub.ts';
import { upsertLink, bitbucket, describeSource, fetchReference, getIntegration, getSource, github, isInstallationSource, jiraApi, requirePurpose, searchSource, testSource, verifyGithubSignature, type Kind, type Remote, type Source } from '../integrations/index.ts';
import { getOrCreateArtifact, slugify, writeVersion } from '../artifacts.ts';
import { loadItem } from './work.ts';
import { exportFiles } from '../export.ts';
import { serverUrl } from './docs.ts';
import { getWorkItem } from '../workitems.ts';

const KINDS = ['github', 'jira', 'bitbucket', 'confluence'] as const;
const REQUIRED: Record<Kind, string[]> = { github: ['owner', 'repo'], jira: ['base_url', 'email', 'project_key'], bitbucket: ['workspace', 'repo_slug'], confluence: ['base_url'] };
const PURPOSES = z.array(z.enum(['context', 'work', 'tracker'])).min(1);
const WORK_KINDS = ['github_pr', 'github_issue', 'bitbucket_pr', 'bitbucket_issue'];
const MAX_REF = 200_000;
/** Config keys that link a source to a GitHub App installation: only Connect GitHub sets them (R3). */
const PROTECTED_IDS = ['installation_id', 'repository_id'];

/** References (pages, files, issues, URLs): attached per item (or to the project), with a content snapshot. */
export async function upsertRef(projectId: string, workItemId: string | null, kind: string, r: Remote, sourceId: string | null, inContext: boolean) {
  const content = r.content ? r.content.slice(0, MAX_REF) : null;
  // The zero uuid is a literal, not a parameter: a bound value inside the ON CONFLICT target stops matching the unique index
  // once Postgres plans the statement generically (work/0002).
  const [l] = await sql`
    insert into external_links (project_id, work_item_id, kind, external_id, url, title, state, meta, source_id, in_context, content, fetched_at)
    values (${projectId}, ${workItemId}, ${kind}, ${r.external_id}, ${r.url}, ${r.title}, ${r.state}, ${sql.json((r.meta ?? {}) as never)}, ${sourceId},
            ${inContext}, ${content}, ${content == null ? null : sql`now()`})
    on conflict (project_id, coalesce(work_item_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(source_id, '00000000-0000-0000-0000-000000000000'::uuid), kind, external_id) where kind not in ('github_pr', 'github_issue', 'bitbucket_pr', 'bitbucket_issue')
    do update set url = excluded.url, title = excluded.title, state = excluded.state, meta = excluded.meta, in_context = excluded.in_context,
      content = coalesce(excluded.content, external_links.content), fetched_at = coalesce(excluded.fetched_at, external_links.fetched_at), updated_at = now()
    returning *`;
  publish({ projectId, type: workItemId ? 'work_item.updated' : 'project.updated', id: workItemId ?? undefined });
  return l;
}

/** Attach something to a work item or the project: a PR/issue number, a page, a file path, an issue key or a URL. */
async function attach(projectId: string, workItemId: string | null, body: { kind?: string; ref: string; source?: string; title?: string; in_context?: boolean }) {
  const ref = body.ref.trim();
  if (body.kind === 'url' || (!body.source && /^https?:\/\//.test(ref) && !body.kind)) {
    return upsertRef(projectId, workItemId, 'url', { external_id: ref, url: ref, title: body.title ?? ref, state: '' }, null, false);
  }
  const kindOf = body.kind?.split('_')[0] as Kind | undefined;
  const s = body.source ? await getSource(projectId, body.source) : await getIntegration(projectId, kindOf ?? 'github');
  const num = ref.match(/(\d+)\/?$/)?.[1] ?? ref;
  if (body.kind === 'github_pr') return upsertLink(projectId, workItemId, 'github_pr', await github.getPR(s, num), s.id);
  if (body.kind === 'github_issue') return upsertLink(projectId, workItemId, 'github_issue', await github.getIssue(s, num), s.id);
  if (body.kind === 'bitbucket_pr') return upsertLink(projectId, workItemId, 'bitbucket_pr', await bitbucket.getPR(s, num), s.id);
  const { kind, remote } = await fetchReference(s, ref);
  return upsertRef(projectId, workItemId, kind, remote, s.id, body.in_context ?? (s.purposes.includes('context') && kind !== 'jira_issue'));
}

const attachBody = z.object({
  kind: z.enum(['github_pr', 'github_issue', 'bitbucket_pr', 'jira_issue', 'confluence_page', 'repo_file', 'url']).optional(),
  ref: z.string().min(1), source: z.string().optional(), title: z.string().optional(), in_context: z.boolean().optional(),
});

/** Ticket text for an external tracker: the ticket, or the brief/spec, plus a link back. */
async function ticketBody(w: { id: string; number: number; slug: string; summary: string }, link: string) {
  const docs = await sql`select path, content from artifacts where work_item_id = ${w.id} and path in ('ticket.md','report.md','spec.md','brief.md')`;
  const order = ['ticket.md', 'report.md', 'spec.md', 'brief.md'];
  const main = order.map((p) => docs.find((d) => d.path === p)).find(Boolean);
  return `${main?.content ?? w.summary}\n\n---\nManaged in Helion: ${link}\nArtifacts: work/${w.number}-${w.slug}/`;
}

async function linkFor(req: FastifyRequest, access?: 'editor') {
  const [l] = await sql`select * from external_links where id = ${(req.params as { id: string }).id}`;
  if (!l) throw httpError(404, 'Link not found');
  const { user } = await requireProject(req, l.project_id, access);
  return { l, user };
}

/** Where to push work items: the named kind, else the only tracker source. */
async function trackerFor(projectId: string, kind?: 'github' | 'jira' | 'bitbucket'): Promise<Source> {
  if (kind) return getIntegration(projectId, kind);
  const rows = await sql`select name from integrations where project_id = ${projectId} and 'tracker' = any(purposes)`;
  if (rows.length !== 1) throw httpError(400, rows.length ? `Several trackers (${rows.map((r) => r.name).join(', ')}): say which source` : 'No tracker source: mark a Jira, GitHub or Bitbucket source as a tracker');
  return getSource(projectId, rows[0].name);
}

export function integrationRoutes(app: FastifyInstance) {
  // ---- Sources: any number per kind, by name ----
  app.get('/api/projects/:key/sources', async (req) => {
    const pid = await projectIdFromKey((req.params as { key: string }).key);
    await requireProject(req, pid);
    const rows = await sql`select id, kind, name, purposes, notes, config, (secret_enc is not null) as has_secret, created_at from integrations where project_id = ${pid} order by kind, name`;
    const refs = await sql`select id, kind, title, url, state, in_context, fetched_at, source_id, artifact_path, length(content) as chars from external_links where project_id = ${pid} and work_item_id is null order by title`;
    return { items: rows, references: refs, webhook: `${serverUrl(req)}/api/hooks/github/${pid}` };
  });

  const sourceBody = z.object({
    kind: z.enum(KINDS), name: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'Name: lowercase letters, digits and dashes (backend, mobile-app, specs)'),
    purposes: PURPOSES, notes: z.string().max(500).default(''), config: z.record(z.string()), secret: z.string().optional(),
  });

  app.post('/api/projects/:key/sources', async (req) => {
    const pid = await projectIdFromKey((req.params as { key: string }).key);
    const { user } = await requireProject(req, pid, 'admin');
    const body = sourceBody.parse(req.body);
    // R3 (E3.1): installation sources only come from Connect GitHub.
    if (PROTECTED_IDS.some((k) => k in body.config)) throw httpError(400, 'Use Connect GitHub to add app sources');
    for (const f of REQUIRED[body.kind]) if (!body.config[f]) throw httpError(400, `${body.kind} needs ${f}`);
    const [dupe] = await sql`select 1 from integrations where project_id = ${pid} and name = ${body.name}`;
    if (dupe) throw httpError(409, `A source named ${body.name} exists`);
    const [s] = await sql`
      insert into integrations (project_id, kind, name, purposes, notes, config, secret_enc)
      values (${pid}, ${body.kind}, ${body.name}, ${body.purposes}, ${body.notes}, ${sql.json(body.config)}, ${body.secret ? encrypt(body.secret) : null})
      returning id, kind, name, purposes, notes, config`;
    await logActivity({ projectId: pid, userId: user.id, action: 'source.added', summary: `connected ${describeSource(s as never)}` });
    publish({ projectId: pid, type: 'project.updated' });
    return s;
  });

  app.put('/api/projects/:key/sources/:id', async (req) => {
    const { key, id } = req.params as { key: string; id: string };
    const pid = await projectIdFromKey(key);
    const { user } = await requireProject(req, pid, 'admin');
    const body = sourceBody.omit({ kind: true }).parse(req.body);
    const [cur] = await sql`select kind, name, purposes, config from integrations where project_id = ${pid} and id = ${id}`;
    if (!cur) throw httpError(404, 'Source not found');
    // R3 (E3.2): the link to an installation or repository can't be added or changed on any source.
    for (const k of PROTECTED_IDS) if (k in body.config && body.config[k] !== cur.config[k]) throw httpError(400, `${k} can't be changed. Use Connect GitHub to link a repository`);
    let config = body.config;
    let secret = body.secret;
    if (isInstallationSource(cur as never)) {
      // E3.3: only name, purposes, notes and base branch can change. Everything else stays as stored.
      if (secret) throw httpError(400, 'App sources have no token to change');
      for (const k of ['owner', 'repo', 'api_url', 'clone_url']) {
        if (k in body.config && (body.config[k] ?? '') !== (cur.config[k] ?? '')) throw httpError(400, `${k} can't be changed on an app source. Use Connect GitHub to link another repository`);
      }
      const added = body.purposes.filter((p) => p !== 'context' && !(cur.purposes as string[]).includes(p));
      if (added.length) throw httpError(400, 'Reconnect to make this a work or tracker source');
      config = { ...cur.config };
      if (body.config.base_branch) config.base_branch = body.config.base_branch;
      else delete config.base_branch;
      secret = undefined;
    } else {
      for (const f of REQUIRED[cur.kind as Kind]) if (!config[f]) throw httpError(400, `${cur.kind} needs ${f}`);
    }
    const [s] = await sql`
      update integrations set name = ${body.name}, purposes = ${body.purposes}, notes = ${body.notes}, config = ${sql.json(config)},
        secret_enc = coalesce(${secret ? encrypt(secret) : null}, secret_enc)
      where id = ${id} returning id, kind, name, purposes, notes, config`;
    if (cur.name !== s.name) await sql`update work_items set areas = array_replace(areas, ${cur.name}, ${s.name}) where project_id = ${pid}`;
    await logActivity({ projectId: pid, userId: user.id, action: 'source.saved', summary: `updated source ${s.name}` });
    publish({ projectId: pid, type: 'project.updated' });
    return s;
  });

  app.delete('/api/projects/:key/sources/:id', async (req) => {
    const { key, id } = req.params as { key: string; id: string };
    const pid = await projectIdFromKey(key);
    const { user } = await requireProject(req, pid, 'admin');
    const [s] = await sql`delete from integrations where project_id = ${pid} and id = ${id} returning name`;
    if (!s) throw httpError(404, 'Source not found');
    await sql`update work_items set areas = array_remove(areas, ${s.name}) where project_id = ${pid}`;
    await logActivity({ projectId: pid, userId: user.id, action: 'source.removed', summary: `disconnected source ${s.name}` });
    publish({ projectId: pid, type: 'project.updated' });
    return { ok: true };
  });

  app.post('/api/projects/:key/sources/:id/test', async (req) => {
    const { key, id } = req.params as { key: string; id: string };
    const pid = await projectIdFromKey(key);
    await requireProject(req, pid, 'admin');
    return { message: await testSource(await getSource(pid, id)) };
  });

  app.get('/api/projects/:key/sources/:id/search', async (req) => {
    const { key, id } = req.params as { key: string; id: string };
    const pid = await projectIdFromKey(key);
    await requireProject(req, pid);
    const q = z.object({ q: z.string().min(1) }).parse(req.query).q;
    return searchSource(await getSource(pid, id), q);
  });

  app.get('/api/projects/:key/sources/:id/prs', async (req) => {
    const { key, id } = req.params as { key: string; id: string };
    const pid = await projectIdFromKey(key);
    await requireProject(req, pid);
    const s = await getSource(pid, id);
    return s.kind === 'github' ? github.listPRs(s) : s.kind === 'bitbucket' ? bitbucket.listPRs(s) : [];
  });

  // ---- References ----
  app.post('/api/projects/:key/links', async (req) => {
    const pid = await projectIdFromKey((req.params as { key: string }).key);
    const { user } = await requireProject(req, pid, 'editor');
    const l = await attach(pid, null, attachBody.parse(req.body));
    await logActivity({ projectId: pid, userId: user.id, action: 'link.added', summary: `added project reference ${l.title}` });
    return l;
  });

  app.patch('/api/links/:id', async (req) => {
    const { l } = await linkFor(req, 'editor');
    const body = z.object({ in_context: z.boolean() }).parse(req.body);
    const [u] = await sql`update external_links set in_context = ${body.in_context}, updated_at = now() where id = ${l.id} returning *`;
    publish({ projectId: l.project_id, type: l.work_item_id ? 'work_item.updated' : 'project.updated', id: l.work_item_id ?? undefined });
    return u;
  });

  // Turn a reference into a Helion document (a Confluence spec becomes spec.md, say). Re-import overwrites it with a new version.
  app.post('/api/links/:id/import', async (req) => {
    const { l, user } = await linkFor(req, 'editor');
    if (!l.source_id) throw httpError(400, 'Only references from a source can be imported');
    const fresh = (await fetchReference(await getSource(l.project_id, l.source_id), l.external_id)).remote;
    const fallback = `refs/${slugify(fresh.title).slice(0, 60) || 'reference'}.md`;
    const body = z.object({ path: z.string().trim().regex(/^[\w./-]+\.md$/, 'A path ending in .md').optional() }).parse(req.body ?? {});
    const path = body.path ?? l.artifact_path ?? fallback;
    const content = `<!-- Imported from ${fresh.url} (${fresh.state || 'current'}) on ${new Date().toISOString().slice(0, 10)}. Re-import under Links to refresh. -->\n${fresh.content ?? ''}`;
    const a = await getOrCreateArtifact(l.project_id, l.work_item_id, path, user.id);
    await writeVersion(a.id, content, { userId: user.id, source: 'import', note: `imported from ${fresh.title}` });
    await sql`update external_links set artifact_path = ${path}, content = ${fresh.content?.slice(0, MAX_REF) ?? null}, state = ${fresh.state}, fetched_at = now(), updated_at = now() where id = ${l.id}`;
    await logActivity({ projectId: l.project_id, workItemId: l.work_item_id, userId: user.id, action: 'link.imported', summary: `imported "${fresh.title}" as ${path}` });
    publish({ projectId: l.project_id, type: 'work_item.updated', id: l.work_item_id ?? undefined });
    return { path, artifact_id: a.id };
  });

  // Push a work item (and optionally its slices) to a tracker.
  app.post('/api/work-items/:id/push', async (req) => {
    const { w, user } = await loadItem(req, (req.params as { id: string }).id, 'editor');
    const body = z.object({ kind: z.enum(['github', 'jira', 'bitbucket']).optional(), source: z.string().optional(), children: z.boolean().default(false) }).parse(req.body);
    const i = body.source ? await getSource(w.project_id, body.source) : await trackerFor(w.project_id, body.kind);
    const kind = i.kind;
    if (kind === 'confluence') throw httpError(400, 'Work items are pushed to Jira, GitHub or Bitbucket, not Confluence');
    requirePurpose(i, 'tracker'); // E4.7: an installation source only takes issues when it was added as a tracker
    const children = body.children;
    const [p] = await sql`select key from projects where id = ${w.project_id}`;
    const base = process.env.PUBLIC_URL ?? serverUrl(req);
    const items = [w, ...(children ? await sql`select * from work_items where parent_id = ${w.id} and status <> 'dropped' order by number` : [])];
    const linkKind = kind === 'github' ? 'github_issue' : kind === 'jira' ? 'jira_issue' : 'bitbucket_issue';
    const out = [];
    let parentKey: string | undefined;
    for (const it of items) {
      const [existing] = await sql`select * from external_links where work_item_id = ${it.id} and kind = ${linkKind} and source_id is not distinct from ${i.id}`;
      if (existing) {
        out.push(existing);
        if (it.id === w.id) parentKey = existing.external_id;
        continue;
      }
      const body = await ticketBody(it as never, `${base}/p/${p.key}/w/${it.number}`);
      const title = `[${p.key}-${it.number}] ${it.title}`;
      const r = kind === 'github' ? await github.createIssue(i, title, body, ['helion', `flow:${it.flow_key}`])
        : kind === 'jira' ? await jiraApi.createIssue(i, title, body, it.id === w.id ? undefined : parentKey)
        : await bitbucket.createIssue(i, title, body);
      if (it.id === w.id) parentKey = r.external_id;
      out.push(linkKind === 'jira_issue' ? await upsertRef(w.project_id, it.id, linkKind, r, i.id, false) : await upsertLink(w.project_id, it.id, linkKind, r, i.id));
    }
    await logActivity({ projectId: w.project_id, workItemId: w.id, userId: user.id, action: 'integration.pushed', summary: `pushed #${w.number}${children ? ' and its children' : ''} to ${i.name}` });
    return out;
  });

  // Link a PR or issue, or attach a reference (page, file, issue, URL) to a work item.
  app.post('/api/work-items/:id/links', async (req) => {
    const { w, user } = await loadItem(req, (req.params as { id: string }).id, 'editor');
    const l = await attach(w.project_id, w.id, attachBody.parse(req.body));
    await logActivity({ projectId: w.project_id, workItemId: w.id, userId: user.id, action: 'link.added', summary: `linked ${l.kind.replace('_', ' ')} ${l.title ?? l.external_id} to #${w.number}` });
    return l;
  });

  app.post('/api/links/:id/refresh', async (req) => {
    const { l } = await linkFor(req);
    if (!l.source_id) return l;
    const s = await getSource(l.project_id, l.source_id);
    if (l.kind === 'github_pr') return upsertLink(l.project_id, l.work_item_id, l.kind, await github.getPR(s, l.external_id), s.id);
    if (l.kind === 'github_issue') return upsertLink(l.project_id, l.work_item_id, l.kind, await github.getIssue(s, l.external_id), s.id);
    if (l.kind === 'bitbucket_pr') return upsertLink(l.project_id, l.work_item_id, l.kind, await bitbucket.getPR(s, l.external_id), s.id);
    const { kind, remote } = await fetchReference(s, l.external_id);
    return upsertRef(l.project_id, l.work_item_id, kind, remote, s.id, l.in_context);
  });

  app.delete('/api/links/:id', async (req) => {
    const { l } = await linkFor(req, 'editor');
    await sql`delete from external_links where id = ${l.id}`;
    publish({ projectId: l.project_id, type: 'work_item.updated', id: l.work_item_id });
    return { ok: true };
  });

  // Open a PR that installs the way of working (skills, agents, AGENTS.md, glossary, ADRs, work items) into the repo.
  app.post('/api/projects/:key/export/github', async (req) => {
    const pid = await projectIdFromKey((req.params as { key: string }).key);
    const { user } = await requireProject(req, pid, 'admin');
    const body = z.object({ branch: z.string().default('helion/sync'), work_items: z.boolean().default(true), source: z.string().optional() }).parse(req.body ?? {});
    const i = await getIntegration(pid, 'github', body.source);
    requirePurpose(i, 'work'); // E4.7: sync PRs write contents
    const files = await exportFiles(pid, { workItems: body.work_items, serverUrl: serverUrl(req) });
    const pr = await github.openPR(i, files, {
      branch: body.branch,
      title: 'Sync way of working from Helion',
      body: `Skills, agents (Claude Code + Copilot), flows, AGENTS.md, glossary, ADRs${body.work_items ? ' and work item artifacts' : ''} exported from Helion.\n\n${Object.keys(files).length} files.`,
    });
    await logActivity({ projectId: pid, userId: user.id, action: 'export.github', summary: `opened a sync PR on ${i.config.owner}/${i.config.repo}` });
    return pr;
  });

  // GitHub webhook: keeps PR/issue state in sync and links PRs that mention "HEL-12" style keys.
  app.post('/api/hooks/github/:projectId', { config: { rawBody: true } }, async (req, reply) => {
    const pid = (req.params as { projectId: string }).projectId;
    // One webhook URL per project: the repository in the payload says which source it is.
    const repoName = (req.body as { repository?: { full_name?: string } })?.repository?.full_name?.toLowerCase();
    const repos = await sql`select id, config from integrations where project_id = ${pid} and kind = 'github'`;
    const i = repos.find((r) => `${r.config.owner}/${r.config.repo}`.toLowerCase() === repoName) ?? (repos.length === 1 ? repos[0] : undefined);
    if (!i) return reply.code(404).send({ error: 'not connected' });
    const raw = (req as unknown as { rawBody?: string }).rawBody ?? JSON.stringify(req.body);
    if (i.config.webhook_secret && !verifyGithubSignature(i.config.webhook_secret, raw, req.headers['x-hub-signature-256'] as string))
      return reply.code(401).send({ error: 'bad signature' });
    const event = req.headers['x-github-event'];
    const payload = req.body as { pull_request?: { number: number; html_url: string; title: string; state: string; merged?: boolean; body?: string; head?: { ref: string } }; action?: string };
    if (event === 'pull_request' && payload.pull_request) {
      const pr = payload.pull_request;
      const [p] = await sql`select key from projects where id = ${pid}`;
      const ref = `${pr.title} ${pr.body ?? ''} ${pr.head?.ref ?? ''}`.match(new RegExp(`${p.key}-(\\d+)`, 'i'));
      const [w] = ref ? await sql`select id from work_items where project_id = ${pid} and number = ${Number(ref[1])}` : [undefined];
      const state = pr.merged ? 'merged' : pr.state;
      const l = await upsertLink(pid, w?.id ?? null, 'github_pr', { external_id: String(pr.number), url: pr.html_url, title: pr.title, state, meta: { branch: pr.head?.ref } }, i.id);
      if (l.work_item_id) {
        const item = await getWorkItem(l.work_item_id);
        await logActivity({ projectId: pid, workItemId: item.id, action: 'github.pr', summary: `PR #${pr.number} ${payload.action} (${state}) on #${item.number}` });
      }
    }
    return { ok: true };
  });
}
