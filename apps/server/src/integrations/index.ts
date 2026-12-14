// GitHub, Jira and Bitbucket. Each project stores one config per kind; tokens
// are encrypted at rest. Everything goes over the providers' REST APIs.
import crypto from 'node:crypto';
import { sql } from '../db.ts';
import { decrypt } from '../crypto.ts';
import { httpError } from '../auth.ts';
import type { WorkItem } from '../workitems.ts';

export type Kind = 'github' | 'jira' | 'bitbucket';
type Integration = { id: string; project_id: string; kind: Kind; config: Record<string, string>; secret_enc: string | null };
export type Remote = { external_id: string; url: string; title: string; state: string; meta?: Record<string, unknown> };

export async function getIntegration(projectId: string, kind: Kind) {
  const [i] = await sql<Integration[]>`select * from integrations where project_id = ${projectId} and kind = ${kind}`;
  if (!i) throw httpError(400, `${kind} is not connected for this project (Integrations)`);
  return { ...i, token: decrypt(i.secret_enc) };
}

async function call(url: string, init: RequestInit & { accept?: string } = {}) {
  const res = await fetch(url, { ...init, headers: { 'content-type': 'application/json', accept: init.accept ?? 'application/json', 'user-agent': 'helion-app', ...(init.headers ?? {}) } });
  const text = await res.text();
  if (!res.ok) throw httpError(502, `${new URL(url).host} answered ${res.status}: ${text.slice(0, 300)}`);
  return init.accept && !init.accept.includes('json') ? text : text ? JSON.parse(text) : {};
}

// ---------- GitHub ----------
const gh = (i: { token?: string; config: Record<string, string> }) => {
  const base = (i.config.api_url || 'https://api.github.com').replace(/\/$/, '');
  const repo = `${i.config.owner}/${i.config.repo}`;
  const headers = { authorization: `Bearer ${i.token}`, 'x-github-api-version': '2022-11-28' };
  return {
    repo,
    get: (p: string, accept?: string) => call(`${base}${p}`, { headers, accept }),
    post: (p: string, body: unknown) => call(`${base}${p}`, { method: 'POST', headers, body: JSON.stringify(body) }),
    patch: (p: string, body: unknown) => call(`${base}${p}`, { method: 'PATCH', headers, body: JSON.stringify(body) }),
  };
};

export const github = {
  async test(i: Integration & { token?: string }) {
    const r = await gh(i).get(`/repos/${gh(i).repo}`);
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

export function verifyGithubSignature(secret: string, raw: string, signature: string | undefined) {
  if (!signature) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
  return expected.length === signature.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
}

// ---------- Jira (Cloud REST v3) ----------
const jira = (i: Integration & { token?: string }) => {
  const base = i.config.base_url.replace(/\/$/, '');
  const headers = { authorization: 'Basic ' + Buffer.from(`${i.config.email}:${i.token}`).toString('base64') };
  return {
    base,
    get: (p: string) => call(`${base}${p}`, { headers }),
    post: (p: string, body: unknown) => call(`${base}${p}`, { method: 'POST', headers, body: JSON.stringify(body) }),
  };
};
const adf = (text: string) => ({
  type: 'doc', version: 1,
  content: text.split(/\n{2,}/).filter(Boolean).slice(0, 80).map((p) => ({ type: 'paragraph', content: [{ type: 'text', text: p.slice(0, 3000) }] })),
});

export const jiraApi = {
  async test(i: Integration & { token?: string }) {
    const me = await jira(i).get('/rest/api/3/myself');
    const p = await jira(i).get(`/rest/api/3/project/${i.config.project_key}`);
    return `Connected as ${me.displayName} to ${p.name}`;
  },
  async createIssue(i: Integration & { token?: string }, title: string, body: string, parentKey?: string): Promise<Remote> {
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
  async getIssue(i: Integration & { token?: string }, key: string): Promise<Remote> {
    const r = await jira(i).get(`/rest/api/3/issue/${key}?fields=summary,status`);
    return { external_id: r.key, url: `${jira(i).base}/browse/${r.key}`, title: r.fields.summary, state: r.fields.status?.name ?? '' };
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

export const bitbucket = {
  async test(i: Integration & { token?: string }) {
    const r = await bb(i).get('');
    return `Connected to ${r.full_name}`;
  },
  async createIssue(i: Integration & { token?: string }, title: string, body: string): Promise<Remote> {
    const r = await bb(i).post('/issues', { title, content: { raw: body }, kind: 'task' });
    return { external_id: String(r.id), url: r.links.html.href, title: r.title, state: r.state };
  },
  async listPRs(i: Integration & { token?: string }): Promise<Remote[]> {
    const r = await bb(i).get('/pullrequests?state=OPEN');
    return r.values.map((p: { id: number; title: string; state: string; links: { html: { href: string } } }) => ({ external_id: String(p.id), url: p.links.html.href, title: p.title, state: p.state }));
  },
  async getPR(i: Integration & { token?: string }, id: string): Promise<Remote> {
    const p = await bb(i).get(`/pullrequests/${id}`);
    return { external_id: String(p.id), url: p.links.html.href, title: p.title, state: p.state };
  },
  diff: (i: Integration & { token?: string }, id: string) => bb(i).get(`/pullrequests/${id}/diff`, 'text/plain') as Promise<string>,
};

const MAX_DIFF = 150_000;

/** The diff of the PR linked to a work item, for the goldfish in verify mode. */
export async function prDiffForWorkItem(w: WorkItem): Promise<{ name: string; diff: string } | undefined> {
  const [link] = await sql`select * from external_links where work_item_id = ${w.id} and kind in ('github_pr','bitbucket_pr') order by updated_at desc limit 1`;
  if (!link) return undefined;
  const i = await getIntegration(w.project_id, link.kind === 'github_pr' ? 'github' : 'bitbucket');
  let diff = link.kind === 'github_pr' ? await github.diff(i, link.external_id) : await bitbucket.diff(i, link.external_id);
  if (diff.length > MAX_DIFF) diff = diff.slice(0, MAX_DIFF) + `\n\n[diff truncated at ${MAX_DIFF} characters of ${diff.length}; review the rest on ${link.url}]`;
  return { name: `pr-${link.external_id}.diff`, diff };
}
