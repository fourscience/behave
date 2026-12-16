// Live, co-edited markdown document (Yjs + CodeMirror), with versions, reads, comments.
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import * as Y from 'yjs';
import { Awareness } from 'y-protocols/awareness';
import { EditorView, basicSetup } from 'codemirror';
import { EditorState } from '@codemirror/state';
import { markdown } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { yCollab } from 'y-codemirror.next';
import { Eye, Pencil, Columns2, History, Save, MessageSquare, CheckCheck, Trash2, Bot, Link2, Lock } from 'lucide-react';
import { useNavigate } from 'react-router';
import { api } from '../lib/api.ts';
import { queryClient } from '../lib/query.ts';
import { rt } from '../lib/realtime.ts';
import { useMe, useProjectKey } from '../lib/hooks.ts';
import { Avatar, ErrorText, Markdown, Spinner, timeAgo } from './ui.tsx';

type Artifact = {
  id: string; path: string; title: string; version: number; content: string; work_item_id: string | null; project_id: string; unsaved: boolean;
  versions: { version: number; source: string; note: string | null; created_at: string; created_by_name: string | null; run_id: string | null }[];
  reads: { version: number; name: string; user_id: string; read_at: string }[];
  project_key: string;
  /** Set when this is a context doc: who keeps it, and whether you may change it. */
  context: { title: string; purpose: string; include: 'always' | 'index'; editors: string[]; editor_names: string[]; can_edit: boolean } | null;
  /** Links out of this doc (id null: nothing there yet) and docs that link here, as paths in the repo layout. */
  links: { href: string; path: string | null; id: string | null }[];
  backlinks: { id: string; path: string }[];
};

const COLORS = ['#e11d48', '#0284c7', '#16a34a', '#9333ea', '#ea580c', '#0d9488'];

export function useArtifact(id?: string) {
  return useQuery({ queryKey: ['artifact', id], queryFn: () => api<Artifact>(`/api/artifacts/${id}`), enabled: !!id });
}

// Markdown highlighting in palette colors, so it follows light and dark mode (index.css swaps the palette).
const docHighlight = syntaxHighlighting(HighlightStyle.define([
  { tag: tags.heading, fontWeight: 'bold', textDecoration: 'underline' },
  { tag: tags.strong, fontWeight: 'bold' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: tags.link, textDecoration: 'underline' },
  { tag: tags.url, color: 'var(--color-sky-800)' },
  { tag: tags.monospace, color: 'var(--color-rose-700)' },
  { tag: tags.quote, color: 'var(--color-stone-500)' },
  { tag: [tags.processingInstruction, tags.meta, tags.contentSeparator], color: 'var(--color-stone-600)' },
]));

// Tooltips (HTML tag completion), the search panel and fold markers in palette colors too:
// CodeMirror's own are light-only.
const docChrome = EditorView.theme({
  '.cm-tooltip': { backgroundColor: 'var(--color-white)', color: 'var(--color-stone-900)', border: '1px solid var(--color-stone-200)' },
  '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'var(--color-stone-900)', color: 'var(--color-white)' },
  '.cm-panels': { backgroundColor: 'var(--color-stone-50)', color: 'var(--color-stone-900)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--color-stone-200)' },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--color-stone-200)' },
  '.cm-textfield': { backgroundColor: 'var(--color-white)', color: 'inherit', border: '1px solid var(--color-stone-300)' },
  '.cm-button': { backgroundImage: 'none', backgroundColor: 'var(--color-stone-100)', color: 'inherit', border: '1px solid var(--color-stone-300)' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--color-stone-100)', color: 'var(--color-stone-500)', border: '1px solid var(--color-stone-300)' },
});

