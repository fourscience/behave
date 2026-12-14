import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { GitBranch as Github, Download, GitPullRequest, Plug, Bot, CheckCircle2 } from 'lucide-react';
import { api } from '../lib/api.ts';
import { queryClient } from '../lib/query.ts';
import { useProject, useProjectKey } from '../lib/hooks.ts';
import { ErrorText, PageHeader } from '../components/ui.tsx';
import { CopyBlock } from './Profile.tsx';

const FIELDS: Record<string, { label: string; fields: [string, string][]; secret: string; help: string }> = {
  github: {
    label: 'GitHub', secret: 'Token (fine-grained: contents, issues, pull requests read/write)',
    fields: [['owner', 'Owner (user or org)'], ['repo', 'Repository'], ['base_branch', 'Base branch (optional)'], ['api_url', 'API URL (GitHub Enterprise, optional)'], ['webhook_secret', 'Webhook secret (optional)']],
    help: 'Create issues from work items and slices, link PRs so the goldfish can verify the diff, and open a PR that installs your skills and agents into the repo.',
  },
  jira: {
    label: 'Jira Cloud', secret: 'API token',
    fields: [['base_url', 'Site URL (https://you.atlassian.net)'], ['email', 'Account email'], ['project_key', 'Project key'], ['issue_type', 'Issue type (default Task)'], ['subtasks', 'Slices as sub-tasks (true/false)']],
    help: 'Push work items and slices as Jira issues and pull their status back. Helion keeps the artifacts and gates; Jira keeps the planning view your stakeholders already use.',
  },
  bitbucket: {
    label: 'Bitbucket Cloud', secret: 'App password or access token',
    fields: [['workspace', 'Workspace'], ['repo_slug', 'Repository slug'], ['username', 'Username (for app passwords; empty for access tokens)']],
    help: 'Create issues, link pull requests and feed their diffs to the goldfish.',
  },
};

export function IntegrationsPage() {
  const key = useProjectKey();
  const project = useProject();
  const data = useQuery({ queryKey: ['integrations', key], queryFn: () => api<{ items: any[]; webhook: string }>(`/api/projects/${key}/integrations`) });
  const files = useQuery({ queryKey: ['export-files', key], queryFn: () => api<string[]>(`/api/projects/${key}/export/files`) });
  const isAdmin = project.data?.me.access === 'admin';
  const connected = new Set(data.data?.items.map((i) => i.kind));
  const sync = useMutation({ mutationFn: () => api(`/api/projects/${key}/export/github`, { body: { branch: 'helion/sync' } }) });
  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <PageHeader title="Integrations" subtitle="Connect the tools each role already uses. Helion is the shared record; trackers, repos and AI harnesses plug into it." />

      <section className="card space-y-3 p-5">
        <h2 className="flex items-center gap-2 font-semibold"><Bot size={17} />AI harnesses: Claude Code, GitHub Copilot, Codex, Cursor</h2>
        <p className="text-sm text-stone-600">Two ways to connect, best used together:</p>
        <ol className="list-decimal space-y-2 pl-5 text-sm text-stone-700">
          <li><b>Install the way of working in the repo.</b> Skills go to <code>.claude/skills</code> and <code>.github/skills</code>; agents go to <code>.claude/agents</code> and <code>.github/agents</code>; <code>AGENTS.md</code>, <code>CLAUDE.md</code>, the glossary, ADRs and work item artifacts go in too. Customizations made here are included.</li>
          <li><b>Connect the live workspace over MCP.</b> Harnesses pull tickets and write build notes, debug logs and handoffs back with your permissions. Create a token on <Link className="underline" to="/profile">your profile</Link>.</li>
        </ol>
        <div className="flex flex-wrap gap-2">
          <a className="btn" href={`/api/projects/${key}/export.zip`}><Download size={14} />Download repo files ({files.data?.length ?? '…'})</a>
          {isAdmin && <button className="btn" disabled={!connected.has('github') || sync.isPending} onClick={() => sync.mutate()}><GitPullRequest size={14} />Open a sync PR on GitHub</button>}
        </div>
        {sync.data && <p className="text-sm text-emerald-700">Opened: <a className="underline" href={sync.data.url} target="_blank" rel="noreferrer">{sync.data.url}</a></p>}
        <ErrorText error={sync.error} />
        <CopyBlock text={`claude mcp add --transport http helion ${location.origin}/mcp --header "Authorization: Bearer <your hln_ token>"`} />
        <details className="text-xs text-stone-500"><summary className="cursor-pointer">Files in the export</summary><pre className="mt-2 max-h-60 overflow-auto rounded bg-stone-50 p-2">{files.data?.join('\n')}</pre></details>
      </section>

      {Object.entries(FIELDS).map(([kind, def]) => (
        <IntegrationCard key={kind} kind={kind} def={def} existing={data.data?.items.find((i) => i.kind === kind)} isAdmin={isAdmin} webhook={kind === 'github' ? data.data?.webhook : undefined} />
      ))}
    </div>
  );
}

