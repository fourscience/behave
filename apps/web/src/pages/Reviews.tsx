import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { api } from '../lib/api.ts';
import { useProjectKey } from '../lib/hooks.ts';
import { useFlows } from '../lib/flows.ts';
import { useItems } from './Board.tsx';
import { Empty, PageHeader, RoleChip, StageBadge } from '../components/ui.tsx';
import { RunCard } from './WorkItem.tsx';
import type { Run } from '../lib/types.ts';

export function ReviewsPage() {
  const key = useProjectKey();
  const items = useItems();
  const { byKey } = useFlows();
  const runs = useQuery({ queryKey: ['runs', key, 'all'], queryFn: () => api<Run[]>(`/api/projects/${key}/runs`) });
  const reviews = (runs.data ?? []).filter((r) => r.agent === 'goldfish');
  const open = (items.data ?? []).flatMap((w) => {
    if (w.status !== 'active') return [];
    const g = (w.gates ?? []).find((x) => x.step_id === w.active_step && x.status !== 'approved');
    const step = g && byKey[w.flow_key]?.steps.find((s) => s.id === g.step_id);
    return step ? [{ w, g, step }] : [];
  });
  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6">
      <PageHeader title="Reviews & gates" subtitle="Humans decide at gates. Goldfish reviewers check in a fresh context first. Different models catch different mistakes." />
      <h2 className="label">Gates open now</h2>
      <div className="card mb-8 divide-y divide-stone-100">
        {open.length === 0 && <p className="p-4 text-sm text-stone-500">No gate is the current step of any work item.</p>}
        {open.map(({ w, g, step }) => (
          <Link key={w.id} to={`/p/${key}/w/${w.number}?step=${step.id}`} className="flex items-center gap-3 p-3 hover:bg-stone-50">
            <ShieldCheck size={16} className={g.status === 'rejected' ? 'text-rose-600' : 'text-amber-600'} />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">{step.title} <span className="text-stone-400">({g.status})</span></div>
              <div className="text-xs text-stone-500">{key}-{w.number} {w.title}</div>
            </div>
            <StageBadge stage={w.stage} />
            <div className="flex gap-1">{step.gate?.signers.map((r) => <RoleChip key={r} role={r} />)}</div>
          </Link>
        ))}
      </div>
      <h2 className="label">Goldfish reviews</h2>
      {reviews.length === 0 ? <Empty>No reviews yet.</Empty> : (
        <div className="space-y-3">
          {reviews.map((r) => (
            <div key={r.id}>
              <Link className="mb-1 block text-xs text-stone-500 underline" to={`/p/${key}/w/${r.work_item_number}`}>{key}-{r.work_item_number} {r.work_item_title}</Link>
              <RunCard run={r} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
