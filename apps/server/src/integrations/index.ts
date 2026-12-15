// Sources: GitHub and Bitbucket repositories, Jira projects and Confluence spaces.
// A project connects any number of each, by name (backend, frontend, specs...).
// Tokens are encrypted at rest. Everything goes over the providers' REST APIs.
// Loading a source never decrypts or mints: clients ask tokenFor right before each request (ADR 0003).
import crypto from 'node:crypto';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';
import { sql } from '../db.ts';
import { decrypt } from '../crypto.ts';
import { assertAppSecretSet, githubApiUrl, githubUrl } from '../config.ts';
import { httpError } from '../auth.ts';
import type { WorkItem } from '../workitems.ts';
import { publish } from '../hub.ts';

export type Kind = 'github' | 'jira' | 'bitbucket' | 'confluence';
export type Purpose = 'context' | 'work' | 'tracker';
export type Integration = { id: string; project_id: string; kind: Kind; name: string; purposes: Purpose[]; notes: string; config: Record<string, string>; secret_enc: string | null };
export type Source = Integration;
export type Remote = { external_id: string; url: string; title: string; state: string; meta?: Record<string, unknown>; content?: string };

/** A source by name or id. */
export async function getSource(projectId: string, ref: string): Promise<Source> {
  const isId = /^[0-9a-f-]{36}$/.test(ref);
  const [i] = await sql<Integration[]>`select * from integrations where project_id = ${projectId} and ${isId ? sql`id = ${ref}` : sql`name = ${ref}`}`;
  if (!i) throw httpError(400, `No source "${ref}" in this project (Sources)`);
  return i;
}

/** The source of a kind: the named one, else the only one of that kind. */
export async function getIntegration(projectId: string, kind: Kind, name?: string): Promise<Source> {
  if (name) return getSource(projectId, name);
  const rows = await sql<Integration[]>`select * from integrations where project_id = ${projectId} and kind = ${kind} order by created_at`;
  if (!rows.length) throw httpError(400, `${kind} is not connected for this project (Sources)`);
  if (rows.length > 1) throw httpError(400, `Several ${kind} sources (${rows.map((r) => r.name).join(', ')}): say which one`);
  return rows[0];
}

export async function listSources(projectId: string) {
  return sql<Pick<Integration, 'id' | 'kind' | 'name' | 'purposes' | 'notes' | 'config'>[]>`
    select id, kind, name, purposes, notes, config from integrations where project_id = ${projectId} order by kind, name`;
}

/** One line per source, for agents and harnesses. */
export function describeSource(s: { kind: Kind; name: string; purposes: string[]; notes: string; config: Record<string, string> }) {
  const where = s.kind === 'github' ? `GitHub ${s.config.owner}/${s.config.repo}` : s.kind === 'bitbucket' ? `Bitbucket ${s.config.workspace}/${s.config.repo_slug}`
    : s.kind === 'jira' ? `Jira project ${s.config.project_key}` : `Confluence${s.config.space_key ? ` space ${s.config.space_key}` : ''}`;
  return `${s.name}: ${where} (${s.purposes.join(', ')})${s.notes ? ` - ${s.notes}` : ''}`;
}

// ---------- credentials: tokenFor is the only way to get one ----------
export type TokenUse = 'api' | 'push';
export type SourceToken = { token: string; expires_at: string | null };

/** GitHub sources linked through the GitHub App (R3): they carry an installation id instead of a stored secret. */
export const isInstallationSource = (s: { kind: string; config: Record<string, string> }) => s.kind === 'github' && !!s.config.installation_id;

/** An installation source can only be used for a purpose it was added with. Token sources are never limited here. */
export function requirePurpose(s: Integration, purpose: 'work' | 'tracker') {
  if (isInstallationSource(s) && !s.purposes.includes(purpose)) throw httpError(403, `${s.name} is not a ${purpose} source`);
}

/** What the GitHub App may do on one repository (R7). No Workflows and no Administration permission. */
export const APP_PERMISSIONS = { metadata: 'read', contents: 'write', pull_requests: 'write', issues: 'write', actions: 'write' };
export const APP_UNREADABLE = "Helion can't read the GitHub App settings. Delete them and create the app again";