function IntegrationCard({ kind, def, existing, isAdmin, webhook }: { kind: string; def: typeof FIELDS[string]; existing?: { config: Record<string, string>; has_secret: boolean }; isAdmin: boolean; webhook?: string }) {
  const key = useProjectKey();
  const [cfg, setCfg] = useState<Record<string, string>>(existing?.config ?? {});
  const [secret, setSecret] = useState('');
  useEffect(() => setCfg(existing?.config ?? {}), [existing?.config]);
  const inv = () => queryClient.invalidateQueries({ queryKey: ['integrations'] });
  const save = useMutation({ mutationFn: () => api(`/api/projects/${key}/integrations/${kind}`, { method: 'PUT', body: { config: Object.fromEntries(Object.entries(cfg).filter(([, v]) => v)), secret: secret || undefined } }), onSuccess: () => { setSecret(''); inv(); } });
  const test = useMutation({ mutationFn: () => api<{ message: string }>(`/api/projects/${key}/integrations/${kind}/test`, { body: {} }) });
  const remove = useMutation({ mutationFn: () => api(`/api/projects/${key}/integrations/${kind}`, { method: 'DELETE' }), onSuccess: inv });
  return (
    <section className="card p-5">
      <div className="flex items-center gap-2">
        {kind === 'github' ? <Github size={17} /> : <Plug size={17} />}<h2 className="font-semibold">{def.label}</h2>
        {existing && <span className="chip bg-emerald-100 text-emerald-800"><CheckCircle2 size={11} />connected</span>}
      </div>
      <p className="mt-1 text-sm text-stone-600">{def.help}</p>
      {isAdmin && (
        <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          {def.fields.map(([f, label]) => (
            <div key={f}><label className="label">{label}</label><input className="input" value={cfg[f] ?? ''} onChange={(e) => setCfg({ ...cfg, [f]: e.target.value })} /></div>
          ))}
          <div><label className="label">{def.secret}</label><input className="input" type="password" placeholder={existing?.has_secret ? '•••••• (stored, encrypted)' : ''} value={secret} onChange={(e) => setSecret(e.target.value)} /></div>
          <div className="flex items-end gap-2 sm:col-span-2">
            <button className="btn btn-primary">Save</button>
            {existing && <button type="button" className="btn" onClick={() => test.mutate()} disabled={test.isPending}>Test connection</button>}
            {existing && <button type="button" className="btn btn-danger ml-auto" onClick={() => confirm(`Disconnect ${def.label}?`) && remove.mutate()}>Disconnect</button>}
          </div>
        </form>
      )}
      {test.data && <p className="mt-2 text-sm text-emerald-700">{test.data.message}</p>}
      <ErrorText error={save.error ?? test.error} />
      {webhook && existing && <div className="mt-3 text-xs text-stone-500"><p className="mb-1">Optional webhook (pull_request events): PRs whose title, body or branch mention {key}-&lt;number&gt; link themselves.</p><CopyBlock text={webhook} /></div>}
    </section>
  );
}
