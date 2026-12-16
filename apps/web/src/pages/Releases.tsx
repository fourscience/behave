// Releases: versions of the product, their notes, and the work found in, fixed in and shipped in each.
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Bug, FileText, Package, Plus, Rocket } from 'lucide-react';
import { api } from '../lib/api.ts';
import { queryClient } from '../lib/query.ts';
import { useProject, useProjectKey } from '../lib/hooks.ts';
import { Empty, ErrorText, Markdown, PageHeader, StageBadge, timeAgo } from '../components/ui.tsx';
import { LevelChip } from '../components/Level.tsx';
import type { LevelKey } from '../lib/types.ts';

export type ReleaseRow = {
  id: string; version: string; name: string; status: 'planned' | 'released'; target_date: string | null; released_at: string | null; released_by_name: string | null;
  planned: number; shipped: number; found: number; open_bugs: number; notes_id: string | null;
};
type ReleaseItem = { id: string; number: number; title: string; level: LevelKey; flow_key: string; stage: string; status: string; found_in: string | null; fixed_in: string | null; shipped_in: string | null };
type ReleaseDetail = ReleaseRow & { items: ReleaseItem[]; notes: { id: string; content: string; version: number } | null };

export function useReleases() {
  const key = useProjectKey();
  return useQuery({ queryKey: ['releases', key], queryFn: () => api<ReleaseRow[]>(`/api/projects/${key}/releases`) });
}

export function ReleasesPage() {
  const key = useProjectKey();
  const project = useProject();
  const list = useReleases();
  const [params, setParams] = useSearchParams();
  const [draft, setDraft] = useState({ version: '', name: '', target_date: '' });
  const canEdit = project.data?.me.access !== 'viewer';
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['releases'] });
  const create = useMutation({
    mutationFn: () => api(`/api/projects/${key}/releases`, { body: { ...draft, target_date: draft.target_date || null } }),
    onSuccess: (r) => { refresh(); setDraft({ version: '', name: '', target_date: '' }); setParams({ v: r.version }); },
  });
  const selected = params.get('v') ?? list.data?.[0]?.version;
  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6">
      <PageHeader title="Releases" subtitle={<>Versions of the product. Each one has notes and the work in it: what was <b>fixed in</b> it (planned to go out), what <b>shipped in</b> it, and the bugs <b>found in</b> it. Refer to one as <code>{key}@1.4.0</code>.</>} />
      {canEdit && (
        <form className="card mb-4 flex flex-wrap items-end gap-2 p-3" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
          <div><label className="label">Version</label><input className="input w-32 py-1 font-mono" required placeholder="1.4.0" value={draft.version} onChange={(e) => setDraft({ ...draft, version: e.target.value })} /></div>
          <div className="min-w-48 flex-1"><label className="label">Name (optional)</label><input className="input py-1" placeholder="Spring cleaning" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></div>
          <div><label className="label">Target date</label><input type="date" className="input py-1" value={draft.target_date} onChange={(e) => setDraft({ ...draft, target_date: e.target.value })} /></div>
          <button className="btn btn-primary" disabled={create.isPending}><Plus size={14} />Plan a release</button>
          <ErrorText error={create.error} />
        </form>
      )}
      {!list.data?.length ? <Empty>No releases yet. Plan one, then set "Fixed in" on the work that should go out with it.</Empty> : (
        <div className="grid gap-4 md:grid-cols-[16rem_1fr]">
          <div className="card h-fit divide-y divide-stone-100">
            {list.data.map((r) => (
              <button key={r.id} onClick={() => setParams({ v: r.version })} className={`block w-full px-3 py-2 text-left ${r.version === selected ? 'bg-stone-100' : 'hover:bg-stone-50'}`}>
                <div className="flex items-center gap-2"><Package size={14} /><span className="font-mono font-medium">{r.version}</span>
                  <span className={`chip ml-auto ${r.status === 'released' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'}`}>{r.status}</span></div>
                <div className="truncate text-xs text-stone-500">{r.name || '\u00a0'}</div>
                <div className="text-[11px] text-stone-500">{r.status === 'released' ? `${r.shipped} shipped` : `${r.planned} planned`}{r.found ? ` · ${r.found} found in it${r.open_bugs ? ` (${r.open_bugs} open)` : ''}` : ''}</div>
              </button>
            ))}
          </div>
          {selected && <ReleasePanel key={selected} version={selected} canEdit={canEdit} />}
        </div>
      )}
    </div>
  );
}