/** Permissions follow purposes (R4). A push token carries nothing but contents write and metadata read (R5). */
function permissionsFor(s: Integration, use: TokenUse): Record<string, string> {
  if (use === 'push') {
    requirePurpose(s, 'work');
    return { contents: 'write', metadata: 'read' };
  }
  if (s.purposes.includes('work')) return { ...APP_PERMISSIONS };
  return { contents: 'read', pull_requests: 'read', issues: s.purposes.includes('tracker') ? 'write' : 'read', metadata: 'read' };
}

let clock: () => number = () => Date.now();
/** Tests set the clock; no argument puts the real one back. */
export const setTokenClock = (fn?: () => number) => { clock = fn ?? (() => Date.now()); };

const REFRESH_MARGIN_MS = 5 * 60_000;
type Cached = { installation_id: string; repository_id: string; token: string; expires_at: string; expires_ms: number };
const tokenCache = new Map<string, Cached>();

/** Forget cached api tokens: all of them, or those of one installation and/or repository. */
export function dropTokenCache(match: { installation_id?: string; repository_id?: string } = {}) {
  for (const [k, v] of tokenCache) {
    if ((!match.installation_id || v.installation_id === match.installation_id) && (!match.repository_id || v.repository_id === match.repository_id)) tokenCache.delete(k);
  }
}

async function loadApp(): Promise<{ id: number | string; pem: string }> {
  const [row] = await sql<{ value_enc: string }[]>`select value_enc from instance_secrets where key = 'github_app'`;
  if (!row) throw httpError(502, 'The GitHub App is not set up. Ask an instance admin to create it (Admin > GitHub App)');
  try {
    const a = JSON.parse(decrypt(row.value_enc)!);
    if (!a.id || !a.pem) throw new Error('incomplete');
    return a;
  } catch {
    throw httpError(502, APP_UNREADABLE);
  }
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

/** The app's own JWT (RS256), good for 9 minutes, backdated a minute for clock drift. */
function appJwt(app: { id: number | string; pem: string }) {
  const now = Math.floor(clock() / 1000);
  const body = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify({ iss: String(app.id), iat: now - 60, exp: now + 540 }))}`;
  try {
    return `${body}.${b64url(crypto.createSign('RSA-SHA256').update(body).sign(app.pem))}`;
  } catch {
    throw httpError(502, APP_UNREADABLE);
  }
}

async function mint(s: Integration, perms: Record<string, string>): Promise<{ token: string; expires_at: string }> {
  assertAppSecretSet();
  const app = await loadApp();
  const id = encodeURIComponent(s.config.installation_id);
  let res: Response;
  try {
    res = await fetch(`${githubApiUrl()}/app/installations/${id}/access_tokens`, {
      method: 'POST',
      headers: { authorization: `Bearer ${appJwt(app)}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'x-github-api-version': '2022-11-28', 'user-agent': 'helion-app' },
      body: JSON.stringify({ repository_ids: [Number(s.config.repository_id)], permissions: perms }),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw httpError(502, 'Helion could not reach GitHub to get an access token');
  }
  const text = await res.text();
  if ([404, 403, 422].includes(res.status)) {
    // TODO(S3): mark the source disconnected with this reason once integrations.status exists.
    dropTokenCache({ installation_id: s.config.installation_id, repository_id: s.config.repository_id });
    throw httpError(502, `GitHub App can't reach ${s.config.owner}/${s.config.repo} (uninstalled, suspended or not shared). Reconnect in Sources.`);
  }
  if (!res.ok) throw httpError(502, `${new URL(githubApiUrl()).host} answered ${res.status}: ${text.slice(0, 300)}`);
  const data = JSON.parse(text) as { token: string; expires_at: string };
  return { token: data.token, expires_at: data.expires_at };
}

/**
 * The credential for a source, asked for right before a request. Token sources return their stored secret and never expire.
 * Installation sources get a short-lived token for their one repository: `api` tokens are cached until 5 minutes before they
 * expire, `push` tokens are always new and need the work purpose.
 */
