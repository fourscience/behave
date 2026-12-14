import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { BookOpen, Bot, ExternalLink, FileCode2, FileInput, GitBranch, Link2, RefreshCw, Search, Ticket, Trash2 } from 'lucide-react';
import { api } from '../lib/api.ts';
import { queryClient } from '../lib/query.ts';
import { useProjectKey } from '../lib/hooks.ts';
import { ErrorText, timeAgo } from './ui.tsx';
import type { ItemLink, Source, SourceKind } from '../lib/types.ts';

export const SOURCE_ICON: Record<SourceKind, typeof BookOpen> = { confluence: BookOpen, jira: Ticket, github: GitBranch, bitbucket: GitBranch };
export const KIND_ICON: Record<string, typeof BookOpen> = { confluence_page: BookOpen, jira_issue: Ticket, repo_file: FileCode2, url: Link2 };
const PLACEHOLDER: Record<SourceKind, string> = {
  confluence: 'Page URL or id', jira: 'Issue key, e.g. CHK-42', github: 'File path, e.g. docs/api.md', bitbucket: 'File path, e.g. README.md',
};

/** Pick something from a source (search it, or paste a URL, path or key) and attach it. */
export function ReferencePicker({ sources, onAttach, pending, error }: {
  sources: Pick<Source, 'id' | 'kind' | 'name' | 'purposes'>[];
  onAttach: (b: { source?: string; ref: string; kind?: string }) => void;
  pending: boolean;
  error: unknown;
}) {
  const key = useProjectKey();
  const [source, setSource] = useState(sources.find((s) => s.kind === 'confluence')?.name ?? sources[0]?.name ?? '');
  const [ref, setRef] = useState('');
  const [q, setQ] = useState('');
  const s = sources.find((x) => x.name === source);
  const search = useMutation({ mutationFn: () => api<{ external_id: string; title: string; url: string; state: string }[]>(`/api/projects/${key}/sources/${s!.id}/search?q=${encodeURIComponent(q)}`) });
  return (
    <div className="space-y-2">
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); onAttach(source === '__url' ? { kind: 'url', ref } : { source, ref }); setRef(''); }}>
        <select className="input w-auto" value={source} onChange={(e) => setSource(e.target.value)} aria-label="Source">
          {sources.map((x) => <option key={x.id} value={x.name}>{x.name} ({x.kind})</option>)}
          <option value="__url">Any URL (no content)</option>
        </select>
        <input className="input min-w-56 flex-1" placeholder={s ? PLACEHOLDER[s.kind] : 'https://…'} value={ref} onChange={(e) => setRef(e.target.value)} aria-label="Reference" />
        <button className="btn btn-primary" disabled={!ref || pending}>Attach</button>
      </form>
      {s && s.kind !== 'bitbucket' && (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); search.mutate(); }}>
          <input className="input" placeholder={`Search ${s.name}…`} value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="btn" disabled={!q || search.isPending}><Search size={14} />Search</button>
        </form>
      )}
      {search.data && (
        <ul className="max-h-56 divide-y divide-stone-100 overflow-auto rounded-md border border-stone-200 text-sm">
          {search.data.length === 0 && <li className="p-2 text-stone-500">Nothing found.</li>}
          {search.data.map((r) => (
            <li key={r.external_id} className="flex items-center gap-2 p-2">
              <span className="min-w-0 flex-1 truncate">{r.title}</span><span className="text-xs text-stone-400">{r.external_id}</span>
              <button className="btn py-0.5 text-xs" onClick={() => onAttach({ source, ref: r.external_id })}>Attach</button>
            </li>
          ))}
        </ul>
      )}
      <ErrorText error={error ?? search.error} />
    </div>
  );
}

/** One attached reference: who sees it, refresh, import as a doc, remove. */
export function ReferenceRow({ l, canEdit, invalidate }: { l: ItemLink; canEdit: boolean; invalidate: () => void }) {
  const Icon = KIND_ICON[l.kind] ?? Link2;
  const toggle = useMutation({ mutationFn: () => api(`/api/links/${l.id}`, { method: 'PATCH', body: { in_context: !l.in_context } }), onSuccess: invalidate });
  const refresh = useMutation({ mutationFn: () => api(`/api/links/${l.id}/refresh`, { body: {} }), onSuccess: invalidate });
  const del = useMutation({ mutationFn: () => api(`/api/links/${l.id}`, { method: 'DELETE' }), onSuccess: invalidate });
  const imp = useMutation({
    mutationFn: (path: string) => api<{ path: string }>(`/api/links/${l.id}/import`, { body: { path } }),
    onSuccess: () => { invalidate(); queryClient.invalidateQueries({ queryKey: ['item'] }); },
  });
  const askImport = () => {
    const path = prompt('Import as which document? (e.g. spec.md, brief.md, refs/checkout.md)', l.artifact_path ?? 'spec.md');
    if (path) imp.mutate(path);
  };
  return (
    <div className="p-3 text-sm">
      <div className="flex items-center gap-2">
        <Icon size={14} className="shrink-0 text-stone-500" />
        <a className="min-w-0 flex-1 truncate font-medium underline" href={l.url} target="_blank" rel="noreferrer">{l.title}</a>
        {l.source && <span className="chip bg-stone-100 text-stone-600">{l.source}</span>}
        {l.state && <span className="chip bg-stone-100">{l.state}</span>}
        {l.kind !== 'url' && (
          <button className={`chip ${l.in_context ? 'bg-emerald-100 text-emerald-800' : 'bg-stone-100 text-stone-500'}`} disabled={!canEdit} onClick={() => toggle.mutate()}
            title={l.in_context ? 'Agents read this (click to stop)' : 'Agents do not read this (click to include)'}>
            <Bot size={11} />{l.in_context ? 'for agents' : 'not for agents'}
          </button>
        )}
        {l.kind !== 'url' && <button className="btn btn-ghost p-1" onClick={() => refresh.mutate()} title="Fetch again"><RefreshCw size={13} /></button>}
        {canEdit && l.source && <button className="btn btn-ghost p-1" onClick={askImport} title="Import as a Helion document"><FileInput size={13} /></button>}
        <a className="btn btn-ghost p-1" href={l.url} target="_blank" rel="noreferrer" aria-label="Open"><ExternalLink size={13} /></a>
        {canEdit && <button className="btn btn-ghost p-1" onClick={() => del.mutate()} title="Remove"><Trash2 size={13} /></button>}
      </div>
      <div className="ml-6 mt-0.5 text-xs text-stone-500">
        {l.chars ? `${Math.round(l.chars / 100) / 10}k characters` : 'no content'}{l.fetched_at ? ` · fetched ${timeAgo(l.fetched_at)}` : ''}
        {l.artifact_path && <> · imported as <code>{l.artifact_path}</code></>}
      </div>
      <ErrorText error={toggle.error ?? refresh.error ?? imp.error ?? del.error} />
    </div>
  );
}
