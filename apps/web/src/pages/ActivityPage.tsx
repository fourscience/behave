import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Bot } from 'lucide-react';
import { api } from '../lib/api.ts';
import { useProjectKey } from '../lib/hooks.ts';
import { Avatar, Empty, PageHeader, timeAgo } from '../components/ui.tsx';

export function ActivityList({ workItemId }: { workItemId?: string }) {
  const key = useProjectKey();
  const act = useQuery({ queryKey: ['activity', key, workItemId ?? ''], queryFn: () => api<any[]>(`/api/projects/${key}/activity${workItemId ? `?workItem=${workItemId}` : ''}`) });
  if (act.data?.length === 0) return <Empty>Nothing happened yet.</Empty>;
  return (
    <ol className="space-y-0.5">
      {act.data?.map((a) => (
        <li key={a.id} className="flex items-start gap-2 rounded px-2 py-1.5 text-sm hover:bg-white">
          {a.actor_name ? <Avatar name={a.actor_name} size={20} /> : <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-stone-800 text-white"><Bot size={11} /></span>}
          <div className="min-w-0 flex-1">
            <b>{a.actor_name ?? a.actor_agent ?? 'system'}</b> {a.summary}
            {!workItemId && a.work_item_number && <Link className="ml-1 text-xs text-stone-500 underline" to={`/p/${key}/w/${a.work_item_number}`}>{key}-{a.work_item_number}</Link>}
          </div>
          <span className="shrink-0 text-xs text-stone-400" title={new Date(a.created_at).toLocaleString()}>{timeAgo(a.created_at)}</span>
        </li>
      ))}
    </ol>
  );
}

export function ActivityPage() {
  return (
    <div className="mx-auto max-w-4xl p-4 sm:p-6">
      <PageHeader title="Activity log" subtitle="Every action by people and agents, including gate decisions and overrides. This is the audit trail." />
      <ActivityList />
    </div>
  );
}
