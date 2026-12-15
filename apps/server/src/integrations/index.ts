// Sources: GitHub and Bitbucket repositories, Jira projects and Confluence spaces.
// A project connects any number of each, by name (backend, frontend, specs...).
// Tokens are encrypted at rest. Everything goes over the providers' REST APIs.
import crypto from 'node:crypto';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';
import { sql } from '../db.ts';
import { decrypt } from '../crypto.ts';
import { httpError } from '../auth.ts';
import type { WorkItem } from '../workitems.ts';
import { publish } from '../hub.ts';

export type Kind = 'github' | 'jira' | 'bitbucket' | 'confluence';
export type Purpose = 'context' | 'work' | 'tracker';
type Integration = { id: string; project_id: string; kind: Kind; name: string; purposes: Purpose[]; notes: string; config: Record<string, string>; secret_enc: string | null };
export type Source = Integration & { token?: string };
export type Remote = { external_id: string; url: string; title: string; state: string; meta?: Record<string, unknown>; content?: string };

/** A source by name or id. */
export async function getSource(projectId: string, ref: string): Promise<Source> {
  const isId = /^[0-9a-f-]{36}$/.test(ref);
  const [i] = await sql<Integration[]>`select * from integrations where project_id = ${projectId} and ${isId ? sql`id = ${ref}` : sql`name = ${ref}`}`;
  if (!i) throw httpError(400, `No source "${ref}" in this project (Sources)`);
  return { ...i, token: decrypt(i.secret_enc) };
}

/** The source of a kind: the named one, else the only one of that kind. */
export async function getIntegration(projectId: string, kind: Kind, name?: string): Promise<Source> {
  if (name) return getSource(projectId, name);
  const rows = await sql<Integration[]>`select * from integrations where project_id = ${projectId} and kind = ${kind} order by created_at`;
  if (!rows.length) throw httpError(400, `${kind} is not connected for this project (Sources)`);
  if (rows.length > 1) throw httpError(400, `Several ${kind} sources (${rows.map((r) => r.name).join(', ')}): say which one`);
  return { ...rows[0], token: decrypt(rows[0].secret_enc) };
}

export async function listSources(projectId: string) {
  return sql<Pick<Integration, 'id' | 'kind' | 'name' | 'purposes' | 'notes' | 'config'>[]>`
    select id, kind, name, purposes, notes, config from integrations where project_id = ${projectId} order by kind, name`;
}

/** One line per source, for agents and harnesses. */
export function describeSource(s: { kind: Kind; name: string; purposes: string[]; notes: string; config: Record<string, string> }) {
  const where = s.kind === 'github' ? `GitHub ${s.config.owner}/${s.config.repo}` : s.kind === 'bitbucket' ? (isDataCenter(s) ? `Bitbucket Data Center ${s.config.project_key}/${s.config.repo_slug}` : `Bitbucket ${s.config.workspace}/${s.config.repo_slug}`)
    : s.kind === 'jira' ? `Jira project ${s.config.project_key}` : `Confluence${s.config.space_key ? ` space ${s.config.space_key}` : ''}`;
  return `${s.name}: ${where} (${s.purposes.join(', ')})${s.notes ? ` - ${s.notes}` : ''}`;
}

async function call(url: string, init: RequestInit & { accept?: string } = {}) {
  const res = await fetch(url, { ...init, headers: { 'content-type': 'application/json', accept: init.accept ?? 'application/json', 'user-agent': 'helion-app', ...(init.headers ?? {}) } });
  const text = await res.text();
  if (!res.ok) throw httpError(502, `${new URL(url).host} answered ${res.status}: ${text.slice(0, 300)}`);
  return init.accept && !init.accept.includes('json') ? text : text ? JSON.parse(text) : {};
}

// ---------- GitHub ----------
/**
 * The REST API base for what people type: empty or github.com is api.github.com; a data-residency tenant
 * (octocorp.ghe.com) is api.octocorp.ghe.com. Anything else (Enterprise Server's https://host/api/v3) is used as given.
 */
export function githubApiUrl(input?: string | null) {
  const raw = (input ?? '').trim().replace(/\/+$/, '');
  if (!raw) return 'https://api.github.com';
  const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  const bare = u.pathname === '/' || u.pathname === '';
  if (bare && u.hostname === 'github.com') return 'https://api.github.com';
  if (bare && u.hostname.endsWith('.ghe.com') && !u.hostname.startsWith('api.')) return `https://api.${u.host}`;
  return u.href.replace(/\/+$/, '');
}

