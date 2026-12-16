import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Download, GitPullRequest, Bot, Plus, Trash2, Pencil, BookOpen } from 'lucide-react';
import { ReferencePicker, ReferenceRow, SOURCE_ICON } from '../components/References.tsx';
import type { ItemLink, Purpose, Source, SourceKind } from '../lib/types.ts';
import { api } from '../lib/api.ts';
import { queryClient } from '../lib/query.ts';
import { useProject, useProjectKey } from '../lib/hooks.ts';
import { Empty, ErrorText, PageHeader } from '../components/ui.tsx';
import { CopyBlock } from './Profile.tsx';
import { RepoSetup } from '../components/RepoSetup.tsx';

type Hosting = 'cloud' | 'datacenter';
type KindDef = { label: string; fields: [string, string][]; secret: string; help: string; purposes: Purpose[]; selfHosted?: { fields: [string, string][]; secret: string } };

const FIELDS: Record<SourceKind, KindDef> = {
  github: {
    label: 'GitHub repository', secret: 'Token (fine-grained: contents, issues, pull requests read/write)', purposes: ['context', 'work'],
    fields: [['owner', 'Owner (user or org)'], ['repo', 'Repository'], ['base_branch', 'Base branch (optional)'], ['api_url', 'GitHub Enterprise (optional): your-tenant.ghe.com, or https://host/api/v3 for Enterprise Server'], ['webhook_secret', 'Webhook secret (optional)']],
    help: 'Code lives here. Agents read files, the goldfish verifies PR diffs, and work items can become issues.',
  },
  bitbucket: {
    label: 'Bitbucket repository', secret: 'App password or access token', purposes: ['context', 'work'],
    fields: [['workspace', 'Workspace'], ['repo_slug', 'Repository slug'], ['base_branch', 'Base branch (optional)'], ['username', 'Username (for app passwords; empty for access tokens)']],
    help: 'Code lives here: files for agents, pull request diffs for the goldfish.',
    selfHosted: {
      secret: 'HTTP access token (or password, with a username)',
      fields: [['base_url', 'Base URL, with any context path (https://git.example.com/bitbucket)'], ['project_key', 'Project key'], ['repo_slug', 'Repository slug'], ['base_branch', 'Base branch (optional)'], ['username', 'Username (for a password; empty for an access token)']],
    },
  },
  jira: {
    label: 'Jira project', secret: 'API token', purposes: ['context', 'tracker'],
    fields: [['base_url', 'Site URL (https://you.atlassian.net)'], ['email', 'Account email'], ['project_key', 'Project key'], ['issue_type', 'Issue type (default Task)'], ['subtasks', 'Children as sub-tasks (true/false)']],
    help: 'Push work items as issues for the planning view stakeholders use; attach existing issues for agents to read.',
    selfHosted: {
      secret: 'Personal access token',
      fields: [['base_url', 'Base URL (https://jira.example.com)'], ['project_key', 'Project key'], ['issue_type', 'Issue type (default Task)'], ['subtasks', 'Children as sub-tasks (true/false)']],
    },
  },
  confluence: {
    label: 'Confluence space', secret: 'API token', purposes: ['context'],
    fields: [['base_url', 'Site URL (https://you.atlassian.net)'], ['email', 'Account email'], ['space_key', 'Space key (optional: limits search)']],
    help: 'Where specs and plans are written. Attach pages to a horizon, arc or ray so agents read them, or import one as a Helion doc.',
    selfHosted: {
      secret: 'Personal access token',
      fields: [['base_url', 'Base URL, with any context path (https://wiki.example.com/confluence)'], ['space_key', 'Space key (optional: limits search)']],
    },
  },
};
const PURPOSE_HELP: Record<Purpose, string> = { context: 'agents read it', work: 'code or tickets change here', tracker: 'work items are pushed here' };

type SourcesData = { items: Source[]; references: (ItemLink & { source_id: string | null })[]; webhook: string };

