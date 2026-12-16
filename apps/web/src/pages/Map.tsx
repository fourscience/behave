// The whole project as a hierarchy. Top-down: from horizons to sparks, each node rolled up from
// the work under it. Bottom-up: every open piece of work with the chain of reasons it exists.
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ChevronDown, ChevronRight, Plus, AlertTriangle } from 'lucide-react';
import { useProjectKey, useProject } from '../lib/hooks.ts';
import { useItems } from './Board.tsx';
import { buildTree, chain, isUnit, LEVEL_ORDER, LEVEL_STYLE, rollup, type Node } from '../lib/hierarchy.ts';
import type { LevelKey, WorkItemRow } from '../lib/types.ts';
import { Avatar, Empty, PageHeader, PHASE_STYLE, Spinner, StageBadge, STAGE_PHASE, Tabs } from '../components/ui.tsx';
import { LevelChip, RollupBar } from '../components/Level.tsx';
import { NewWorkItem } from '../components/NewWorkItem.tsx';
import { MaturityChip } from '../components/Growth.tsx';
import { useQuery } from '@tanstack/react-query';
import { Scissors } from 'lucide-react';
import { api } from '../lib/api.ts';

type View = 'down' | 'up';

export function MapPage() {
  const key = useProjectKey();
  const project = useProject();
  const items = useItems();
  const [view, setView] = useState<View>('down');
  const [hideDone, setHideDone] = useState(true);
  const [showCut, setShowCut] = useState(false);
  const cut = useQuery({ queryKey: ['items', key, 'cut'], queryFn: () => api<WorkItemRow[]>(`/api/projects/${key}/work-items?status=dropped`), enabled: showCut });
  const [depth, setDepth] = useState<LevelKey>('slice');
  const [adding, setAdding] = useState<{ parentId?: string; level: LevelKey } | null>(null);
  const tree = useMemo(() => buildTree(items.data ?? []), [items.data]);
  const canEdit = project.data?.me.access !== 'viewer';
  if (items.isLoading) return <div className="p-6"><Spinner /></div>;

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6">
      <PageHeader title="Map"
        subtitle="Horizon › Arc › Ray › Slice › Spark. Read it top-down to see where a goal stands, bottom-up to see why each piece of work exists."
        actions={canEdit && <button className="btn btn-primary" onClick={() => setAdding({ level: 'horizon' })}><Plus size={14} />New horizon</button>} />
      <div className="mb-3 flex flex-wrap items-center gap-4">
        <div className="w-64"><Tabs<View> value={view} onChange={setView} tabs={[{ id: 'down', label: 'Top-down' }, { id: 'up', label: 'Bottom-up' }]} /></div>
        <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} />Hide done</label>
        <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={showCut} onChange={(e) => setShowCut(e.target.checked)} />Show cut</label>
        {view === 'down' && (
          <label className="flex items-center gap-1.5 text-sm">Show down to
            <select className="input w-auto py-1 text-sm" value={depth} onChange={(e) => setDepth(e.target.value as LevelKey)}>
              {LEVEL_ORDER.map((l) => <option key={l} value={l}>{LEVEL_STYLE[l].label}</option>)}
            </select>
          </label>
        )}
        <span className="ml-auto flex flex-wrap gap-1.5 text-xs text-stone-500">
          {LEVEL_ORDER.map((l) => <span key={l}><LevelChip level={l} /> {(items.data ?? []).filter((w) => w.level === l && w.status !== 'done').length}</span>)}
        </span>
      </div>
      {view === 'down'
        ? <TopDown roots={tree.roots} hideDone={hideDone} depth={depth} projectKey={key} onAdd={canEdit ? setAdding : undefined} />
        : <BottomUp items={items.data ?? []} byId={tree.byId} hideDone={hideDone} projectKey={key} />}
      {showCut && (
        <section className="mt-6">
          <h3 className="mb-1 flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-stone-500"><Scissors size={13} />Cut · {cut.data?.length ?? 0}</h3>
          <div className="card divide-y divide-stone-100">
            {!cut.data?.length && <p className="p-3 text-sm text-stone-500">Nothing has been cut.</p>}
            {cut.data?.map((w) => (
              <div key={w.id} className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-sm">
                <LevelChip level={w.level} short /><MaturityChip maturity={w.maturity} />
                <Link to={`/p/${key}/w/${w.number}`} className="text-stone-500 line-through hover:underline"><span className="mr-1.5 font-mono text-[11px]">{key}-{w.number}</span>{w.title}</Link>
                <span className="ml-auto text-xs text-stone-600">{w.cut_reason ?? 'no reason recorded'}</span>
              </div>
            ))}
          </div>
        </section>
      )}
      {adding && <NewWorkItem onClose={() => setAdding(null)} parentId={adding.parentId} level={adding.level} />}
    </div>
  );
}

function TopDown({ roots, hideDone, depth, projectKey, onAdd }: { roots: Node[]; hideDone: boolean; depth: LevelKey; projectKey: string; onAdd?: (a: { parentId?: string; level: LevelKey }) => void }) {
  const maxDepth = LEVEL_ORDER.indexOf(depth);
  const visible = (n: Node) => !(hideDone && n.status === 'done') && LEVEL_ORDER.indexOf(n.level) <= maxDepth;
  const shown = roots.filter(visible);
  if (!shown.length) return <Empty>Nothing here yet. Start with a horizon: the outcome everything else serves.</Empty>;
  const loose = shown.filter((r) => r.level !== 'horizon');
  return (
    <div className="card divide-y divide-stone-100">
      {shown.filter((r) => r.level === 'horizon').map((n) => <Row key={n.id} n={n} indent={0} visible={visible} projectKey={projectKey} onAdd={onAdd} />)}
      {loose.length > 0 && (
        <div>
          <div className="flex items-center gap-1.5 bg-stone-50 px-3 py-1.5 text-xs text-amber-800"><AlertTriangle size={12} />Not under any horizon ({loose.length}): what outcome do these serve?</div>
          {loose.map((n) => <Row key={n.id} n={n} indent={0} visible={visible} projectKey={projectKey} onAdd={onAdd} />)}
        </div>
      )}
    </div>
  );
}