/** The web host for an API base: where repositories are browsed and cloned. */
export function githubWebUrl(apiUrl?: string | null) {
  return githubApiUrl(apiUrl).replace(/\/api\/v3$/, '').replace('://api.github.com', '://github.com').replace(/:\/\/api\.([^/]+\.ghe\.com)/, '://$1');
}

/** GitHub says only "Bad credentials" on a 401: say what usually causes it. */
const ghCall = (url: string, init: RequestInit & { accept?: string } = {}) => call(url, init).catch((e: Error) => {
  if (!/ answered 401:/.test(e.message)) throw e;
  throw httpError(502, `${e.message} - GitHub refused the token: it is expired, revoked or mistyped, or was made on another GitHub `
    + `(a token from github.com does not work on ${new URL(url).host.replace(/^api\./, '')}; make it there). Save a new token in Sources.`);
});

const gh = (i: { name?: string; token?: string; config: Record<string, string> }) => {
  if (!i.token) throw httpError(400, `No token saved for source "${i.name ?? `${i.config.owner}/${i.config.repo}`}": add one in Sources`);
  const base = githubApiUrl(i.config.api_url);
  const repo = `${i.config.owner}/${i.config.repo}`;
  const headers = { authorization: `Bearer ${i.token}`, 'x-github-api-version': '2022-11-28' };
  const call = ghCall;
  return {
    repo,
    get: (p: string, accept?: string) => call(`${base}${p}`, { headers, accept }),
    post: (p: string, body: unknown) => call(`${base}${p}`, { method: 'POST', headers, body: JSON.stringify(body) }),
    patch: (p: string, body: unknown) => call(`${base}${p}`, { method: 'PATCH', headers, body: JSON.stringify(body) }),
    put: (p: string, body: unknown) => call(`${base}${p}`, { method: 'PUT', headers, body: JSON.stringify(body) }),
  };
};