export async function tokenFor(s: Integration, use: TokenUse = 'api'): Promise<SourceToken> {
  if (!isInstallationSource(s)) return { token: decrypt(s.secret_enc) as string, expires_at: null };
  const perms = permissionsFor(s, use);
  if (use === 'push') return mint(s, perms);
  const key = JSON.stringify([s.config.installation_id, s.config.repository_id, Object.entries(perms).sort()]);
  const hit = tokenCache.get(key);
  if (hit && hit.expires_ms - clock() > REFRESH_MARGIN_MS) return { token: hit.token, expires_at: hit.expires_at };
  const m = await mint(s, perms);
  tokenCache.set(key, { installation_id: s.config.installation_id, repository_id: s.config.repository_id, token: m.token, expires_at: m.expires_at, expires_ms: Date.parse(m.expires_at) });
  return m;
}

async function call(url: string, init: RequestInit & { accept?: string } = {}) {
  const res = await fetch(url, { ...init, headers: { 'content-type': 'application/json', accept: init.accept ?? 'application/json', 'user-agent': 'helion-app', ...(init.headers ?? {}) } });
  const text = await res.text();
  if (!res.ok) throw httpError(502, `${new URL(url).host} answered ${res.status}: ${text.slice(0, 300)}`);
  return init.accept && !init.accept.includes('json') ? text : text ? JSON.parse(text) : {};
}

// ---------- GitHub ----------
/** A GitHub client for a source. Token sources use their own api_url; installation sources only the instance's GITHUB_API_URL
 *  and repository ids in paths (R3, E4.6). `explicitToken` is for RepoSetup, whose new row has no stored token yet. */
const gh = (i: Integration, explicitToken?: string) => {
  const app = isInstallationSource(i);
  const base = app ? githubApiUrl() : (i.config.api_url || 'https://api.github.com').replace(/\/$/, '');
  const repo = `${i.config.owner}/${i.config.repo}`;
  const headers = async () => ({ authorization: `Bearer ${explicitToken ?? (await tokenFor(i, 'api')).token}`, 'x-github-api-version': '2022-11-28' });
  return {
    repo,
    /** The repository's path: by id for installation sources. */
    rp: app ? `/repositories/${i.config.repository_id}` : `/repos/${repo}`,
    /** Where its web pages live. */
    web: app ? githubUrl() : 'https://github.com',
    get: async (p: string, accept?: string) => call(`${base}${p}`, { headers: await headers(), accept }),
    post: async (p: string, body: unknown) => call(`${base}${p}`, { method: 'POST', headers: await headers(), body: JSON.stringify(body) }),
    patch: async (p: string, body: unknown) => call(`${base}${p}`, { method: 'PATCH', headers: await headers(), body: JSON.stringify(body) }),
    put: async (p: string, body: unknown) => call(`${base}${p}`, { method: 'PUT', headers: await headers(), body: JSON.stringify(body) }),
  };
};

/** A GitHub API client for an account token (not tied to one repository): creates repositories. */
export const githubAccount = (token: string, apiUrl = 'https://api.github.com') => {
  const base = apiUrl.replace(/\/$/, '');
  const headers = { authorization: `Bearer ${token}`, 'x-github-api-version': '2022-11-28' };
  return {
    me: () => call(`${base}/user`, { headers }) as Promise<{ login: string }>,
    /** Under the user's own account, or under an organization. */
    createRepo: (owner: string, login: string, body: { name: string; description: string; private: boolean }) =>
      call(`${base}${owner.toLowerCase() === login.toLowerCase() ? '/user/repos' : `/orgs/${owner}/repos`}`, {
        method: 'POST', headers, body: JSON.stringify({ ...body, auto_init: true }),
      }) as Promise<{ full_name: string; html_url: string; default_branch: string; name: string; owner: { login: string } }>,
  };
};