export function DocEditor({ artifactId, canEdit: mayEdit, projectId, workItemId, onDeleted }: { artifactId: string; canEdit: boolean; projectId: string; workItemId?: string; onDeleted?: () => void }) {
  const me = useMe();
  const key = useProjectKey();
  const navigate = useNavigate();
  const art = useArtifact(artifactId);
  // A context doc is changed only by its keepers; everyone else reads it.
  const canEdit = mayEdit && (art.data?.context?.can_edit ?? true);
  const [mode, setMode] = useState<'edit' | 'split' | 'read'>(mayEdit && !window.matchMedia('(max-width: 767px)').matches ? 'split' : 'read');
  useEffect(() => { if (art.data && !canEdit) setMode('read'); }, [art.data?.id, canEdit]); // eslint-disable-line react-hooks/exhaustive-deps
  const [text, setText] = useState('');
  const [peers, setPeers] = useState<{ name: string; color: string }[]>([]);
  const [synced, setSynced] = useState(false);
  const [panel, setPanel] = useState<'none' | 'history' | 'comments' | 'links'>('none');
  const [viewVersion, setViewVersion] = useState<number | null>(null);
  const host = useRef<HTMLDivElement>(null);

  // Mark as read at the current version (gates check this: nobody signs what they did not read).
  const version = art.data?.version;
  useEffect(() => {
    if (version === undefined) return;
    void api(`/api/artifacts/${artifactId}/read`, { body: {} }).then(() => queryClient.invalidateQueries({ queryKey: ['item'] }));
  }, [artifactId, version]);

  useEffect(() => {
    rt.setPresence({ projectId, workItemId, artifactId });
  }, [projectId, workItemId, artifactId]);

  useEffect(() => {
    if (!host.current || !me.data?.user) return;
    const doc = new Y.Doc();
    const ytext = doc.getText('content');
    const awareness = new Awareness(doc);
    const color = COLORS[[...me.data.user.id].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];
    awareness.setLocalStateField('user', { name: me.data.user.name, color, colorLight: color + '33' });
    const updatePeers = () => setPeers([...awareness.getStates().entries()].filter(([id]) => id !== doc.clientID).map(([, s]) => s.user).filter(Boolean));
    awareness.on('change', updatePeers);
    ytext.observe(() => setText(ytext.toString()));
    let view: EditorView | undefined;
    setSynced(false);
    const leave = rt.joinDoc(artifactId, doc, awareness, (editable) => {
      setSynced(true);
      setText(ytext.toString());
      if (view) return;
      view = new EditorView({
        parent: host.current!,
        state: EditorState.create({
          doc: ytext.toString(),
          extensions: [basicSetup, markdown(), docHighlight, docChrome, EditorView.lineWrapping, yCollab(ytext, awareness), EditorState.readOnly.of(!(editable && canEdit)), EditorView.editable.of(editable && canEdit)],
        }),
      });
    });
    return () => {
      leave();
      view?.destroy();
      awareness.destroy();
      doc.destroy();
    };
  }, [artifactId, me.data?.user?.id, canEdit, !!art.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useMutation({
    mutationFn: (note?: string) => api(`/api/artifacts/${artifactId}/snapshot`, { body: { note } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['artifact', artifactId] }),
  });
  const del = useMutation({ mutationFn: () => api(`/api/artifacts/${artifactId}`, { method: 'DELETE' }), onSuccess: () => onDeleted?.() });
  const old = useQuery({
    queryKey: ['artifact-version', artifactId, viewVersion],
    queryFn: () => api(`/api/artifacts/${artifactId}/versions/${viewVersion}`),
    enabled: viewVersion !== null,
  });

  if (!art.data) return <div className="p-6"><Spinner /></div>;
  const a = art.data;
  const latest = a.versions[0];
  const docHref = (id: string) => `/p/${a.project_key || key}/docs?id=${id}`;
  const docLink = (href: string) => { const l = a.links.find((x) => x.href === href); return l?.id ? docHref(l.id) : undefined; };
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-stone-200 bg-white px-3 py-2">
        <span className="min-w-0 truncate font-mono text-sm font-medium">{a.path}</span>
        <span className="chip bg-stone-100 text-stone-600">v{a.version}</span>
        {latest?.source === 'agent' && <span className="chip bg-sky-50 text-sky-700"><Bot size={11} />last version by an agent - review it</span>}
        <div className="flex -space-x-1">{peers.map((p, i) => <span key={i} className="rounded-full ring-2" style={{ ['--tw-ring-color' as string]: p.color }}><Avatar name={p.name} size={20} /></span>)}</div>
        {peers.length > 0 && <span className="text-xs text-stone-500">editing with you</span>}
        <div className="ml-auto flex items-center gap-1">
          <div className="flex rounded-md border border-stone-300 p-0.5">
            {canEdit && <button className={`rounded px-1.5 py-0.5 ${mode === 'edit' ? 'bg-stone-200' : ''}`} onClick={() => setMode('edit')} title="Edit"><Pencil size={13} /></button>}
            {canEdit && <button className={`hidden rounded px-1.5 py-0.5 md:inline-block ${mode === 'split' ? 'bg-stone-200' : ''}`} onClick={() => setMode('split')} title="Split"><Columns2 size={13} /></button>}
            <button className={`rounded px-1.5 py-0.5 ${mode === 'read' ? 'bg-stone-200' : ''}`} onClick={() => setMode('read')} title="Read"><Eye size={13} /></button>
          </div>
          <button className={`btn btn-ghost px-2 ${panel === 'comments' ? 'bg-stone-200' : ''}`} onClick={() => setPanel(panel === 'comments' ? 'none' : 'comments')} title="Comments"><MessageSquare size={14} /></button>
          <button className={`btn btn-ghost px-2 ${panel === 'links' ? 'bg-stone-200' : ''}`} onClick={() => setPanel(panel === 'links' ? 'none' : 'links')} title="Links to and from this doc"><Link2 size={14} />{a.links.length + a.backlinks.length > 0 && <span className="text-xs">{a.links.length + a.backlinks.length}</span>}</button>
          <button className={`btn btn-ghost px-2 ${panel === 'history' ? 'bg-stone-200' : ''}`} onClick={() => setPanel(panel === 'history' ? 'none' : 'history')} title="Versions and readers"><History size={14} /></button>
          {canEdit && <button className="btn" onClick={() => save.mutate(prompt('Version note (optional)') ?? undefined)} disabled={save.isPending} title="Save the current text as a numbered version. Gates and reviews refer to versions."><Save size={14} /><span className="hidden sm:inline">Save version</span></button>}
          {canEdit && onDeleted && <button className="btn btn-ghost px-2 text-rose-600" onClick={() => confirm(`Delete ${a.path}?`) && del.mutate()} title="Delete"><Trash2 size={14} /></button>}
        </div>
      </div>
      {a.context && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-violet-200 bg-violet-50 px-3 py-1.5 text-xs text-violet-900">
          <Lock size={12} /><b>Context doc</b>
          <span>kept by {a.context.editor_names.join(', ') || 'the team'}{a.context.can_edit ? ' (you can change it)' : ': you read it, they change it'}</span>
          <span className="text-violet-700">· {a.context.include === 'always' ? 'every agent and harness reads it' : 'agents read it on demand'}</span>
          {a.context.purpose && <span className="text-violet-700">· {a.context.purpose}</span>}
        </div>
      )}
      <ErrorText error={save.error} />
      <div className="relative flex min-h-0 flex-1">
        <div data-doc-body className={`min-w-0 flex-1 overflow-auto bg-white ${mode === 'read' ? 'hidden' : ''}`}>
          {!synced && <div className="p-4"><Spinner /></div>}
          <div ref={host} className="h-full" />
        </div>
        {mode !== 'edit' && (
          <div data-doc-body className={`min-w-0 flex-1 overflow-auto p-4 sm:p-5 ${mode === 'split' ? 'border-l border-stone-200 bg-stone-50' : 'bg-white'}`}>
            {viewVersion !== null && old.data ? (
              <>
                <div className="mb-3 flex items-center gap-2 rounded-md bg-amber-50 px-3 py-2 text-sm">Viewing v{viewVersion}<button className="btn ml-auto" onClick={() => setViewVersion(null)}>Back to live</button></div>
                <Markdown docLink={docLink}>{old.data.content}</Markdown>
              </>
            ) : text.trim() ? <Markdown docLink={docLink}>{text}</Markdown> : <p className="text-sm text-stone-400">Empty. Write here, or run an agent on this step.</p>}
          </div>
        )}
        {panel === 'history' && (
          <aside className="absolute inset-y-0 right-0 z-10 w-64 shrink-0 overflow-auto border-l border-stone-200 bg-white p-3 text-sm shadow-lg md:static md:shadow-none">
            <h3 className="label">Versions</h3>
            <ul className="space-y-1">
              {a.versions.map((v) => (
                <li key={v.version}>
                  <button className={`w-full rounded px-2 py-1 text-left hover:bg-stone-100 ${viewVersion === v.version ? 'bg-stone-100' : ''}`} onClick={() => setViewVersion(v.version)}>
                    <div className="flex justify-between"><b>v{v.version}</b><span className="text-xs text-stone-400">{timeAgo(v.created_at)}</span></div>
                    <div className="text-xs text-stone-500">{v.source === 'agent' ? `agent${v.note ? ' · ' + v.note : ''}` : `${v.created_by_name ?? 'system'}${v.note ? ' · ' + v.note : ''}`}</div>
                  </button>
                </li>
              ))}
            </ul>
            <h3 className="label mt-4">Read by</h3>
            <ul className="space-y-1">
              {a.reads.map((r) => (
                <li key={r.user_id} className="flex items-center gap-2 text-xs">
                  <Avatar name={r.name} size={18} />{r.name}
                  <span className={`ml-auto ${r.version >= a.version ? 'text-emerald-700' : 'text-amber-700'}`}>{r.version >= a.version ? <><CheckCheck size={12} className="inline" /> v{r.version}</> : `old v${r.version}`}</span>
                </li>
              ))}
            </ul>
          </aside>
        )}
        {panel === 'links' && (
          <aside className="absolute inset-y-0 right-0 z-10 w-72 shrink-0 overflow-auto border-l border-stone-200 bg-white p-3 text-sm shadow-lg md:static md:shadow-none">
            <h3 className="label">Links from here</h3>
            {a.links.length ? <ul className="space-y-1">{a.links.map((l) => (
              <li key={l.href} className="font-mono text-xs">{l.id ? <a className="underline" href={docHref(l.id)} onClick={(e) => { e.preventDefault(); navigate(docHref(l.id!)); }}>{l.path}</a>
                : <span className="text-rose-700" title="Nothing at this path yet">{l.path ?? l.href} (missing)</span>}</li>))}</ul>
              : <p className="text-xs text-stone-500">None. Link a doc with a relative link, e.g. <code>[house rules](../context/house-rules.md)</code>: agents and harnesses follow links to get the full context.</p>}
            <h3 className="label mt-4">Linked from</h3>
            {a.backlinks.length ? <ul className="space-y-1">{a.backlinks.map((l) => (
              <li key={l.id} className="font-mono text-xs"><a className="underline" href={docHref(l.id)} onClick={(e) => { e.preventDefault(); navigate(docHref(l.id)); }}>{l.path}</a></li>))}</ul>
              : <p className="text-xs text-stone-500">No doc links here yet.</p>}
          </aside>
        )}
        {panel === 'comments' && <Comments artifactId={artifactId} canRevise={canEdit} workItemId={workItemId} path={art.data.path} />}
      </div>
    </div>
  );
}