/** A GitHub API client for an account token (not tied to one repository): creates repositories. */
export const githubAccount = (token: string, apiUrl?: string) => {
  const base = githubApiUrl(apiUrl);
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
  async test(i: Integration & { token?: string }) {
    const r = await gh(i).get(`/repos/${gh(i).repo}`).catch((e: Error) => {
      if (!/ answered 404:/.test(e.message)) throw e;
      throw httpError(502, `${e.message} - the token works, but GitHub shows no repository ${gh(i).repo} to it. Check owner and repository `
        + `(names only, no URL), and that the token can see it: a fine-grained token must list this repository and be approved by the organization if required; `
        + `a classic token needs the repo scope and, with SSO, must be authorized for the organization.`);
    });
    return `Connected to ${r.full_name} (default branch ${r.default_branch})`;
  },
  async createIssue(i: Integration & { token?: string }, title: string, body: string, labels: string[] = []): Promise<Remote> {
    const r = await gh(i).post(`/repos/${gh(i).repo}/issues`, { title, body, labels });
    return { external_id: String(r.number), url: r.html_url, title: r.title, state: r.state };
  },
  async listPRs(i: Integration & { token?: string }): Promise<Remote[]> {
    const rows = await gh(i).get(`/repos/${gh(i).repo}/pulls?state=open&per_page=50`);
    return rows.map((r: { number: number; html_url: string; title: string; state: string; head: { ref: string } }) => ({ external_id: String(r.number), url: r.html_url, title: r.title, state: r.state, meta: { branch: r.head.ref } }));
  },
  async getPR(i: Integration & { token?: string }, n: string): Promise<Remote> {
    const r = await gh(i).get(`/repos/${gh(i).repo}/pulls/${n}`);
    return { external_id: String(r.number), url: r.html_url, title: r.title, state: r.merged ? 'merged' : r.state, meta: { branch: r.head.ref, additions: r.additions, deletions: r.deletions, changed_files: r.changed_files } };
  },
  async getIssue(i: Integration & { token?: string }, n: string): Promise<Remote> {
    const r = await gh(i).get(`/repos/${gh(i).repo}/issues/${n}`);
    return { external_id: String(r.number), url: r.html_url, title: r.title, state: r.state };
  },
  diff: (i: Integration & { token?: string }, n: string) => gh(i).get(`/repos/${gh(i).repo}/pulls/${n}`, 'application/vnd.github.diff') as Promise<string>,
  async readFile(i: Source, path: string): Promise<Remote> {
    const clean = path.replace(/^\/+/, '');
    const ref = i.config.base_branch ? `?ref=${encodeURIComponent(i.config.base_branch)}` : '';
    const content = await gh(i).get(`/repos/${gh(i).repo}/contents/${clean.split('/').map(encodeURIComponent).join('/')}${ref}`, 'application/vnd.github.raw') as string;
    return { external_id: clean, url: `${githubWebUrl(i.config.api_url)}/${gh(i).repo}/blob/${i.config.base_branch || 'HEAD'}/${clean}`, title: clean, state: '', content };
  },
  async tree(i: Source): Promise<string[]> {
    const info = await gh(i).get(`/repos/${gh(i).repo}`);
    const t = await gh(i).get(`/repos/${gh(i).repo}/git/trees/${i.config.base_branch || info.default_branch}?recursive=1`);
    return (t.tree as { path: string; type: string }[]).filter((x) => x.type === 'blob').map((x) => x.path);
  },
  async search(i: Source, q: string): Promise<Remote[]> {
    const r = await gh(i).get(`/search/code?per_page=10&q=${encodeURIComponent(`${q} repo:${gh(i).repo}`)}`);
    return (r.items as { path: string; html_url: string }[]).map((x) => ({ external_id: x.path, url: x.html_url, title: x.path, state: '' }));
  },
  /** Open a PR for a pushed branch, or return the open one for that branch. */
  async ensurePR(i: Integration & { token?: string }, opts: { branch: string; title: string; body: string }): Promise<Remote> {
    const api = gh(i);
    const base = i.config.base_branch || (await api.get(`/repos/${api.repo}`)).default_branch;
    const pr = await api.post(`/repos/${api.repo}/pulls`, { title: opts.title, head: opts.branch, base, body: opts.body }).catch(async (e) => {
      const [open] = await api.get(`/repos/${api.repo}/pulls?state=open&head=${encodeURIComponent(`${i.config.owner}:${opts.branch}`)}`);
      if (!open) throw e;
      return open;
    });
    return { external_id: String(pr.number), url: pr.html_url, title: pr.title, state: pr.state, meta: { branch: opts.branch } };
  },
  comment: (i: Integration & { token?: string }, n: string, body: string) => gh(i).post(`/repos/${gh(i).repo}/issues/${n}/comments`, { body }),
  /** With sha, GitHub refuses the merge if the branch moved since: only the reviewed commit is merged. */
  merge: (i: Integration & { token?: string }, n: string, title: string, method = 'squash', sha?: string) =>
    gh(i).put(`/repos/${gh(i).repo}/pulls/${n}/merge`, { merge_method: method, commit_title: title, ...(sha ? { sha } : {}) }) as Promise<{ merged: boolean; sha: string; message: string }>,
  /** Start a workflow_dispatch run (GitHub Actions runner). */
  dispatch: (i: Integration & { token?: string }, workflow: string, ref: string, inputs: Record<string, string>) =>
    gh(i).post(`/repos/${gh(i).repo}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`, { ref, inputs }),
  /** Commit files straight onto a branch (initial setup of a new repository). */
  async commitFiles(i: Integration & { token?: string }, files: Record<string, string>, message: string, branch?: string) {
    const api = gh(i);
    const target = branch || i.config.base_branch || (await api.get(`/repos/${api.repo}`)).default_branch;
    const ref = await api.get(`/repos/${api.repo}/git/ref/heads/${target}`);
    const parent = await api.get(`/repos/${api.repo}/git/commits/${ref.object.sha}`);
    const tree = await api.post(`/repos/${api.repo}/git/trees`, {
      base_tree: parent.tree.sha,
      tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })),
    });
    const commit = await api.post(`/repos/${api.repo}/git/commits`, { message, tree: tree.sha, parents: [ref.object.sha] });
    await api.patch(`/repos/${api.repo}/git/refs/heads/${target}`, { sha: commit.sha });
    return commit.sha as string;
  },
  /** Commit a set of files on a new branch and open a pull request (git data API, one commit). */
  async openPR(i: Integration & { token?: string }, files: Record<string, string>, opts: { branch: string; title: string; body: string }) {
    const api = gh(i);
    const repoInfo = await api.get(`/repos/${api.repo}`);
    const base = i.config.base_branch || repoInfo.default_branch;
    const ref = await api.get(`/repos/${api.repo}/git/ref/heads/${base}`);
    const baseCommit = await api.get(`/repos/${api.repo}/git/commits/${ref.object.sha}`);
    const tree = await api.post(`/repos/${api.repo}/git/trees`, {
      base_tree: baseCommit.tree.sha,
      tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })),
    });
    const commit = await api.post(`/repos/${api.repo}/git/commits`, { message: opts.title, tree: tree.sha, parents: [ref.object.sha] });
    await api.post(`/repos/${api.repo}/git/refs`, { ref: `refs/heads/${opts.branch}`, sha: commit.sha }).catch(async () => {
      await api.patch(`/repos/${api.repo}/git/refs/heads/${opts.branch}`, { sha: commit.sha, force: true });
    });
    const pr = await api.post(`/repos/${api.repo}/pulls`, { title: opts.title, head: opts.branch, base, body: opts.body }).catch(() => null);
    return pr ? { url: pr.html_url, number: pr.number } : { url: `${repoInfo.html_url}/tree/${opts.branch}`, number: null };
  },
};

