// Harnesses and runners (ADR 0002): run the builder in a coding agent on a runner, and manage runners.
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Hammer, Play, Plus, Server, Trash2, KeyRound, Square, GitPullRequest } from 'lucide-react';
import { api } from '../lib/api.ts';
import { queryClient } from '../lib/query.ts';
import { useProject, useProjectKey } from '../lib/hooks.ts';
import type { FlowStep, Run, RunnersData, Source, WorkItem } from '../lib/types.ts';
import { ErrorText, Modal, timeAgo } from './ui.tsx';
import { CopyBlock } from '../pages/Profile.tsx';

export function useRunners() {
  const key = useProjectKey();
  return useQuery({ queryKey: ['runners', key], queryFn: () => api<RunnersData>(`/api/projects/${key}/runners`), refetchInterval: 15_000 });
}

function useProviders() {
  const key = useProjectKey();
  return useQuery({ queryKey: ['providers', key], queryFn: () => api<{ id: string; name: string; kind: string }[]>(`/api/projects/${key}/providers`) });
}

/** On a build step: pick a harness and a runner, and start the builder. */
export function BuildBox({ w, step }: { w: WorkItem; step: FlowStep }) {
  const project = useProject();
  const runners = useRunners();
  const providers = useProviders();
  const s = project.data?.settings ?? {};
  const [harness, setHarness] = useState('');
  const [runnerId, setRunnerId] = useState('');
  const [providerId, setProviderId] = useState('');
  const [source, setSource] = useState('');
  const [instructions, setInstructions] = useState('');
  const h = harness || s.default_harness || 'builtin';
  const repos = w.sources.filter((x) => x.kind === 'github' && x.purposes.includes('work'));
  const list = runners.data?.runners ?? [];
  const runner = list.find((r) => r.id === (runnerId || s.default_runner_id)) ?? list.find((r) => r.kind === 'local') ?? list[0];
  const info = runners.data?.harnesses.find((x) => x.key === h);
  const missing = runner && runner.harnesses.length > 0 && !runner.harnesses.includes(h);
  const run = useMutation({
    mutationFn: () => api(`/api/work-items/${w.id}/runs`, {
      body: { stepId: step.id, harness: h, runnerId: runner?.id, providerId: h === 'builtin' ? providerId || undefined : undefined, source: source || undefined, instructions: instructions || undefined },
    }),
    onSuccess: () => { setInstructions(''); queryClient.invalidateQueries({ queryKey: ['runs'] }); },
  });
  return (
    <div className="card space-y-3 p-4">
      <div className="flex items-center gap-2 font-medium"><Hammer size={16} />Run the builder in a harness</div>
      <p className="text-sm text-stone-600">
        A fresh coding agent gets this slice's ticket, spec and iterations (nothing else), works in a clean checkout on its own branch,
        and Helion opens the pull request. The goldfish reviews the diff; G3 merges it.
      </p>
      {!repos.length && <p className="rounded bg-amber-50 p-2 text-sm text-amber-800">No GitHub work repository yet. Connect or create one under Sources.</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-xs text-stone-500">Harness
          <select className="input mt-0.5" value={h} onChange={(e) => setHarness(e.target.value)}>
            {runners.data?.harnesses.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
          </select>
        </label>
        <label className="text-xs text-stone-500">Runner
          <select className="input mt-0.5" value={runner?.id ?? ''} onChange={(e) => setRunnerId(e.target.value)}>
            {list.map((r) => <option key={r.id} value={r.id}>{r.name} · {r.kind_label}{r.online === false ? ' (offline)' : ''}</option>)}
          </select>
        </label>
        {h === 'builtin' && (
          <label className="text-xs text-stone-500">AI provider
            <select className="input mt-0.5" value={providerId} onChange={(e) => setProviderId(e.target.value)}>
              <option value="">Default provider</option>
              {providers.data?.map((p) => <option key={p.id} value={p.id}>{p.name}{p.kind === 'mock' ? ' (placeholder change)' : ''}</option>)}
            </select>
          </label>
        )}
        {repos.length > 1 && (
          <label className="text-xs text-stone-500">Repository
            <select className="input mt-0.5" value={source} onChange={(e) => setSource(e.target.value)}>
              <option value="">From the work areas</option>
              {repos.map((r) => <option key={r.id} value={r.name}>{r.name}</option>)}
            </select>
          </label>
        )}
      </div>
      {info && <p className="text-xs text-stone-500">{info.label} needs {info.needs}.</p>}
      {missing && <p className="text-xs text-amber-700">{runner!.name} reported only {runner!.harnesses.join(', ')}. Install the CLI there, or pick another runner.</p>}
      <textarea className="input" rows={2} placeholder="Instructions for this run (optional)" value={instructions} onChange={(e) => setInstructions(e.target.value)} />
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn btn-primary" disabled={run.isPending || !runner || !repos.length} onClick={() => run.mutate()}><Play size={14} />Build{w.iteration > 1 ? ` iteration ${w.iteration}` : ''}</button>
        <span className="text-xs text-stone-500">Writes {step.artifact ?? 'build.md'} and completes this step when the PR is open.</span>
      </div>
      <ErrorText error={run.error} />
    </div>
  );
}

/** The log, branch and PR of a harness run, inside its run card. */
export function HarnessRunBody({ run }: { run: Run }) {
  const live = run.status === 'running' || run.status === 'queued';
  const full = useQuery({ queryKey: ['run', run.id], queryFn: () => api<Run>(`/api/runs/${run.id}`), refetchInterval: live ? 1500 : false });
  const cancel = useMutation({ mutationFn: () => api(`/api/runs/${run.id}/cancel`, { body: {} }) });
  const r = full.data ?? run;
  return (
    <div className="space-y-2 p-3">
      {run.status === 'queued' && <p className="text-sm text-stone-500">Waiting for the runner to pick it up…</p>}
      {r.error && <ErrorText error={new Error(r.error)} />}
      {r.result?.pr && <a className="btn" href={r.result.pr.url} target="_blank" rel="noreferrer"><GitPullRequest size={14} />Pull request #{r.result.pr.number}</a>}
      {r.result?.branch && <p className="text-xs text-stone-500">Branch <span className="font-mono">{r.result.branch}</span> · {r.result.files?.length ?? 0} file(s): <span className="font-mono">{r.result.files?.slice(0, 8).join(', ')}</span></p>}
      {r.output && <pre className="max-h-[420px] overflow-auto whitespace-pre-wrap code-block rounded bg-stone-900 p-2 text-xs text-stone-100">{r.output}</pre>}
      {live && <button className="btn" onClick={() => cancel.mutate()}><Square size={12} />Cancel</button>}
    </div>
  );
}

/** Settings: where builds run, and with what by default. */
export function RunnersSection({ isAdmin }: { isAdmin: boolean }) {
  const key = useProjectKey();
  const sources = useQuery({ queryKey: ['sources', key], queryFn: () => api<{ items: Source[] }>(`/api/projects/${key}/sources`) }).data?.items ?? [];
  const project = useProject();
  const runners = useRunners();
  const [adding, setAdding] = useState(false);
  const [shown, setShown] = useState<{ name: string; token: string; setup: Record<string, unknown> } | null>(null);
  const patch = useMutation({ mutationFn: (settings: object) => api(`/api/projects/${key}`, { method: 'PATCH', body: { settings } }), onSuccess: () => queryClient.invalidateQueries({ queryKey: ['project'] }) });
  const del = useMutation({ mutationFn: (id: string) => api(`/api/projects/${key}/runners/${id}`, { method: 'DELETE' }), onSuccess: () => queryClient.invalidateQueries({ queryKey: ['runners'] }) });
  const rotate = useMutation({ mutationFn: (id: string) => api(`/api/projects/${key}/runners/${id}/token`, { body: {} }), onSuccess: (r) => setShown(r) });
  const s = project.data?.settings ?? {};
  const d = runners.data;
  return (
    <section className="card space-y-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Runners and harnesses</h2>{isAdmin && <button className="btn" onClick={() => setAdding(true)}><Plus size={14} />Add runner</button>}</div>
      <p className="text-sm text-stone-600">
        A <b>harness</b> is the coding agent that changes the code (Claude Code, Codex, Copilot, or Helion's builtin loop on any AI provider such as OpenRouter).
        A <b>runner</b> is where it runs: this server, your own machine, GitHub Actions or a managed service. Subscriptions stay on the runner: sign in there.
      </p>
      {d && !d.local_enabled && <p className="text-xs text-stone-500">This server's own runner is off (LOCAL_RUNNER=false).</p>}
      <div className="divide-y divide-stone-100">
        {d?.runners.map((r) => (
          <div key={r.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
            <Server size={14} className="text-stone-400" /><b>{r.name}</b><span className="chip bg-stone-100">{r.kind_label}</span>
            {r.online === true && <span className="chip bg-emerald-100 text-emerald-800">online</span>}
            {r.online === false && <span className="chip bg-stone-100 text-stone-500">offline{r.last_seen_at ? ` · seen ${timeAgo(r.last_seen_at)}` : ''}</span>}
            <span className="text-xs text-stone-500">{r.harnesses.length ? r.harnesses.join(', ') : 'harnesses reported when it starts'}</span>
            {isAdmin && r.project_id && (
              <span className="ml-auto flex gap-1">
                <button className="btn" onClick={() => rotate.mutate(r.id)} title="New token (the old one stops working)"><KeyRound size={13} />Token</button>
                <button className="btn btn-ghost p-1" onClick={() => confirm(`Remove ${r.name}?`) && del.mutate(r.id)} aria-label="Remove"><Trash2 size={14} /></button>
              </span>
            )}
          </div>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="label">Default runner
          <select className="input" disabled={!isAdmin} value={s.default_runner_id ?? ''} onChange={(e) => patch.mutate({ default_runner_id: e.target.value })}>
            <option value="">This server, else the first</option>
            {d?.runners.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </label>
        <label className="label">Default harness
          <select className="input" disabled={!isAdmin} value={s.default_harness ?? ''} onChange={(e) => patch.mutate({ default_harness: e.target.value })}>
            <option value="">Helion builtin</option>
            {d?.harnesses.map((h) => <option key={h.key} value={h.key}>{h.label}</option>)}
          </select>
        </label>
        <label className="label">When G3 is approved
          <select className="input" disabled={!isAdmin} value={s.merge_on_g3 === 'false' ? 'false' : 'true'} onChange={(e) => patch.mutate({ merge_on_g3: e.target.value })}>
            <option value="true">Merge the pull request</option>
            <option value="false">Leave it to GitHub</option>
          </select>
        </label>
      </div>
      <ErrorText error={patch.error ?? del.error ?? rotate.error} />
      {adding && <AddRunner sources={sources} onClose={() => setAdding(false)} onCreated={(r) => { setAdding(false); setShown(r); }} />}
      {shown && <RunnerSetup r={shown} onClose={() => setShown(null)} />}
    </section>
  );
}

function AddRunner({ sources, onClose, onCreated }: { sources: Source[]; onClose: () => void; onCreated: (r: { name: string; token: string; setup: Record<string, unknown> }) => void }) {
  const key = useProjectKey();
  const githubs = sources.filter((s) => s.kind === 'github');
  const [f, setF] = useState({ name: 'My machine', kind: 'self_hosted', source: githubs[0]?.name ?? '', workflow: 'helion.yml', url: '' });
  const save = useMutation({
    mutationFn: () => api(`/api/projects/${key}/runners`, {
      body: { name: f.name, kind: f.kind, config: f.kind === 'github_actions' ? { source: f.source, workflow: f.workflow } : f.kind === 'webhook' ? { url: f.url } : {} },
    }),
    onSuccess: (r) => { queryClient.invalidateQueries({ queryKey: ['runners'] }); onCreated(r); },
  });
  return (
    <Modal title="Add a runner" onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div><label className="label">Name</label><input className="input" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div><label className="label">Kind</label>
          <select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
            <option value="self_hosted">Self-hosted: a machine that polls Helion (your laptop, a VM)</option>
            <option value="github_actions">GitHub Actions: Helion dispatches a workflow per job</option>
            <option value="webhook">Webhook: Helion calls your managed runner service</option>
          </select>
        </div>
        {f.kind === 'github_actions' && (
          <div className="grid gap-2 sm:grid-cols-2">
            <div><label className="label">Repository</label>
              <select className="input" required value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}>
                {githubs.map((s) => <option key={s.id} value={s.name}>{s.name}</option>)}
              </select>
            </div>
            <div><label className="label">Workflow file</label><input className="input font-mono text-xs" value={f.workflow} onChange={(e) => setF({ ...f, workflow: e.target.value })} /></div>
          </div>
        )}
        {f.kind === 'webhook' && <div><label className="label">URL Helion POSTs each job to</label><input className="input" required placeholder="https://runner.example.com/jobs" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} /></div>}
        <ErrorText error={save.error} />
        <div className="flex justify-end gap-2"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={save.isPending}>Add</button></div>
      </form>
    </Modal>
  );
}

function RunnerSetup({ r, onClose }: { r: { name: string; token: string; setup: Record<string, unknown> }; onClose: () => void }) {
  const s = r.setup as { command?: string; sandbox?: string; workflow?: string; workflow_path?: string; secrets?: Record<string, string>; webhook?: string };
  return (
    <Modal title={`Set up ${r.name}`} onClose={onClose} wide>
      <div className="space-y-3 text-sm">
        <p className="rounded bg-amber-50 p-2 text-amber-800">The token is shown once. Anyone with it can claim this project's build jobs, which carry a push token for the repository.</p>
        {s.command && <><p>On the machine (Node 20+ and git; plus the CLIs of the harnesses you want, signed in):</p><CopyBlock text={s.command} /></>}
        {s.sandbox && <><p>Or as a sandbox: the runner in a container, so jobs never touch the host (swap the npm package and logins for Codex or Copilot):</p><CopyBlock text={s.sandbox} /></>}
        {s.workflow && (
          <>
            <p>Add these repository secrets, plus the logins of your harnesses (e.g. CLAUDE_CODE_OAUTH_TOKEN from <span className="font-mono">claude setup-token</span>):</p>
            <CopyBlock text={Object.entries(s.secrets ?? {}).map(([k, v]) => `${k}=${v}`).join('\n')} />
            <p>Repositories Helion creates already have this file; otherwise commit it as <span className="font-mono">{s.workflow_path}</span>:</p>
            <CopyBlock text={s.workflow} />
            <p className="text-xs text-stone-500">GitHub has to reach Helion at HELION_URL, so this needs a public URL (not localhost).</p>
          </>
        )}
        {s.webhook && <><CopyBlock text={s.webhook} /><p>Token: </p><CopyBlock text={r.token} /></>}
        <div className="flex justify-end"><button className="btn btn-primary" onClick={onClose}>Done</button></div>
      </div>
    </Modal>
  );
}