function ReleasePanel({ version, canEdit }: { version: string; canEdit: boolean }) {
  const key = useProjectKey();
  const d = useQuery({ queryKey: ['releases', key, version], queryFn: () => api<ReleaseDetail>(`/api/projects/${key}/releases/${encodeURIComponent(version)}`) });
  const refresh = () => { void queryClient.invalidateQueries({ queryKey: ['releases'] }); void queryClient.invalidateQueries({ queryKey: ['items'] }); void queryClient.invalidateQueries({ queryKey: ['artifacts'] }); };
  const notes = useMutation({ mutationFn: (replace: boolean) => api(`/api/projects/${key}/releases/${encodeURIComponent(version)}/notes`, { body: { replace } }), onSuccess: refresh });
  const ship = useMutation({ mutationFn: () => api<{ shipped: number[]; left_behind: { number: number; title: string; stage: string }[] }>(`/api/projects/${key}/releases/${encodeURIComponent(version)}/ship`, { body: {} }), onSuccess: refresh });
  const r = d.data;
  if (!r) return null;
  const planned = r.items.filter((w) => w.fixed_in === version && w.shipped_in !== version && w.status !== 'dropped');
  const shipped = r.items.filter((w) => w.shipped_in === version);
  const found = r.items.filter((w) => w.found_in === version);
  return (
    <div className="space-y-4">
      <div className="card p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-mono text-lg font-semibold">{key}@{r.version}</h2>
          {r.name && <span className="text-stone-600">{r.name}</span>}
          <span className="text-xs text-stone-500">{r.status === 'released' ? `shipped ${r.released_at ? timeAgo(r.released_at) : ''}${r.released_by_name ? ` by ${r.released_by_name}` : ''}` : r.target_date ? `target ${r.target_date.slice(0, 10)}` : 'no target date'}</span>
          {canEdit && <div className="ml-auto flex gap-2">
            <button className="btn text-xs" onClick={() => notes.mutate(!!r.notes?.content.trim() && confirm('Replace the notes with a fresh draft from the work items?'))}><FileText size={13} />{r.notes?.content.trim() ? 'Redraft notes' : 'Draft notes'}</button>
            {r.status === 'planned' && <button className="btn btn-primary text-xs" onClick={() => confirm(`Ship ${r.version}? Done or merged work planned for it is stamped "shipped in ${r.version}".`) && ship.mutate()}><Rocket size={13} />Ship</button>}
          </div>}
        </div>
        <ErrorText error={notes.error ?? ship.error} />
        {ship.data && ship.data.left_behind.length > 0 && <p className="mt-2 text-sm text-amber-800">Not ready, still planned for {r.version}: {ship.data.left_behind.map((w) => `${key}-${w.number} ${w.title} (${w.stage})`).join(', ')}. Move them to the next release.</p>}
      </div>
      {r.status === 'planned' && <ItemList title={`Fixed in ${r.version} (planned)`} items={planned} empty={'Nothing planned yet. Set "Fixed in" on a work item.'} />}
      {r.status === 'released' && <ItemList title={`Shipped in ${r.version}`} items={shipped} empty="Nothing shipped with it." />}
      {r.status === 'released' && planned.length > 0 && <ItemList title="Planned but left behind" items={planned} empty="" />}
      <ItemList title={`Found in ${r.version}`} icon={<Bug size={13} />} items={found} empty="No bugs reported against it." />
      <div className="card p-4">
        <div className="mb-2 flex items-center gap-2"><div className="label mb-0">Release notes</div>
          {r.notes && <Link className="ml-auto text-xs underline" to={`/p/${key}/docs?id=${r.notes.id}`}>Edit releases/{r.version}.md (v{r.notes.version})</Link>}</div>
        {r.notes?.content.trim() ? <Markdown>{r.notes.content}</Markdown> : <p className="text-sm text-stone-500">No notes yet. Draft them from the work, then edit.</p>}
      </div>
    </div>
  );
}

function ItemList({ title, items, empty, icon }: { title: string; items: ReleaseItem[]; empty: string; icon?: React.ReactNode }) {
  const key = useProjectKey();
  return (
    <section>
      <h3 className="label flex items-center gap-1">{icon}{title} · {items.length}</h3>
      <div className="card divide-y divide-stone-100">
        {!items.length && <p className="p-3 text-sm text-stone-500">{empty}</p>}
        {items.map((w) => (
          <Link key={w.id} to={`/p/${key}/w/${w.number}`} className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-sm hover:bg-stone-50">
            <LevelChip level={w.level} short />
            {w.flow_key === 'flow-bug' && <Bug size={12} className="text-rose-600" />}
            <span className="font-mono text-[11px] text-stone-400">{key}-{w.number}</span><span className="min-w-0 truncate">{w.title}</span>
            <span className="ml-auto flex items-center gap-2 text-xs text-stone-500">
              {w.found_in && <span>found in {w.found_in}</span>}{w.fixed_in && <span>fixed in {w.fixed_in}</span>}{w.shipped_in && <span>shipped in {w.shipped_in}</span>}
              <StageBadge stage={w.status === 'done' ? 'done' : w.stage} />
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}

/** On a work item: which release it was found in, is fixed in, and shipped in. */
export function ReleaseFields({ w, canEdit }: { w: { id: string; flow_key: string; releases?: { found_in: { version: string } | null; fixed_in: { version: string } | null; shipped_in: { version: string } | null } }; canEdit: boolean }) {
  const list = useReleases();
  const set = useMutation({
    mutationFn: (body: Record<string, string | null>) => api(`/api/work-items/${w.id}`, { method: 'PATCH', body }),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['item'] }); void queryClient.invalidateQueries({ queryKey: ['items'] }); void queryClient.invalidateQueries({ queryKey: ['releases'] }); },
  });
  const versions = list.data ?? [];
  const rel = w.releases;
  if (!versions.length && !rel?.found_in && !rel?.fixed_in) return null;
  const pick = (field: 'found_in' | 'fixed_in', label: string, only?: 'planned') => (
    <label className="flex items-center gap-1 text-xs text-stone-500">{label}
      <select className="input w-auto py-0.5 text-xs" disabled={!canEdit} value={rel?.[field]?.version ?? ''} onChange={(e) => set.mutate({ [field]: e.target.value || null })} aria-label={label}>
        <option value="">—</option>
        {versions.filter((r) => !only || r.status === only || r.version === rel?.[field]?.version).map((r) => <option key={r.id} value={r.version}>{r.version}</option>)}
      </select>
    </label>
  );
  return (
    <span className="flex flex-wrap items-center gap-2">
      {w.flow_key === 'flow-bug' && pick('found_in', 'Found in')}
      {pick('fixed_in', w.flow_key === 'flow-bug' ? 'Fixed in' : 'Ships in', 'planned')}
      {rel?.shipped_in && <span className="chip bg-emerald-100 text-emerald-800"><Package size={10} />shipped in {rel.shipped_in.version}</span>}
      <ErrorText error={set.error} />
    </span>
  );
}