/** PRs and issues: one row per project, source and number; the work item it belongs to can change. */
export async function upsertLink(projectId: string, workItemId: string | null, kind: string, r: Remote, sourceId: string | null = null) {
  const [l] = await sql`
    insert into external_links (project_id, work_item_id, kind, external_id, url, title, state, meta, source_id)
    values (${projectId}, ${workItemId}, ${kind}, ${r.external_id}, ${r.url}, ${r.title}, ${r.state}, ${sql.json((r.meta ?? {}) as never)}, ${sourceId})
    on conflict (project_id, coalesce(source_id, ${'00000000-0000-0000-0000-000000000000'}::uuid), kind, external_id) where kind in ('github_pr', 'github_issue', 'bitbucket_pr', 'bitbucket_issue')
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

/** Self-hosted Atlassian (Data Center or Server): config.hosting = 'datacenter'. Cloud is the default. */
export const isDataCenter = (i: { config: Record<string, string> }) => i.config.hosting === 'datacenter';

// ---------- Jira (Cloud REST v3; Data Center REST v2 with a personal access token) ----------
const jira = (i: Integration & { token?: string }) => {
  const base = i.config.base_url.replace(/\/+$/, '');
  const dc = isDataCenter(i);
  const headers = { authorization: dc ? `Bearer ${i.token}` : 'Basic ' + Buffer.from(`${i.config.email}:${i.token}`).toString('base64') };
  const api = dc ? '/rest/api/2' : '/rest/api/3';
  return {
    base, dc,
    get: (p: string) => call(`${base}${api}${p}`, { headers }),
    post: (p: string, body: unknown) => call(`${base}${api}${p}`, { method: 'POST', headers, body: JSON.stringify(body) }),
  };
};
const adf = (text: string) => ({
  type: 'doc', version: 1,
  content: text.split(/\n{2,}/).filter(Boolean).slice(0, 80).map((p) => ({ type: 'paragraph', content: [{ type: 'text', text: p.slice(0, 3000) }] })),
});

export const jiraApi = {
  async test(i: Integration & { token?: string }) {
    const me = await jira(i).get('/myself');
    const p = await jira(i).get(`/project/${i.config.project_key}`);
    return `Connected as ${me.displayName} to ${p.name}`;
  },
  async createIssue(i: Integration & { token?: string }, title: string, body: string, parentKey?: string): Promise<Remote> {
    const api = jira(i);
    const r = await api.post('/issue', {
      fields: {
        project: { key: i.config.project_key },
        summary: title.slice(0, 250),
        issuetype: { name: i.config.issue_type || 'Task' },
        // Data Center keeps the text as is (rendered as wiki markup); its text fields stop at 32,767 characters.
        description: api.dc ? body.slice(0, 32_000) : adf(body),
        ...(parentKey && i.config.subtasks === 'true' ? { parent: { key: parentKey } } : {}),
      },
    });
    return { external_id: r.key, url: `${api.base}/browse/${r.key}`, title, state: 'To Do' };
  },
  async getIssue(i: Integration & { token?: string }, key: string): Promise<Remote> {
    const r = await jira(i).get(`/issue/${key}?fields=summary,status,description`);
    const d = r.fields.description;
    const text = (typeof d === 'string' ? d : adfText(d)).trim();
    return { external_id: r.key, url: `${jira(i).base}/browse/${r.key}`, title: r.fields.summary, state: r.fields.status?.name ?? '', content: `# ${r.key}: ${r.fields.summary}\n\nStatus: ${r.fields.status?.name ?? '?'}\n\n${text}\n` };
  },
  async search(i: Source, q: string): Promise<Remote[]> {
    const jql = `project = "${i.config.project_key}" AND text ~ "${q.replace(/"/g, '')}" ORDER BY updated DESC`;
    const r = await jira(i).get(`${jira(i).dc ? '/search' : '/search/jql'}?maxResults=10&fields=summary,status&jql=${encodeURIComponent(jql)}`);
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

// ---------- Confluence (Cloud REST under /wiki; Data Center at its own base URL with a personal access token) ----------
const conf = (i: Source) => {
  const site = i.config.base_url.replace(/\/+$/, '');
  // Cloud serves Confluence under /wiki; Data Center lives wherever it was installed (/, /confluence...).
  const root = isDataCenter(i) ? site : `${site.replace(/\/wiki$/, '')}/wiki`;
  const headers = { authorization: i.config.email && !isDataCenter(i) ? 'Basic ' + Buffer.from(`${i.config.email}:${i.token}`).toString('base64') : `Bearer ${i.token}` };
  return { root, get: (p: string) => call(`${root}${p}`, { headers }) };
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
      external_id: String(p.id), url: `${conf(i).root}${p._links?.webui ?? `/pages/viewpage.action?pageId=${p.id}`}`, title: p.title,
      state: `v${p.version?.number ?? '?'}`, meta: { version: p.version?.number, space: p.space?.key },
      content: `# ${p.title}\n\n${confluenceToMarkdown(p.body?.storage?.value ?? '')}`,
    };
  },
  async search(i: Source, q: string): Promise<Remote[]> {
    const cql = `type=page AND (title ~ "${q.replace(/"/g, '')}" OR text ~ "${q.replace(/"/g, '')}")${i.config.space_key ? ` AND space="${i.config.space_key}"` : ''}`;
    const r = await conf(i).get(`/rest/api/content/search?limit=10&cql=${encodeURIComponent(cql)}`);
    return (r.results as { id: string; title: string; _links: { webui: string } }[]).map((p) => ({ external_id: p.id, url: `${conf(i).root}${p._links.webui}`, title: p.title, state: '' }));
  },
};

