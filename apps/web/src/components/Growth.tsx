// Ideas grow: idea -> proof -> committed, or cut with a reason that stays on record.
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { FlaskConical, Lightbulb, Scissors, Sprout, Undo2 } from 'lucide-react';
import { api } from '../lib/api.ts';
import { queryClient } from '../lib/query.ts';
import type { Maturity, WorkItem } from '../lib/types.ts';
import { ErrorText, Modal } from './ui.tsx';

export const MATURITY_STYLE: Record<Maturity, { label: string; chip: string; icon: typeof Lightbulb; blurb: string }> = {
  idea: { label: 'Idea', chip: 'bg-yellow-100 text-yellow-900', icon: Lightbulb, blurb: 'An ambitious idea, not bet on yet. It stays in sunrise.' },
  proof: { label: 'Proof', chip: 'bg-cyan-100 text-cyan-900', icon: FlaskConical, blurb: 'Proofs of concept are answering whether it can work.' },
  committed: { label: 'Committed', chip: 'bg-stone-100 text-stone-600', icon: Sprout, blurb: 'Bet on: it runs its whole flow.' },
};

/** Shows only for work that is not committed yet: committed is the normal case. */
export function MaturityChip({ maturity, always }: { maturity?: Maturity; always?: boolean }) {
  if (!maturity || (maturity === 'committed' && !always)) return null;
  const s = MATURITY_STYLE[maturity];
  return <span className={`chip ${s.chip}`} title={s.blurb}><s.icon size={10} />{s.label}</span>;
}

const refresh = () => { void queryClient.invalidateQueries({ queryKey: ['item'] }); void queryClient.invalidateQueries({ queryKey: ['items'] }); };

/** Header controls: grow, start a proof of concept, cut, revive. */
export function GrowthControls({ w, canEdit }: { w: WorkItem; canEdit: boolean }) {
  const [modal, setModal] = useState<'proof' | 'cut' | null>(null);
  const grow = useMutation({ mutationFn: (to: Maturity) => api(`/api/work-items/${w.id}/grow`, { body: { to } }), onSuccess: refresh });
  const revive = useMutation({ mutationFn: () => api(`/api/work-items/${w.id}/revive`, { body: {} }), onSuccess: refresh });
  const bet = w.flow.steps.find((s) => s.kind === 'gate' && ['G1', 'decide'].includes(s.gate?.key ?? '') && !s.optional);
  if (w.status === 'dropped')
    return (
      <>
        <span className="chip bg-stone-200 text-stone-700" title={w.cut_reason ?? ''}><Scissors size={10} />cut</span>
        {canEdit && <button className="btn text-xs" onClick={() => revive.mutate()}><Undo2 size={13} />Revive</button>}
        <ErrorText error={revive.error} />
      </>
    );
  return (
    <>
      <MaturityChip maturity={w.maturity} />
      {canEdit && w.status === 'active' && w.maturity === 'idea' && <button className="btn btn-ghost text-xs" onClick={() => grow.mutate('proof')} title="It's being proven: proofs of concept answer whether it can work">Mark as proof</button>}
      {canEdit && w.status === 'active' && w.maturity !== 'committed' && !['slice', 'spark'].includes(w.level) && <button className="btn text-xs" onClick={() => setModal('proof')}><FlaskConical size={13} />Proof of concept</button>}
      {canEdit && w.status === 'active' && w.maturity !== 'committed' && (bet
        ? <span className="text-xs text-stone-500">Approve {bet.title} to commit it</span>
        : <button className="btn text-xs" onClick={() => grow.mutate('committed')}><Sprout size={13} />Commit</button>)}
      {canEdit && w.status === 'active' && <button className="btn btn-ghost text-xs text-stone-500" onClick={() => setModal('cut')}><Scissors size={13} />Cut</button>}
      <ErrorText error={grow.error} />
      {modal === 'proof' && <ProofModal w={w} onClose={() => setModal(null)} />}
      {modal === 'cut' && <CutModal w={w} onClose={() => setModal(null)} />}
    </>
  );
}

/** The banner on cut work: why it was cut stays visible. */
export function CutBanner({ w }: { w: WorkItem }) {
  if (w.status !== 'dropped') return null;
  return <p className="mt-1 flex items-center gap-1 text-xs text-stone-600"><Scissors size={12} />Cut{w.cut_reason ? `: ${w.cut_reason}` : ' (no reason recorded)'}</p>;
}

function ProofModal({ w, onClose }: { w: WorkItem; onClose: () => void }) {
  const [title, setTitle] = useState('');
  const go = useMutation({ mutationFn: () => api(`/api/work-items/${w.id}/proofs`, { body: { title } }), onSuccess: () => { refresh(); onClose(); } });
  return (
    <Modal title={`Proof of concept for ${w.title}`} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); go.mutate(); }}>
        <p className="text-sm text-stone-600">A timeboxed spike under this {w.level} that answers one question. Its decision gate says build, drop or reshape. The {w.level} becomes a <b>proof</b>.</p>
        <input className="input" autoFocus required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="The question it answers, e.g. Can one board hold 500 cards?" />
        <ErrorText error={go.error} />
        <div className="flex justify-end gap-2"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={go.isPending || !title.trim()}>Start the proof</button></div>
      </form>
    </Modal>
  );
}

function CutModal({ w, onClose }: { w: WorkItem; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const go = useMutation({ mutationFn: () => api(`/api/work-items/${w.id}/cut`, { body: { reason } }), onSuccess: () => { refresh(); onClose(); } });
  return (
    <Modal title={`Cut ${w.title}`} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); go.mutate(); }}>
        <p className="text-sm text-stone-600">Cutting is a valid outcome. This {w.level} and everything still open under it is dropped; the reason stays on the record and on the map.</p>
        <textarea className="input" rows={3} autoFocus required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why: what did we learn?" />
        <ErrorText error={go.error} />
        <div className="flex justify-end gap-2"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={go.isPending || reason.trim().length < 3}><Scissors size={14} />Cut</button></div>
      </form>
    </Modal>
  );
}
