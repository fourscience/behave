// What the elephant proposes to change (create or update work items, write docs), shown under its
// message. Nothing happens until a person with edit access applies it, with their own rights.
import { Link } from 'react-router';
import { useMutation } from '@tanstack/react-query';
import { Check, CircleAlert, FilePen, FilePlus, Pencil, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import { queryClient } from '../lib/query.ts';
import { ErrorText, Markdown, Spinner } from './ui.tsx';
import { LevelChip } from './Level.tsx';
import type { LevelKey } from '../lib/types.ts';

export type ProposedAction = {
  do: 'create' | 'update' | 'write_doc';
  ref?: string; level?: LevelKey; title?: string; summary?: string; parent?: string; flow?: string;
  item?: string; path?: string; content?: string; mode?: 'replace' | 'append';
  status: 'proposed' | 'applied' | 'failed' | 'dismissed';
  result?: { key?: string; workItemId?: string; artifactId?: string; path?: string; version?: number };
  error?: string;
};

/** Matches STALE_APPLY on the server: an apply cut short (a crash) can be resumed after this long. */
const RESUME_AFTER_MS = 10 * 60_000;

export function Proposal({ messageId, actions, status, claimedAt, projectKey, canEdit, onChanged }: {
  messageId: string; actions: ProposedAction[]; status: 'proposed' | 'applying' | 'applied' | 'dismissed'; claimedAt?: string | null; projectKey: string; canEdit: boolean; onChanged: () => void;
}) {
  const stuck = status === 'applying' && !!claimedAt && Date.now() - new Date(claimedAt).getTime() > RESUME_AFTER_MS;
  const decide = useMutation({
    mutationFn: (decision: 'apply' | 'dismiss') => api(`/api/messages/${messageId}/actions`, { body: { decision } }),
    onSuccess: () => { onChanged(); queryClient.invalidateQueries({ queryKey: ['items'] }); queryClient.invalidateQueries({ queryKey: ['my-work'] }); queryClient.invalidateQueries({ queryKey: ['item'] }); },
  });
  const failed = actions.filter((a) => a.status === 'failed').length;
  return (
    <div className="mt-2 rounded-md border border-stone-200 bg-stone-50 text-sm" role="group" aria-label="Proposed changes">
      <div className="flex items-center gap-2 border-b border-stone-200 px-2.5 py-1.5 text-xs text-stone-600">
        <b className="text-stone-800">{actions.length} proposed change{actions.length === 1 ? '' : 's'}</b>
        {status === 'applied' && (failed === actions.length
          ? <span className="text-red-700">none applied</span>
          : <span className={failed ? 'text-amber-700' : 'text-emerald-700'}>applied{failed ? `, ${failed} failed` : ''}</span>)}
        {status === 'dismissed' && <span>dismissed</span>}
        {status === 'applying' && <span>applying…</span>}
      </div>
      <ul className="divide-y divide-stone-200">
        {actions.map((a, i) => <ActionRow key={i} a={a} projectKey={projectKey} named={(ref) => named(actions, ref)} />)}
      </ul>
      {status === 'proposed' && canEdit && (
        <div className="flex flex-wrap items-center gap-2 border-t border-stone-200 px-2.5 py-2">
          <button className="btn btn-primary py-1" disabled={decide.isPending} onClick={() => decide.mutate('apply')}><Check size={14} />Apply</button>
          <button className="btn py-1" disabled={decide.isPending} onClick={() => decide.mutate('dismiss')}><X size={14} />Dismiss</button>
          <span className="text-xs text-stone-500">Runs as you. Docs get a new version you can roll back.</span>
          <ErrorText error={decide.error} />
        </div>
      )}
      {stuck && canEdit && (
        <div className="flex flex-wrap items-center gap-2 border-t border-stone-200 px-2.5 py-2">
          <button className="btn btn-primary py-1" disabled={decide.isPending} onClick={() => decide.mutate('apply')}><Check size={14} />Resume</button>
          <span className="text-xs text-stone-500">Applying stopped part way. Resume finishes what is left and skips what is done.</span>
          <ErrorText error={decide.error} />
        </div>
      )}
    </div>
  );
}

/** "#a1" points at an earlier create in the same proposal: show its title, or its key once applied. */
function named(actions: ProposedAction[], ref?: string) {
  if (!ref?.startsWith('#')) return ref;
  const a = actions.find((x) => x.do === 'create' && x.ref?.replace(/^#/, '') === ref.slice(1));
  return a?.result?.key ?? (a?.title ? `"${a.title}"` : ref);
}

function ActionRow({ a, projectKey, named }: { a: ProposedAction; projectKey: string; named: (ref?: string) => string | undefined }) {
  const Icon = a.do === 'create' ? FilePlus : a.do === 'update' ? Pencil : FilePen;
  const target = a.result?.key ?? named(a.item);
  const itemLink = (key?: string) => {
    const n = key?.match(/-(\d+)$/)?.[1];
    return n ? `/workspace/${projectKey}/${n}` : undefined;
  };
  return (
    <li className={`flex items-start gap-2 px-2.5 py-1.5 ${a.status === 'dismissed' ? 'opacity-50' : ''}`}>
      <Icon size={14} className="mt-0.5 shrink-0 text-stone-500" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          {a.do === 'create' && <><span className="text-stone-500">Create</span>{a.level && <LevelChip level={a.level} short />}<b className="font-medium">{a.title}</b></>}
          {a.do === 'update' && <><span className="text-stone-500">Update</span><span className="font-mono text-xs">{named(a.item)}</span>{a.title && <b className="font-medium">{a.title}</b>}</>}
          {a.do === 'write_doc' && <><span className="text-stone-500">{a.mode === 'append' ? 'Append to' : 'Write'}</span><span className="font-mono text-xs">{a.path}</span>{a.item && <span className="text-xs text-stone-500">on {named(a.item)}</span>}</>}
          {a.do !== 'write_doc' && a.parent && <span className="text-xs text-stone-500">{a.parent === 'none' ? 'to the top' : `under ${named(a.parent)}`}</span>}
        </div>
        {a.summary && <p className="line-clamp-2 text-xs text-stone-500">{a.summary}</p>}
        {a.do === 'write_doc' && a.content && (
          <details className="text-xs"><summary className="cursor-pointer text-stone-500">Show text</summary><pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap rounded bg-white p-2 font-mono ring-1 ring-stone-200">{a.content}</pre></details>
        )}
        {a.status === 'failed' && <p className="flex items-center gap-1 text-xs text-red-700"><CircleAlert size={12} />{a.error}</p>}
      </div>
      {a.status === 'applied' && (
        itemLink(target)
          ? <Link className="shrink-0 text-xs text-emerald-700 underline" to={itemLink(target)!}>{a.do === 'write_doc' ? `v${a.result?.version}` : target}</Link>
          : <span className="shrink-0 text-xs text-emerald-700">{a.result?.version ? `v${a.result.version}` : 'done'}</span>
      )}
    </li>
  );
}

/** While it streams, the proposal is raw JSON: show the prose and a note instead. */
export function LiveReply({ text }: { text: string }) {
  const at = text.indexOf('```helion-actions');
  if (at < 0) return <Markdown>{text}</Markdown>;
  return <><Markdown>{text.slice(0, at)}</Markdown><p className="mt-1 flex items-center gap-1.5 text-xs text-stone-500"><Spinner size={12} />Preparing proposed changes…</p></>;
}