export const github = {
  async test(i: Integration) {
    const r = await gh(i).get(`${gh(i).rp}`);
    return `Connected to ${r.full_name} (default branch ${r.default_branch})`;
  },
  async createIssue(i: Integration, title: string, body: string, labels: string[] = []): Promise<Remote> {
    const r = await gh(i).post(`${gh(i).rp}/issues`, { title, body, labels });
    return { external_id: String(r.number), url: r.html_url, title: r.title, state: r.state };
  },
  async listPRs(i: Integration): Promise<Remote[]> {
    const rows = await gh(i).get(`${gh(i).rp}/pulls?state=open&per_page=50`);
    return rows.map((r: { number: number; html_url: string; title: string; state: string; head: { ref: string } }) => ({ external_id: String(r.number), url: r.html_url, title: r.title, state: r.state, meta: { branch: r.head.ref } }));
  },
  async getPR(i: Integration, n: string): Promise<Remote> {
    const r = await gh(i).get(`${gh(i).rp}/pulls/${n}`);
    return { external_id: String(r.number), url: r.html_url, title: r.title, state: r.merged ? 'merged' : r.state, meta: { branch: r.head.ref, additions: r.additions, deletions: r.deletions, changed_files: r.changed_files } };
  },
  async getIssue(i: Integration, n: string): Promise<Remote> {
    const r = await gh(i).get(`${gh(i).rp}/issues/${n}`);
    return { external_id: String(r.number), url: r.html_url, title: r.title, state: r.state };
  },
  diff: (i: Integration, n: string) => gh(i).get(`${gh(i).rp}/pulls/${n}`, 'application/vnd.github.diff') as Promise<string>,
  async readFile(i: Source, path: string): Promise<Remote> {
    const clean = path.replace(/^\/+/, '');
    const ref = i.config.base_branch ? `?ref=${encodeURIComponent(i.config.base_branch)}` : '';
    const content = await gh(i).get(`${gh(i).rp}/contents/${clean.split('/').map(encodeURIComponent).join('/')}${ref}`, 'application/vnd.github.raw') as string;
    return { external_id: clean, url: `${gh(i).web}/${gh(i).repo}/blob/${i.config.base_branch || 'HEAD'}/${clean}`, title: clean, state: '', content };
  },
  async tree(i: Source): Promise<string[]> {
    const info = await gh(i).get(`${gh(i).rp}`);
    const t = await gh(i).get(`${gh(i).rp}/git/trees/${i.config.base_branch || info.default_branch}?recursive=1`);
    return (t.tree as { path: string; type: string }[]).filter((x) => x.type === 'blob').map((x) => x.path);
  },
  async search(i: Source, q: string): Promise<Remote[]> {
    const r = await gh(i).get(`/search/code?per_page=10&q=${encodeURIComponent(`${q} repo:${gh(i).repo}`)}`);
    return (r.items as { path: string; html_url: string }[]).map((x) => ({ external_id: x.path, url: x.html_url, title: x.path, state: '' }));
  },
  /** Open a PR for a pushed branch, or return the open one for that branch. */
  async ensurePR(i: Integration, opts: { branch: string; title: string; body: string }): Promise<Remote> {
    const api = gh(i);
    const base = i.config.base_branch || (await api.get(`${api.rp}`)).default_branch;
    const pr = await api.post(`${api.rp}/pulls`, { title: opts.title, head: opts.branch, base, body: opts.body }).catch(async (e) => {
      const [open] = await api.get(`${api.rp}/pulls?state=open&head=${encodeURIComponent(`${i.config.owner}:${opts.branch}`)}`);
      if (!open) throw e;
      return open;
    });
    return { external_id: String(pr.number), url: pr.html_url, title: pr.title, state: pr.state, meta: { branch: opts.branch } };
  },
  comment: (i: Integration, n: string, body: string) => gh(i).post(`${gh(i).rp}/issues/${n}/comments`, { body }),
  /** With sha, GitHub refuses the merge if the branch moved since: only the reviewed commit is merged. */
  merge: (i: Integration, n: string, title: string, method = 'squash', sha?: string) =>
    gh(i).put(`${gh(i).rp}/pulls/${n}/merge`, { merge_method: method, commit_title: title, ...(sha ? { sha } : {}) }) as Promise<{ merged: boolean; sha: string; message: string }>,
  /** Start a workflow_dispatch run (GitHub Actions runner). */
  dispatch: (i: Integration, workflow: string, ref: string, inputs: Record<string, string>) =>
    gh(i).post(`${gh(i).rp}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`, { ref, inputs }),
  /** Commit files straight onto a branch (initial setup of a new repository). */
  async commitFiles(i: Integration, files: Record<string, string>, message: string, branch?: string, token?: string) {
    const api = gh(i, token);
    const target = branch || i.config.base_branch || (await api.get(`${api.rp}`)).default_branch;
    const ref = await api.get(`${api.rp}/git/ref/heads/${target}`);
    const parent = await api.get(`${api.rp}/git/commits/${ref.object.sha}`);
    const tree = await api.post(`${api.rp}/git/trees`, {
      base_tree: parent.tree.sha,
      tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })),
    });
    const commit = await api.post(`${api.rp}/git/commits`, { message, tree: tree.sha, parents: [ref.object.sha] });
    await api.patch(`${api.rp}/git/refs/heads/${target}`, { sha: commit.sha });
    return commit.sha as string;
  },
  /** Commit a set of files on a new branch and open a pull request (git data API, one commit). */
  async openPR(i: Integration, files: Record<string, string>, opts: { branch: string; title: string; body: string }) {
    const api = gh(i);
    const repoInfo = await api.get(`${api.rp}`);
    const base = i.config.base_branch || repoInfo.default_branch;
    const ref = await api.get(`${api.rp}/git/ref/heads/${base}`);
    const baseCommit = await api.get(`${api.rp}/git/commits/${ref.object.sha}`);
    const tree = await api.post(`${api.rp}/git/trees`, {
      base_tree: baseCommit.tree.sha,
      tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })),
    });
    const commit = await api.post(`${api.rp}/git/commits`, { message: opts.title, tree: tree.sha, parents: [ref.object.sha] });
    await api.post(`${api.rp}/git/refs`, { ref: `refs/heads/${opts.branch}`, sha: commit.sha }).catch(async () => {
      await api.patch(`${api.rp}/git/refs/heads/${opts.branch}`, { sha: commit.sha, force: true });
    });
    const pr = await api.post(`${api.rp}/pulls`, { title: opts.title, head: opts.branch, base, body: opts.body }).catch(() => null);
    return pr ? { url: pr.html_url, number: pr.number } : { url: `${repoInfo.html_url}/tree/${opts.branch}`, number: null };
  },
};