// ---------- Bitbucket Cloud ----------
const bb = (i: Integration & { token?: string }) => {
  const base = `https://api.bitbucket.org/2.0/repositories/${i.config.workspace}/${i.config.repo_slug}`;
  const headers = i.config.username
    ? { authorization: 'Basic ' + Buffer.from(`${i.config.username}:${i.token}`).toString('base64') }
    : { authorization: `Bearer ${i.token}` };
  return {
    get: (p: string, accept?: string) => call(`${base}${p}`, { headers, accept }),
    post: (p: string, body: unknown) => call(`${base}${p}`, { method: 'POST', headers, body: JSON.stringify(body) }),
  };
};

// ---------- Bitbucket Data Center / Server (REST 1.0, self-hosted) ----------
const bbdc = (i: Integration & { token?: string }) => {
  const site = i.config.base_url.replace(/\/+$/, '');
  const repoPath = `/projects/${encodeURIComponent(i.config.project_key)}/repos/${encodeURIComponent(i.config.repo_slug)}`;
  const headers = i.config.username
    ? { authorization: 'Basic ' + Buffer.from(`${i.config.username}:${i.token}`).toString('base64') }
    : { authorization: `Bearer ${i.token}` };
  return {
    site, repoPath,
    /** REST calls under /rest/api/1.0/projects/{key}/repos/{slug}. */
    get: (p: string, accept?: string) => call(`${site}/rest/api/1.0${repoPath}${p}`, { headers, accept }),
    /** Non-REST pages under the repository (raw files). A redirect means a login page, not the file, so it fails. */
    page: (p: string, accept?: string) => call(`${site}${repoPath}${p}`, { headers, accept, redirect: 'error' }),
  };
};
type DcPR = { id: number; title: string; state: string; fromRef?: { displayId: string }; links?: { self?: { href: string }[] } };
const dcPR = (i: Source | (Integration & { token?: string }), p: DcPR): Remote => ({
  external_id: String(p.id), url: p.links?.self?.[0]?.href ?? `${bbdc(i).site}${bbdc(i).repoPath}/pull-requests/${p.id}`,
  title: p.title, state: p.state, meta: { branch: p.fromRef?.displayId },
});
const pathOf = (path: string) => path.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/');

