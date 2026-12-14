// Workspace: one place to work with the AI. A sidebar of the work items you are involved in,
// the item's thread with the elephant in the middle, and everything attached to it on the side
// (steps, docs, references, pull requests, related work, agent runs).
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, NavLink, useParams, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft, BookOpen, Bot, ExternalLink, FileText, GitPullRequest, Info, Link2, MessagesSquare, Search, ShieldCheck, UserCheck, ListTree,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { rt } from '../lib/realtime.ts';
import { useMeta, useProject, useProjectKey } from '../lib/hooks.ts';
import { TopBar } from '../components/TopBar.tsx';
import { Drawer, Empty, ErrorText, PHASE_STYLE, RolesProvider, Spinner, StageBadge, timeAgo, VerdictBadge } from '../components/ui.tsx';
import { LevelChip } from '../components/Level.tsx';
import { DocEditor } from '../components/DocEditor.tsx';
import { useItems } from './Board.tsx';
import { StepStatusIcon, Thread } from './WorkItem.tsx';
import type { LevelKey, Run, WorkItem } from '../lib/types.ts';

export type MyWorkItem = {
  id: string; number: number; title: string; level: LevelKey; stage: string; status: string; flow_key: string; parent_id: string | null;
  project_id: string; project_key: string; project_name: string;
  assigned: boolean; created: boolean; in_thread: boolean;
  needs_me: { step_id: string; title: string; roles: string[] }[];
  last_message: { body: string; author: string; agent: boolean; at: string } | null;
  last_activity: string;
};

export function useMyWork(all = false) {
  return useQuery({ queryKey: ['my-work', all], queryFn: () => api<MyWorkItem[]>(`/api/my-work${all ? '?status=all' : ''}`) });
}

export function WorkspacePage() {
  const { key, num } = useParams();
  const selected = !!(key && num);
  return (
    <div className="flex h-full flex-col">
      <TopBar />
      <div className="flex min-h-0 flex-1">
        {/* On phones the list is the page until a work item is picked; from md up it stays beside the chat. */}
        <aside className={`${selected ? 'hidden md:flex' : 'flex'} w-full shrink-0 flex-col border-r border-stone-200 bg-white md:w-72 lg:w-80`} aria-label="Your work items">
          <WorkList />
        </aside>
        <main className={`${selected ? 'flex' : 'hidden md:flex'} min-w-0 flex-1 flex-col`}>
          {selected ? <WorkChat /> : <Welcome />}
        </main>
      </div>
    </div>
  );
}

// ---------------- Sidebar ----------------

function WorkList() {
  const { key, num } = useParams();
  const [all, setAll] = useState(false);
  const [q, setQ] = useState('');
  const work = useMyWork(all);
  // Keep the list live: listen to every project it spans.
  const projectIds = useMemo(() => [...new Set((work.data ?? []).map((w) => w.project_id))].join(), [work.data]);
  useEffect(() => { for (const id of projectIds.split(',').filter(Boolean)) rt.subscribe(id); }, [projectIds]);
  const needle = q.trim().toLowerCase();
  const shown = (work.data ?? []).filter((w) => !needle || `${w.project_key}-${w.number} ${w.title} ${w.project_name}`.toLowerCase().includes(needle));
  const needsMe = shown.filter((w) => w.needs_me.length > 0);
  const rest = shown.filter((w) => !w.needs_me.length);
  const active = key && num ? `${key.toUpperCase()}-${num}` : '';
  return (
    <>
      <div className="space-y-2 border-b border-stone-200 p-3">
        <div className="flex items-center justify-between">
          <h1 className="flex items-center gap-1.5 font-semibold"><MessagesSquare size={16} />Your work</h1>
          <div className="flex rounded-md border border-stone-300 p-0.5 text-xs" role="group" aria-label="Which work items">
            <button className={`rounded px-2 py-0.5 ${!all ? 'bg-stone-900 text-white' : ''}`} aria-pressed={!all} onClick={() => setAll(false)}>Open</button>
            <button className={`rounded px-2 py-0.5 ${all ? 'bg-stone-900 text-white' : ''}`} aria-pressed={all} onClick={() => setAll(true)}>All</button>
          </div>
        </div>
        <label className="relative block">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-stone-400" />
          <input className="input pl-8" placeholder="Find a work item…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a work item" />
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-safe">
        {work.isLoading && <div className="p-4"><Spinner /></div>}
        <ErrorText error={work.error} />
        {work.data && !shown.length && (
          <p className="p-4 text-sm text-stone-500">
            {needle ? 'Nothing matches.' : 'Work items you create, are assigned to, talk in, or must sign a gate on show up here.'}
          </p>
        )}
        {needsMe.length > 0 && <Section title="Needs you" items={needsMe} active={active} />}
        {rest.length > 0 && <Section title={needsMe.length ? 'Recent' : ''} items={rest} active={active} />}
      </div>
    </>
  );
}

