import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Plus, ShieldCheck, ArrowRight, MessagesSquare } from 'lucide-react';
import { api } from '../lib/api.ts';
import { queryClient } from '../lib/query.ts';
import { useMeta } from '../lib/hooks.ts';
import { TopBar } from '../components/TopBar.tsx';
import { Empty, ErrorText, Modal, PageHeader, RoleChip, StageBadge, timeAgo, VerdictBadge } from '../components/ui.tsx';
import type { Role } from '../lib/types.ts';

export function HomePage() {
  const projects = useQuery({ queryKey: ['projects'], queryFn: () => api<any[]>('/api/projects') });
  const inbox = useQuery({ queryKey: ['inbox'], queryFn: () => api<{ gates: any[]; assigned: any[]; runs: any[] }>('/api/inbox') });
  const [creating, setCreating] = useState(false);
  return (
    <div className="flex h-full flex-col">
      <TopBar />
      <main className="mx-auto w-full max-w-6xl flex-1 overflow-y-auto p-4 sm:p-6">
        <PageHeader title="Your work" subtitle="Sunrise to midnight: every idea is shaped, planned, built and verified (and iterated), released and learned from, with humans at the gates."
          actions={<><Link className="btn" to="/workspace"><MessagesSquare size={15} />Open workspace</Link><button className="btn btn-primary" onClick={() => setCreating(true)}><Plus size={15} />New project</button></>} />
        <div className="grid gap-6 lg:grid-cols-3">
          <section className="lg:col-span-2">
            <h2 className="label">Projects</h2>
            {projects.data?.length === 0 && <Empty>No projects yet. Create one to start.</Empty>}
            <div className="grid gap-3 sm:grid-cols-2">
              {projects.data?.map((p) => (
                <Link key={p.id} to={`/p/${p.key}`} className="card group p-4 hover:border-stone-400">
                  <div className="flex items-center justify-between">
                    <span className="rounded bg-stone-900 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-white">{p.key}</span>
                    <ArrowRight size={14} className="text-stone-300 group-hover:text-stone-600" />
                  </div>
                  <h3 className="mt-2 font-semibold">{p.name}</h3>
                  <p className="line-clamp-2 text-sm text-stone-500">{p.description || 'No description'}</p>
                  <div className="mt-3 flex items-center gap-1">
                    {(p.roles ?? []).map((r: Role) => <RoleChip key={r} role={r} defs={p.role_defs} />)}
                    <span className="ml-auto text-xs text-stone-500">{p.active_items} active</span>
                  </div>
                </Link>
              ))}
            </div>
          </section>
          <section>
            <h2 className="label flex items-center gap-1"><ShieldCheck size={13} />Waiting for you</h2>
            <div className="card divide-y divide-stone-100">
              {inbox.data?.gates.length === 0 && <p className="p-4 text-sm text-stone-500">No gates waiting for your roles.</p>}
              {inbox.data?.gates.map((g) => (
                <Link key={g.work_item_id + g.step_id} to={`/p/${g.project_key}/w/${g.number}?step=${g.step_id}`} className="block p-3 hover:bg-stone-50">
                  <div className="text-sm font-medium">{g.title_step}</div>
                  <div className="text-xs text-stone-500">{g.project_key}-{g.number} · {g.title}</div>
                  <div className="mt-1 flex gap-1">{g.my_roles.map((r: Role) => <RoleChip key={r} role={r} defs={projects.data?.find((p) => p.key === g.project_key)?.role_defs} />)}</div>
                </Link>
              ))}
            </div>
            <h2 className="label mt-6">Assigned to you</h2>
            <div className="card divide-y divide-stone-100">
              {inbox.data?.assigned.length === 0 && <p className="p-4 text-sm text-stone-500">Nothing assigned.</p>}
              {inbox.data?.assigned.map((w) => (
                <Link key={w.id} to={`/p/${w.project_key}/w/${w.number}`} className="flex items-center justify-between p-3 text-sm hover:bg-stone-50">
                  <span>{w.project_key}-{w.number} {w.title}</span><StageBadge stage={w.stage} />
                </Link>
              ))}
            </div>
            <h2 className="label mt-6">Your recent agent runs</h2>
            <div className="card divide-y divide-stone-100">
              {inbox.data?.runs.length === 0 && <p className="p-4 text-sm text-stone-500">No runs yet.</p>}
              {inbox.data?.runs.map((r) => (
                <Link key={r.id} to={r.number ? `/p/${r.project_key}/w/${r.number}?tab=runs` : `/p/${r.project_key}/agents`} className="flex items-center gap-2 p-3 text-sm hover:bg-stone-50">
                  <span className="font-medium">{r.agent}</span><span className="text-stone-500">{r.skill}</span>
                  <VerdictBadge verdict={r.verdict} />
                  <span className="ml-auto text-xs text-stone-400">{r.status} · {timeAgo(r.created_at)}</span>
                </Link>
              ))}
            </div>
          </section>
        </div>
      </main>
      {creating && <CreateProject onClose={() => setCreating(false)} />}
    </div>
  );
}

function CreateProject({ onClose }: { onClose: () => void }) {
  const meta = useMeta();
  const nav = useNavigate();
  const [f, setF] = useState({ key: '', name: '', description: '', roles: ['po', 'dev'] as Role[] });
  const create = useMutation({
    mutationFn: () => api('/api/projects', { body: f }),
    onSuccess: (p) => { queryClient.invalidateQueries({ queryKey: ['projects'] }); nav(`/p/${p.key}`); },
  });
  return (
    <Modal title="New project" onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div><label className="label">Key</label><input className="input font-mono uppercase" placeholder="HEL" required value={f.key} onChange={(e) => setF({ ...f, key: e.target.value.toUpperCase() })} /></div>
          <div className="sm:col-span-2"><label className="label">Name</label><input className="input" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value, key: f.key || e.target.value.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() })} /></div>
        </div>
        <div><label className="label">Description</label><textarea className="input" rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
        <div>
          <label className="label">Your roles in this project</label>
          <div className="flex flex-wrap gap-2">
            {meta.data?.rolePreset.map(({ key: r, name }) => (
              <label key={r} className="flex items-center gap-1 text-sm">
                <input type="checkbox" checked={f.roles.includes(r)} onChange={(e) => setF({ ...f, roles: e.target.checked ? [...f.roles, r] : f.roles.filter((x) => x !== r) })} />
                {name}
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-stone-500">The project starts with these suggested roles. Rename, add or remove them later under People &amp; roles.</p>
        </div>
        <p className="text-xs text-stone-500">The project starts with the built-in skills, agents and flows, an offline mock AI provider and the toolkit glossary. Customize any of it later.</p>
        <ErrorText error={create.error} />
        <div className="flex justify-end gap-2"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={create.isPending}>Create</button></div>
      </form>
    </Modal>
  );
}
