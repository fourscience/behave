import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { api } from '../lib/api.ts';
import { useMeta, useProject, useProjectKey } from '../lib/hooks.ts';
import { useFlows, useLibrary } from '../lib/flows.ts';
import { useItems } from './Board.tsx';
import { Markdown, PageHeader, PHASE_STYLE, RoleChip, roleDef, StageBadge } from '../components/ui.tsx';
import type { Role } from '../lib/types.ts';
import { ActivityList } from './ActivityPage.tsx';

/** The project through the lens of one role: what you bring, what waits for you, what you hand over. */
export function OverviewPage() {
  const key = useProjectKey();
  const project = useProject();
  const meta = useMeta();
  const items = useItems();
  const { byKey } = useFlows();
  const roles = useLibrary('role');
  const myRoles = project.data?.me.roles ?? [];
  const defs = project.data?.roles ?? [];
  const [lens, setLens] = useState<Role>(myRoles[0] ?? defs[0]?.key ?? 'po');
  const lensDef = roleDef(defs, lens);
  const inbox = useQuery({ queryKey: ['inbox'], queryFn: () => api<{ gates: any[] }>('/api/inbox') });
  const active = (items.data ?? []).filter((w) => w.status === 'active');
  const waitingSteps = active.flatMap((w) => {
    const step = byKey[w.flow_key]?.steps.find((s) => s.id === w.active_step);
    return step && step.owners.includes(lens) ? [{ w, step }] : [];
  });
  const card = roles.data?.find((r) => r.name === lens);
  const gates = (inbox.data?.gates ?? []).filter((g) => g.project_key === key);

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6">
      <PageHeader title={project.data?.name} subtitle={project.data?.description} />
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-5">
        {meta.data?.phases.map((ph) => {
          const st = PHASE_STYLE[ph.key];
          const n = active.filter((w) => (ph.stages as readonly string[]).includes(w.stage)).length;
          return (
            <Link key={ph.key} to={`/p/${key}/board`} className={`card p-4 ${st.bg}`}>
              <div className={`flex items-center gap-1.5 text-sm font-semibold ${st.text}`}><st.icon size={16} />{ph.label}</div>
              <div className="mt-1 text-2xl font-semibold">{n}</div>
              <div className="text-xs text-stone-600">{ph.blurb}</div>
            </Link>
          );
        })}
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="text-sm text-stone-500">View as</span>
        {defs.map(({ key: r, name }) => (
          <button key={r} onClick={() => setLens(r)} className={`rounded-full border px-2.5 py-1 text-sm ${lens === r ? 'border-stone-900 bg-stone-900 text-white' : 'border-stone-300 bg-white hover:border-stone-500'}`}>
            {name}{myRoles.includes(r) ? ' ·  you' : ''}
          </button>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <section>
            <h2 className="label">Steps waiting for the {lensDef.name}</h2>
            <div className="card divide-y divide-stone-100">
              {waitingSteps.length === 0 && <p className="p-4 text-sm text-stone-500">Nothing is waiting on this role right now.</p>}
              {waitingSteps.map(({ w, step }) => (
                <Link key={w.id} to={`/p/${key}/w/${w.number}?step=${step.id}`} className="flex items-center gap-3 p-3 hover:bg-stone-50">
                  <StageBadge stage={w.stage} />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">{step.title}</div>
                    <div className="truncate text-xs text-stone-500">{key}-{w.number} {w.title} · {byKey[w.flow_key]?.name}</div>
                  </div>
                  <div className="flex max-w-24 shrink-0 flex-wrap justify-end gap-1 sm:max-w-none">{step.owners.map((r) => <RoleChip key={r} role={r} muted={r !== lens} />)}</div>
                  <ArrowRight size={14} className="text-stone-300" />
                </Link>
              ))}
            </div>
          </section>
          {gates.length > 0 && (
            <section>
              <h2 className="label">Gates you can sign</h2>
              <div className="card divide-y divide-stone-100">
                {gates.map((g) => (
                  <Link key={g.work_item_id + g.step_id} to={`/p/${key}/w/${g.number}?step=${g.step_id}`} className="flex items-center gap-3 p-3 text-sm hover:bg-stone-50">
                    <b>{g.title_step}</b><span className="text-stone-500">{key}-{g.number} {g.title}</span>
                  </Link>
                ))}
              </div>
            </section>
          )}
          <section>
            <h2 className="label">Recent activity</h2>
            <div className="card max-h-96 overflow-auto p-2"><ActivityList /></div>
          </section>
        </div>
        <aside className="card h-fit p-4">
          <div className="label">Role card</div>
          {card ? <Markdown>{card.content}</Markdown> : <><h3 className="font-semibold">{lensDef.name}</h3><p className="mt-1 text-sm text-stone-600">{lensDef.description || 'No description yet. Add one under People & roles.'}</p></>}
        </aside>
      </div>
    </div>
  );
}
