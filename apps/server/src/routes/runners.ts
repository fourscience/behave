// Runners and harnesses (ADR 0002), and repositories created by Helion.
//   /api/runner/*                 the runner protocol: hello, claim, log, finish (runner token "hlr_…")
//   /api/projects/:key/runners    register and manage runners (admins)
//   /api/projects/:key/repos      a GitHub account per project; agents propose repositories, Helion creates them
//   /runner.mjs                   the runner itself, so any machine can fetch it
import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from '../db.ts';
import { config } from '../config.ts';
import { encrypt, decrypt, sha256 } from '../crypto.ts';
import { httpError, projectIdFromKey, requireProject } from '../auth.ts';
import { logActivity } from '../activity.ts';
import { publish } from '../hub.ts';
import { githubAccount, github, describeSource, getSource } from '../integrations/index.ts';
import { exportFiles } from '../export.ts';
import { generate, modelFor, type ProviderRow } from '../agents/providers.ts';
import { failJobsOf, appendLog, cancel, claim, finish, HARNESS_INFO, listRunners, newRunnerToken, RUNNER_KINDS, runnerFromToken, workflowYaml } from '../runners/jobs.ts';
import { serverUrl } from './docs.ts';

const ONLINE_MS = 30_000;
const REPO_NAME = /^[A-Za-z0-9._-]{1,100}$/;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'app';