function Row({ n, indent, visible, projectKey, onAdd }: { n: Node; indent: number; visible: (n: Node) => boolean; projectKey: string; onAdd?: (a: { parentId?: string; level: LevelKey }) => void }) {
  const [open, setOpen] = useState(indent < 2);
  const kids = n.kids.filter(visible);
  const r = rollup(n, STAGE_PHASE);
  const next = LEVEL_ORDER[Math.min(LEVEL_ORDER.indexOf(n.level) + 1, 4)];
  return (
    <>
      <div className="group flex items-center gap-1.5 py-1.5 pl-[calc(8px+var(--i)*12px)] pr-2 text-sm hover:bg-stone-50 sm:gap-2 sm:pl-[calc(12px+var(--i)*22px)] sm:pr-3" style={{ ['--i' as string]: indent }}>
        <button className="w-4 text-stone-400" onClick={() => setOpen(!open)} aria-label={open ? 'Collapse' : 'Expand'} disabled={!kids.length}>
          {kids.length ? (open ? <ChevronDown size={14} /> : <ChevronRight size={14} />) : null}
        </button>
        <span className="sm:hidden"><LevelChip level={n.level} short /></span>
        <span className="hidden sm:inline-flex"><LevelChip level={n.level} short={indent > 0} /></span>
        <MaturityChip maturity={n.maturity} />
        <Link to={`/p/${projectKey}/w/${n.number}`} className={`line-clamp-2 min-w-0 flex-1 hover:underline sm:line-clamp-none sm:truncate ${n.status === 'done' ? 'text-stone-400 line-through' : ''} ${n.level === 'horizon' ? 'font-semibold' : ''}`}>
          <span className="mr-1.5 hidden font-mono text-[11px] text-stone-400 sm:inline">{projectKey}-{n.number}</span>{n.title}
        </Link>
        {n.status === 'done' ? <span className="chip bg-emerald-100 text-emerald-800">done</span> : <StageBadge stage={n.stage} />}
        <span className="hidden w-36 text-right sm:inline">{n.kids.length > 0 && <RollupBar {...r} />}</span>
        <span className="hidden w-5 sm:inline">{n.assignee_name && <Avatar name={n.assignee_name} size={18} />}</span>
        {onAdd && n.level !== 'spark' && (
          <button className="btn btn-ghost p-1 text-xs md:invisible md:group-hover:visible" title={`Add a ${LEVEL_STYLE[next].label.toLowerCase()}`} onClick={() => onAdd({ parentId: n.id, level: next })}><Plus size={13} /></button>
        )}
      </div>
      {open && kids.map((k) => <Row key={k.id} n={k} indent={indent + 1} visible={visible} projectKey={projectKey} onAdd={onAdd} />)}
    </>
  );
}

function BottomUp({ items, byId, hideDone, projectKey }: { items: WorkItemRow[]; byId: Map<string, WorkItemRow>; hideDone: boolean; projectKey: string }) {
  const leaves = items.filter((w) => isUnit(w, items, byId) && !(hideDone && w.status === 'done'));
  const orphans = leaves.filter((w) => !chain(w, byId).some((a) => a.level === 'horizon')).length;
  const phases = ['sunrise', 'morning', 'noon', 'sunset', 'midnight'];
  if (!leaves.length) return <Empty>No open work.</Empty>;
  return (
    <div className="space-y-4">
      <p className="text-sm text-stone-600">
        {leaves.length} piece(s) of work.{' '}
        {orphans > 0 ? <span className="text-amber-800">{orphans} cannot say which horizon they serve.</span> : 'Every one traces back to a horizon.'}
      </p>
      {phases.map((ph) => {
        const group = leaves.filter((w) => (w.status === 'done' ? 'midnight' : STAGE_PHASE[w.stage]) === ph);
        if (!group.length) return null;
        const st = PHASE_STYLE[ph];
        return (
          <section key={ph}>
            <h3 className={`mb-1 flex items-center gap-1 text-xs font-semibold uppercase tracking-wider ${st.text}`}><st.icon size={13} />{ph} · {group.length}</h3>
            <div className="card divide-y divide-stone-100">
              {group.map((w) => {
                const why = chain(w, byId);
                return (
                  <div key={w.id} className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-sm">
                    <LevelChip level={w.level} short />
                    <Link to={`/p/${projectKey}/w/${w.number}`} className="min-w-0 truncate hover:underline"><span className="mr-1.5 font-mono text-[11px] text-stone-400">{projectKey}-{w.number}</span>{w.title}</Link>
                    <StageBadge stage={w.status === 'done' ? 'done' : w.stage} />
                    <span className="ml-auto flex min-w-0 flex-wrap items-center gap-1 text-xs text-stone-500">
                      {why.length ? [...why].reverse().map((a) => (
                        <Link key={a.id} to={`/p/${projectKey}/w/${a.number}`} className="flex items-center gap-1 rounded px-1 hover:bg-stone-100" title={a.summary}>
                          <span className="text-stone-300">‹</span><LevelChip level={a.level} short /><span className="max-w-48 truncate">{a.title}</span>
                        </Link>
                      )) : <span className="text-amber-700">no why yet</span>}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