/** PRs and issues: one row per project, source and number; the work item it belongs to can change. */
// The zero uuid in ON CONFLICT is a literal on purpose: a bound parameter there breaks under generic plans (work/0002).
export async function upsertLink(projectId: string, workItemId: string | null, kind: string, r: Remote, sourceId: string | null = null) {
  const [l] = await sql`
    insert into external_links (project_id, work_item_id, kind, external_id, url, title, state, meta, source_id)
    values (${projectId}, ${workItemId}, ${kind}, ${r.external_id}, ${r.url}, ${r.title}, ${r.state}, ${sql.json((r.meta ?? {}) as never)}, ${sourceId})
    on conflict (project_id, coalesce(source_id, '00000000-0000-0000-0000-000000000000'::uuid), kind, external_id) where kind in ('github_pr', 'github_issue', 'bitbucket_pr', 'bitbucket_issue')
    do update set work_item_id = coalesce(excluded.work_item_id, external_links.work_item_id),
      url = excluded.url, title = excluded.title, state = excluded.state, meta = external_links.meta || excluded.meta, updated_at = now()
    returning *`;
  publish({ projectId, type: 'work_item.updated', id: l.work_item_id ?? undefined });
  return l;
}

export function verifyGithubSignature(secret: string, raw: string, signature: string | undefined) {
  if (!signature) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
  return expected.length === signature.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
}