export function IntegrationsPage() {
  const key = useProjectKey();
  const project = useProject();
  const data = useQuery({ queryKey: ['sources', key], queryFn: () => api<SourcesData>(`/api/projects/${key}/sources`) });
  const files = useQuery({ queryKey: ['export-files', key], queryFn: () => api<string[]>(`/api/projects/${key}/export/files`) });
  const isAdmin = project.data?.me.access === 'admin';
  const canEdit = project.data?.me.access !== 'viewer';
  const sources = data.data?.items ?? [];
  const githubs = sources.filter((s) => s.kind === 'github');
  const [syncTo, setSyncTo] = useState('');
  const [adding, setAdding] = useState<SourceKind | null>(null);
  const sync = useMutation({ mutationFn: () => api<{ url: string }>(`/api/projects/${key}/export/github`, { body: { branch: 'helion/sync', source: syncTo || githubs[0]?.name } }) });
  const inv = () => queryClient.invalidateQueries({ queryKey: ['sources'] });
  const attach = useMutation({ mutationFn: (b: object) => api(`/api/projects/${key}/links`, { body: b }), onSuccess: inv });
  const byName = new Map(sources.map((s) => [s.id, s.name]));
  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <PageHeader title="Sources" subtitle="Every repository, Jira project and Confluence space this project works with. Connect as many as you have (backend, frontend, mobile, specs…). Agents read the context sources; work happens in the work sources." />

      {isAdmin && <RepoSetup />}

      <section>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="label">Connected ({sources.length})</h2>
          {isAdmin && (
            <div className="flex flex-wrap gap-1">
              {(Object.keys(FIELDS) as SourceKind[]).map((k) => { const I = SOURCE_ICON[k]; return <button key={k} className="btn py-1 text-xs" onClick={() => setAdding(k)}><Plus size={12} /><I size={12} />{FIELDS[k].label}</button>; })}
            </div>
          )}
        </div>
        {adding && <SourceForm kind={adding} onDone={() => { setAdding(null); inv(); }} />}
        <div className="space-y-3">
          {sources.length === 0 && !adding && <Empty>Nothing connected yet. Add your repositories, the Jira project and the Confluence space where specs live.</Empty>}
          {sources.map((s) => <SourceCard key={s.id} s={s} isAdmin={isAdmin} webhook={s.kind === 'github' ? data.data?.webhook : undefined} />)}
        </div>
      </section>

      <section>
        <h2 className="label flex items-center gap-1"><BookOpen size={13} />Project references: read by agents on every item</h2>
        <div className="card divide-y divide-stone-100">
          {(data.data?.references ?? []).length === 0 && <p className="p-4 text-sm text-stone-500">Pages every agent should know: the architecture overview, the domain model, the API conventions. Attach references to a single horizon, arc or ray on its Links tab instead.</p>}
          {data.data?.references.map((l) => <ReferenceRow key={l.id} l={{ ...l, source: l.source_id ? byName.get(l.source_id) ?? null : null }} canEdit={canEdit} invalidate={inv} />)}
        </div>
        {canEdit && sources.length > 0 && <div className="card mt-3 p-4"><ReferencePicker sources={sources} onAttach={(b) => attach.mutate(b)} pending={attach.isPending} error={attach.error} /></div>}
      </section>

      <section className="card space-y-3 p-4 sm:p-5">
        <h2 className="flex items-center gap-2 font-semibold"><Bot size={17} />AI harnesses: Claude Code, GitHub Copilot, Codex, Cursor</h2>
        <p className="text-sm text-stone-600">Two ways to connect, best used together:</p>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-stone-700">
          <li><b>Install the way of working in each repo.</b> Skills go to <code>.claude/skills</code> and <code>.github/skills</code>; agents go to <code>.claude/agents</code> and <code>.github/agents</code>; <code>AGENTS.md</code>, <code>CLAUDE.md</code>, the glossary, ADRs and work item artifacts go in too.</li>
          <li><b>Connect the live workspace</b>, over MCP or without it. Harnesses pull tickets, read every source here and write build notes back with your permissions, through the MCP server, the <code>helion</code> CLI or the REST API (<code>/api/v1</code>): the same operations and rules either way, for teams where MCP is not allowed. Create a token on <Link className="underline" to="/profile">your profile</Link>.</li>
        </ol>
        <div className="flex flex-wrap items-center gap-2">
          <a className="btn" href={`/api/projects/${key}/export.zip`}><Download size={14} />Download repo files ({files.data?.length ?? '…'})</a>
          {isAdmin && githubs.length > 1 && <select className="input w-auto" value={syncTo} onChange={(e) => setSyncTo(e.target.value)} aria-label="Repository to sync">{githubs.map((g) => <option key={g.id} value={g.name}>{g.name}</option>)}</select>}
          {isAdmin && <button className="btn" disabled={!githubs.length || sync.isPending} onClick={() => sync.mutate()}><GitPullRequest size={14} />Open a sync PR on GitHub</button>}
        </div>
        {sync.data && <p className="text-sm text-emerald-700">Opened: <a className="underline" href={sync.data.url} target="_blank" rel="noreferrer">{sync.data.url}</a></p>}
        <ErrorText error={sync.error} />
        <p className="text-xs text-stone-500">MCP:</p>
        <CopyBlock text={`claude mcp add --transport http helion ${location.origin}/mcp --header "Authorization: Bearer <your hln_ token>"`} />
        <p className="text-xs text-stone-500">No MCP: the CLI (Node 20+), then for example <code>helion session {key}-12 --harness claude</code> in the repository.</p>
        <CopyBlock text={`curl -fsSL ${location.origin}/cli.mjs -o ~/.local/bin/helion.mjs && alias helion="node ~/.local/bin/helion.mjs"\nhelion login --url ${location.origin} --token <your hln_ token>`} />
        <details className="text-xs text-stone-500"><summary className="cursor-pointer">Files in the export</summary><pre className="mt-2 max-h-60 overflow-auto rounded bg-stone-50 p-2">{files.data?.join('\n')}</pre></details>
      </section>
    </div>
  );
}