function Section({ title, items, active }: { title: string; items: MyWorkItem[]; active: string }) {
  return (
    <section>
      {title && <h2 className="label px-3 pb-1 pt-3">{title}</h2>}
      <ul>{items.map((w) => <WorkRow key={w.id} w={w} active={active === `${w.project_key}-${w.number}`} />)}</ul>
    </section>
  );
}

function WorkRow({ w, active }: { w: MyWorkItem; active: boolean }) {
  return (
    <li>
      <NavLink to={`/workspace/${w.project_key}/${w.number}`} aria-current={active ? 'page' : undefined}
        className={`block border-l-2 px-3 py-2.5 ${active ? 'border-stone-900 bg-stone-100' : 'border-transparent hover:bg-stone-50'}`}>
        <div className="flex items-center gap-1.5 text-[11px] text-stone-500">
          <span className="font-mono">{w.project_key}-{w.number}</span>
          <LevelChip level={w.level} short />
          {w.needs_me.length > 0 && <span className="text-amber-600" title={`Waiting for you: ${w.needs_me.map((g) => g.title).join(', ')}`}><ShieldCheck size={12} /></span>}
          {w.assigned && <span className="text-stone-400" title="Assigned to you"><UserCheck size={12} /></span>}
          <span className="ml-auto shrink-0">{timeAgo(w.last_activity)}</span>
        </div>
        <div className={`mt-0.5 truncate text-sm font-medium ${w.status === 'done' ? 'text-stone-400 line-through' : ''}`}>{w.title}</div>
        <div className="mt-0.5 flex items-center gap-1.5">
          <StageBadge stage={w.stage} />
          {w.last_message && (
            <span className="min-w-0 truncate text-xs text-stone-500">
              {w.last_message.agent && <Bot size={11} className="mr-0.5 inline" />}<b className="font-medium">{w.last_message.author}:</b> {w.last_message.body.replace(/\s+/g, ' ')}
            </span>
          )}
        </div>
      </NavLink>
    </li>
  );
}

function Welcome() {
  const projects = useQuery({ queryKey: ['projects'], queryFn: () => api<{ key: string; name: string }[]>('/api/projects') });
  return (
    <div className="grid flex-1 place-items-center p-6">
      <div className="max-w-md text-center">
        <MessagesSquare size={28} className="mx-auto text-stone-300" />
        <h2 className="mt-2 text-lg font-semibold">Pick a work item to start</h2>
        <p className="mt-1 text-sm text-stone-500">
          Each work item has its own thread with the elephant, the agent that holds its context. Its steps, docs, references and pull requests sit beside the chat.
        </p>
        {projects.data && projects.data.length > 0 && (
          <p className="mt-4 text-sm text-stone-500">Or open a project: {projects.data.map((p, i) => <span key={p.key}>{i > 0 && ', '}<Link className="underline" to={`/p/${p.key}`}>{p.name}</Link></span>)}</p>
        )}
      </div>
    </div>
  );
}

// ---------------- Chat ----------------

