import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  CheckCircle2, Circle, CircleDot, SkipForward, ShieldCheck, ShieldX, Bot, FileText, Hammer, Search, Play, GitPullRequest,
  ExternalLink, RefreshCw, Trash2, Send, Save, Layers, Plus, AlertTriangle, Lock, Link2, GitBranch, BookOpen, ListChecks,
} from 'lucide-react';
import { ReferencePicker, ReferenceRow } from '../components/References.tsx';
import { api, ApiError } from '../lib/api.ts';
import { queryClient } from '../lib/query.ts';
import { rt } from '../lib/realtime.ts';
import { useMe, useMeta, usePresence, useProject, useProjectKey, useRunText } from '../lib/hooks.ts';
import { useItems } from './Board.tsx';
import type { FlowStep, Gate, Role, Run, WorkItem } from '../lib/types.ts';
import { Avatar, Drawer, Empty, ErrorText, Markdown, Modal, PHASE_STYLE, RoleChip, Spinner, StageBadge, Tabs, timeAgo, VerdictBadge, roleDef, useRoleDefs } from '../components/ui.tsx';
import { DocEditor } from '../components/DocEditor.tsx';
import { IterateButton } from '../components/Iterate.tsx';
import { CutBanner, GrowthControls } from '../components/Growth.tsx';
import { ReleaseFields } from './Releases.tsx';
import { LevelChip } from '../components/Level.tsx';
import { ChildrenList, Overview } from '../components/Children.tsx';
import { childLevel, LEVEL_ORDER, LEVEL_STYLE, PLAN_DOC } from '../lib/hierarchy.ts';
import { NewWorkItem } from '../components/NewWorkItem.tsx';
import { CopyBlock } from './Profile.tsx';
import { LiveReply, Proposal } from '../components/Proposal.tsx';
import { ActivityList } from './ActivityPage.tsx';
import { BuildBox, HarnessRunBody } from '../components/Runners.tsx';

type Tab = 'step' | 'docs' | 'thread' | 'runs' | 'links' | 'activity';

export function WorkItemPage() {
  const key = useProjectKey();
  const { num } = useParams();
  const items = useItems();
  const row = items.data?.find((w) => String(w.number) === num);
  if (items.isLoading) return <div className="p-6"><Spinner /></div>;
  if (!row) return <div className="p-6"><Empty>Work item {key}-{num} not found. <Link className="underline" to={`/p/${key}/board`}>Back to the board</Link></Empty></div>;
  return <WorkItemView id={row.id} />;
}

function useItem(id: string) {
  return useQuery({ queryKey: ['item', id], queryFn: () => api<WorkItem>(`/api/work-items/${id}`) });
}

const KIND_ICON = { doc: FileText, skill: Bot, review: Search, gate: ShieldCheck, build: Hammer } as const;

