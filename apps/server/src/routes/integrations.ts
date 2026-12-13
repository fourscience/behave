import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from '../db.ts';
import { httpError, projectIdFromKey, requireProject } from '../auth.ts';
import { encrypt } from '../crypto.ts';
import { logActivity } from '../activity.ts';
import { publish } from '../hub.ts';
import { bitbucket, getIntegration, github, jiraApi, verifyGithubSignature, type Kind, type Remote } from '../integrations/index.ts';
import { loadItem } from './work.ts';
import { exportFiles } from '../export.ts';
import { serverUrl } from './docs.ts';
import { getWorkItem } from '../workitems.ts';

const KINDS = ['github', 'jira', 'bitbucket'] as const;
const REQUIRED: Record<Kind, string[]> = { github: ['owner', 'repo'], jira: ['base_url', 'email', 'project_key'], bitbucket: ['workspace', 'repo_slug'] };

async function upsertLink(projectId: string, workItemId: string | null, kind: string, r: Remote) {
  const [l] = await sql`
    insert into external_links (project_id, work_item_id, kind, external_id, url, title, state, meta)
    values (${projectId}, ${workItemId}, ${kind}, ${r.external_id}, ${r.url}, ${r.title}, ${r.state}, ${sql.json((r.meta ?? {}) as never)})
    on conflict (project_id, kind, external_id) do update set work_item_id = coalesce(excluded.work_item_id, external_links.work_item_id),
      url = excluded.url, title = excluded.title, state = excluded.state, meta = excluded.meta, updated_at = now()
    returning *`;
  publish({ projectId, type: 'work_item.updated', id: l.work_item_id ?? undefined });
  return l;
}

/** Ticket text for an external tracker: the ticket, or the brief/spec, plus a link back. */
async function ticketBody(w: { id: string; number: number; slug: string; summary: string }, link: string) {
  const docs = await sql`select path, content from artifacts where work_item_id = ${w.id} and path in ('ticket.md','report.md','spec.md','brief.md')`;
  const order = ['ticket.md', 'report.md', 'spec.md', 'brief.md'];
  const main = order.map((p) => docs.find((d) => d.path === p)).find(Boolean);
  return `${main?.content ?? w.summary}\n\n---\nManaged in Behave: ${link}\nArtifacts: work/${w.number}-${w.slug}/`;
}

