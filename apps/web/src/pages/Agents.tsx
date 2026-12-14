import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../lib/api.ts';
import { useMeta, useProjectKey } from '../lib/hooks.ts';
import { useLibrary } from '../lib/flows.ts';
import { Empty, PageHeader } from '../components/ui.tsx';
import { RunCard } from './WorkItem.tsx';
import type { Run } from '../lib/types.ts';

export function AgentsPage() {
  const key = useProjectKey();
  const meta = useMeta();
  const agents = useLibrary('agent');
  const runs = useQuery({ queryKey: ['runs', key, 'all'], queryFn: () => api<Run[]>(`/api/projects/${key}/runs`) });
  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6">
      <PageHeader title="Agents" subtitle="An agent is a context boundary, not a persona. Five boundaries: who sees what, who may write, which model tier." />
      <div className="mb-8 grid gap-3 md:grid-cols-5">
        {agents.data?.map((a) => (
          <Link key={a.name} to={`/p/${key}/library?type=agent&name=${a.name}`} className="card p-3 hover:border-stone-400">
            <div className="font-semibold">{a.name}</div>
            <div className="text-[11px] text-stone-500">tier {a.meta.tier} · {(a.meta.tools ?? []).join(', ')}</div>
            <p className="mt-2 text-xs text-stone-600">{meta.data?.contextPolicy[a.name]?.sees}</p>
            <p className="mt-1 text-xs text-rose-700">never: {meta.data?.contextPolicy[a.name]?.never}</p>
          </Link>
        ))}
      </div>
      <h2 className="label">All runs</h2>
      {runs.data?.length === 0 && <Empty>No agent has run yet.</Empty>}
      <div className="space-y-3">
        {runs.data?.map((r) => (
          <div key={r.id}>
            {r.work_item_number && <Link className="mb-1 block text-xs text-stone-500 underline" to={`/p/${key}/w/${r.work_item_number}?tab=runs`}>{key}-{r.work_item_number} {r.work_item_title}</Link>}
            <RunCard run={r} />
          </div>
        ))}
      </div>
    </div>
  );
}
