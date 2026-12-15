import { LEVEL_STYLE } from '../lib/hierarchy.ts';
import type { LevelKey } from '../lib/types.ts';

export function LevelChip({ level, short }: { level: LevelKey; short?: boolean }) {
  const s = LEVEL_STYLE[level] ?? LEVEL_STYLE.ray;
  return <span className={`chip ${s.chip}`} title={s.label}><s.icon size={11} />{!short && s.label}</span>;
}

/** Done / total leaves, with the open ones split by phase. */
export function RollupBar({ leaves, done, phases, width = 'w-28' }: { leaves: number; done: number; phases: Record<string, number>; width?: string }) {
  if (!leaves) return null;
  const color: Record<string, string> = { sunrise: 'bg-amber-400', morning: 'bg-emerald-400', noon: 'bg-sky-400', sunset: 'bg-rose-400', midnight: 'bg-indigo-400' };
  const order = ['sunrise', 'morning', 'noon', 'sunset', 'midnight'];
  return (
    <span className="inline-flex items-center gap-1.5" title={`${done} of ${leaves} done · open: ${order.filter((p) => phases[p]).map((p) => `${phases[p]} ${p}`).join(', ') || 'none'}`}>
      <span className={`flex h-1.5 ${width} overflow-hidden rounded-full bg-stone-200`}>
        <span className="bg-stone-700" style={{ width: `${(done / leaves) * 100}%` }} />
        {order.map((p) => phases[p] ? <span key={p} className={color[p]} style={{ width: `${(phases[p] / leaves) * 100}%` }} /> : null)}
      </span>
      <span className="text-[11px] tabular-nums text-stone-500">{done}/{leaves}</span>
    </span>
  );
}