function WorkItemView({ id }: { id: string }) {
  const key = useProjectKey();
  const project = useProject();
  const meta = useMeta();
  const item = useItem(id);
  const [params, setParams] = useSearchParams();
  const presence = usePresence(project.data?.id).filter((p) => p.workItemId === id);
  const w = item.data;
  const tab = (params.get('tab') as Tab) ?? 'step';
  const setTab = (t: Tab, extra: Record<string, string> = {}) => setParams((p) => { p.set('tab', t); for (const [k, v] of Object.entries(extra)) p.set(k, v); return p; }, { replace: true });
  const status = useMemo(() => new Map(w?.steps.map((s) => [s.step_id, s]) ?? []), [w]);
  const activeStep = w?.flow.steps.find((s) => status.get(s.id)?.status === 'active') ?? w?.flow.steps[0];
  const stepId = params.get('step') ?? activeStep?.id;
  const step = w?.flow.steps.find((s) => s.id === stepId);
  const [steps, setSteps] = useState(false);
  useEffect(() => setSteps(false), [stepId, tab]);

  useEffect(() => {
    if (project.data && tab !== 'docs') rt.setPresence({ projectId: project.data.id, workItemId: id, view: tab });
  }, [project.data?.id, id, tab]); // eslint-disable-line react-hooks/exhaustive-deps

  if (item.error) return <div className="p-6"><ErrorText error={item.error} /></div>;
  if (!w || !meta.data) return <div className="p-6"><Spinner /></div>;
  const canEdit = w.me.access !== 'viewer';
  const openDoc = (path: string) => setTab('docs', { doc: path });

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Header w={w} canEdit={canEdit} presence={presence} />
      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-72 shrink-0 overflow-y-auto border-r border-stone-200 bg-white p-3 md:block" aria-label="Lifecycle">{lifecycle()}</aside>
        <Drawer open={steps} onClose={() => setSteps(false)} title="Lifecycle"><div className="p-3">{lifecycle()}</div></Drawer>
        <section className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center bg-white px-2 sm:px-4">
            <button className="btn btn-ghost mr-1 shrink-0 px-2 md:hidden" onClick={() => setSteps(true)} aria-label="Lifecycle steps"><ListChecks size={16} /></button>
            <div className="min-w-0 flex-1">
            <Tabs<Tab> value={tab} onChange={(t) => setTab(t)} tabs={[
              { id: 'step', label: w.flow.steps.length ? 'Step' : 'Overview' },
              { id: 'docs', label: `Docs (${w.artifacts.filter((a) => a.work_item_id).length})` },
              { id: 'thread', label: 'Thread' },
              { id: 'runs', label: 'Agent runs' },
              { id: 'links', label: `Links (${w.links.length})` },
              { id: 'activity', label: 'Activity' },
            ]} />
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {tab === 'step' && !w.flow.steps.length && <Overview w={w} canEdit={canEdit} />}
            {tab === 'step' && step && <StepPanel w={w} step={step} status={status.get(step.id)?.status ?? 'todo'} canEdit={canEdit} openDoc={openDoc} />}
            {tab === 'docs' && <DocsTab w={w} canEdit={canEdit} path={params.get('doc')} setPath={(p) => setTab('docs', { doc: p })} />}
            {tab === 'thread' && <Thread w={w} canEdit={canEdit} />}
            {tab === 'runs' && <RunsTab w={w} />}
            {tab === 'links' && <LinksTab w={w} canEdit={canEdit} />}
            {tab === 'activity' && <div className="p-4"><ActivityList workItemId={w.id} /></div>}
          </div>
        </section>
      </div>
    </div>
  );

  function lifecycle() {
    if (!w || !meta.data) return null;
    return (
      <>
          {meta.data.phases.map((ph) => {
            const steps = w.flow.steps.filter((s) => (ph.stages as readonly string[]).includes(s.stage));
            if (!steps.length) return null;
            const st = PHASE_STYLE[ph.key];
            return (
              <div key={ph.key} className="mb-3">
                <div className={`mb-1 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider ${st.text}`}><st.icon size={13} />{ph.label}</div>
                <ol className={`border-l-2 ${st.border} ml-1.5 space-y-0.5 pl-2`}>
                  {steps.map((s) => {
                    const ss = status.get(s.id)?.status ?? 'todo';
                    const gate = w.gates.find((g) => g.step_id === s.id);
                    const Icon = KIND_ICON[s.kind];
                    return (
                      <li key={s.id}>
                        <button onClick={() => setParams((p) => { p.set('step', s.id); p.set('tab', 'step'); return p; })}
                          className={`flex w-full items-start gap-1.5 rounded-md px-1.5 py-1 text-left text-[13px] ${s.id === stepId && tab === 'step' ? 'bg-stone-900 text-white [&_svg]:!text-current' : 'hover:bg-stone-100'}`}>
                          <StepStatusIcon status={ss} gate={gate} />
                          <span className="min-w-0 flex-1">
                            <span className={ss === 'skipped' ? 'line-through opacity-60' : ''}>{s.title}</span>
                            {s.optional && <span className="ml-1 text-[10px] opacity-60">optional</span>}
                          </span>
                          <Icon size={12} className="mt-1 shrink-0 opacity-50" />
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </div>
            );
          })}
          {!w.flow.steps.length && <div className="text-sm text-stone-600"><LevelChip level={w.level} /> <p className="mt-2 text-xs">No flow of its own: it moves as the work under it moves.</p></div>}
          <ChildrenList w={w} canEdit={canEdit} />
      </>
    );
  }
}

function ParentSelect({ w, onChange }: { w: WorkItem; onChange: (id: string | null) => void }) {
  const key = useProjectKey();
  const items = useItems();
  const options = (items.data ?? []).filter((x) => x.id !== w.id && x.level !== 'spark' && LEVEL_ORDER.indexOf(x.level) < LEVEL_ORDER.indexOf(w.level));
  return (
    <select className="input w-auto max-w-56 py-1 text-xs" aria-label="Part of" value={w.parent_id ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">Part of: nothing (top level)</option>
      {options.map((x) => <option key={x.id} value={x.id}>Part of: {LEVEL_STYLE[x.level].label} {key}-{x.number} {x.title}</option>)}
    </select>
  );
}

export function StepStatusIcon({ status, gate }: { status: string; gate?: Gate }) {
  if (gate?.status === 'approved' || status === 'done') return <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-emerald-600" />;
  if (gate?.status === 'rejected') return <ShieldX size={14} className="mt-0.5 shrink-0 text-rose-600" />;
  if (status === 'skipped') return <SkipForward size={14} className="mt-0.5 shrink-0 text-stone-400" />;
  if (status === 'active') return <CircleDot size={14} className="mt-0.5 shrink-0 text-amber-500" />;
  return <Circle size={14} className="mt-0.5 shrink-0 text-stone-300" />;
}

function Header({ w, canEdit, presence }: { w: WorkItem; canEdit: boolean; presence: { userId: string; name: string; artifactId?: string }[] }) {
  const key = useProjectKey();
  const members = useQuery({ queryKey: ['members', key], queryFn: () => api(`/api/projects/${key}/members`) });
  const [title, setTitle] = useState(w.title);
  useEffect(() => setTitle(w.title), [w.title]);
  const patch = useMutation({ mutationFn: (body: Record<string, unknown>) => api(`/api/work-items/${w.id}`, { method: 'PATCH', body }), onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['item'] }); void queryClient.invalidateQueries({ queryKey: ['items'] }); } });
  const people = [...new Map(presence.map((p) => [p.userId, p])).values()];
  return (
    <div className="border-b border-stone-200 bg-white px-3 py-2 sm:px-4 sm:py-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-stone-500">
        <Link to={`/p/${key}/board`} className="hover:underline">Board</Link><span>/</span>
        {w.ancestors.map((a) => <span key={a.id} className="flex items-center gap-1"><Link className="flex items-center gap-1 hover:underline" to={`/p/${key}/w/${a.number}`} title={a.summary}><LevelChip level={a.level} short />{a.title}</Link><span>/</span></span>)}
        <span className="font-mono">{key}-{w.number}</span>
        <span className="ml-auto flex items-center gap-1">{people.map((p) => <Avatar key={p.userId} name={p.name} size={20} />)}{people.length > 0 && <span>here now</span>}</span>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-3">
        {/* A textarea so long titles wrap on phones; Enter saves instead of adding a line. */}
        <textarea aria-label="Title" rows={1} className="field-sizing-content min-w-0 basis-full resize-none rounded border border-transparent bg-transparent px-1 text-lg font-semibold leading-snug hover:border-stone-200 focus:border-stone-400 focus:outline-none sm:min-w-64 sm:flex-1 sm:basis-auto" value={title} disabled={!canEdit}
          onChange={(e) => setTitle(e.target.value.replace(/\n/g, ' '))} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }}
          onBlur={() => title !== w.title && title.trim() && patch.mutate({ title })} />
        <LevelChip level={w.level} />
        <StageBadge stage={w.stage} />
        {w.iteration > 1 && <span className="chip bg-sky-100 text-sky-800" title="Times noon went around: build, verify, back to build">iteration {w.iteration}</span>}
        {w.flow.steps.length > 0 && <span className="chip bg-stone-100 text-stone-700">{w.flow.name} flow</span>}
        {canEdit && w.level !== 'horizon' && <ParentSelect w={w} onChange={(parent_id) => patch.mutate({ parent_id })} />}
        {w.flow.steps.length > 0 && <select className="input w-auto py-1 text-xs" value={w.tier} disabled={!canEdit} onChange={(e) => patch.mutate({ tier: e.target.value })} aria-label="Tier">
          <option value="lite">tier lite</option><option value="standard">tier standard</option><option value="risky">tier risky</option>
        </select>}
        <select className="input w-auto py-1 text-xs" value={w.assignee?.id ?? ''} disabled={!canEdit} onChange={(e) => patch.mutate({ assignee_id: e.target.value || null })} aria-label="Assignee">
          <option value="">Unassigned</option>
          {members.data?.members.map((m: { id: string; name: string }) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
        {w.status === 'done' && <span className="chip bg-emerald-100 text-emerald-800">done</span>}
        {canEdit && w.status === 'active' && ['verify', 'release', 'learn'].includes(w.stage) && w.flow.steps.some((s) => s.stage === 'build') && <IterateButton workItemId={w.id} title={`${key}-${w.number}`} />}
        <GrowthControls w={w} canEdit={canEdit} />
        {w.level !== 'spark' && <ReleaseFields w={w} canEdit={canEdit} />}
      </div>
      <CutBanner w={w} />
      {w.tier === 'risky' && w.flow.key !== 'flow-risky-release' && <p className="mt-1 flex items-center gap-1 text-xs text-rose-700"><AlertTriangle size={12} />Tier risky: release it through a Risky release work item (staged rollout, peer approver).</p>}
    </div>
  );
}

// ---------------- Step panel ----------------

function StepPanel({ w, step, status, canEdit, openDoc }: { w: WorkItem; step: FlowStep; status: string; canEdit: boolean; openDoc: (p: string) => void }) {
  const meta = useMeta();
  const key = useProjectKey();
  const setStep = useMutation({
    mutationFn: (s: string) => api(`/api/work-items/${w.id}/steps/${step.id}`, { body: { status: s } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['item', w.id] }),
  });
  const artifactPath = step.artifact?.startsWith('/') ? step.artifact.slice(1) : step.artifact;
  const artifact = artifactPath && !artifactPath.includes('{') ? w.artifacts.find((a) => a.path === artifactPath && (step.artifact!.startsWith('/') ? !a.work_item_id : a.work_item_id)) : undefined;
  const policy = step.agent ? meta.data?.contextPolicy[step.agent] : undefined;
  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4 sm:p-5">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold">{step.title}</h2>
          <span className="chip bg-stone-100 capitalize text-stone-600">{step.kind}</span>
          <span className="chip bg-stone-100 capitalize text-stone-600">{status}</span>
          {step.optional && <span className="chip bg-stone-100 text-stone-500">optional</span>}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-1 text-sm text-stone-500">Owned by {step.owners.map((r) => <RoleChip key={r} role={r} />)}
          {step.skill && <>· skill <Link className="font-mono text-stone-800 underline" to={`/p/${key}/library?type=skill&name=${step.skill}`}>{step.skill}</Link></>}
          {step.agent && <>· agent <b className="text-stone-800">{step.agent}</b></>}
        </div>
        {step.hint && <p className="mt-2 text-sm text-stone-600">{step.hint}</p>}
      </div>

      {step.kind === 'gate' ? <GatePanel w={w} step={step} canEdit={canEdit} openDoc={openDoc} /> : (
        <>
          {artifactPath && (
            <div className="card flex flex-wrap items-center gap-3 p-3">
              <FileText size={16} className="text-stone-400" />
              <div className="min-w-0 flex-1">
                <div className="font-mono text-sm">{step.artifact}</div>
                <div className="text-xs text-stone-500">{artifact ? `v${artifact.version} · updated ${timeAgo(artifact.updated_at)}` : 'not written yet'}</div>
              </div>
              {artifact ? <button className="btn" onClick={() => openDoc(artifact.path)}>Open</button>
                : canEdit && !artifactPath.includes('{') && <CreateDocButton w={w} path={step.artifact!} onCreated={openDoc} />}
            </div>
          )}
          {step.kind === 'build' && step.agent === 'builder' && canEdit && <BuildBox w={w} step={step} />}
          {step.kind === 'build' && <HarnessHandoff w={w} step={step} collapsed={step.agent === 'builder'} />}
          {step.artifact && step.artifact === PLAN_DOC[w.level] && <SlicesBox w={w} canEdit={canEdit} />}
          {step.agent && canEdit && step.kind !== 'build' && <RunBox w={w} step={step} policy={policy} />}
          <StepRuns w={w} step={step} />
          {canEdit && (
            <div className="flex flex-wrap gap-2 border-t border-stone-200 pt-4">
              {status !== 'done' && <button className="btn btn-primary" onClick={() => setStep.mutate('done')}><CheckCircle2 size={14} />Mark done</button>}
              {status === 'done' && <button className="btn" onClick={() => setStep.mutate('active')}>Reopen</button>}
              {step.optional && status !== 'skipped' && <button className="btn" onClick={() => setStep.mutate('skipped')}><SkipForward size={14} />Skip (optional)</button>}
              <span className="self-center text-xs text-stone-500">Agents draft; a human marks the step done.</span>
            </div>
          )}
          <ErrorText error={setStep.error} />
        </>
      )}
    </div>
  );
}