function Comments({ artifactId, canRevise, workItemId, path }: { artifactId: string; canRevise: boolean; workItemId?: string; path: string }) {
  // Remember the last text selected in the document, so a comment can quote it
  // (clicking into the comment box would otherwise clear the selection).
  const [quote, setQuote] = useState('');
  useEffect(() => {
    const onSel = () => {
      const sel = window.getSelection();
      const t = sel?.toString().trim();
      if (!t || !sel?.anchorNode) return;
      const el = sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode.parentElement;
      if (el?.closest('[data-doc-body]')) setQuote(t.slice(0, 500));
    };
    document.addEventListener('selectionchange', onSel);
    return () => document.removeEventListener('selectionchange', onSel);
  }, []);
  const revise = useMutation({
    mutationFn: () => api(`/api/work-items/${workItemId}/runs`, { body: { agent: 'elephant', target: path, instructions: `Revise ${path} to address the open comments on it.` } }),
  });
const comments = useQuery({ queryKey: ['comments', artifactId], queryFn: () => api<any[]>(`/api/artifacts/${artifactId}/comments`) });
  const [body, setBody] = useState('');
  const add = useMutation({
    mutationFn: () => api(`/api/artifacts/${artifactId}/comments`, { body: { body, quote: quote || undefined } }),
    onSuccess: () => { setBody(''); setQuote(''); queryClient.invalidateQueries({ queryKey: ['comments', artifactId] }); },
  });
  const resolve = useMutation({
    mutationFn: (c: { id: string; resolved: boolean }) => api(`/api/comments/${c.id}`, { method: 'PATCH', body: { resolved: !c.resolved } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['comments', artifactId] }),
  });
  return (
    <aside className="absolute inset-y-0 right-0 z-10 flex w-72 max-w-full shrink-0 flex-col border-l border-stone-200 bg-white shadow-lg md:static md:shadow-none">
      <div className="flex-1 space-y-3 overflow-auto p-3">
        {comments.data?.length === 0 && <p className="text-sm text-stone-400">No comments yet. Select text in the document to quote it. Open comments are given to agents as feedback; only people resolve them.</p>}
        {workItemId && canRevise && (comments.data?.filter((c) => !c.resolved).length ?? 0) > 0 && (
          <div className="rounded-md bg-amber-50 p-2 text-xs text-amber-900">
            <button className="btn w-full justify-center" disabled={revise.isPending || revise.isSuccess} onClick={() => revise.mutate()}>
              <Bot size={13} />{revise.isSuccess ? 'Revising… new version appears here' : `Revise with ${comments.data!.filter((c) => !c.resolved).length} open comment(s)`}
            </button>
            <p className="mt-1">The agent writes a new version; check it, then resolve what was addressed.</p>
            <ErrorText error={revise.error} />
          </div>
        )}
        {comments.data?.map((c) => (
          <div key={c.id} className={`rounded-md border p-2 text-sm ${c.resolved ? 'border-stone-100 opacity-60' : 'border-stone-200'}`}>
            <div className="mb-1 flex items-center gap-1.5 text-xs text-stone-500"><Avatar name={c.user_name ?? '?'} size={16} />{c.user_name}<span className="ml-auto">{timeAgo(c.created_at)}</span></div>
            {c.quote && <blockquote className="mb-1 border-l-2 border-amber-300 pl-2 text-xs text-stone-500">{c.quote}</blockquote>}
            <p className="whitespace-pre-wrap">{c.body}</p>
            <button className="mt-1 text-xs text-stone-500 underline" onClick={() => resolve.mutate(c)}>{c.resolved ? 'Reopen' : 'Resolve'}</button>
          </div>
        ))}
      </div>
      {(
        <form className="border-t border-stone-200 p-2" onSubmit={(e) => { e.preventDefault(); if (body.trim()) add.mutate(); }}>
          {quote && <div className="mb-1 flex items-start gap-1 border-l-2 border-amber-300 pl-2 text-xs text-stone-500"><span className="line-clamp-3 flex-1">{quote}</span><button type="button" onClick={() => setQuote('')} aria-label="Remove quote">×</button></div>}
          <textarea className="input" rows={2} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Comment…" />
          <button className="btn btn-primary mt-1 w-full justify-center" disabled={!body.trim()}>Comment</button>
        </form>
      )}
    </aside>
  );
}
