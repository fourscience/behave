// Children of a work item: the subtree with rollups, quick-add, and sparks as checkboxes.
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useMutation } from '@tanstack/react-query';
import { Plus, CheckSquare, Square } from 'lucide-react';
import { api } from '../lib/api.ts';
import { queryClient } from '../lib/query.ts';
import { useProjectKey } from '../lib/hooks.ts';
import { useItems } from '../pages/Board.tsx';
import { buildTree, childLevel, LEVEL_STYLE, rollup, type Node } from '../lib/hierarchy.ts';
import type { WorkItem } from '../lib/types.ts';
import { ErrorText, StageBadge, STAGE_PHASE } from './ui.tsx';
import { LevelChip, RollupBar } from './Level.tsx';
import { NewWorkItem } from './NewWorkItem.tsx';

const refresh = () => { void queryClient.invalidateQueries({ queryKey: ['items'] }); void queryClient.invalidateQueries({ queryKey: ['item'] }); };

export function useSubtree(id: string) {
  const items = useItems();
  return useMemo(() => buildTree(items.data ?? []).byId.get(id) as Node | undefined, [items.data, id]);
}

export function SparkToggle({ id, done, disabled }: { id: string; done: boolean; disabled?: boolean }) {
  const tick = useMutation({ mutationFn: () => api(`/api/work-items/${id}`, { method: 'PATCH', body: { status: done ? 'active' : 'done' } }), onSuccess: refresh });
  const Icon = done ? CheckSquare : Square;
  return <button type="button" disabled={disabled || tick.isPending} onClick={() => tick.mutate()} aria-label={done ? 'Mark not done' : 'Mark done'} className="text-stone-500 hover:text-stone-900"><Icon size={15} className={done ? 'text-emerald-600' : ''} /></button>;
}

/** Compact list for the sidebar: direct children, sparks as a checklist, quick-add. */
export function ChildrenList({ w, canEdit }: { w: WorkItem; canEdit: boolean }) {
  const key = useProjectKey();
  const node = useSubtree(w.id);
  const [adding, setAdding] = useState(false);
  const [spark, setSpark] = useState('');
  const addSpark = useMutation({
    mutationFn: () => api(`/api/projects/${key}/work-items`, { body: { title: spark, level: 'spark', parent_id: w.id } }),
    onSuccess: () => { setSpark(''); refresh(); },
  });
  if (w.level === 'spark') return null;
  const kids = w.children;
  const sparks = kids.filter((c) => c.level === 'spark');
  const others = kids.filter((c) => c.level !== 'spark');
  const next = childLevel(w.level);
  return (
    <div className="mt-4 border-t border-stone-200 pt-3">
      <div className="label flex items-center gap-1">Children{node && node.kids.length > 0 && <span className="ml-auto normal-case"><RollupBar {...rollup(node, STAGE_PHASE)} width="w-16" /></span>}</div>
      {others.map((c) => (
        <Link key={c.id} to={`/p/${key}/w/${c.number}`} className="flex items-center gap-1.5 rounded px-1.5 py-1 text-[13px] hover:bg-stone-100">
          <LevelChip level={c.level} short />
          <span className={`min-w-0 flex-1 truncate ${c.status === 'done' ? 'text-stone-400 line-through' : ''}`}>{key}-{c.number} {c.title}</span>
          {c.children > 0 && <span className="text-[10px] tabular-nums text-stone-400">{c.children_done}/{c.children}</span>}
        </Link>
      ))}
      {(w.level === 'day' || w.level === 'slice' || sparks.length > 0) && (
        <div className="mt-1 space-y-0.5">
          {sparks.map((c) => (
            <div key={c.id} className="flex items-center gap-1.5 px-1.5 py-0.5 text-[13px]">
              <SparkToggle id={c.id} done={c.status === 'done'} disabled={!canEdit} />
              <Link to={`/p/${key}/w/${c.number}`} className={`min-w-0 flex-1 truncate hover:underline ${c.status === 'done' ? 'text-stone-400 line-through' : ''}`}>{c.title}</Link>
            </div>
          ))}
          {canEdit && (
            <form className="flex items-center gap-1 px-1" onSubmit={(e) => { e.preventDefault(); if (spark.trim()) addSpark.mutate(); }}>
              <input className="input py-0.5 text-xs" placeholder="Add a spark (to-do)…" value={spark} onChange={(e) => setSpark(e.target.value)} />
            </form>
          )}
          <ErrorText error={addSpark.error} />
        </div>
      )}
      {canEdit && next !== 'spark' && (
        <button className="btn btn-ghost mt-1 w-full justify-start text-xs" onClick={() => setAdding(true)}><Plus size={12} />Add {LEVEL_STYLE[next].label.toLowerCase()}</button>
      )}
      {adding && <NewWorkItem onClose={() => setAdding(false)} parentId={w.id} level={next} />}
    </div>
  );
}

