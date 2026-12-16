import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeft, FileText, Folder, Plus, Download } from 'lucide-react';
import { api } from '../lib/api.ts';
import { queryClient } from '../lib/query.ts';
import { useProject, useProjectKey } from '../lib/hooks.ts';
import { DocEditor } from '../components/DocEditor.tsx';
import { Empty, ErrorText } from '../components/ui.tsx';
import type { ArtifactRow } from '../lib/types.ts';
import { ContextDocsList } from '../components/ContextDocs.tsx';

/** All artifacts as the repo would see them: GLOSSARY.md, docs/adr/, work/<n>-<slug>/... */
export function DocsPage() {
  const key = useProjectKey();
  const project = useProject();
  const [params, setParams] = useSearchParams();
  const list = useQuery({ queryKey: ['artifacts', key], queryFn: () => api<ArtifactRow[]>(`/api/projects/${key}/artifacts`) });
  const [filter, setFilter] = useState('');
  const [newPath, setNewPath] = useState('');
  const create = useMutation({
    mutationFn: () => api(`/api/projects/${key}/artifacts`, { body: { path: newPath } }),
    onSuccess: (a) => { setNewPath(''); queryClient.invalidateQueries({ queryKey: ['artifacts'] }); setParams({ id: a.id }); },
  });
  const full = (a: ArtifactRow) => (a.work_item_number ? `work/${a.work_item_number}-${a.work_item_slug}/${a.path}` : a.path);
  const rows = (list.data ?? []).filter((a) => full(a).toLowerCase().includes(filter.toLowerCase()));
  const groups = new Map<string, ArtifactRow[]>();
  for (const a of rows) {
    const dir = full(a).split('/').slice(0, -1).join('/') || '/';
    groups.set(dir, [...(groups.get(dir) ?? []), a]);
  }
  const selected = list.data?.find((a) => a.id === params.get('id'));
  const canEdit = project.data?.me.access !== 'viewer';
  return (
    <div className="flex h-full flex-col md:flex-row">
      <div className={`${selected ? 'hidden md:flex' : 'flex'} min-h-0 w-full flex-1 flex-col border-stone-200 bg-white md:w-72 md:flex-none md:shrink-0 md:border-r`}>
        <div className="space-y-2 border-b border-stone-200 p-3">
          <div className="flex items-center justify-between"><h1 className="font-semibold">Docs</h1>
            <a className="btn px-2 text-xs" href={`/api/projects/${key}/export.zip`} title="Download everything as repo files"><Download size={13} />Export</a></div>
          <input className="input" placeholder="Filter…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        <div className="flex-1 overflow-auto p-2 text-sm">
          {!filter && <ContextDocsList projectKey={key} selectedId={selected?.id} onPick={(id) => setParams({ id })} />}
          {[...groups.entries()].map(([dir, docs]) => (
            <div key={dir} className="mb-2">
              <div className="flex items-center gap-1 px-1 text-xs font-medium text-stone-500"><Folder size={12} />{dir}</div>
              {docs.map((a) => (
                <button key={a.id} onClick={() => setParams({ id: a.id })} className={`flex w-full items-center gap-1.5 rounded px-2 py-1 text-left font-mono text-xs ${selected?.id === a.id ? 'bg-stone-900 text-white' : 'hover:bg-stone-100'}`}>
                  <FileText size={12} className="shrink-0 opacity-60" /><span className="truncate">{a.path.split('/').pop()}</span><span className="ml-auto opacity-50">v{a.version}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
        {canEdit && (
          <form className="flex gap-1 border-t border-stone-200 p-2" onSubmit={(e) => { e.preventDefault(); if (newPath) create.mutate(); }}>
            <input className="input py-1 font-mono text-xs" placeholder="docs/adr/0002-title.md" value={newPath} onChange={(e) => setNewPath(e.target.value)} />
            <button className="btn px-2" aria-label="New project doc"><Plus size={13} /></button>
          </form>
        )}
        <ErrorText error={create.error} />
      </div>
      <div className={`${selected ? 'flex' : 'hidden md:flex'} min-h-0 min-w-0 flex-1 flex-col`}>
        {selected && <button className="flex items-center gap-1.5 border-b border-stone-200 bg-stone-50 px-3 py-1.5 text-left text-sm text-stone-600 md:hidden" onClick={() => setParams({})}><ArrowLeft size={14} />All docs</button>}
        <div className="min-h-0 flex-1">
        {selected && project.data ? <DocEditor key={selected.id} artifactId={selected.id} canEdit={canEdit} projectId={project.data.id} workItemId={selected.work_item_id ?? undefined} onDeleted={() => setParams({})} />
          : <div className="p-6"><Empty>Pick a document. Project-level docs (context, glossary, ADRs) are shared by every work item and every agent; context docs are changed only by the roles that keep them.</Empty></div>}
        </div>
      </div>
    </div>
  );
}