// ---------- Jira (Cloud REST v3) ----------
const jira = (i: Integration) => {
  const base = i.config.base_url.replace(/\/$/, '');
  const headers = async () => ({ authorization: 'Basic ' + Buffer.from(`${i.config.email}:${(await tokenFor(i)).token}`).toString('base64') });
  return {
    base,
    get: async (p: string) => call(`${base}${p}`, { headers: await headers() }),
    post: async (p: string, body: unknown) => call(`${base}${p}`, { method: 'POST', headers: await headers(), body: JSON.stringify(body) }),
  };
};
const adf = (text: string) => ({
  type: 'doc', version: 1,
  content: text.split(/\n{2,}/).filter(Boolean).slice(0, 80).map((p) => ({ type: 'paragraph', content: [{ type: 'text', text: p.slice(0, 3000) }] })),
});

export const jiraApi = {
  async test(i: Integration) {
    const me = await jira(i).get('/rest/api/3/myself');
    const p = await jira(i).get(`/rest/api/3/project/${i.config.project_key}`);
    return `Connected as ${me.displayName} to ${p.name}`;
  },
  async createIssue(i: Integration, title: string, body: string, parentKey?: string): Promise<Remote> {
    const r = await jira(i).post('/rest/api/3/issue', {
      fields: {
        project: { key: i.config.project_key },
        summary: title.slice(0, 250),
        issuetype: { name: i.config.issue_type || 'Task' },
        description: adf(body),
        ...(parentKey && i.config.subtasks === 'true' ? { parent: { key: parentKey } } : {}),
      },
    });
    return { external_id: r.key, url: `${jira(i).base}/browse/${r.key}`, title, state: 'To Do' };
  },
  async getIssue(i: Integration, key: string): Promise<Remote> {
    const r = await jira(i).get(`/rest/api/3/issue/${key}?fields=summary,status,description`);
    const text = adfText(r.fields.description).trim();
    return { external_id: r.key, url: `${jira(i).base}/browse/${r.key}`, title: r.fields.summary, state: r.fields.status?.name ?? '', content: `# ${r.key}: ${r.fields.summary}\n\nStatus: ${r.fields.status?.name ?? '?'}\n\n${text}\n` };
  },
  async search(i: Source, q: string): Promise<Remote[]> {
    const jql = `project = "${i.config.project_key}" AND text ~ "${q.replace(/"/g, '')}" ORDER BY updated DESC`;
    const r = await jira(i).get(`/rest/api/3/search/jql?maxResults=10&fields=summary,status&jql=${encodeURIComponent(jql)}`);
    return (r.issues as { key: string; fields: { summary: string; status?: { name: string } } }[]).map((x) => ({ external_id: x.key, url: `${jira(i).base}/browse/${x.key}`, title: x.fields.summary, state: x.fields.status?.name ?? '' }));
  },
};

/** Plain text from Atlassian Document Format. */
export function adfText(node: unknown): string {
  if (!node || typeof node !== 'object') return '';
  const n = node as { type?: string; text?: string; content?: unknown[] };
  if (n.type === 'text') return n.text ?? '';
  const inner = (n.content ?? []).map(adfText).join('');
  return ['paragraph', 'heading', 'listItem', 'codeBlock', 'blockquote'].includes(n.type ?? '') ? inner + '\n\n' : inner;
}

// ---------- Confluence (Cloud REST; Data Center works with a personal access token and no email) ----------
const conf = (i: Source) => {
  const base = i.config.base_url.replace(/\/+$/, '').replace(/\/wiki$/, '');
  const headers = async () => {
    const { token } = await tokenFor(i);
    return { authorization: i.config.email ? 'Basic ' + Buffer.from(`${i.config.email}:${token}`).toString('base64') : `Bearer ${token}` };
  };
  return { base, get: async (p: string) => call(`${base}/wiki${p}`, { headers: await headers() }) };
};

const turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-' });
turndown.use(gfm);