export function runnerRoutes(app: FastifyInstance) {
  // ---- the runner protocol ----
  app.get('/runner.mjs', async (_req, reply) => reply.type('text/javascript').send(fs.readFileSync(config.runnerScript, 'utf8')));

  app.post('/api/runner/hello', async (req) => {
    const r = await runnerFromToken(req.headers.authorization);
    const b = z.object({ harnesses: z.array(z.string()).default([]), info: z.record(z.unknown()).default({}) }).parse(req.body ?? {});
    await sql`update runners set harnesses = ${b.harnesses.filter((h) => HARNESS_INFO[h])}, info = ${sql.json(b.info as never)} where id = ${r.id}`;
    return { runner: { id: r.id, name: r.name, kind: r.kind } };
  });

  app.post('/api/runner/claim', async (req) => {
    const r = await runnerFromToken(req.headers.authorization);
    const { job_id } = z.object({ job_id: z.string().uuid().optional() }).parse(req.body ?? {});
    return { job: await claim(r, job_id) };
  });

  app.post('/api/runner/jobs/:id/log', async (req) => {
    const r = await runnerFromToken(req.headers.authorization);
    const { text } = z.object({ text: z.string().max(1_000_000) }).parse(req.body);
    return appendLog(r, (req.params as { id: string }).id, text);
  });

  app.post('/api/runner/jobs/:id/finish', async (req) => {
    const r = await runnerFromToken(req.headers.authorization);
    const b = z.object({
      ok: z.boolean(), error: z.string().optional(), branch: z.string().optional(), commit: z.string().optional(),
      files: z.array(z.string()).optional(), summary: z.string().max(200_000).optional(),
    }).parse(req.body);
    return finish(r, (req.params as { id: string }).id, b);
  });

  app.post('/api/runs/:id/cancel', async (req) => {
    const [run] = await sql`select project_id from agent_runs where id = ${(req.params as { id: string }).id}`;
    if (!run) throw httpError(404, 'Run not found');
    await requireProject(req, run.project_id, 'editor');
    return cancel((req.params as { id: string }).id, run.project_id);
  });

  // ---- managing runners ----
  app.get('/api/projects/:key/runners', async (req) => {
    const pid = await projectIdFromKey((req.params as { key: string }).key);
    const { member } = await requireProject(req, pid);
    const rows = await listRunners(pid);
    const now = Date.now();
    return {
      runners: rows.map((r) => ({
        ...r, config: member.access === 'admin' ? r.config : {}, kind_label: RUNNER_KINDS[r.kind],
        // Polling runners are online when seen lately; dispatched ones start on demand.
        online: r.kind === 'github_actions' || r.kind === 'webhook' ? null : !!r.last_seen_at && now - new Date(r.last_seen_at).getTime() < ONLINE_MS,
      })),
      harnesses: Object.entries(HARNESS_INFO).map(([key, h]) => ({ key, ...h })),
      kinds: RUNNER_KINDS,
      local_enabled: config.localRunner,
      server_url: serverUrl(req),
    };
  });

  const runnerBody = z.object({
    name: z.string().trim().min(1).max(60),
    kind: z.enum(['self_hosted', 'github_actions', 'webhook']),
    config: z.record(z.string()).default({}),
  });

  /** The token is shown once, with what to run or configure. */
  function setup(kind: string, url: string, token: string, cfg: Record<string, string>) {
    if (kind === 'self_hosted') return {
      command: `curl -fsSL ${url}/runner.mjs -o helion-runner.mjs\nexport HELION_URL=${url} HELION_RUNNER_TOKEN=${token}\nnode helion-runner.mjs`,
      // The same runner in a container: every job's checkout and harness stay inside it, away from the host.
      sandbox: `docker run -d --name helion-runner --restart unless-stopped \\\n  -e HELION_URL=${url} -e HELION_RUNNER_TOKEN=${token} -e ANTHROPIC_API_KEY -e CLAUDE_CODE_OAUTH_TOKEN \\\n  node:22 sh -c 'npm i -g @anthropic-ai/claude-code && curl -fsSL ${url}/runner.mjs -o /runner.mjs && node /runner.mjs'`,
    };
    if (kind === 'github_actions') return { workflow_path: `.github/workflows/${cfg.workflow || 'helion.yml'}`, workflow: workflowYaml(), secrets: { HELION_URL: url, HELION_RUNNER_TOKEN: token } };
    return { webhook: `Helion POSTs {"job_id", "helion_url"} to ${cfg.url}. Your service then runs, with HELION_URL=${url} and HELION_RUNNER_TOKEN set: node helion-runner.mjs --job <job_id>` };
  }

  app.post('/api/projects/:key/runners', async (req) => {
    const pid = await projectIdFromKey((req.params as { key: string }).key);
    const { user } = await requireProject(req, pid, 'admin');
    const b = runnerBody.parse(req.body);
    if (b.kind === 'github_actions') {
      const s = await getSource(pid, b.config.source ?? '');
      if (s.kind !== 'github') throw httpError(400, 'GitHub Actions runners need a GitHub source');
    }
    if (b.kind === 'webhook' && !/^https?:\/\//.test(b.config.url ?? '')) throw httpError(400, 'Webhook runners need a url');
    const token = newRunnerToken();
    const [r] = await sql`
      insert into runners (project_id, name, kind, token_hash, config) values (${pid}, ${b.name}, ${b.kind}, ${sha256(token)}, ${sql.json(b.config)})
      returning id, name, kind, config`;
    await logActivity({ projectId: pid, userId: user.id, action: 'runner.added', summary: `added the ${RUNNER_KINDS[b.kind]} runner "${b.name}"` });
    publish({ projectId: pid, type: 'project.updated' });
    return { ...r, token, setup: setup(b.kind, serverUrl(req), token, b.config) };
  });

  app.post('/api/projects/:key/runners/:id/token', async (req) => {
    const { key, id } = req.params as { key: string; id: string };
    const pid = await projectIdFromKey(key);
    await requireProject(req, pid, 'admin');
    const token = newRunnerToken();
    const [r] = await sql`update runners set token_hash = ${sha256(token)} where id = ${id} and project_id = ${pid} returning id, name, kind, config`;
    if (!r) throw httpError(404, 'Runner not found');
    return { ...r, token, setup: setup(r.kind, serverUrl(req), token, r.config) };
  });

  app.delete('/api/projects/:key/runners/:id', async (req) => {
    const { key, id } = req.params as { key: string; id: string };
    const pid = await projectIdFromKey(key);
    const { user } = await requireProject(req, pid, 'admin');
    const [own] = await sql`select 1 from runners where id = ${id} and project_id = ${pid}`;
    if (!own) throw httpError(404, 'Runner not found');
    await failJobsOf(id, 'The runner was removed');
    const [r] = await sql`delete from runners where id = ${id} returning name`;
    await logActivity({ projectId: pid, userId: user.id, action: 'runner.removed', summary: `removed the runner "${r.name}"` });
    publish({ projectId: pid, type: 'project.updated' });
    return { ok: true };
  });

  // ---- a GitHub account per project, and repositories created by Helion ----
  async function account(pid: string) {
    const [row] = await sql<{ value_enc: string; meta: Record<string, string> }[]>`select value_enc, meta from project_secrets where project_id = ${pid} and key = 'github_account'`;
    return row ? { token: decrypt(row.value_enc)!, ...row.meta } as { token: string; login: string; owner: string; api_url?: string } : undefined;
  }

  app.get('/api/projects/:key/github-account', async (req) => {
    const pid = await projectIdFromKey((req.params as { key: string }).key);
    await requireProject(req, pid);
    const a = await account(pid);
    return a ? { login: a.login, owner: a.owner, api_url: a.api_url ?? null } : null;
  });

  app.put('/api/projects/:key/github-account', async (req) => {
    const pid = await projectIdFromKey((req.params as { key: string }).key);
    const { user } = await requireProject(req, pid, 'admin');
    const b = z.object({ token: z.string().min(10), owner: z.string().trim().optional(), api_url: z.string().url().optional() }).parse(req.body);
    const me = await githubAccount(b.token, b.api_url).me();
    const meta = { login: me.login, owner: b.owner || me.login, ...(b.api_url ? { api_url: b.api_url } : {}) };
    await sql`
      insert into project_secrets (project_id, key, value_enc, meta) values (${pid}, 'github_account', ${encrypt(b.token)}, ${sql.json(meta)})
      on conflict (project_id, key) do update set value_enc = excluded.value_enc, meta = excluded.meta, updated_at = now()`;
    await logActivity({ projectId: pid, userId: user.id, action: 'github.account', summary: `connected the GitHub account ${me.login} (repositories go to ${meta.owner})` });
    return meta;
  });

  app.delete('/api/projects/:key/github-account', async (req) => {
    const pid = await projectIdFromKey((req.params as { key: string }).key);
    await requireProject(req, pid, 'admin');
    await sql`delete from project_secrets where project_id = ${pid} and key = 'github_account'`;
    return { ok: true };
  });

  /** The elephant proposes the repositories this project needs, from its name and description. */
  app.post('/api/projects/:key/repos/plan', async (req) => {
    const pid = await projectIdFromKey((req.params as { key: string }).key);
    await requireProject(req, pid, 'admin');
    const { instructions } = z.object({ instructions: z.string().max(4000).optional() }).parse(req.body ?? {});
    const [p] = await sql`select key, name, description, settings from projects where id = ${pid}`;
    const providers = await sql<ProviderRow[]>`select * from ai_providers where project_id = ${pid} order by created_at`;
    const provider = providers.find((x) => x.id === p.settings.default_provider_id) ?? providers.find((x) => x.kind !== 'mock') ?? providers[0];
    const taken = new Set((await sql`select name from integrations where project_id = ${pid}`).map((r) => r.name));
    const free = (name: string) => { let n = name, i = 1; while (taken.has(n)) n = `${name}-${++i}`; return n; };
    const fallback = [{ name: `${p.key.toLowerCase()}-app`, source: free('app'), description: p.description || p.name, private: true }];
    if (!provider || provider.kind === 'mock') return { repos: fallback, model: 'offline mock' };
    const ask = `Project "${p.name}" (${p.key}).\n${p.description}\n${instructions ? `\nThe team says: ${instructions}\n` : ''}
Propose the smallest set of Git repositories to build it (usually one; split only for clearly separate deployables like a mobile app and an API).
Answer ONLY with JSON: {"repos":[{"name":"repo-name","source":"short-name","description":"one line","private":true}]}.
"source" is how Helion names it: lowercase letters, digits, dashes. Existing sources: ${[...taken].join(', ') || 'none'}.`;
    const out = await generate(provider, { tier: 'fast', system: 'You plan repository layouts. Do less: fewer repositories is better.', messages: [{ role: 'user', content: ask }], onDelta: () => undefined, maxTokens: 2000 });
    const json = out.text.match(/\{[\s\S]*\}/)?.[0];
    const parsed = z.object({ repos: z.array(z.object({ name: z.string(), source: z.string(), description: z.string().default(''), private: z.boolean().default(true) })) }).safeParse(json ? JSON.parse(json) : {});
    return { repos: parsed.success ? parsed.data.repos.filter((r) => REPO_NAME.test(r.name)).map((r) => ({ ...r, source: free(slug(r.source)) })) : fallback, model: modelFor(provider, 'fast') };
  });

  /** Create a repository under the project's GitHub account, connect it as a work source and install the way of working. */
  app.post('/api/projects/:key/repos', async (req) => {
    const pid = await projectIdFromKey((req.params as { key: string }).key);
    const { user } = await requireProject(req, pid, 'admin');
    const b = z.object({
      name: z.string().regex(REPO_NAME, 'Repository name: letters, digits, . _ -'),
      source: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'Source name: lowercase letters, digits and dashes'),
      description: z.string().max(300).default(''),
      private: z.boolean().default(true),
    }).parse(req.body);
    const a = await account(pid);
    if (!a) throw httpError(400, 'Connect a GitHub account first (Sources > GitHub account)');
    const [dupe] = await sql`select 1 from integrations where project_id = ${pid} and name = ${b.source}`;
    if (dupe) throw httpError(409, `A source named ${b.source} exists`);
    const repo = await githubAccount(a.token, a.api_url).createRepo(a.owner, a.login, { name: b.name, description: b.description, private: b.private });
    const cfg = { owner: repo.owner.login, repo: repo.name, base_branch: repo.default_branch, ...(a.api_url ? { api_url: a.api_url } : {}) };
    const [s] = await sql`
      insert into integrations (project_id, kind, name, purposes, notes, config, secret_enc)
      values (${pid}, 'github', ${b.source}, ${['context', 'work']}, ${b.description}, ${sql.json(cfg)}, ${encrypt(a.token)})
      returning id, kind, name, purposes, notes, config`;
    // The way of working goes in with the first commit, so every harness reads the same skills and rules.
    const files = { ...(await exportFiles(pid, { workItems: false, serverUrl: serverUrl(req) })), '.github/workflows/helion.yml': workflowYaml() };
    let warning: string | undefined;
    await github.commitFiles({ ...s, token: a.token, config: cfg } as never, files, 'Set up the way of working from Helion').catch((e) => { warning = `Created, but the starter files were not committed: ${(e as Error).message}`; });
    await logActivity({ projectId: pid, userId: user.id, action: 'repo.created', summary: `created the repository ${repo.full_name} and connected it as ${describeSource(s as never)}` });
    publish({ projectId: pid, type: 'project.updated' });
    return { source: s, url: repo.html_url, warning };
  });
}