export function integrationRoutes(app: FastifyInstance) {
  app.get('/api/projects/:key/integrations', async (req) => {
    const pid = await projectIdFromKey((req.params as { key: string }).key);
    await requireProject(req, pid);
    const rows = await sql`select id, kind, config, (secret_enc is not null) as has_secret, created_at from integrations where project_id = ${pid}`;
    return { items: rows, webhook: `${serverUrl(req)}/api/hooks/github/${pid}` };
  });

  app.put('/api/projects/:key/integrations/:kind', async (req) => {
    const { key, kind } = req.params as { key: string; kind: Kind };
    if (!KINDS.includes(kind)) throw httpError(400, 'Unknown integration');
    const pid = await projectIdFromKey(key);
    const { user } = await requireProject(req, pid, 'admin');
    const body = z.object({ config: z.record(z.string()), secret: z.string().optional() }).parse(req.body);
    for (const f of REQUIRED[kind]) if (!body.config[f]) throw httpError(400, `${kind} needs ${f}`);
    await sql`
      insert into integrations (project_id, kind, config, secret_enc) values (${pid}, ${kind}, ${sql.json(body.config)}, ${body.secret ? encrypt(body.secret) : null})
      on conflict (project_id, kind) do update set config = excluded.config, secret_enc = coalesce(excluded.secret_enc, integrations.secret_enc)`;
    await logActivity({ projectId: pid, userId: user.id, action: 'integration.saved', summary: `connected ${kind}` });
    return { ok: true };
  });

  app.delete('/api/projects/:key/integrations/:kind', async (req) => {
    const { key, kind } = req.params as { key: string; kind: Kind };
    const pid = await projectIdFromKey(key);
    const { user } = await requireProject(req, pid, 'admin');
    await sql`delete from integrations where project_id = ${pid} and kind = ${kind}`;
    await logActivity({ projectId: pid, userId: user.id, action: 'integration.removed', summary: `disconnected ${kind}` });
    return { ok: true };
  });

  app.post('/api/projects/:key/integrations/:kind/test', async (req) => {
    const { key, kind } = req.params as { key: string; kind: Kind };
    const pid = await projectIdFromKey(key);
    await requireProject(req, pid, 'admin');
    const i = await getIntegration(pid, kind);
    const message = kind === 'github' ? await github.test(i) : kind === 'jira' ? await jiraApi.test(i) : await bitbucket.test(i);
    return { message };
  });

  app.get('/api/projects/:key/integrations/:kind/prs', async (req) => {
    const { key, kind } = req.params as { key: string; kind: Kind };
    const pid = await projectIdFromKey(key);
    await requireProject(req, pid);
    const i = await getIntegration(pid, kind);
    return kind === 'github' ? github.listPRs(i) : kind === 'bitbucket' ? bitbucket.listPRs(i) : [];
  });

  // Push a work item (and optionally its slices) to a tracker.
  app.post('/api/work-items/:id/push', async (req) => {
    const { w, user } = await loadItem(req, (req.params as { id: string }).id, 'editor');
    const { kind, children } = z.object({ kind: z.enum(KINDS), children: z.boolean().default(false) }).parse(req.body);
    const i = await getIntegration(w.project_id, kind);
    const [p] = await sql`select key from projects where id = ${w.project_id}`;
    const base = process.env.PUBLIC_URL ?? serverUrl(req);
    const items = [w, ...(children ? await sql`select * from work_items where parent_id = ${w.id} and status <> 'dropped' order by number` : [])];
    const linkKind = kind === 'github' ? 'github_issue' : kind === 'jira' ? 'jira_issue' : 'bitbucket_issue';
    const out = [];
    let parentKey: string | undefined;
    for (const it of items) {
      const [existing] = await sql`select * from external_links where work_item_id = ${it.id} and kind = ${linkKind}`;
      if (existing) {
        out.push(existing);
        if (it.id === w.id) parentKey = existing.external_id;
        continue;
      }
      const body = await ticketBody(it as never, `${base}/p/${p.key}/w/${it.number}`);
      const title = `[${p.key}-${it.number}] ${it.title}`;
      const r = kind === 'github' ? await github.createIssue(i, title, body, ['behave', `flow:${it.flow_key}`])
        : kind === 'jira' ? await jiraApi.createIssue(i, title, body, it.id === w.id ? undefined : parentKey)
        : await bitbucket.createIssue(i, title, body);
      if (it.id === w.id) parentKey = r.external_id;
      out.push(await upsertLink(w.project_id, it.id, linkKind, r));
    }
    await logActivity({ projectId: w.project_id, workItemId: w.id, userId: user.id, action: 'integration.pushed', summary: `pushed #${w.number}${children ? ' and its slices' : ''} to ${kind}` });
    return out;
  });

  // Link a PR or issue by number/key or URL.
  app.post('/api/work-items/:id/links', async (req) => {
    const { w, user } = await loadItem(req, (req.params as { id: string }).id, 'editor');
    const body = z.object({ kind: z.enum(['github_pr', 'github_issue', 'jira_issue', 'bitbucket_pr', 'url']), ref: z.string().min(1), title: z.string().optional() }).parse(req.body);
    let r: Remote;
    const num = body.ref.match(/(\d+)\/?$/)?.[1] ?? body.ref;
    if (body.kind === 'url') r = { external_id: body.ref, url: body.ref, title: body.title ?? body.ref, state: '' };
    else if (body.kind === 'github_pr') r = await github.getPR(await getIntegration(w.project_id, 'github'), num);
    else if (body.kind === 'github_issue') r = await github.getIssue(await getIntegration(w.project_id, 'github'), num);
    else if (body.kind === 'bitbucket_pr') r = await bitbucket.getPR(await getIntegration(w.project_id, 'bitbucket'), num);
    else r = await jiraApi.getIssue(await getIntegration(w.project_id, 'jira'), body.ref.match(/([A-Z][A-Z0-9]+-\d+)/)?.[1] ?? body.ref);
    const l = await upsertLink(w.project_id, w.id, body.kind, r);
    await logActivity({ projectId: w.project_id, workItemId: w.id, userId: user.id, action: 'link.added', summary: `linked ${body.kind.replace('_', ' ')} ${r.external_id} to #${w.number}` });
    return l;
  });

  app.post('/api/links/:id/refresh', async (req) => {
    const [l] = await sql`select * from external_links where id = ${(req.params as { id: string }).id}`;
    if (!l) throw httpError(404, 'Link not found');
    await requireProject(req, l.project_id);
    let r: Remote | undefined;
    if (l.kind === 'github_pr') r = await github.getPR(await getIntegration(l.project_id, 'github'), l.external_id);
    if (l.kind === 'github_issue') r = await github.getIssue(await getIntegration(l.project_id, 'github'), l.external_id);
    if (l.kind === 'jira_issue') r = await jiraApi.getIssue(await getIntegration(l.project_id, 'jira'), l.external_id);
    if (l.kind === 'bitbucket_pr') r = await bitbucket.getPR(await getIntegration(l.project_id, 'bitbucket'), l.external_id);
    return r ? upsertLink(l.project_id, l.work_item_id, l.kind, r) : l;
  });

  app.delete('/api/links/:id', async (req) => {
    const [l] = await sql`select * from external_links where id = ${(req.params as { id: string }).id}`;
    if (!l) throw httpError(404, 'Link not found');
    await requireProject(req, l.project_id, 'editor');
    await sql`delete from external_links where id = ${l.id}`;
    publish({ projectId: l.project_id, type: 'work_item.updated', id: l.work_item_id });
    return { ok: true };
  });

  // Open a PR that installs the way of working (skills, agents, AGENTS.md, glossary, ADRs, work items) into the repo.
  app.post('/api/projects/:key/export/github', async (req) => {
    const pid = await projectIdFromKey((req.params as { key: string }).key);
    const { user } = await requireProject(req, pid, 'admin');
    const body = z.object({ branch: z.string().default('behave/sync'), work_items: z.boolean().default(true) }).parse(req.body ?? {});
    const i = await getIntegration(pid, 'github');
    const files = await exportFiles(pid, { workItems: body.work_items, serverUrl: serverUrl(req) });
    const pr = await github.openPR(i, files, {
      branch: body.branch,
      title: 'Sync way of working from Behave',
      body: `Skills, agents (Claude Code + Copilot), flows, AGENTS.md, glossary, ADRs${body.work_items ? ' and work item artifacts' : ''} exported from Behave.\n\n${Object.keys(files).length} files.`,
    });
    await logActivity({ projectId: pid, userId: user.id, action: 'export.github', summary: `opened a sync PR on ${i.config.owner}/${i.config.repo}` });
    return pr;
  });

  // GitHub webhook: keeps PR/issue state in sync and links PRs that mention "BEH-12" style keys.
  app.post('/api/hooks/github/:projectId', { config: { rawBody: true } }, async (req, reply) => {
    const pid = (req.params as { projectId: string }).projectId;
    const [i] = await sql`select config from integrations where project_id = ${pid} and kind = 'github'`;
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
      const l = await upsertLink(pid, w?.id ?? null, 'github_pr', { external_id: String(pr.number), url: pr.html_url, title: pr.title, state, meta: { branch: pr.head?.ref } });
      if (l.work_item_id) {
        const item = await getWorkItem(l.work_item_id);
        await logActivity({ projectId: pid, workItemId: item.id, action: 'github.pr', summary: `PR #${pr.number} ${payload.action} (${state}) on #${item.number}` });
      }
    }
    return { ok: true };
  });
}
