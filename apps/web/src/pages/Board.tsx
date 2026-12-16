import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Plus, GitPullRequest, Bot, Layers, AlertTriangle, RotateCcw } from 'lucide-react';
import { api } from '../lib/api.ts';
import { queryClient } from '../lib/query.ts';
import { useMeta, useProject, useProjectKey } from '../lib/hooks.ts';
import { useFlows } from '../lib/flows.ts';
import { Avatar, PHASE_STYLE, ErrorText } from '../components/ui.tsx';
import { IterateModal } from '../components/Iterate.tsx';
import { MaturityChip } from '../components/Growth.tsx';
import { useReleases } from './Releases.tsx';
import { LevelChip } from '../components/Level.tsx';
import { buildTree, chain, LEVEL_ORDER, LEVEL_STYLE } from '../lib/hierarchy.ts';
import { NewWorkItem } from '../components/NewWorkItem.tsx';
import type { LevelKey, WorkItemRow } from '../lib/types.ts';

export function useItems() {
  const key = useProjectKey();
  return useQuery({ queryKey: ['items', key], queryFn: () => api<WorkItemRow[]>(`/api/projects/${key}/work-items`) });
}

export function BoardPage() {
  const key = useProjectKey();
  const project = useProject();
  const meta = useMeta();
  const items = useItems();
  const { byKey } = useFlows();
  const [creating, setCreating] = useState(false);
  const [levels, setLevels] = useState<LevelKey[]>(['ray', 'slice']);
  const [within, setWithin] = useState('');
  const [flow, setFlow] = useState('');
  const [release, setRelease] = useState('');
  const releases = useReleases();
  const [error, setError] = useState<unknown>(null);
  const [over, setOver] = useState<string | null>(null);
  const [iterating, setIterating] = useState<WorkItemRow | null>(null);
  const move = useMutation({
    mutationFn: ({ id, stage }: { id: string; stage: string }) => api(`/api/work-items/${id}/move`, { body: { stage } }),
    onSuccess: () => { setError(null); queryClient.invalidateQueries({ queryKey: ['items'] }); },
    onError: (e) => setError(e),
  });
  const tree = useMemo(() => buildTree(items.data ?? []), [items.data]);
  const visible = useMemo(() => (items.data ?? []).filter((w) =>
    levels.includes(w.level) && (!flow || w.flow_key === flow) && (!release || [w.fixed_in_version, w.shipped_in_version, w.found_in_version].includes(release)) && (!within || chain(w, tree.byId).some((a) => a.id === within))), [items.data, levels, flow, within, tree, release]);
  const containers = (items.data ?? []).filter((w) => (w.level === 'horizon' || w.level === 'arc') && w.status !== 'done');
  const canEdit = project.data?.me.access !== 'viewer';

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-stone-200 bg-white px-3 py-2 sm:gap-3 sm:px-5 sm:py-3">
        <h1 className="text-lg font-semibold">Board</h1>
        <select className="input w-auto" value={flow} onChange={(e) => setFlow(e.target.value)} aria-label="Filter by flow">
          <option value="">All flows</option>
          {Object.values(byKey).map((f) => <option key={f.key} value={f.key}>{f.name}</option>)}
        </select>
        <select className="input w-auto" value={within} onChange={(e) => setWithin(e.target.value)} aria-label="Only work under">
          <option value="">Everything</option>
          {containers.map((c) => <option key={c.id} value={c.id}>{LEVEL_STYLE[c.level].label}: {c.title}</option>)}
        </select>
        {!!releases.data?.length && <select className="input w-auto" value={release} onChange={(e) => setRelease(e.target.value)} aria-label="Only work in a release">
          <option value="">Any release</option>
          {releases.data.map((r) => <option key={r.id} value={r.version}>{key}@{r.version}</option>)}
        </select>}
        <span className="flex flex-wrap gap-1" role="group" aria-label="Levels shown">
          {LEVEL_ORDER.map((l) => (
            <button key={l} type="button" onClick={() => setLevels(levels.includes(l) ? levels.filter((x) => x !== l) : [...levels, l])}
              className={`rounded-full border px-1.5 py-0.5 ${levels.includes(l) ? 'border-stone-900' : 'border-transparent opacity-40'}`} aria-pressed={levels.includes(l)}>
              <LevelChip level={l} />
            </button>
          ))}
        </span>
        <span className="hidden text-xs text-stone-500 md:inline">Drag a card to move it. Gates must be approved before it can pass.</span>
        {canEdit && <button className="btn btn-primary ml-auto" onClick={() => setCreating(true)}><Plus size={15} />New</button>}
      </div>
      {error ? <div className="px-5 pt-3"><ErrorText error={error} /></div> : null}
      <div data-x-scroll className="flex min-h-0 flex-1 snap-x gap-4 overflow-x-auto p-3 sm:p-5">
        {meta.data?.phases.map((ph) => {
          const st = PHASE_STYLE[ph.key];
          return (
            <section key={ph.key} className="flex shrink-0 flex-col">
              <header className={`mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider ${st.text}`} title={ph.blurb}>
                <st.icon size={14} />{ph.label}<span className="font-normal normal-case tracking-normal text-stone-400">{ph.blurb}</span>
              </header>
              <div className="flex min-h-0 flex-1 gap-3">
                {ph.stages.map((stage) => {
                  const col = visible.filter((w) => w.stage === stage && (stage === 'done' ? true : w.status !== 'done' || stage === w.stage));
                  return (
                    <div key={stage}
                      onDragOver={(e) => { e.preventDefault(); setOver(stage); }}
                      onDragLeave={() => setOver(null)}
                      onDrop={(e) => {
                        e.preventDefault(); setOver(null);
                        const id = e.dataTransfer.getData('text/plain');
                        const item = visible.find((x) => x.id === id);
                        if (!item) return;
                        // Back into build from verify (or later) is an iteration: ask why.
                        if (stage === 'build' && ['verify', 'release', 'learn'].includes(item.stage)) setIterating(item);
                        else move.mutate({ id, stage });
                      }}
                      className={`flex w-64 flex-col rounded-lg border-t-4 ${st.border} ${over === stage ? 'bg-stone-300/70' : 'bg-stone-100/70'} p-2`}>
                      <div className="mb-2 flex items-center justify-between px-1 text-xs font-semibold capitalize text-stone-600">{stage}<span className="text-stone-400">{col.length}</span></div>
                      <div className="flex min-h-12 flex-col gap-2 overflow-y-auto">
                        {col.map((w) => <Card key={w.id} w={w} projectKey={key} flowName={byKey[w.flow_key]?.name ?? ''} draggable={canEdit && w.flow_key !== 'none'} why={chain(w, tree.byId).filter((a) => a.level === 'horizon' || a.level === 'arc').at(-1)} />)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
      {creating && <NewWorkItem onClose={() => setCreating(false)} />}
      {iterating && <IterateModal workItemId={iterating.id} title={`${key}-${iterating.number}`} onClose={() => setIterating(null)} />}
    </div>
  );
}

function Card({ w, projectKey, flowName, draggable, why }: { w: WorkItemRow; projectKey: string; flowName: string; draggable: boolean; why?: WorkItemRow }) {
  const pending = (w.gates ?? []).filter((g) => g.status !== 'approved');
  return (
    <Link to={`/p/${projectKey}/w/${w.number}`} draggable={draggable}
      onDragStart={(e) => e.dataTransfer.setData('text/plain', w.id)}
      className="card block p-2.5 shadow-xs hover:border-stone-400">
      <div className="flex items-start gap-2">
        <span className="font-mono text-[11px] text-stone-400">{projectKey}-{w.number}</span>
        {w.tier === 'risky' && <span title="Tier risky"><AlertTriangle size={12} className="text-rose-500" /></span>}
        {w.running > 0 && <span title="An agent is working"><Bot size={13} className="animate-pulse text-sky-600" /></span>}
        {w.assignee_name && <span className="ml-auto"><Avatar name={w.assignee_name} size={18} /></span>}
      </div>
      <div className="mt-0.5 text-sm font-medium leading-snug">{w.title}</div>
      {why && <div className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-stone-500"><LevelChip level={why.level} short /><span className="truncate">{why.title}</span></div>}
      <div className="mt-2 flex flex-wrap items-center gap-1">
        <LevelChip level={w.level} short />
        <MaturityChip maturity={w.maturity} />
        {flowName && <span className="chip bg-stone-100 text-stone-600">{flowName}</span>}
        {w.parent_number && w.level !== 'ray' && <span className="chip bg-stone-100 text-stone-500">in {w.parent_number}</span>}
        {w.children > 0 && <span className="chip bg-stone-100 text-stone-600"><Layers size={10} />{w.children_done}/{w.children}</span>}
        {w.iteration > 1 && <span className="chip bg-sky-100 text-sky-800" title={`Iteration ${w.iteration}: sent back from verify ${w.iteration - 1} time(s)`}><RotateCcw size={10} />{w.iteration}</span>}
        {(w.links ?? []).filter((l) => l.kind.endsWith('_pr')).map((l) => <span key={l.external_id} className="chip bg-emerald-50 text-emerald-700"><GitPullRequest size={10} />{l.external_id}</span>)}
      </div>
      {(w.gates ?? []).length > 0 && (
        <div className="mt-2 flex gap-1" aria-label="Gates">
          {(w.gates ?? []).map((g) => (
            <span key={g.step_id} title={`${g.gate_key}: ${g.status}`}
              className={`rounded px-1 text-[10px] font-semibold ${g.status === 'approved' ? 'bg-emerald-100 text-emerald-700' : g.status === 'rejected' ? 'bg-rose-100 text-rose-700' : w.active_step === g.step_id ? 'bg-amber-100 text-amber-800' : 'bg-stone-100 text-stone-400'}`}>
              {g.gate_key}
            </span>
          ))}
          {pending.length === 0 && <span className="text-[10px] text-emerald-700">all gates passed</span>}
        </div>
      )}
    </Link>
  );
}