/** Confluence storage format (XHTML with ac:/ri: macros) to markdown. */
export function confluenceToMarkdown(storage: string) {
  const html = storage
    .replace(/<ac:structured-macro[^>]*ac:name="code"[^>]*>[\s\S]*?<ac:plain-text-body><!\[CDATA\[([\s\S]*?)\]\]><\/ac:plain-text-body>[\s\S]*?<\/ac:structured-macro>/g,
      (_, code: string) => `<pre><code>${code.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</code></pre>`)
    .replace(/<ac:structured-macro[^>]*ac:name="(info|note|tip|warning)"[^>]*>([\s\S]*?)<\/ac:structured-macro>/g, (_, kind: string, body: string) => `<blockquote><p><strong>${kind}:</strong></p>${body}</blockquote>`)
    .replace(/<ac:task-status>complete<\/ac:task-status>/g, '<input type="checkbox" checked>')
    .replace(/<ac:task-status>incomplete<\/ac:task-status>/g, '<input type="checkbox">')
    .replace(/<ac:task-id>[^<]*<\/ac:task-id>/g, '')
    .replace(/<ac:task>/g, '<li>').replace(/<\/ac:task>/g, '</li>').replace(/<ac:task-list>/g, '<ul>').replace(/<\/ac:task-list>/g, '</ul>')
    .replace(/<ri:page[^>]*ri:content-title="([^"]*)"[^>]*\/>/g, '$1')
    .replace(/<\/?(ac|ri):[^>]*>/g, '');
  return turndown.turndown(html).replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

export const confluence = {
  async test(i: Source) {
    if (i.config.space_key) {
      const s = await conf(i).get(`/rest/api/space/${encodeURIComponent(i.config.space_key)}`);
      return `Connected to the ${s.name} space`;
    }
    const me = await conf(i).get('/rest/api/user/current');
    return `Connected as ${me.displayName ?? me.username}`;
  },
  /** A page by id or URL (…/pages/12345/…, ?pageId=12345). */
  async getPage(i: Source, ref: string): Promise<Remote> {
    const id = ref.match(/pages\/(\d+)/)?.[1] ?? ref.match(/pageId=(\d+)/)?.[1] ?? ref.trim();
    if (!/^\d+$/.test(id)) throw httpError(400, 'Give a Confluence page id or a page URL');
    const p = await conf(i).get(`/rest/api/content/${id}?expand=body.storage,version,space`);
    return {
      external_id: String(p.id), url: `${conf(i).base}/wiki${p._links?.webui ?? `/pages/viewpage.action?pageId=${p.id}`}`, title: p.title,
      state: `v${p.version?.number ?? '?'}`, meta: { version: p.version?.number, space: p.space?.key },
      content: `# ${p.title}\n\n${confluenceToMarkdown(p.body?.storage?.value ?? '')}`,
    };
  },
  async search(i: Source, q: string): Promise<Remote[]> {
    const cql = `type=page AND (title ~ "${q.replace(/"/g, '')}" OR text ~ "${q.replace(/"/g, '')}")${i.config.space_key ? ` AND space="${i.config.space_key}"` : ''}`;
    const r = await conf(i).get(`/rest/api/content/search?limit=10&cql=${encodeURIComponent(cql)}`);
    return (r.results as { id: string; title: string; _links: { webui: string } }[]).map((p) => ({ external_id: p.id, url: `${conf(i).base}/wiki${p._links.webui}`, title: p.title, state: '' }));
  },
};

// ---------- Bitbucket Cloud ----------
const bb = (i: Integration) => {
  const base = `https://api.bitbucket.org/2.0/repositories/${i.config.workspace}/${i.config.repo_slug}`;
  const headers = async () => {
    const { token } = await tokenFor(i);
    return i.config.username ? { authorization: 'Basic ' + Buffer.from(`${i.config.username}:${token}`).toString('base64') } : { authorization: `Bearer ${token}` };
  };
  return {
    get: async (p: string, accept?: string) => call(`${base}${p}`, { headers: await headers(), accept }),
    post: async (p: string, body: unknown) => call(`${base}${p}`, { method: 'POST', headers: await headers(), body: JSON.stringify(body) }),
  };
};