function SourceCard({ s, isAdmin, webhook }: { s: Source; isAdmin: boolean; webhook?: string }) {
  const key = useProjectKey();
  const [editing, setEditing] = useState(false);
  const Icon = SOURCE_ICON[s.kind];
  const inv = () => queryClient.invalidateQueries({ queryKey: ['sources'] });
  const test = useMutation({ mutationFn: () => api<{ message: string }>(`/api/projects/${key}/sources/${s.id}/test`, { body: {} }) });
  const remove = useMutation({ mutationFn: () => api(`/api/projects/${key}/sources/${s.id}`, { method: 'DELETE' }), onSuccess: inv });
  const where = s.kind === 'github' ? `${s.config.owner}/${s.config.repo}` : s.kind === 'bitbucket' ? (s.config.hosting === 'datacenter' ? `${s.config.base_url} · ${s.config.project_key}/${s.config.repo_slug}` : `${s.config.workspace}/${s.config.repo_slug}`) : s.kind === 'jira' ? `${s.config.base_url} · ${s.config.project_key}` : `${s.config.base_url}${s.config.space_key ? ` · ${s.config.space_key}` : ''}`;
  if (editing) return <SourceForm kind={s.kind} existing={s} onDone={() => { setEditing(false); inv(); }} />;
  return (
    <div className="card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Icon size={16} /><b>{s.name}</b><span className="text-sm text-stone-500">{FIELDS[s.kind].label} · {where}</span>
        <span className="ml-auto flex gap-1">{s.purposes.map((p) => <span key={p} className="chip bg-stone-100 text-stone-700" title={PURPOSE_HELP[p]}>{p}</span>)}</span>
      </div>
      {s.notes && <p className="mt-1 text-sm text-stone-600">{s.notes}</p>}
      {isAdmin && (
        <div className="mt-2 flex flex-wrap gap-2">
          <button className="btn py-1 text-xs" onClick={() => test.mutate()} disabled={test.isPending}>Test connection</button>
          <button className="btn py-1 text-xs" onClick={() => setEditing(true)}><Pencil size={12} />Edit</button>
          <button className="btn btn-ghost ml-auto py-1 text-xs text-rose-700" onClick={() => confirm(`Disconnect ${s.name}? Items stop using it as a work area.`) && remove.mutate()}><Trash2 size={12} />Disconnect</button>
        </div>
      )}
      {test.data && <p className="mt-2 text-sm text-emerald-700">{test.data.message}</p>}
      <ErrorText error={test.error ?? remove.error} />
      {webhook && <details className="mt-2 text-xs text-stone-500"><summary className="cursor-pointer">Webhook</summary><p className="my-1">pull_request events: PRs whose title, body or branch mention {key}-&lt;number&gt; link themselves. One URL serves every repository of the project.</p><CopyBlock text={webhook} /></details>}
    </div>
  );
}