function CreateDocButton({ w, path, onCreated }: { w: WorkItem; path: string; onCreated: (p: string) => void }) {
  const key = useProjectKey();
  const create = useMutation({
    mutationFn: () => api(`/api/projects/${key}/artifacts`, { body: { path: path.replace(/^\//, ''), work_item_id: path.startsWith('/') ? null : w.id } }),
    onSuccess: (a) => { queryClient.invalidateQueries({ queryKey: ['item', w.id] }); onCreated(a.path); },
  });
  return <button className="btn" onClick={() => create.mutate()}>Write it myself</button>;
}

function useProviders() {
  const key = useProjectKey();
  return useQuery({ queryKey: ['providers', key], queryFn: () => api<{ id: string; name: string; kind: string }[]>(`/api/projects/${key}/providers`) });
}

function RunBox({ w, step, policy }: { w: WorkItem; step: FlowStep; policy?: { sees: string; never: string } }) {
  const providers = useProviders();
  const project = useProject();
  const [instructions, setInstructions] = useState('');
  const [providerId, setProviderId] = useState('');
  const run = useMutation({
    mutationFn: () => api(`/api/work-items/${w.id}/runs`, { body: { stepId: step.id, instructions: instructions || undefined, providerId: providerId || undefined } }),
    onSuccess: () => { setInstructions(''); queryClient.invalidateQueries({ queryKey: ['runs'] }); queryClient.invalidateQueries({ queryKey: ['step-runs', w.id] }); },
  });
  const def = step.agent === 'goldfish' ? project.data?.settings.goldfish_provider_id : project.data?.settings.default_provider_id;
  return (
    <div className="card space-y-3 p-4">
      <div className="flex items-center gap-2 font-medium"><Bot size={16} />Run the {step.agent}{step.skill && <> with <span className="font-mono">{step.skill}</span></>}{step.modes && <span className="text-sm font-normal text-stone-500">({step.modes.join(', ')})</span>}</div>
      {policy && <p className="rounded-md bg-stone-50 p-2 text-xs text-stone-600"><b>Sees:</b> {policy.sees}. {policy.never && policy.never !== '-' && <><b>Never sees:</b> {policy.never}.</>}</p>}
      <textarea className="input" rows={2} placeholder="Instructions for this run (optional)" value={instructions} onChange={(e) => setInstructions(e.target.value)} />
      <div className="flex flex-wrap items-center gap-2">
        <select className="input w-auto" value={providerId} onChange={(e) => setProviderId(e.target.value)} aria-label="AI provider">
          <option value="">Default provider{def ? ` (${providers.data?.find((p) => p.id === def)?.name ?? ''})` : ''}</option>
          {providers.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <button className="btn btn-primary" onClick={() => run.mutate()} disabled={run.isPending}><Play size={14} />Run</button>
        {step.artifact && <span className="text-xs text-stone-500">Writes a new version of <span className="font-mono">{step.artifact}</span></span>}
      </div>
      <ErrorText error={run.error} />
    </div>
  );
}

function StepRuns({ w, step }: { w: WorkItem; step: FlowStep }) {
  const key = useProjectKey();
  const runs = useQuery({ queryKey: ['runs', key, w.id], queryFn: () => api<Run[]>(`/api/projects/${key}/runs?workItem=${w.id}`) });
  const mine = (runs.data ?? []).filter((r) => r.step_id === step.id).slice(0, 3);
  if (!mine.length) return null;
  return <div className="space-y-3">{mine.map((r, i) => <RunCard key={r.id} run={r} open={i === 0} />)}</div>;
}

export function RunCard({ run, open: initiallyOpen }: { run: Run; open?: boolean }) {
  const [open, setOpen] = useState(!!initiallyOpen);
  const live = useRunText(run.status === 'running' ? run.id : undefined);
  const full = useQuery({ queryKey: ['run', run.id], queryFn: () => api<Run>(`/api/runs/${run.id}`), enabled: open && run.status !== 'running' });
  const text = run.status === 'running' ? live : full.data?.output ?? '';
  return (
    <div className="card overflow-hidden">
      <button className="flex w-full flex-wrap items-center gap-2 px-3 py-2 text-left text-sm hover:bg-stone-50" onClick={() => setOpen(!open)}>
        {run.status === 'running' || run.status === 'queued' ? <Spinner /> : run.status === 'failed' || run.status === 'cancelled' ? <AlertTriangle size={14} className="text-rose-600" /> : <CheckCircle2 size={14} className="text-emerald-600" />}
        {(run.status === 'queued' || run.status === 'cancelled') && <span className="chip bg-stone-100 text-stone-600">{run.status}</span>}
        <b>{run.agent}</b>{run.skill && <span className="font-mono text-stone-600">{run.skill}</span>}{run.mode && <span className="text-stone-500">({run.mode})</span>}
        <VerdictBadge verdict={run.verdict} />
        <span className="text-xs text-stone-500">{run.provider_label} · {run.model}</span>
        <span className="ml-auto text-xs text-stone-400">{run.created_by_name} · {timeAgo(run.created_at)}</span>
      </button>
      {run.context?.warnings?.length > 0 && <div className="border-t border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-800">{run.context.warnings.map((x, i) => <div key={i}>⚠ {x}</div>)}</div>}
      {open && run.harness && <div className="border-t border-stone-200"><HarnessRunBody run={run} /></div>}
      {open && !run.harness && (
        <div className="grid border-t border-stone-200 md:grid-cols-[1fr_220px]">
          <div className="max-h-[480px] overflow-auto p-4">
            {run.error && <ErrorText error={new Error(run.error)} />}
            {text ? <Markdown>{text}</Markdown> : <Spinner />}
          </div>
          <div className="border-t border-stone-200 bg-stone-50 p-3 text-xs md:border-l md:border-t-0">
            <div className="label">Context it saw</div>
            <ul className="space-y-0.5">{run.context?.documents?.map((d) => <li key={d.path} className="font-mono">{d.path}{d.version ? ` v${d.version}` : ''}</li>)}</ul>
            {run.context?.thread > 0 && <p className="mt-1">+ {run.context.thread} thread messages</p>}
            {!!run.context?.feedback?.length && <p className="mt-1">+ {run.context.feedback!.length} open comment(s) from {[...new Set(run.context.feedback!.map((f) => f.author))].join(', ')}</p>}
            {run.context?.excluded?.length > 0 && <><div className="label mt-3">Withheld</div><ul className="space-y-0.5 text-stone-500">{run.context.excluded.map((d) => <li key={d} className="font-mono"><Lock size={10} className="inline" /> {d}</li>)}</ul></>}
            {run.artifact_path && <p className="mt-3">Wrote <span className="font-mono">{run.artifact_path}</span></p>}
            {run.work_item_id && run.agent === 'goldfish' && run.mode?.includes('verify') && ['FAIL', 'NO-GO'].includes(run.verdict ?? '') && (
              <div className="mt-3"><IterateButton workItemId={run.work_item_id} title="verification failed" defaultReason={`Goldfish verify: ${run.verdict}. Findings in ${run.artifact_path ?? 'review/verify.md'}.\n\nWhat must change:\n- `} /></div>
            )}
            {(run.tokens_in ?? 0) > 0 && <p className="mt-1 text-stone-500">{run.tokens_in} in / {run.tokens_out} out tokens</p>}
          </div>
        </div>
      )}
    </div>
  );
}

type Where = 'cli' | 'sandbox' | 'ci' | 'mcp' | 'runner';
const WHERE: { id: Where; label: string }[] = [
  { id: 'cli', label: 'Your machine (CLI)' },
  { id: 'sandbox', label: 'Sandbox / container' },
  { id: 'ci', label: 'CI or cloud job' },
  { id: 'mcp', label: 'MCP client' },
  { id: 'runner', label: 'Helion runner' },
];

/**
 * Hand a slice to a harness anywhere: your machine, a sandbox, a CI or cloud job (the helion CLI over the REST API,
 * no MCP needed), any MCP client, or a runner Helion dispatches to (this host, self-hosted, GitHub Actions, webhook).
 */
function HarnessHandoff({ w, step, collapsed }: { w: WorkItem; step: FlowStep; collapsed?: boolean }) {
  const key = useProjectKey();
  const [where, setWhere] = useState<Where>('cli');
  const [h, setH] = useState<'claude' | 'codex' | 'copilot'>('claude');
  const [open, setOpen] = useState(!collapsed);
  const ref = `${key}-${w.number}`;
  const url = location.origin;
  const getCli = `curl -fsSL ${url}/cli.mjs -o ~/.local/bin/helion.mjs && alias helion="node ~/.local/bin/helion.mjs"`;
  const harnessLogin = { claude: 'ANTHROPIC_API_KEY (or CLAUDE_CODE_OAUTH_TOKEN)', codex: 'OPENAI_API_KEY', copilot: 'COPILOT_GITHUB_TOKEN' }[h];
  const harnessPkg = { claude: '@anthropic-ai/claude-code', codex: '@openai/codex', copilot: '@github/copilot' }[h];
  const harnessEnv = { claude: '-e ANTHROPIC_API_KEY -e CLAUDE_CODE_OAUTH_TOKEN', codex: '-e OPENAI_API_KEY', copilot: '-e COPILOT_GITHUB_TOKEN' }[h];
  const prompt = `Work on ${ref} in Helion (MCP server "helion").
1. Call get_task ${ref}${step.id !== 'build' ? ` (step ${step.id})` : ''}: it holds the skill, the rules, the ticket, examples and glossary${w.iteration > 1 ? `, and iterations.md: this is iteration ${w.iteration}, fix what it says first` : ''}.
2. Follow the skill: do-less first, then ${step.skill ?? 'tdd-cycle'} - one failing test at a time, never delete or weaken a test.
3. Open a pull request whose title starts with "${ref}:".
4. write_artifact ${ref} ${step.artifact ?? 'build.md'}: what changed, which examples are covered, what you skipped, open risks.
5. complete_step ${ref} ${step.id}. Do not review your own work: the goldfish and a human do that in Helion.`;
  const push = useMutation({ mutationFn: () => api(`/api/work-items/${w.id}/push`, { body: { kind: 'github' } }), onSuccess: () => queryClient.invalidateQueries({ queryKey: ['item', w.id] }) });
  if (!open) return <button className="text-left text-sm text-stone-500 underline" onClick={() => setOpen(true)}>Or run the session yourself: your machine, a sandbox, CI, or any MCP client…</button>;
  return (
    <div className="card space-y-3 p-4">
      <div className="flex items-center gap-2 font-medium"><Hammer size={16} />Run the session where you want, in a fresh context</div>
      <p className="text-sm text-stone-600">Code is written where the code lives. A harness pulls this slice from Helion and writes its notes back, as you, with an API token from <Link className="underline" to="/profile">your profile</Link>. MCP is one way; the <code>helion</code> CLI and the REST API need no MCP. One slice per fresh context.</p>
      <div className="flex flex-wrap gap-1">
        {WHERE.map((x) => <button key={x.id} className={`btn text-xs ${where === x.id ? 'btn-primary' : ''}`} onClick={() => setWhere(x.id)}>{x.label}</button>)}
      </div>
      {['cli', 'sandbox', 'ci'].includes(where) && (
        <div className="flex items-center gap-1 text-xs text-stone-500">Harness:
          {(['claude', 'codex', 'copilot'] as const).map((x) => <button key={x} className={`rounded px-1.5 py-0.5 ${h === x ? 'bg-stone-900 text-white' : 'hover:bg-stone-100'}`} onClick={() => setH(x)}>{x === 'claude' ? 'Claude Code' : x === 'codex' ? 'Codex' : 'Copilot CLI'}</button>)}
          <span>· or any command: <code>--harness "aider --yes --message-file {'{task_file}'}"</code></span>
        </div>
      )}
      {where === 'cli' && (
        <div className="space-y-2 text-sm">
          <p className="text-xs text-stone-500">Once: get the CLI (Node 20+) and sign in with your token.</p>
          <CopyBlock text={`${getCli}\nhelion login --url ${url} --token hln_…`} />
          <p className="text-xs text-stone-500">In your checkout of the repository: it runs {h === 'claude' ? 'Claude Code' : h} on the task, then writes {step.artifact ?? 'build.md'}, posts a note and asks to complete the step.</p>
          <CopyBlock text={`helion session ${ref}${step.id !== 'build' ? ` --step ${step.id}` : ''} --harness ${h}`} />
          <p className="text-xs text-stone-500">Or drive any agent by hand: <code>helion task {ref}</code> prints the whole task; <code>helion write</code>, <code>helion post</code> and <code>helion done</code> report back.</p>
        </div>
      )}
      {where === 'sandbox' && (
        <div className="space-y-2 text-sm">
          <p className="text-xs text-stone-500">A throwaway container on your checkout: the harness can only touch this folder. Export HELION_TOKEN and {harnessLogin} first.</p>
          <CopyBlock text={`docker run --rm -it -v "$PWD":/work -w /work \\\n  -e HELION_URL=${url} -e HELION_TOKEN ${harnessEnv} \\\n  node:22 sh -c 'npm i -g ${harnessPkg} >/dev/null && curl -fsSL ${url}/cli.mjs -o /tmp/helion.mjs && git config --global --add safe.directory /work && node /tmp/helion.mjs session ${ref}${step.id !== 'build' ? ` --step ${step.id}` : ''} --harness ${h}'`} />
          <p className="text-xs text-stone-500">For a long-lived sandbox Helion dispatches to, register a self-hosted runner and start it inside the container instead (Settings → Runners).</p>
        </div>
      )}
      {where === 'ci' && (
        <div className="space-y-2 text-sm">
          <p className="text-xs text-stone-500">Headless, in any CI system or cloud dev box: set HELION_URL, HELION_TOKEN and {harnessLogin} as secrets, check out the repository, then:</p>
          <CopyBlock text={`npm i -g ${harnessPkg}\ncurl -fsSL "$HELION_URL/cli.mjs" -o helion.mjs\nnode helion.mjs session ${ref}${step.id !== 'build' ? ` --step ${step.id}` : ''} --harness ${h} --headless --yes`} />
          <p className="text-xs text-stone-500">No Node? The REST API does the same: <code>GET /api/v1/items/{ref}/task</code>, then <code>PUT /api/v1/items/{ref}/artifacts/build.md</code> and <code>POST /api/v1/items/{ref}/steps/{step.id}/complete</code> with <code>Authorization: Bearer hln_…</code>.</p>
        </div>
      )}
      {where === 'mcp' && (
        <div className="space-y-2 text-sm">
          <p className="text-xs text-stone-500">Add the Helion MCP server (your profile page shows how), then in the repository:</p>
          <CopyBlock text={`claude "${prompt.replace(/"/g, '\\"')}"`} />
          <p>Copilot: create a GitHub issue for this slice and assign it to Copilot, or paste the prompt into Copilot agent mode (with the Helion MCP server in .vscode/mcp.json).</p>
          <button className="btn" onClick={() => push.mutate()} disabled={push.isPending}><GitPullRequest size={14} />Create GitHub issue</button>
          <ErrorText error={push.error} />
          <CopyBlock text={prompt} />
        </div>
      )}
      {where === 'runner' && (
        <p className="text-sm text-stone-600">Helion dispatches the builder for you: on this host, a self-hosted machine (your laptop, a VM, a sandbox), GitHub Actions or a managed service behind a webhook. Use <b>Run the builder in a harness</b> above; add runners under <Link className="underline" to={`/p/${key}/settings`}>Settings → Runners</Link>. The pull request, the goldfish review and the merge on G3 follow by themselves.</p>
      )}
    </div>
  );
}

function SlicesBox({ w, canEdit }: { w: WorkItem; canEdit: boolean }) {
  const [adding, setAdding] = useState(false);
  const doc = PLAN_DOC[w.level];
  const kid = childLevel(w.level);
  const make = useMutation({ mutationFn: () => api(`/api/work-items/${w.id}/slices`, { body: {} }), onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['item', w.id] }); queryClient.invalidateQueries({ queryKey: ['items'] }); } });
  return (
    <div className="card space-y-2 p-4">
      <div className="flex items-center gap-2 font-medium"><Layers size={16} />Each {kid} becomes its own work item</div>
      <p className="text-sm text-stone-600">Each "## heading" (or numbered line) in {doc} becomes a child {kid} that runs its own flow. The build step here finishes when every {kid} under it is done.</p>
      {canEdit && <div className="flex gap-2"><button className="btn btn-primary" onClick={() => make.mutate()} disabled={make.isPending}>Create {kid}s from {doc}</button><button className="btn" onClick={() => setAdding(true)}><Plus size={14} />Add a {kid} by hand</button></div>}
      {make.data && <p className="text-sm text-emerald-700">Created {make.data.created} new {kid}(s).</p>}
      <ErrorText error={make.error} />
      {adding && <NewWorkItem parentId={w.id} onClose={() => setAdding(false)} />}
    </div>
  );
}

// ---------------- Gates ----------------

function GatePanel({ w, step, canEdit, openDoc }: { w: WorkItem; step: FlowStep; canEdit: boolean; openDoc: (p: string) => void }) {
  const meta = useMeta();
  const me = useMe();
  const gate = w.gates.find((g) => g.step_id === step.id);
  const g = step.gate!;
  const checks = useQuery({ queryKey: ['checks', w.id, step.id, w.artifacts.map((a) => a.my_read_version).join()], queryFn: () => api<{ rule: string; ok: boolean; message: string }[]>(`/api/work-items/${w.id}/gates/${step.id}/checks`) });
  const defs = useRoleDefs();
  const label = (r: Role) => roleDef(defs, r).label;
  const myRoles = w.me.roles.filter((r) => [...g.signers, ...(g.optionalSigners ?? [])].includes(r));
  const [role, setRole] = useState<Role | ''>(myRoles[0] ?? '');
  const [comment, setComment] = useState('');
  const [override, setOverride] = useState('');
  const sign = useMutation({
    mutationFn: (decision: 'approve' | 'reject') => api(`/api/work-items/${w.id}/gates/${step.id}`, { body: { role, decision, comment: comment || undefined, override_reason: override || undefined } }),
    onSuccess: () => { setComment(''); setOverride(''); queryClient.invalidateQueries({ queryKey: ['item', w.id] }); queryClient.invalidateQueries({ queryKey: ['checks'] }); },
  });
  const failing = (checks.data ?? []).filter((c) => !c.ok);
  const info = meta.data?.gates[g.key];
  return (
    <div className="space-y-4">
      <div className={`card p-4 ${gate?.status === 'approved' ? 'border-emerald-300 bg-emerald-50/50' : gate?.status === 'rejected' ? 'border-rose-300 bg-rose-50/50' : ''}`}>
        <div className="flex items-center gap-2"><ShieldCheck size={18} /><b>{info?.label ?? g.key}</b><span className="chip bg-white capitalize">{gate?.status ?? 'pending'}</span></div>
        <p className="mt-1 text-sm">{info?.question}</p>
        <p className="mt-2 text-xs text-stone-500">A gate is a decision by a person who read the evidence. Agents cannot decide it.</p>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="card p-4">
          <div className="label">Who signs</div>
          <ul className="space-y-1.5 text-sm">
            {[...g.signers.map((r) => ({ r, req: true })), ...(g.optionalSigners ?? []).map((r) => ({ r, req: false }))].map(({ r, req }) => {
              const s = gate?.signoffs.filter((x) => x.role === r) ?? [];
              return (
                <li key={r} className="flex flex-wrap items-center gap-2">
                  <RoleChip role={r} muted={!req} />{!req && <span className="text-xs text-stone-400">optional</span>}
                  {s.length === 0 && <span className="text-xs text-stone-400">waiting</span>}
                  {s.map((x) => (
                    <span key={x.id} className={`text-xs ${x.decision === 'approve' ? 'text-emerald-700' : 'text-rose-700'}`} title={x.comment ?? ''}>
                      {x.decision === 'approve' ? '✓' : '✗'} {x.user_name}{x.override_reason ? ` (override: ${x.override_reason})` : ''}{x.comment ? `: "${x.comment}"` : ''}
                    </span>
                  ))}
                </li>
              );
            })}
          </ul>
        </div>
        <div className="card p-4">
          <div className="label">Evidence</div>
          <ul className="space-y-1 text-sm">
            {g.evidence.map((p) => {
              const a = w.artifacts.find((x) => x.path === p && x.work_item_id);
              return (
                <li key={p} className="flex items-center gap-2">
                  <FileText size={13} className="text-stone-400" />
                  {a ? <button className="font-mono underline" onClick={() => openDoc(p)}>{p}</button> : <span className="font-mono text-stone-400">{p}</span>}
                  {a && <span className={`text-xs ${a.my_read_version != null && a.my_read_version >= a.version ? 'text-emerald-700' : 'text-amber-700'}`}>{a.my_read_version != null && a.my_read_version >= a.version ? `read v${a.version}` : `unread v${a.version}`}</span>}
                </li>
              );
            })}
          </ul>
          {g.review && <p className="mt-2 text-xs text-stone-500">Needs a goldfish review from step "{w.flow.steps.find((s) => s.id === g.review)?.title}".</p>}
          {g.peer && <p className="mt-1 text-xs text-stone-500">Peer approval: the author of {g.evidence[0]} cannot approve.</p>}
        </div>
      </div>
      {checks.data && (
        <div className="card p-4">
          <div className="label">Checks for you ({me.data?.user?.name})</div>
          <ul className="space-y-1 text-sm">{checks.data.map((c, i) => <li key={i} className={c.ok ? 'text-emerald-700' : 'text-amber-800'}>{c.ok ? '✓' : '•'} {c.message}</li>)}</ul>
        </div>
      )}
      {canEdit && gate?.status !== 'approved' && (
        myRoles.length === 0 ? <Empty>You do not hold a role that signs this gate ({[...g.signers, ...(g.optionalSigners ?? [])].map(label).join(', ')}). Ask an admin in People & roles.</Empty> : (
          <div className="card space-y-3 p-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">Sign as
              <select className="input w-auto" value={role} onChange={(e) => setRole(e.target.value as Role)}>{myRoles.map((r) => <option key={r} value={r}>{label(r)}</option>)}</select>
            </div>
            <textarea className="input" rows={2} placeholder="Comment (why, conditions, follow-ups)" value={comment} onChange={(e) => setComment(e.target.value)} />
            {failing.length > 0 && <input className="input border-amber-300" placeholder="Override reason (required to approve with failing checks; it is logged)" value={override} onChange={(e) => setOverride(e.target.value)} />}
            <div className="flex gap-2">
              <button className="btn btn-primary" onClick={() => sign.mutate('approve')} disabled={sign.isPending || !role || (failing.length > 0 && !override.trim())}><ShieldCheck size={14} />Approve</button>
              <button className="btn btn-danger" onClick={() => sign.mutate('reject')} disabled={sign.isPending || !role}><ShieldX size={14} />Reject</button>
            </div>
            <ErrorText error={sign.error instanceof ApiError ? sign.error : sign.error} />
          </div>
        )
      )}
    </div>
  );
}

// ---------------- Docs tab ----------------

function DocsTab({ w, canEdit, path, setPath }: { w: WorkItem; canEdit: boolean; path: string | null; setPath: (p: string) => void }) {
  const key = useProjectKey();
  const project = useProject();
  const mine = w.artifacts.filter((a) => a.work_item_id);
  const shared = w.artifacts.filter((a) => !a.work_item_id);
  const selected = w.artifacts.find((a) => a.path === path && a.work_item_id) ?? w.artifacts.find((a) => a.path === path) ?? mine[0];
  const [newPath, setNewPath] = useState('');
  const create = useMutation({
    mutationFn: () => api(`/api/projects/${key}/artifacts`, { body: { path: newPath.endsWith('.md') ? newPath : `${newPath}.md`, work_item_id: w.id } }),
    onSuccess: (a) => { setNewPath(''); queryClient.invalidateQueries({ queryKey: ['item', w.id] }); setPath(a.path); },
  });
  return (
    <div className="flex h-full min-h-[500px] flex-col md:flex-row">
      <div className="max-h-44 w-full shrink-0 overflow-auto border-b border-stone-200 bg-white p-2 text-sm md:max-h-none md:w-56 md:border-b-0 md:border-r">
        <div className="label px-1">work/{w.number}-{w.slug}/</div>
        {mine.map((a) => <DocLink key={a.id} a={a} active={selected?.id === a.id} onClick={() => setPath(a.path)} />)}
        {canEdit && (
          <form className="mt-2 flex gap-1 px-1" onSubmit={(e) => { e.preventDefault(); if (newPath) create.mutate(); }}>
            <input className="input py-1 text-xs" placeholder="new-doc.md" value={newPath} onChange={(e) => setNewPath(e.target.value)} />
            <button className="btn px-1.5" aria-label="Add doc"><Plus size={13} /></button>
          </form>
        )}
        <ErrorText error={create.error} />
        <div className="label mt-4 px-1">Project</div>
        {shared.map((a) => <DocLink key={a.id} a={a} active={selected?.id === a.id} onClick={() => setPath(a.path)} />)}
      </div>
      <div className="min-h-0 min-w-0 flex-1">
        {selected && project.data ? <DocEditor key={selected.id} artifactId={selected.id} canEdit={canEdit} projectId={project.data.id} workItemId={w.id}
          onDeleted={() => { queryClient.invalidateQueries({ queryKey: ['item', w.id] }); setPath(''); }} /> : <div className="p-6"><Empty>No documents yet.</Empty></div>}
      </div>
    </div>
  );
}

function DocLink({ a, active, onClick }: { a: WorkItem['artifacts'][number]; active: boolean; onClick: () => void }) {
  const unread = a.my_read_version == null || a.my_read_version < a.version;
  return (
    <button onClick={onClick} className={`flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left font-mono text-xs ${active ? 'bg-stone-900 text-white' : 'hover:bg-stone-100'}`}>
      <FileText size={12} className="shrink-0 opacity-60" /><span className="truncate">{a.path}</span>
      {unread && a.version > 0 && <span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" title="Changed since you last read it" />}
    </button>
  );
}

// ---------------- Thread ----------------

/** The work item's conversation with the team and the elephant. Also the chat in the workspace. */
export function Thread({ w, canEdit, compact }: { w: WorkItem; canEdit: boolean; compact?: boolean }) {
  const skills = ['', 'grill', 'frame-problem', 'shape-pitch', 'premortem', 'example-map', 'model-domain', 'spike', 'do-less', 'status-brief'];
  const msgs = useQuery({ queryKey: ['messages', w.id], queryFn: () => api<any[]>(`/api/work-items/${w.id}/messages`) });
  const key = useProjectKey();
  const runs = useQuery({ queryKey: ['runs', key, w.id], queryFn: () => api<Run[]>(`/api/projects/${key}/runs?workItem=${w.id}`) });
  const pendingChat = (runs.data ?? []).find((r) => r.status === 'running' && r.agent === 'elephant' && !r.step_id && !r.context?.target);
  const live = useRunText(pendingChat?.id);
  const [body, setBody] = useState('');
  const [ask, setAsk] = useState(true);
  const [skill, setSkill] = useState(w.stage === 'discover' ? 'grill' : '');
  const [saving, setSaving] = useState<any>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [msgs.data?.length, !!pendingChat, live.length > 0]);
  const send = useMutation({
    mutationFn: () => api(`/api/work-items/${w.id}/messages`, { body: { body, ask: ask ? { skill: skill || undefined } : undefined } }),
    onSuccess: () => { setBody(''); queryClient.invalidateQueries({ queryKey: ['messages', w.id] }); queryClient.invalidateQueries({ queryKey: ['runs'] }); },
  });
  return (
    <div className={`mx-auto flex h-full max-w-3xl flex-col ${compact ? 'px-3 pt-3 sm:px-4' : 'p-3 sm:p-4'}`}>
      <p className={`mb-3 text-xs text-stone-500 ${compact ? 'hidden sm:block' : ''}`}>The thread is where people think together with the <b>elephant</b> (the agent that holds context). Reviewers (goldfish) and builders never see it, so decisions must be saved into artifacts.</p>
      <div className="flex-1 space-y-3">
        {msgs.data?.length === 0 && <Empty>Start with an idea or a question. With "Ask the elephant" on, it replies using the chosen skill (grill asks one question at a time).</Empty>}
        {msgs.data?.map((m) => (
          <div key={m.id} className={`flex gap-2 ${m.agent && !m.user_id ? '' : ''}`}>
            {m.agent && !m.user_id ? <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-stone-900 text-white"><Bot size={14} /></span> : <Avatar name={m.user_name ?? '?'} size={28} />}
            <div className={`min-w-0 flex-1 rounded-lg px-3 py-2 ${m.agent ? 'bg-white ring-1 ring-stone-200' : 'bg-amber-50'}`}>
              <div className="mb-0.5 flex items-center gap-2 text-xs text-stone-500"><b className="text-stone-700">{m.agent && !m.user_id ? m.agent : m.user_name}{m.agent === 'harness' ? ' (via harness)' : ''}</b>{timeAgo(m.created_at)}
                {canEdit && <button className="ml-auto underline" onClick={() => setSaving(m)}><Save size={11} className="inline" /> Save to artifact</button>}
              </div>
              <Markdown>{m.body}</Markdown>
              {m.actions && <Proposal messageId={m.id} actions={m.actions} status={m.actions_status} claimedAt={m.actions_claimed_at} projectKey={key} canEdit={canEdit} onChanged={() => queryClient.invalidateQueries({ queryKey: ['messages', w.id] })} />}
            </div>
          </div>
        ))}
        {pendingChat && <div className="flex gap-2"><span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-stone-900 text-white"><Bot size={14} /></span><div className="min-w-0 flex-1 rounded-lg bg-white px-3 py-2 ring-1 ring-stone-200">{live ? <LiveReply text={live} /> : <Spinner />}</div></div>}
      </div>
      {canEdit && (
        <form className={`sticky bottom-0 mt-4 space-y-2 rounded-lg border border-stone-200 bg-white p-2 shadow-sm ${compact ? 'mb-3 pb-safe' : ''}`} onSubmit={(e) => { e.preventDefault(); if (body.trim()) send.mutate(); }}>
          <textarea className="input resize-none border-0 focus:ring-0" rows={compact ? 2 : 3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write to the team, or ask the elephant…"
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && body.trim()) send.mutate(); }} />
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={ask} onChange={(e) => setAsk(e.target.checked)} />Ask the elephant</label>
            {ask && <select className="input w-auto py-1 text-xs" value={skill} onChange={(e) => setSkill(e.target.value)} aria-label="Skill">{skills.map((s) => <option key={s} value={s}>{s || 'no skill'}</option>)}</select>}
            <button className="btn btn-primary ml-auto" disabled={send.isPending || !body.trim()}><Send size={14} />Send</button>
          </div>
          <ErrorText error={send.error} />
        </form>
      )}
      {/* After the sticky composer, so scrolling to it leaves the newest message above the composer. */}
      <div ref={end} />
      {saving && <SaveToArtifact w={w} message={saving} onClose={() => setSaving(null)} />}
    </div>
  );
}

function SaveToArtifact({ w, message, onClose }: { w: WorkItem; message: { id: string }; onClose: () => void }) {
  const [path, setPath] = useState('brief.md');
  const [mode, setMode] = useState<'append' | 'replace'>('append');
  const save = useMutation({ mutationFn: () => api(`/api/messages/${message.id}/save`, { body: { path, mode } }), onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['item', w.id] }); onClose(); } });
  const paths = [...new Set([...w.flow.steps.map((s) => s.artifact).filter((p): p is string => !!p && !p.includes('{')), ...w.artifacts.filter((a) => a.work_item_id).map((a) => a.path)])];
  return (
    <Modal title="Save to artifact" onClose={onClose}>
      <div className="space-y-3">
        <input className="input font-mono" list="paths" value={path} onChange={(e) => setPath(e.target.value)} />
        <datalist id="paths">{paths.map((p) => <option key={p} value={p} />)}</datalist>
        <div className="flex gap-3 text-sm"><label><input type="radio" checked={mode === 'append'} onChange={() => setMode('append')} /> Append</label><label><input type="radio" checked={mode === 'replace'} onChange={() => setMode('replace')} /> Replace</label></div>
        <ErrorText error={save.error} />
        <div className="flex justify-end gap-2"><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={() => save.mutate()}>Save as new version</button></div>
      </div>
    </Modal>
  );
}