export const bitbucket = {
  async test(i: Integration) {
    const r = await bb(i).get('');
    return `Connected to ${r.full_name}`;
  },
  async createIssue(i: Integration, title: string, body: string): Promise<Remote> {
    const r = await bb(i).post('/issues', { title, content: { raw: body }, kind: 'task' });
    return { external_id: String(r.id), url: r.links.html.href, title: r.title, state: r.state };
  },
  async listPRs(i: Integration): Promise<Remote[]> {
    const r = await bb(i).get('/pullrequests?state=OPEN');
    return r.values.map((p: { id: number; title: string; state: string; links: { html: { href: string } } }) => ({ external_id: String(p.id), url: p.links.html.href, title: p.title, state: p.state }));
  },
  async getPR(i: Integration, id: string): Promise<Remote> {
    const p = await bb(i).get(`/pullrequests/${id}`);
    return { external_id: String(p.id), url: p.links.html.href, title: p.title, state: p.state };
  },
  diff: (i: Integration, id: string) => bb(i).get(`/pullrequests/${id}/diff`, 'text/plain') as Promise<string>,
  async readFile(i: Source, path: string): Promise<Remote> {
    const clean = path.replace(/^\/+/, '');
    const branch = i.config.base_branch || (await bb(i).get('')).mainbranch?.name || 'main';
    const content = await bb(i).get(`/src/${encodeURIComponent(branch)}/${clean}`, 'text/plain') as string;
    return { external_id: clean, url: `https://bitbucket.org/${i.config.workspace}/${i.config.repo_slug}/src/${branch}/${clean}`, title: clean, state: '', content };
  },
};

/** Fetch a reference (page, file, issue) from a source, with its content. */
export async function fetchReference(s: Source, ref: string): Promise<{ kind: string; remote: Remote }> {
  if (s.kind === 'confluence') return { kind: 'confluence_page', remote: await confluence.getPage(s, ref) };
  if (s.kind === 'jira') return { kind: 'jira_issue', remote: await jiraApi.getIssue(s, ref.match(/([A-Z][A-Z0-9]+-\d+)/)?.[1] ?? ref) };
  if (s.kind === 'github') {
    const web = isInstallationSource(s) ? githubUrl() : 'https://github.com';
    const blob = new RegExp(`^${web.replace(/[.*+?^$()|[\]\\/{}]/g, '\\$&')}/[^/]+/[^/]+/blob/[^/]+/`);
    return { kind: 'repo_file', remote: await github.readFile(s, ref.replace(blob, '')) };
  }
  return { kind: 'repo_file', remote: await bitbucket.readFile(s, ref.replace(/^https:\/\/bitbucket\.org\/[^/]+\/[^/]+\/src\/[^/]+\//, '')) };
}

export async function searchSource(s: Source, q: string): Promise<Remote[]> {
  if (s.kind === 'confluence') return confluence.search(s, q);
  if (s.kind === 'jira') return jiraApi.search(s, q);
  if (s.kind === 'github') return github.search(s, q);
  throw httpError(400, 'Search is not available for Bitbucket sources; read files by path');
}

export async function testSource(s: Source) {
  return s.kind === 'github' ? github.test(s) : s.kind === 'jira' ? jiraApi.test(s) : s.kind === 'bitbucket' ? bitbucket.test(s) : confluence.test(s);
}

const MAX_DIFF = 150_000;

/** The diff of the PR linked to a work item, for the goldfish in verify mode. */
export async function prDiffForWorkItem(w: WorkItem): Promise<{ name: string; diff: string } | undefined> {
  const [link] = await sql`select * from external_links where work_item_id = ${w.id} and kind in ('github_pr','bitbucket_pr') order by updated_at desc limit 1`;
  if (!link) return undefined;
  const i = link.source_id ? await getSource(w.project_id, link.source_id) : await getIntegration(w.project_id, link.kind === 'github_pr' ? 'github' : 'bitbucket');
  let diff = link.kind === 'github_pr' ? await github.diff(i, link.external_id) : await bitbucket.diff(i, link.external_id);
  if (diff.length > MAX_DIFF) diff = diff.slice(0, MAX_DIFF) + `\n\n[diff truncated at ${MAX_DIFF} characters of ${diff.length}; review the rest on ${link.url}]`;
  return { name: `pr-${link.external_id}.diff`, diff };
}
