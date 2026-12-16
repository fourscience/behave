import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useMutation } from '@tanstack/react-query';
import { api } from '../lib/api.ts';
import { useFlows } from '../lib/flows.ts';
import { useProjectKey } from '../lib/hooks.ts';
import { ErrorText, Modal } from './ui.tsx';
import { useItems } from '../pages/Board.tsx';
import { canFlow, childLevel, DEFAULT_FLOW, LEVEL_ORDER, LEVEL_STYLE } from '../lib/hierarchy.ts';
import { useMeta } from '../lib/hooks.ts';
import type { LevelKey, Maturity } from '../lib/types.ts';
import { MATURITY_STYLE } from './Growth.tsx';

/** Process cost follows risk: help people pick the lightest safe flow. */
const QUESTIONS = [
  { q: 'Is something broken?', flow: 'flow-bug' },
  { q: 'Does it touch data, auth, money, a public API or a one-way door?', flow: 'flow-risky-release' },
  { q: 'Is it a refactor, framework swap or schema change?', flow: 'flow-migrate' },
  { q: 'Is it a new capability, a UX change or cross-module?', flow: 'flow-feature' },
  { q: 'Does an unknown block the work?', flow: 'flow-spike' },
];

export function NewWorkItem({ onClose, parentId: initialParent, defaultFlow, level: initialLevel }: { onClose: () => void; parentId?: string; defaultFlow?: string; level?: LevelKey }) {
  const key = useProjectKey();
  const nav = useNavigate();
  const meta = useMeta();
  const { flows } = useFlows();
  const items = useItems();
  const initialParentLevel = items.data?.find((w) => w.id === initialParent)?.level;
  const [parentId, setParentId] = useState(initialParent ?? '');
  const [level, setLevel] = useState<LevelKey>(initialLevel ?? (initialParentLevel ? childLevel(initialParentLevel) : 'ray'));
  const [f, setF] = useState({ title: '', summary: '', flow_key: defaultFlow ?? DEFAULT_FLOW[level] });
  // Big bets usually start as ideas; everything below starts committed.
  const [maturity, setMaturity] = useState<Maturity>(level === 'horizon' || level === 'arc' ? 'idea' : 'committed');
  const pickLevel = (l: LevelKey) => { setLevel(l); setF((x) => ({ ...x, flow_key: DEFAULT_FLOW[l] })); setMaturity(l === 'horizon' || l === 'arc' ? 'idea' : 'committed'); };
  // Horizons and arcs have their own flows (or roll up); rays and slices pick from the delivery flows.
  const container = level === 'horizon' || level === 'arc';
  const choices = container
    ? [...flows.filter((fl) => fl.key === DEFAULT_FLOW[level]), { key: 'none', name: 'No flow: roll up', when: 'Moves with the work under it, as far along as the least advanced piece.', steps: [] as typeof flows[number]['steps'], tier: 'lite' }]
    : flows.filter((fl) => fl.key !== 'flow-horizon' && fl.key !== 'flow-arc');
  const parents = (items.data ?? []).filter((w) => w.status !== 'done' && LEVEL_ORDER.indexOf(w.level) < LEVEL_ORDER.indexOf(level) && w.level !== 'spark');
  const create = useMutation({
    mutationFn: () => api(`/api/projects/${key}/work-items`, { body: { ...f, flow_key: canFlow(level) ? f.flow_key : 'none', level, parent_id: parentId || undefined, maturity: level === 'spark' ? undefined : maturity } }),
    onSuccess: (w) => { onClose(); nav(`/p/${key}/w/${w.number}`); },
  });
  return (
    <Modal title={`New ${LEVEL_STYLE[level].label.toLowerCase()}`} onClose={onClose} wide>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
        <div>
          <label className="label">Level</label>
          <div className="grid grid-cols-5 gap-1.5">
            {LEVEL_ORDER.map((l) => {
              const L = LEVEL_STYLE[l];
              const blurb = meta.data?.levels?.find((x) => x.key === l)?.blurb;
              return (
                <button type="button" key={l} title={blurb} onClick={() => { pickLevel(l); if (parentId && LEVEL_ORDER.indexOf(items.data?.find((w) => w.id === parentId)?.level ?? 'horizon') >= LEVEL_ORDER.indexOf(l)) setParentId(''); }}
                  className={`flex flex-col items-center gap-0.5 rounded-md border p-2 text-xs ${level === l ? 'border-stone-900 ring-1 ring-stone-900' : 'border-stone-200 hover:border-stone-400'}`}>
                  <L.icon size={16} />{L.label}
                </button>
              );
            })}
          </div>
          <p className="mt-1 text-xs text-stone-500">{meta.data?.levels?.find((x) => x.key === level)?.blurb}</p>
        </div>
        {level !== 'horizon' && (
          <div>
            <label className="label" htmlFor="wp">Part of</label>
            <select id="wp" className="input" value={parentId} onChange={(e) => setParentId(e.target.value)}>
              <option value="">Nothing yet (top level)</option>
              {parents.map((w) => <option key={w.id} value={w.id}>{LEVEL_STYLE[w.level].label} · {key}-{w.number} {w.title}</option>)}
            </select>
          </div>
        )}
        <div><label className="label" htmlFor="wt">Title</label><input id="wt" className="input" autoFocus required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="An idea, a bug, a change…" /></div>
        <div><label className="label" htmlFor="ws">Summary</label><textarea id="ws" className="input" rows={3} value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} placeholder="What problem, for whom? What happened?" /></div>
        {level !== 'spark' && <div>
          <label className="label">Starts as</label>
          <div className="flex flex-wrap gap-2">
            {(['idea', 'committed'] as const).map((m) => (
              <label key={m} className={`cursor-pointer rounded-md border px-2.5 py-1.5 text-sm ${maturity === m ? 'border-stone-900 ring-1 ring-stone-900' : 'border-stone-200 hover:border-stone-400'}`}>
                <input type="radio" className="sr-only" name="maturity" checked={maturity === m} onChange={() => setMaturity(m)} />
                <span className="font-medium">{MATURITY_STYLE[m].label}</span> <span className="text-xs text-stone-500">{m === 'idea' ? 'ambitious, not bet on: prove it, commit it at its bet, or cut it' : 'bet on already: run the whole flow'}</span>
              </label>
            ))}
          </div>
        </div>}
        {canFlow(level) && <div>
          <label className="label">Flow (process cost follows risk)</label>
          {!container && <div className="mb-2 rounded-md bg-stone-50 p-2 text-xs text-stone-600">
            {QUESTIONS.map((q) => (
              <button type="button" key={q.flow} className="mr-1 mb-1 rounded-full border border-stone-200 bg-white px-2 py-0.5 hover:border-stone-400" onClick={() => setF({ ...f, flow_key: q.flow })}>{q.q}</button>
            ))}
            <span className="ml-1">Otherwise: Lite.</span>
          </div>}
          <div className="grid gap-2 sm:grid-cols-2">
            {choices.map((fl) => (
              <label key={fl.key} className={`cursor-pointer rounded-md border p-2.5 text-sm ${f.flow_key === fl.key ? 'border-stone-900 ring-1 ring-stone-900' : 'border-stone-200 hover:border-stone-400'}`}>
                <input type="radio" className="sr-only" name="flow" checked={f.flow_key === fl.key} onChange={() => setF({ ...f, flow_key: fl.key })} />
                <div className="flex items-center justify-between font-medium">{fl.name}<span className="text-[11px] font-normal text-stone-500">{fl.steps.filter((s) => s.kind === 'gate').length} gates · {fl.steps.length} steps</span></div>
                <div className="text-xs text-stone-500">{fl.when}</div>
              </label>
            ))}
          </div>
        </div>}
        <ErrorText error={create.error} />
        <div className="flex justify-end gap-2"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={create.isPending}>Create</button></div>
      </form>
    </Modal>
  );
}