// ---------------- Runs & links ----------------

const WORK_LINKS = ['github_pr', 'github_issue', 'bitbucket_pr', 'bitbucket_issue'];

function RunsTab({ w }: { w: WorkItem }) {
  const key = useProjectKey();
  const runs = useQuery({ queryKey: ['runs', key, w.id], queryFn: () => api<Run[]>(`/api/projects/${key}/runs?workItem=${w.id}`) });
  return (
    <div className="mx-auto max-w-4xl space-y-3 p-5">
      {runs.data?.length === 0 && <Empty>No agent runs yet. Run an agent from a step.</Empty>}
      {runs.data?.map((r) => <RunCard key={r.id} run={r} />)}
    </div>
  );
}

function LinksTab({ w, canEdit }: { w: WorkItem; canEdit: boolean }) {
  const key = useProjectKey();
  const inv = () => queryClient.invalidateQueries({ queryKey: ['item', w.id] });
  const refs = w.links.filter((l) => !WORK_LINKS.includes(l.kind));
  const work = w.links.filter((l) => WORK_LINKS.includes(l.kind));
  const repos = w.sources.filter((s) => s.kind === 'github' || s.kind === 'bitbucket');
  const workSources = w.sources.filter((s) => s.purposes.includes('work'));
  const trackers = w.sources.filter((s) => s.purposes.includes('tracker'));
  const [repo, setRepo] = useState(repos[0]?.name ?? '');
  const [prRef, setPrRef] = useState('');
  const [prKind, setPrKind] = useState<'pr' | 'issue'>('pr');
  const repoKind = repos.find((r) => r.name === repo)?.kind ?? 'github';
  const attach = useMutation({ mutationFn: (b: object) => api(`/api/work-items/${w.id}/links`, { body: b }), onSuccess: inv });
  const linkPr = useMutation({ mutationFn: () => api(`/api/work-items/${w.id}/links`, { body: { source: repo, kind: `${repoKind}_${prKind}`, ref: prRef } }), onSuccess: () => { setPrRef(''); inv(); } });
  const push = useMutation({ mutationFn: (b: { source: string; children: boolean }) => api(`/api/work-items/${w.id}/push`, { body: b }), onSuccess: inv });
  const refresh = useMutation({ mutationFn: (id: string) => api(`/api/links/${id}/refresh`, { body: {} }), onSuccess: inv });
  const del = useMutation({ mutationFn: (id: string) => api(`/api/links/${id}`, { method: 'DELETE' }), onSuccess: inv });
  const areas = useMutation({ mutationFn: (a: string[]) => api(`/api/work-items/${w.id}`, { method: 'PATCH', body: { areas: a } }), onSuccess: inv });
  const prs = useQuery({ queryKey: ['prs', key, repo], queryFn: () => api<any[]>(`/api/projects/${key}/sources/${repos.find((r) => r.name === repo)!.id}/prs`), enabled: !!repo && prKind === 'pr', retry: false });
  return (
    <div className="mx-auto max-w-3xl space-y-5 p-5">
      {w.sources.length === 0 && <Empty>No sources connected. Connect repositories, Jira and Confluence under <Link className="underline" to={`/p/${key}/sources`}>Sources</Link>.</Empty>}

      {workSources.length > 0 && (
        <section className="card p-4">
          <div className="flex items-center gap-2 font-medium"><GitBranch size={15} />Where the work happens</div>
          <p className="mb-2 text-xs text-stone-500">Agents and harnesses change code or tickets only here. Empty means it inherits: now <b>{w.effective_areas.areas.join(', ') || 'nothing'}</b> from {w.effective_areas.from}.</p>
          <div className="flex flex-wrap gap-3">
            {workSources.map((s) => (
              <label key={s.id} className="flex items-center gap-1.5 text-sm">
                <input type="checkbox" disabled={!canEdit} checked={w.areas.includes(s.name)} onChange={(e) => areas.mutate(e.target.checked ? [...w.areas, s.name] : w.areas.filter((x) => x !== s.name))} />
                {s.name} <span className="text-xs text-stone-400">{s.kind}</span>
              </label>
            ))}
          </div>
          <ErrorText error={areas.error} />
        </section>
      )}

      <section>
        <h2 className="label flex items-center gap-1"><BookOpen size={13} />References: specs, pages, files and issues agents can read</h2>
        <div className="card divide-y divide-stone-100">
          {refs.length === 0 && <p className="p-4 text-sm text-stone-500">Attach the Confluence pages, repo files or Jira issues this work builds on. Agents on this item and everything under it read the ones marked "for agents". Import one to make it a Helion document (a spec the gates and the goldfish can use).</p>}
          {refs.map((l) => <ReferenceRow key={l.id} l={l} canEdit={canEdit} invalidate={inv} />)}
        </div>
        {w.inherited_refs.length > 0 && (
          <div className="mt-2 rounded-md bg-stone-50 p-3 text-xs text-stone-600">
            <div className="mb-1 font-medium">Also read by agents here, from above:</div>
            {w.inherited_refs.map((r) => (
              <div key={r.id} className={r.in_context ? '' : 'text-stone-400 line-through'}>
                <a className="underline" href={r.url} target="_blank" rel="noreferrer">{r.title}</a> <span className="text-stone-400">· {r.source ?? 'url'} · on {r.origin}</span>
              </div>
            ))}
          </div>
        )}
        {canEdit && w.sources.some((s) => s.kind !== 'bitbucket' || s.purposes.includes('context')) && (
          <div className="card mt-3 p-4"><ReferencePicker sources={w.sources} onAttach={(b) => attach.mutate(b)} pending={attach.isPending} error={attach.error} /></div>
        )}
      </section>

      <section>
        <h2 className="label flex items-center gap-1"><GitPullRequest size={13} />Pull requests and issues</h2>
        <div className="card divide-y divide-stone-100">
          {work.length === 0 && <p className="p-4 text-sm text-stone-500">Nothing linked. Link the pull request so the goldfish can verify the diff.</p>}
          {work.map((l) => (
            <div key={l.id} className="flex items-center gap-2 p-3 text-sm">
              {l.kind.endsWith('_pr') ? <GitPullRequest size={14} /> : <Link2 size={14} />}
              {l.source && <span className="chip bg-stone-100 text-stone-600">{l.source}</span>}
              <a className="min-w-0 flex-1 truncate underline" href={l.url} target="_blank" rel="noreferrer">#{l.external_id} {l.title}</a>
              <span className="chip bg-stone-100">{l.state}</span>
              <button className="btn btn-ghost p-1" onClick={() => refresh.mutate(l.id)} title="Refresh"><RefreshCw size={13} /></button>
              {canEdit && <button className="btn btn-ghost p-1" onClick={() => del.mutate(l.id)} title="Unlink"><Trash2 size={13} /></button>}
            </div>
          ))}
        </div>
        <ErrorText error={refresh.error} />
        {canEdit && repos.length > 0 && (
          <form className="card mt-3 flex flex-wrap gap-2 p-4" onSubmit={(e) => { e.preventDefault(); linkPr.mutate(); }}>
            <select className="input w-auto" value={repo} onChange={(e) => setRepo(e.target.value)} aria-label="Repository">{repos.map((r) => <option key={r.id} value={r.name}>{r.name}</option>)}</select>
            <select className="input w-auto" value={prKind} onChange={(e) => setPrKind(e.target.value as 'pr' | 'issue')}><option value="pr">pull request</option>{repoKind === 'github' && <option value="issue">issue</option>}</select>
            <input className="input min-w-40 flex-1" list="open-prs" placeholder="number or URL" value={prRef} onChange={(e) => setPrRef(e.target.value)} />
            <datalist id="open-prs">{prs.data?.map((p) => <option key={p.external_id} value={p.external_id}>{p.title}</option>)}</datalist>
            <button className="btn btn-primary" disabled={!prRef}>Link</button>
            <div className="w-full"><ErrorText error={linkPr.error} /></div>
          </form>
        )}
      </section>

      {canEdit && trackers.length > 0 && (
        <section className="card space-y-2 p-4">
          <div className="font-medium">Push to a tracker</div>
          <p className="text-sm text-stone-600">Creates an issue with the ticket or spec and a link back here. Helion stays the source of truth for artifacts and gates.</p>
          <div className="flex flex-wrap gap-2">
            {trackers.map((t) => (
              <span key={t.id} className="flex gap-1">
                <button className="btn" disabled={push.isPending} onClick={() => push.mutate({ source: t.name, children: false })}>{t.name}</button>
                {w.children.length > 0 && <button className="btn" disabled={push.isPending} onClick={() => push.mutate({ source: t.name, children: true })}>{t.name} + children</button>}
              </span>
            ))}
          </div>
          <ErrorText error={push.error} />
        </section>
      )}
    </div>
  );
}