function SourceForm({ kind, existing, onDone }: { kind: SourceKind; existing?: Source; onDone: () => void }) {
  const key = useProjectKey();
  const def = FIELDS[kind];
  const [name, setName] = useState(existing?.name ?? '');
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [purposes, setPurposes] = useState<Purpose[]>(existing?.purposes ?? def.purposes);
  const [cfg, setCfg] = useState<Record<string, string>>(existing?.config ?? {});
  const [secret, setSecret] = useState('');
  useEffect(() => { if (existing) setCfg(existing.config); }, [existing]);
  const save = useMutation({
    mutationFn: () => {
      const body = { kind, name, notes, purposes, config: Object.fromEntries(Object.entries(cfg).filter(([, v]) => v)), secret: secret || undefined };
      return existing ? api(`/api/projects/${key}/sources/${existing.id}`, { method: 'PUT', body }) : api(`/api/projects/${key}/sources`, { body });
    },
    onSuccess: onDone,
  });
  const hosting: Hosting = cfg.hosting === 'datacenter' ? 'datacenter' : 'cloud';
  const shown = hosting === 'datacenter' && def.selfHosted ? def.selfHosted : def;
  const setHosting = (h: Hosting) => {
    // Keep only the fields this hosting uses, so a Cloud email does not linger on a Data Center source.
    const keep = new Set((h === 'datacenter' && def.selfHosted ? def.selfHosted : def).fields.map(([f]) => f));
    setCfg({ ...Object.fromEntries(Object.entries(cfg).filter(([f]) => keep.has(f))), ...(h === 'datacenter' ? { hosting: h } : {}) });
  };
  const Icon = SOURCE_ICON[kind];
  return (
    <form className="card mb-3 space-y-3 border-stone-400 p-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <div className="flex items-center gap-2 font-semibold"><Icon size={16} />{existing ? `Edit ${existing.name}` : `Add a ${def.label}`}</div>
      <p className="text-sm text-stone-600">{def.help}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <div><label className="label">Name (how people and agents refer to it)</label><input className="input font-mono" required placeholder={kind === 'confluence' ? 'specs' : kind === 'jira' ? 'jira' : 'backend'} value={name} onChange={(e) => setName(e.target.value.toLowerCase())} /></div>
        <div><label className="label">Notes for agents (optional)</label><input className="input" placeholder="e.g. Kotlin Android app; API contracts live in backend" value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
        {def.selfHosted && (
          <div><label className="label">Hosting</label>
            <select className="input" value={hosting} onChange={(e) => setHosting(e.target.value as Hosting)}>
              <option value="cloud">Atlassian Cloud</option>
              <option value="datacenter">Self-hosted (Data Center / Server)</option>
            </select>
          </div>
        )}
        {shown.fields.map(([f, label]) => (
          <div key={f}><label className="label">{label}</label><input className="input" value={cfg[f] ?? ''} onChange={(e) => setCfg({ ...cfg, [f]: e.target.value })} /></div>
        ))}
        <div><label className="label">{shown.secret}</label><input className="input" type="password" placeholder={existing?.has_secret ? '•••••• (stored, encrypted)' : ''} value={secret} onChange={(e) => setSecret(e.target.value)} /></div>
      </div>
      <div className="flex flex-wrap gap-4 text-sm">
        {(['context', 'work', 'tracker'] as Purpose[]).map((p) => (
          <label key={p} className="flex items-center gap-1.5"><input type="checkbox" checked={purposes.includes(p)} onChange={(e) => setPurposes(e.target.checked ? [...purposes, p] : purposes.filter((x) => x !== p))} /><b>{p}</b><span className="text-stone-500">{PURPOSE_HELP[p]}</span></label>
        ))}
      </div>
      <ErrorText error={save.error} />
      <div className="flex justify-end gap-2"><button type="button" className="btn" onClick={onDone}>Cancel</button><button className="btn btn-primary" disabled={save.isPending}>Save</button></div>
    </form>
  );
}
