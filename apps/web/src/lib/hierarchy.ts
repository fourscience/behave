// Hierarchy helpers: horizon > arc > day > slice > spark.
// Top-down: a tree from the horizons. Bottom-up: every leaf with its why chain.
import { Telescope, Rainbow, CalendarDays, Slice, Sparkle } from 'lucide-react';
import type { LevelKey, WorkItemRow } from './types.ts';

export const LEVEL_ORDER: LevelKey[] = ['horizon', 'arc', 'day', 'slice', 'spark'];
export const LEVEL_STYLE: Record<LevelKey, { icon: typeof Telescope; label: string; chip: string }> = {
  horizon: { icon: Telescope, label: 'Horizon', chip: 'bg-violet-100 text-violet-800' },
  arc: { icon: Rainbow, label: 'Arc', chip: 'bg-fuchsia-100 text-fuchsia-800' },
  day: { icon: CalendarDays, label: 'Day', chip: 'bg-amber-100 text-amber-800' },
  slice: { icon: Slice, label: 'Slice', chip: 'bg-sky-100 text-sky-800' },
  spark: { icon: Sparkle, label: 'Spark', chip: 'bg-stone-100 text-stone-700' },
};
/** Days and slices are the units of delivery that roll-up progress counts. */
export const hasFlow = (l: LevelKey) => l === 'day' || l === 'slice';
/** Every level but a spark can run its own sunrise-to-midnight flow. */
export const canFlow = (l: LevelKey) => l !== 'spark';
export const DEFAULT_FLOW: Record<LevelKey, string> = { horizon: 'flow-horizon', arc: 'flow-arc', day: 'flow-feature', slice: 'flow-lite', spark: 'none' };
export const PLAN_DOC: Partial<Record<LevelKey, string>> = { horizon: 'arcs.md', arc: 'days.md', day: 'slices.md' };
export const childLevel = (l: LevelKey): LevelKey => LEVEL_ORDER[Math.min(LEVEL_ORDER.indexOf(l) + 1, 4)];

export type Node = WorkItemRow & { kids: Node[] };

export function buildTree(items: WorkItemRow[]) {
  const byId = new Map<string, Node>(items.map((w) => [w.id, { ...w, kids: [] }]));
  const roots: Node[] = [];
  for (const n of byId.values()) {
    const p = n.parent_id ? byId.get(n.parent_id) : undefined;
    if (p) p.kids.push(n);
    else roots.push(n);
  }
  const sort = (a: Node, b: Node) => LEVEL_ORDER.indexOf(a.level) - LEVEL_ORDER.indexOf(b.level) || a.position - b.position || a.number - b.number;
  for (const n of byId.values()) n.kids.sort(sort);
  roots.sort(sort);
  return { roots, byId };
}

/** The units of work for bottom-up views: days and slices with no day/slice under them, and sparks not inside one. */
export function isUnit(w: WorkItemRow, items: WorkItemRow[], byId: Map<string, WorkItemRow>) {
  if (w.level === 'spark') { const p = w.parent_id ? byId.get(w.parent_id) : undefined; return !p || !hasFlow(p.level); }
  return hasFlow(w.level) && !items.some((x) => x.parent_id === w.id && x.level !== 'spark' && x.status !== 'dropped');
}

/** Bottom-up numbers: the leaves under a node (the actual work), how many are done, and where the open ones are. */
export function rollup(n: Node, stagePhase: Record<string, string>) {
  const out = { leaves: 0, done: 0, phases: {} as Record<string, number> };
  const walk = (x: Node) => {
    // Days and slices are the units of work; their sparks are a checklist inside them.
    const unit = hasFlow(x.level) && !x.kids.some((k) => k.level !== 'spark');
    if (unit || !x.kids.length) {
      out.leaves++;
      if (x.status === 'done') out.done++;
      else {
        const ph = stagePhase[x.stage] ?? 'sunrise';
        out.phases[ph] = (out.phases[ph] ?? 0) + 1;
      }
      return;
    }
    x.kids.forEach(walk);
  };
  walk(n);
  return out;
}

export function chain(w: WorkItemRow, byId: Map<string, WorkItemRow>) {
  const out: WorkItemRow[] = [];
  let p = w.parent_id ? byId.get(w.parent_id) : undefined;
  while (p && out.length < 10) {
    out.unshift(p);
    p = p.parent_id ? byId.get(p.parent_id) : undefined;
  }
  return out;
}