const bitbucketDC = {
  async test(i: Integration & { token?: string }) {
    const r = await bbdc(i).get('');
    return `Connected to ${r.project?.key ?? i.config.project_key}/${r.slug}`;
  },
  async listPRs(i: Integration & { token?: string }): Promise<Remote[]> {
    const r = await bbdc(i).get('/pull-requests?state=OPEN&limit=50');
    return (r.values as DcPR[]).map((p) => dcPR(i, p));
  },
  getPR: async (i: Integration & { token?: string }, id: string) => dcPR(i, await bbdc(i).get(`/pull-requests/${encodeURIComponent(id)}`)),
  diff: (i: Integration & { token?: string }, id: string) => bbdc(i).get(`/pull-requests/${encodeURIComponent(id)}.diff`, 'text/plain') as Promise<string>,
  /** The default branch: /default-branch on 7.x and later, /branches/default on older servers. */
  async defaultBranch(i: Source): Promise<string> {
    const b = await bbdc(i).get('/default-branch').catch(() => bbdc(i).get('/branches/default'));
    return b.displayId || 'master';
  },
  /** at: a ref from a pasted URL (refs/heads/feature, a tag or a commit); else the base branch or the default one. */
  async readFile(i: Source, path: string, at?: string): Promise<Remote> {
    const clean = path.replace(/^\/+/, '');
    const ref = at || `refs/heads/${i.config.base_branch || await bitbucketDC.defaultBranch(i)}`;
    const q = `?at=${encodeURIComponent(ref)}`;
    const content = await bbdc(i).page(`/raw/${pathOf(clean)}${q}`, 'text/plain') as string;
    return { external_id: clean, url: `${bbdc(i).site}${bbdc(i).repoPath}/browse/${pathOf(clean)}${q}`, title: clean, state: '', content };
  },
};

export const bitbucket = {
  async test(i: Integration & { token?: string }) {
    if (isDataCenter(i)) return bitbucketDC.test(i);
    const r = await bb(i).get('');
    return `Connected to ${r.full_name}`;
  },
  async createIssue(i: Integration & { token?: string }, title: string, body: string): Promise<Remote> {
    if (isDataCenter(i)) throw httpError(400, `Source ${i.name}: self-hosted Bitbucket has no issue tracker; push work items to Jira instead`);
    const r = await bb(i).post('/issues', { title, content: { raw: body }, kind: 'task' });
    return { external_id: String(r.id), url: r.links.html.href, title: r.title, state: r.state };
  },
  async listPRs(i: Integration & { token?: string }): Promise<Remote[]> {
    if (isDataCenter(i)) return bitbucketDC.listPRs(i);
    const r = await bb(i).get('/pullrequests?state=OPEN');
    return r.values.map((p: { id: number; title: string; state: string; links: { html: { href: string } } }) => ({ external_id: String(p.id), url: p.links.html.href, title: p.title, state: p.state }));
  },
  async getPR(i: Integration & { token?: string }, id: string): Promise<Remote> {
    if (isDataCenter(i)) return bitbucketDC.getPR(i, id);
    const p = await bb(i).get(`/pullrequests/${id}`);
    return { external_id: String(p.id), url: p.links.html.href, title: p.title, state: p.state };
  },
  diff: (i: Integration & { token?: string }, id: string) =>
    (isDataCenter(i) ? bitbucketDC.diff(i, id) : bb(i).get(`/pullrequests/${id}/diff`, 'text/plain')) as Promise<string>,
  async readFile(i: Source, path: string): Promise<Remote> {
    if (isDataCenter(i)) return bitbucketDC.readFile(i, path);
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
  if (s.kind === 'github') return { kind: 'repo_file', remote: await github.readFile(s, ref.replace(/^https:\/\/github\.com\/[^/]+\/[^/]+\/blob\/[^/]+\//, '')) };
  if (isDataCenter(s)) {
    // A browse or raw URL (…/projects/KEY/repos/slug/browse/path?at=…), whose branch is kept, or a plain path.
    const m = ref.match(/\/projects\/[^/]+\/repos\/[^/]+\/(?:browse|raw)\/([^?#]*)(?:\?[^#]*)?/);
    if (!m) return { kind: 'repo_file', remote: await bitbucketDC.readFile(s, ref) };
    try {
      const at = new URL(ref, 'https://x').searchParams.get('at') ?? undefined;
      return { kind: 'repo_file', remote: await bitbucketDC.readFile(s, decodeURIComponent(m[1]), at) };
    } catch (e) {
      if (e instanceof URIError) throw httpError(400, 'That Bitbucket URL has a broken file path');
      throw e;
    }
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
