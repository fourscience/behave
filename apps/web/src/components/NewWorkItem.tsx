import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useMutation } from '@tanstack/react-query';
import { api } from '../lib/api.ts';
import { useFlows } from '../lib/flows.ts';
import { useProjectKey } from '../lib/hooks.ts';
import { ErrorText, Modal } from './ui.tsx';

/** Process cost follows risk: help people pick the lightest safe flow. */
const QUESTIONS = [
  { q: 'Is something broken?', flow: 'flow-bug' },
  { q: 'Does it touch data, auth, money, a public API or a one-way door?', flow: 'flow-risky-release' },
  { q: 'Is it a refactor, framework swap or schema change?', flow: 'flow-migrate' },
  { q: 'Is it a new capability, a UX change or cross-module?', flow: 'flow-feature' },
  { q: 'Does an unknown block the work?', flow: 'flow-spike' },
];

export function NewWorkItem({ onClose, parentId, defaultFlow }: { onClose: () => void; parentId?: string; defaultFlow?: string }) {
  const key = useProjectKey();
  const nav = useNavigate();
  const { flows } = useFlows();
  const [f, setF] = useState({ title: '', summary: '', flow_key: defaultFlow ?? 'flow-lite' });
  const create = useMutation({
    mutationFn: () => api(`/api/projects/${key}/work-items`, { body: { ...f, parent_id: parentId } }),
    onSuccess: (w) => { onClose(); nav(`/p/${key}/w/${w.number}`); },
  });
  return (
    <Modal title={parentId ? 'New slice' : 'New work item'} onClose={onClose} wide>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
        <div><label className="label" htmlFor="wt">Title</label><input id="wt" className="input" autoFocus required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="An idea, a bug, a change…" /></div>
        <div><label className="label" htmlFor="ws">Summary</label><textarea id="ws" className="input" rows={3} value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} placeholder="What problem, for whom? What happened?" /></div>
        <div>
          <label className="label">Flow (process cost follows risk)</label>
          <div className="mb-2 rounded-md bg-stone-50 p-2 text-xs text-stone-600">
            {QUESTIONS.map((q) => (
              <button type="button" key={q.flow} className="mr-1 mb-1 rounded-full border border-stone-200 bg-white px-2 py-0.5 hover:border-stone-400" onClick={() => setF({ ...f, flow_key: q.flow })}>{q.q}</button>
            ))}
            <span className="ml-1">Otherwise: Lite.</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {flows.map((fl) => (
              <label key={fl.key} className={`cursor-pointer rounded-md border p-2.5 text-sm ${f.flow_key === fl.key ? 'border-stone-900 ring-1 ring-stone-900' : 'border-stone-200 hover:border-stone-400'}`}>
                <input type="radio" className="sr-only" name="flow" checked={f.flow_key === fl.key} onChange={() => setF({ ...f, flow_key: fl.key })} />
                <div className="flex items-center justify-between font-medium">{fl.name}<span className="text-[11px] font-normal text-stone-500">{fl.steps.filter((s) => s.kind === 'gate').length} gates · {fl.steps.length} steps</span></div>
                <div className="text-xs text-stone-500">{fl.when}</div>
              </label>
            ))}
          </div>
        </div>
        <ErrorText error={create.error} />
        <div className="flex justify-end gap-2"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={create.isPending}>Create</button></div>
      </form>
    </Modal>
  );
}
