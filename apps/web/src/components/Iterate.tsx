// Noon is a loop: send work back from verify to build, with a reason the builder will read.
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import { api } from '../lib/api.ts';
import { queryClient } from '../lib/query.ts';
import { ErrorText, Modal } from './ui.tsx';

export function IterateModal({ workItemId, title, defaultReason = '', onClose }: { workItemId: string; title: string; defaultReason?: string; onClose: () => void }) {
  const [reason, setReason] = useState(defaultReason);
  const go = useMutation({
    mutationFn: () => api(`/api/work-items/${workItemId}/iterate`, { body: { reason } }),
    onSuccess: () => { queryClient.invalidateQueries(); onClose(); },
  });
  return (
    <Modal title={`Send back to build: ${title}`} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); go.mutate(); }}>
        <p className="text-sm text-stone-600">
          Build and verify open again and the merge gate goes back to pending. Your reason is added to
          <code className="mx-1">iterations.md</code>, which the builder reads next time. If the work was split into slices, a fix slice is created.
        </p>
        <textarea className="input" rows={4} autoFocus required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)}
          placeholder="What failed, where, and what 'fixed' looks like (an example helps)." />
        <ErrorText error={go.error} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={go.isPending || reason.trim().length < 3}><RotateCcw size={14} />Send back</button>
        </div>
      </form>
    </Modal>
  );
}

export function IterateButton({ workItemId, title, defaultReason, label = 'Send back to build', className = 'btn text-xs' }: { workItemId: string; title: string; defaultReason?: string; label?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}><RotateCcw size={13} />{label}</button>
      {open && <IterateModal workItemId={workItemId} title={title} defaultReason={defaultReason} onClose={() => setOpen(false)} />}
    </>
  );
}