function WorkChat() {
  const key = useProjectKey();
  const { num } = useParams();
  const project = useProject();
  const items = useItems();
  const row = items.data?.find((w) => String(w.number) === num);
  const item = useQuery({ queryKey: ['item', row?.id], queryFn: () => api<WorkItem>(`/api/work-items/${row!.id}`), enabled: !!row });
  const [params, setParams] = useSearchParams();
  const [context, setContext] = useState(false);
  const docId = params.get('doc');
  const p = project.data;

  useEffect(() => {
    if (!p || !row) return;
    rt.subscribe(p.id);
    rt.setPresence({ projectId: p.id, workItemId: row.id, view: 'thread' });
  }, [p?.id, row?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setContext(false), [num, docId]);

  if (project.error || items.error || item.error) return <div className="p-6"><ErrorText error={project.error ?? items.error ?? item.error} /></div>;
  if (items.data && !row) return <div className="p-6"><Empty>Work item {key}-{num} not found. <Link className="underline" to="/workspace">Back to your work</Link></Empty></div>;
  const w = item.data;
  if (!p || !w) return <div className="grid flex-1 place-items-center"><Spinner size={20} /></div>;
  const canEdit = w.me.access !== 'viewer';
  const doc = docId ? w.artifacts.find((a) => a.id === docId) : undefined;
  const openDoc = (id: string | null) => setParams((sp) => { if (id) sp.set('doc', id); else sp.delete('doc'); return sp; });

  return (
    <RolesProvider value={p.roles ?? []}>
      <div className="flex items-center gap-2 border-b border-stone-200 bg-white px-2 py-2 sm:px-4">
        <Link to="/workspace" className="btn btn-ghost px-1.5 md:hidden" aria-label="Back to your work"><ArrowLeft size={16} /></Link>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[11px] text-stone-500">
            <span className="font-mono">{key}-{w.number}</span><span className="truncate">· {p.name}</span>
          </div>
          <div className="flex items-center gap-2">
            <h1 className="truncate font-semibold">{w.title}</h1>
            <span className="hidden sm:inline-flex"><StageBadge stage={w.stage} /></span>
          </div>
        </div>
        <button className="btn px-2 xl:hidden" onClick={() => setContext(true)} aria-label="Details: steps, docs and links"><Info size={15} /><span className="hidden sm:inline">Details</span></button>
        <Link className="btn btn-ghost px-2" to={`/p/${key}/w/${w.number}`} title="Open the full work item"><ExternalLink size={15} /></Link>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          {doc ? (
            <>
              <button className="flex items-center gap-1.5 border-b border-stone-200 bg-stone-50 px-3 py-1.5 text-left text-sm text-stone-600 hover:bg-stone-100" onClick={() => openDoc(null)}>
                <ArrowLeft size={14} />Back to the chat
              </button>
              <div className="min-h-0 flex-1"><DocEditor key={doc.id} artifactId={doc.id} canEdit={canEdit} projectId={p.id} workItemId={w.id} /></div>
            </>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto bg-stone-50"><Thread key={w.id} w={w} canEdit={canEdit} compact /></div>
          )}
        </div>
        <aside className="hidden w-80 shrink-0 overflow-y-auto border-l border-stone-200 bg-white xl:block" aria-label="Details">
          <Details w={w} openDoc={openDoc} activeDoc={docId} />
        </aside>
      </div>
      <Drawer open={context} onClose={() => setContext(false)} side="right" title="Details">
        <Details w={w} openDoc={openDoc} activeDoc={docId} />
      </Drawer>
    </RolesProvider>
  );
}

// ---------------- Details: everything attached to the work item ----------------

const WORK_LINKS = ['github_pr', 'github_issue', 'bitbucket_pr', 'bitbucket_issue'];

function Details({ w, openDoc, activeDoc }: { w: WorkItem; openDoc: (id: string) => void; activeDoc: string | null }) {
  const key = useProjectKey();
  const meta = useMeta();
  const runs = useQuery({ queryKey: ['runs', key, w.id], queryFn: () => api<Run[]>(`/api/projects/${key}/runs?workItem=${w.id}`) });
  const status = new Map(w.steps.map((s) => [s.step_id, s.status]));
  const active = w.flow.steps.find((s) => status.get(s.id) === 'active');
  const mine = w.artifacts.filter((a) => a.work_item_id);
  const shared = w.artifacts.filter((a) => !a.work_item_id);
  const refs = w.links.filter((l) => !WORK_LINKS.includes(l.kind));
  const prs = w.links.filter((l) => WORK_LINKS.includes(l.kind));
  const full = `/p/${key}/w/${w.number}`;
  return (
    <div className="divide-y divide-stone-100 text-sm">
      <div className="space-y-2 p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <LevelChip level={w.level} /><StageBadge stage={w.stage} />
          {w.flow.steps.length > 0 && <span className="chip bg-stone-100 text-stone-700">{w.flow.name}</span>}
          {w.iteration > 1 && <span className="chip bg-sky-100 text-sky-800">iteration {w.iteration}</span>}
        </div>
        {w.summary && <p className="line-clamp-4 text-stone-600">{w.summary}</p>}
        <div className="text-xs text-stone-500">{w.assignee ? <>Assigned to <b className="text-stone-700">{w.assignee.name}</b></> : 'Unassigned'}</div>
        {active && (
          <Link to={`${full}?step=${active.id}`} className="flex items-center gap-2 rounded-md bg-amber-50 px-2 py-1.5 text-amber-900 hover:bg-amber-100">
            {active.kind === 'gate' ? <ShieldCheck size={14} /> : <Bot size={14} />}
            <span className="min-w-0 flex-1"><span className="block text-[11px] uppercase tracking-wide opacity-70">Now</span>{active.title}</span>
            <ExternalLink size={12} className="opacity-60" />
          </Link>
        )}
      </div>

      {w.flow.steps.length > 0 && meta.data && (
        <Block title="Steps" icon={ListTree}>
          {meta.data.phases.map((ph) => {
            const steps = w.flow.steps.filter((s) => (ph.stages as readonly string[]).includes(s.stage));
            if (!steps.length) return null;
            const st = PHASE_STYLE[ph.key];
            return (
              <ol key={ph.key} className={`ml-1 border-l-2 ${st.border} mb-1.5 pl-2`}>
                {steps.map((s) => (
                  <li key={s.id}>
                    <Link to={`${full}?step=${s.id}`} className="flex items-start gap-1.5 rounded px-1 py-0.5 text-[13px] hover:bg-stone-100">
                      <StepStatusIcon status={status.get(s.id) ?? 'todo'} gate={w.gates.find((g) => g.step_id === s.id)} />
                      <span className={status.get(s.id) === 'skipped' ? 'line-through opacity-60' : ''}>{s.title}</span>
                    </Link>
                  </li>
                ))}
              </ol>
            );
          })}
        </Block>
      )}

      <Block title={`Docs (${mine.length})`} icon={FileText}>
        {!mine.length && <p className="text-xs text-stone-500">No documents yet. Ask the elephant to draft one, then save its answer to an artifact.</p>}
        {mine.map((a) => <DocRow key={a.id} a={a} active={activeDoc === a.id} onClick={() => openDoc(a.id)} />)}
        {shared.length > 0 && (
          <details className="mt-1">
            <summary className="cursor-pointer text-xs text-stone-500">Project docs ({shared.length})</summary>
            {shared.map((a) => <DocRow key={a.id} a={a} active={activeDoc === a.id} onClick={() => openDoc(a.id)} />)}
          </details>
        )}
      </Block>

      <Block title={`References (${refs.length + w.inherited_refs.length})`} icon={BookOpen}>
        {!refs.length && !w.inherited_refs.length && <p className="text-xs text-stone-500">Nothing attached. <Link className="underline" to={`${full}?tab=links`}>Attach a page, file or issue</Link>.</p>}
        {refs.map((l) => <ExtLink key={l.id} url={l.url} icon={Link2} label={l.title || l.external_id} hint={l.source ?? l.kind} muted={!l.in_context} />)}
        {w.inherited_refs.map((r) => <ExtLink key={r.id} url={r.url} icon={Link2} label={r.title} hint={`from ${r.origin}`} muted={!r.in_context} />)}
      </Block>

      {prs.length > 0 && (
        <Block title={`Pull requests and issues (${prs.length})`} icon={GitPullRequest}>
          {prs.map((l) => <ExtLink key={l.id} url={l.url} icon={l.kind.endsWith('_pr') ? GitPullRequest : Link2} label={`#${l.external_id} ${l.title}`} hint={l.state} />)}
        </Block>
      )}

      {(w.parent || w.children.length > 0) && (
        <Block title="Related work" icon={MessagesSquare}>
          {w.parent && <RelatedRow to={`/workspace/${key}/${w.parent.number}`} label={w.parent.title} hint="part of" />}
          {w.children.map((c) => <RelatedRow key={c.id} to={`/workspace/${key}/${c.number}`} label={c.title} level={c.level} stage={c.stage} done={c.status === 'done'} />)}
        </Block>
      )}

      <Block title="Agent runs" icon={Bot}>
        {runs.data?.length === 0 && <p className="text-xs text-stone-500">No runs yet.</p>}
        {runs.data?.slice(0, 4).map((r) => (
          <Link key={r.id} to={`${full}?tab=runs`} className="flex items-center gap-1.5 rounded px-1 py-1 text-xs hover:bg-stone-100">
            {r.status === 'running' || r.status === 'queued' ? <Spinner size={12} /> : <Bot size={12} className="text-stone-400" />}
            <b>{r.agent}</b>{r.skill && <span className="truncate font-mono text-stone-500">{r.skill}</span>}<VerdictBadge verdict={r.verdict} />
            <span className="ml-auto shrink-0 text-stone-400">{timeAgo(r.created_at)}</span>
          </Link>
        ))}
      </Block>
    </div>
  );
}

function Block({ title, icon: Icon, children }: { title: string; icon: typeof Bot; children: ReactNode }) {
  return (
    <section className="p-3">
      <h3 className="label flex items-center gap-1"><Icon size={12} />{title}</h3>
      <div className="space-y-0.5">{children}</div>
    </section>
  );
}

function DocRow({ a, active, onClick }: { a: WorkItem['artifacts'][number]; active: boolean; onClick: () => void }) {
  const unread = a.version > 0 && (a.my_read_version == null || a.my_read_version < a.version);
  return (
    <button onClick={onClick} className={`flex w-full items-center gap-1.5 rounded px-1 py-1 text-left font-mono text-xs ${active ? 'bg-stone-900 text-white' : 'hover:bg-stone-100'}`}>
      <FileText size={12} className="shrink-0 opacity-60" /><span className="truncate">{a.path}</span>
      <span className="ml-auto shrink-0 opacity-60">v{a.version}</span>
      {unread && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" title="Changed since you last read it" />}
    </button>
  );
}

function ExtLink({ url, icon: Icon, label, hint, muted }: { url: string; icon: typeof Bot; label: string; hint?: string; muted?: boolean }) {
  return (
    <a href={url} target="_blank" rel="noreferrer" className={`flex items-center gap-1.5 rounded px-1 py-1 text-xs hover:bg-stone-100 ${muted ? 'text-stone-400' : ''}`} title={muted ? 'Not given to agents' : undefined}>
      <Icon size={12} className="shrink-0 opacity-60" /><span className="min-w-0 flex-1 truncate">{label}</span>
      {hint && <span className="shrink-0 text-stone-400">{hint}</span>}
    </a>
  );
}

function RelatedRow({ to, label, hint, level, stage, done }: { to: string; label: string; hint?: string; level?: LevelKey; stage?: string; done?: boolean }) {
  return (
    <Link to={to} className="flex items-center gap-1.5 rounded px-1 py-1 text-xs hover:bg-stone-100">
      {level && <LevelChip level={level} short />}
      {hint && <span className="text-stone-400">{hint}</span>}
      <span className={`min-w-0 flex-1 truncate ${done ? 'text-stone-400 line-through' : ''}`}>{label}</span>
      {stage && <StageBadge stage={stage} />}
    </Link>
  );
}
