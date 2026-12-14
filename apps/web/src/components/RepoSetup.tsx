// Sources: connect a GitHub account, let the agents propose the repositories this project needs, create them.
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { GitBranch, Sparkles, Plus, Trash2 } from 'lucide-react';
import { api } from '../lib/api.ts';
import { queryClient } from '../lib/query.ts';
import { useProjectKey } from '../lib/hooks.ts';
import { ErrorText, Spinner } from './ui.tsx';

type Account = { login: string; owner: string; api_url: string | null } | null;
type Proposal = { name: string; source: string; description: string; private: boolean };

export function RepoSetup() {
  const key = useProjectKey();
  const account = useQuery({ queryKey: ['github-account', key], queryFn: () => api<Account>(`/api/projects/${key}/github-account`) });
  const [f, setF] = useState({ token: '', owner: '' });
  const [instructions, setInstructions] = useState('');
  const [plan, setPlan] = useState<Proposal[] | null>(null);
  const [made, setMade] = useState<{ url: string; warning?: string }[]>([]);
  const inv = () => { queryClient.invalidateQueries({ queryKey: ['github-account'] }); queryClient.invalidateQueries({ queryKey: ['sources'] }); };
  const connect = useMutation({ mutationFn: () => api(`/api/projects/${key}/github-account`, { method: 'PUT', body: { token: f.token, owner: f.owner || undefined } }), onSuccess: () => { setF({ token: '', owner: '' }); inv(); } });
  const disconnect = useMutation({ mutationFn: () => api(`/api/projects/${key}/github-account`, { method: 'DELETE' }), onSuccess: inv });
  const propose = useMutation({ mutationFn: () => api<{ repos: Proposal[] }>(`/api/projects/${key}/repos/plan`, { body: { instructions: instructions || undefined } }), onSuccess: (r) => setPlan(r.repos) });
  const create = useMutation({
    mutationFn: async (repos: Proposal[]) => {
      const out = [];
      for (const r of repos) out.push(await api<{ url: string; warning?: string }>(`/api/projects/${key}/repos`, { body: r }));
      return out;
    },
    onSuccess: (r) => { setMade(r); setPlan(null); inv(); },
  });
  const a = account.data;
  return (
    <section className="card space-y-3 p-4">
      <div className="flex items-center gap-2 font-medium"><GitBranch size={16} />Repositories created by Helion</div>
      {!a ? (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); connect.mutate(); }}>
          <p className="text-sm text-stone-600">Connect a GitHub account and the agents propose the repositories this project needs; Helion creates them with the way of working (AGENTS.md, skills, the builder workflow) already in.</p>
          <div className="grid gap-2 sm:grid-cols-[2fr_1fr_auto]">
            <input className="input" type="password" required placeholder="Token: classic with repo + workflow, or fine-grained with Administration, Contents, Pull requests, Workflows" value={f.token} onChange={(e) => setF({ ...f, token: e.target.value })} />
            <input className="input" placeholder="Owner (empty: your user, or an org)" value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })} />
            <button className="btn btn-primary" disabled={connect.isPending}>Connect</button>
          </div>
          <p className="text-xs text-stone-500">The token also becomes each new repository's push token, which runners receive. Beyond a demo, swap it for a token scoped to that repository (Sources, Edit).</p>
          <ErrorText error={connect.error} />
        </form>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-sm">Signed in as <b>{a.login}</b>; new repositories go to <b>{a.owner}</b>.
            <button className="btn btn-ghost ml-auto p-1" onClick={() => confirm('Disconnect the GitHub account? Existing sources keep their token.') && disconnect.mutate()} aria-label="Disconnect"><Trash2 size={14} /></button>
          </div>
          <div className="flex gap-2">
            <input className="input" placeholder="What are we building? (optional: the project description is used)" value={instructions} onChange={(e) => setInstructions(e.target.value)} />
            <button className="btn" onClick={() => propose.mutate()} disabled={propose.isPending}>{propose.isPending ? <Spinner /> : <Sparkles size={14} />}Propose repositories</button>
          </div>
          <ErrorText error={propose.error} />
          {plan && (
            <div className="space-y-2 rounded border border-stone-200 p-3">
              {plan.length === 0 && <p className="text-sm text-stone-500">Nothing proposed.</p>}
              {plan.map((r, i) => (
                <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1fr_2fr_auto_auto]">
                  <input className="input font-mono text-xs" value={r.name} onChange={(e) => setPlan(plan.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} aria-label="Repository name" />
                  <input className="input font-mono text-xs" value={r.source} onChange={(e) => setPlan(plan.map((x, j) => (j === i ? { ...x, source: e.target.value } : x)))} aria-label="Source name in Helion" />
                  <input className="input text-xs" value={r.description} onChange={(e) => setPlan(plan.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} aria-label="Description" />
                  <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={r.private} onChange={(e) => setPlan(plan.map((x, j) => (j === i ? { ...x, private: e.target.checked } : x)))} />private</label>
                  <button className="btn btn-ghost p-1" onClick={() => setPlan(plan.filter((_, j) => j !== i))} aria-label="Drop"><Trash2 size={14} /></button>
                </div>
              ))}
              <div className="flex gap-2">
                <button className="btn" onClick={() => setPlan([...plan, { name: '', source: '', description: '', private: true }])}><Plus size={14} />Add</button>
                <button className="btn btn-primary" disabled={!plan.length || create.isPending} onClick={() => create.mutate(plan)}>{create.isPending && <Spinner />}Create {plan.length} on GitHub</button>
              </div>
              <ErrorText error={create.error} />
            </div>
          )}
          {made.map((m) => <p key={m.url} className="text-sm">Created <a className="underline" href={m.url} target="_blank" rel="noreferrer">{m.url}</a>{m.warning && <span className="text-amber-700"> · {m.warning}</span>}</p>)}
        </div>
      )}
    </section>
  );
}
