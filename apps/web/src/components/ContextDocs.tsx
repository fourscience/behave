// Context docs: the project-level docs under context/ that define the project (project.md, house rules, the
// architecture, coding guidelines…). Everyone and every agent reads them; only their editor roles change them.
import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Lock, Plus, Trash2 } from 'lucide-react';
import { Link } from 'react-router';
import { api } from '../lib/api.ts';
import { queryClient } from '../lib/query.ts';
import { useProject } from '../lib/hooks.ts';
import { ErrorText } from './ui.tsx';
import type { ContextDoc } from '../lib/types.ts';

export function useContextDocs(key: string) {
  return useQuery({ queryKey: ['context', key], queryFn: () => api<ContextDoc[]>(`/api/projects/${key}/context`), enabled: !!key });
}

type Own = Pick<ContextDoc, 'path' | 'title' | 'purpose' | 'editors' | 'include'>;

/** Settings: the project's own context docs and who keeps each (admins); the ones roles keep, for reference. */
export function ContextDocsSection({ projectKey }: { projectKey: string }) {
  const project = useProject();
  const isAdmin = project.data?.me.access === 'admin';
  const roles = project.data?.roles ?? [];
  const docs = useContextDocs(projectKey);
  const [own, setOwn] = useState<Own[]>([]);
  // Settings edits the project's own list; roles that keep a doc through their card are shown, not stored here.
  const fromServer = (docs.data ?? []).filter((d) => d.keepers.includes('project')).map(({ path, title, purpose, include, list_editors }) =>
    ({ path, title, purpose, include, editors: list_editors }));
  useEffect(() => { if (docs.data) setOwn(fromServer); }, [docs.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useMutation({
    mutationFn: () => api(`/api/projects/${projectKey}/context`, { method: 'PUT', body: own }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['context'] }); queryClient.invalidateQueries({ queryKey: ['artifacts'] }); },
  });
  const byRoles = (docs.data ?? []).filter((d) => !d.keepers.includes('project'));
  const set = (i: number, patch: Partial<Own>) => setOwn(own.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  const dirty = JSON.stringify(own) !== JSON.stringify(fromServer);
  return (
    <section className="card space-y-3 p-4 sm:p-5">
      <h2 className="font-semibold">Context docs</h2>
      <p className="text-sm text-stone-600">
        Docs that define and shape the project, under <code>context/</code>. Everyone reads them and every agent and harness gets them
        (or, when not ticked, a list to read from). Only the roles ticked change one; no access level overrides that, so pick the keepers here.
        Roles bring their own docs too (People &amp; roles → Card &amp; flow rules). Link docs to each other with relative links, e.g.
        <code> [house rules](house-rules.md)</code>: agents follow them.
      </p>
      <div className="space-y-2">
        {own.map((d, i) => (
          <div key={i} className="space-y-1.5 rounded-md border border-stone-200 p-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <input className="input w-56 py-1 font-mono text-xs" disabled={!isAdmin} value={d.path} onChange={(e) => set(i, { path: e.target.value })} aria-label="Path" />
              <input className="input w-40 py-1 text-xs" disabled={!isAdmin} placeholder="Title" value={d.title} onChange={(e) => set(i, { title: e.target.value })} />
              <label className="flex items-center gap-1 text-xs" title="Off: agents get it listed and read it when they need it"><input type="checkbox" disabled={!isAdmin} checked={d.include === 'always'} onChange={() => set(i, { include: d.include === 'always' ? 'index' : 'always' })} />every agent reads it</label>
              {isAdmin && <button className="ml-auto text-stone-400" aria-label={`Remove ${d.path}`} onClick={() => setOwn(own.filter((_, j) => j !== i))}><Trash2 size={13} /></button>}
            </div>
            <input className="input py-1 text-xs" disabled={!isAdmin} placeholder="What it is for (one line)" value={d.purpose} onChange={(e) => set(i, { purpose: e.target.value })} />
            <div className="flex flex-wrap items-center gap-2 text-xs"><span className="text-stone-500">Kept by</span>
              {roles.map((r) => <label key={r.key} className="flex items-center gap-1"><input type="checkbox" disabled={!isAdmin} checked={d.editors.includes(r.key)} onChange={() => set(i, { editors: d.editors.includes(r.key) ? d.editors.filter((x) => x !== r.key) : [...d.editors, r.key] })} />{r.label}</label>)}
              {(() => { const byCard = docs.data?.find((x) => x.path === d.path)?.keepers.filter((k) => k !== 'project') ?? [];
                return byCard.length ? <span className="text-stone-500">· also {byCard.map((k) => roles.find((r) => r.key === k)?.label ?? k).join(', ')} (role card)</span>
                  : !d.editors.length && <span className="text-amber-700">nobody ticked: anyone with edit access</span>; })()}
            </div>
          </div>
        ))}
      </div>
      {isAdmin && (
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn py-1 text-xs" onClick={() => setOwn([...own, { path: 'context/', title: '', purpose: '', editors: [], include: 'always' }])}><Plus size={12} />Add a context doc</button>
          <button className="btn btn-primary py-1 text-xs" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>Save</button>
          <span className="text-xs text-stone-500">Changing who keeps a doc is logged.</span>
        </div>
      )}
      <ErrorText error={save.error} />
      {byRoles.length > 0 && (
        <div className="text-sm">
          <div className="label">Kept by roles</div>
          <ul className="space-y-0.5 text-xs">{byRoles.map((d) => <li key={d.path}><code>{d.path}</code> · {d.editors.map((e) => roles.find((r) => r.key === e)?.label ?? e).join(', ')}</li>)}</ul>
        </div>
      )}
    </section>
  );
}

/** Docs page: the context docs first, with who keeps them. */
export function ContextDocsList({ projectKey, selectedId, onPick }: { projectKey: string; selectedId?: string; onPick: (id: string) => void }) {
  const project = useProject();
  const docs = useContextDocs(projectKey);
  const label = (k: string) => project.data?.roles.find((r) => r.key === k)?.label ?? k;
  if (!docs.data?.length) return null;
  return (
    <div className="mb-3">
      <div className="flex items-center justify-between px-1 text-xs font-medium text-violet-800"><span>Context: defines the project</span>
        {project.data?.me.access === 'admin' && <Link to={`/p/${projectKey}/settings`} className="font-normal underline">keepers</Link>}</div>
      {docs.data.map((d) => d.artifact && (
        <button key={d.path} onClick={() => onPick(d.artifact!.id)} title={`${d.purpose || d.title}. Kept by ${d.editors.map(label).join(', ') || 'the team'}.`}
          className={`flex w-full items-center gap-1.5 rounded px-2 py-1 text-left text-xs ${selectedId === d.artifact.id ? 'bg-stone-900 text-white' : 'hover:bg-stone-100'}`}>
          {d.can_edit ? <span className="w-3" /> : <Lock size={11} className="shrink-0 opacity-60" />}
          <span className="truncate">{d.title}</span>
          <span className="ml-auto shrink-0 opacity-60">{d.editors.map(label).join(', ')}</span>
        </button>
      ))}
    </div>
  );
}