/** For horizons, arcs and sparks (no flow): the subtree top-down, rolled up. */
export function Overview({ w, canEdit }: { w: WorkItem; canEdit: boolean }) {
  const key = useProjectKey();
  const node = useSubtree(w.id);
  const [adding, setAdding] = useState(false);
  if (w.level === 'spark') {
    return (
      <div className="mx-auto max-w-2xl space-y-3 p-6">
        <div className="flex items-center gap-2 text-lg"><SparkToggle id={w.id} done={w.status === 'done'} disabled={!canEdit} />{w.title}</div>
        <p className="text-sm text-stone-600">{w.summary || 'A spark is a small to-do. Tick it when it is done; its parent counts it.'}</p>
      </div>
    );
  }
  const r = node ? rollup(node, STAGE_PHASE) : undefined;
  const rows: { n: Node; depth: number }[] = [];
  const walk = (n: Node, d: number) => { for (const k of n.kids) { rows.push({ n: k, depth: d }); if (d < 2) walk(k, d + 1); } };
  if (node) walk(node, 0);
  return (
    <div className="mx-auto max-w-4xl space-y-4 p-6">
      <div className="card p-4">
        <div className="flex flex-wrap items-center gap-3">
          <LevelChip level={w.level} />
          <span className="text-sm text-stone-600">{w.level === 'horizon' ? 'Everything below serves this outcome.' : 'A body of work toward its horizon.'} Its stage is the least advanced open piece below it.</span>
          {r && r.leaves > 0 && <span className="ml-auto"><RollupBar {...r} width="w-48" /></span>}
        </div>
        {w.summary && <p className="mt-2 text-sm">{w.summary}</p>}
      </div>
      <div className="card divide-y divide-stone-100">
        {rows.length === 0 && <p className="p-4 text-sm text-stone-500">Nothing under it yet.</p>}
        {rows.map(({ n, depth }) => (
          <div key={n.id} className="flex items-center gap-2 px-3 py-1.5 text-sm" style={{ paddingLeft: 12 + depth * 20 }}>
            {n.level === 'spark' ? <SparkToggle id={n.id} done={n.status === 'done'} disabled={!canEdit} /> : <LevelChip level={n.level} short />}
            <Link to={`/p/${key}/w/${n.number}`} className={`min-w-0 flex-1 truncate hover:underline ${n.status === 'done' ? 'text-stone-400 line-through' : ''}`}><span className="mr-1.5 font-mono text-[11px] text-stone-400">{key}-{n.number}</span>{n.title}</Link>
            {n.level !== 'spark' && (n.status === 'done' ? <span className="chip bg-emerald-100 text-emerald-800">done</span> : <StageBadge stage={n.stage} />)}
            <span className="w-32 text-right">{n.kids.length > 0 && <RollupBar {...rollup(n, STAGE_PHASE)} width="w-16" />}</span>
          </div>
        ))}
      </div>
      {canEdit && <button className="btn" onClick={() => setAdding(true)}><Plus size={14} />Add {LEVEL_STYLE[childLevel(w.level)].label.toLowerCase()}</button>}
      {adding && <NewWorkItem onClose={() => setAdding(false)} parentId={w.id} level={childLevel(w.level)} />}
    </div>
  );
}
