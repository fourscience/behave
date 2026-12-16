import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMutation } from '@tanstack/react-query';
import { Plus, RotateCcw, Save } from 'lucide-react';
import { api } from '../lib/api.ts';
import { queryClient } from '../lib/query.ts';
import { useProject, useProjectKey } from '../lib/hooks.ts';
import { useLibrary } from '../lib/flows.ts';
import { ErrorText, Markdown, PageHeader, RoleChip, Tabs } from '../components/ui.tsx';
import type { Flow, LibraryItem } from '../lib/types.ts';

type T = 'skill' | 'agent' | 'flow' | 'prompt';
const TEMPLATES: Record<T, (n: string) => string> = {
  skill: (n) => `---\nname: ${n}\ndescription: What it does, and exactly when to use it (trigger phrases). Say when not to use it.\n---\n# ${n}\n\nLineage: where this comes from.\n\n## Steps\n1. …\n\n## Output\n\`artifact.md\`\n\n## Done when\n…\n\n## Guards against\n…\n`,
  agent: (n) => `---\nname: ${n}\ndescription: Why this context boundary exists and when to use it.\ntools: [read, search]\ntier: mid\nclaude_model: sonnet\ntargets: [claude, copilot]\n---\nYou are the ${n}.\n`,
  flow: (n) => JSON.stringify({ key: n, name: n, tier: 'lite', when: 'When to use this flow', steps: [{ id: 'ticket', stage: 'build', title: 'Ticket', kind: 'doc', owners: ['dev'], artifact: 'ticket.md' }, { id: 'g3', stage: 'build', title: 'G3 Merge', kind: 'gate', owners: ['dev'], gate: { key: 'G3', signers: ['dev'], evidence: ['ticket.md'] } }] }, null, 2),
  prompt: () => '',
};

export function LibraryPage() {
  const key = useProjectKey();
  const project = useProject();
  const [params, setParams] = useSearchParams();
  const type = (params.get('type') as T) ?? 'skill';
  const lib = useLibrary(type);
  const name = params.get('name') ?? lib.data?.[0]?.name;
  const item = lib.data?.find((i) => i.name === name);
  const isAdmin = project.data?.me.access === 'admin';
  const [creating, setCreating] = useState('');
  return (
    <div className="flex h-full flex-col">
      <div className="bg-white px-4 pt-4 sm:px-6 sm:pt-5">
        <PageHeader title="Library" subtitle="Skills, agents, flows and house rules. Roles (their cards and where they join the flows) live under People & roles. Built-ins come from the toolkit; customize any of them for this project, then export them to your repo for Claude Code and Copilot." />
        <Tabs<T> value={type} onChange={(t) => setParams({ type: t })} tabs={[{ id: 'skill', label: 'Skills' }, { id: 'agent', label: 'Agents' }, { id: 'flow', label: 'Flows' }, { id: 'prompt', label: 'House rules & prompts' }]} />
      </div>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className="max-h-40 w-full shrink-0 overflow-auto border-b border-stone-200 bg-white p-2 md:max-h-none md:w-64 md:border-b-0 md:border-r">
          {lib.data?.map((i) => (
            <button key={i.name} onClick={() => setParams({ type, name: i.name })} className={`mb-0.5 block w-full rounded px-2 py-1.5 text-left ${i.name === name ? 'bg-stone-900 text-white' : 'hover:bg-stone-100'}`}>
              <div className="flex items-center gap-1 font-mono text-xs">{i.name}{!i.builtin && <span className="ml-auto rounded bg-amber-200 px-1 text-[10px] text-amber-900">custom</span>}</div>
              <div className={`line-clamp-2 text-[11px] ${i.name === name ? 'text-stone-300' : 'text-stone-500'}`}>{i.description}</div>
            </button>
          ))}
          {isAdmin && type !== 'prompt' && (
            <form className="mt-2 flex gap-1" onSubmit={(e) => { e.preventDefault(); if (creating) setParams({ type, name: creating, new: '1' }); }}>
              <input className="input py-1 font-mono text-xs" placeholder={`new-${type}`} value={creating} onChange={(e) => setCreating(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))} />
              <button className="btn px-2" aria-label="New"><Plus size={13} /></button>
            </form>
          )}
        </div>
        <div className="min-w-0 flex-1 overflow-auto">
          {name && (item || params.get('new')) && (
            <Editor key={`${type}:${name}:${item?.updated_at}`} type={type} name={name} item={item} isAdmin={isAdmin} projectKey={key}
              initial={item?.content ?? TEMPLATES[type](name)} />
          )}
        </div>
      </div>
    </div>
  );
}

function Editor({ type, name, item, isAdmin, projectKey, initial }: { type: T; name: string; item?: LibraryItem; isAdmin: boolean; projectKey: string; initial: string }) {
  const [content, setContent] = useState(initial);
  const [view, setView] = useState<'preview' | 'source'>(type === 'flow' ? 'preview' : 'source');
  useEffect(() => setContent(initial), [initial]);
  const inv = () => queryClient.invalidateQueries({ queryKey: ['library'] });
  const save = useMutation({ mutationFn: () => api(`/api/projects/${projectKey}/library/${type}/${name}`, { method: 'PUT', body: { content } }), onSuccess: inv });
  const reset = useMutation({ mutationFn: () => api(`/api/projects/${projectKey}/library/${type}/${name}`, { method: 'DELETE' }), onSuccess: inv });
  let flow: Flow | null = null;
  // Unedited, the preview shows the flow as the project runs it: role rules (People & roles) included.
  const ruled = type === 'flow' && content === initial && !!item?.effective && item.effective !== JSON.stringify(JSON.parse(initial));
  if (type === 'flow') try { flow = JSON.parse(ruled ? item!.effective! : content); } catch { flow = null; }
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-stone-200 bg-white px-4 py-2">
        <span className="font-mono text-sm font-medium">{type}/{name}</span>
        {item?.builtin && <span className="chip bg-stone-100 text-stone-600">built-in</span>}
        {item && !item.builtin && <span className="chip bg-amber-100 text-amber-900">customized for this project</span>}
        <div className="ml-auto flex flex-wrap justify-end gap-2">
          <div className="flex rounded-md border border-stone-300 p-0.5 text-xs">
            <button className={`rounded px-2 py-0.5 ${view === 'preview' ? 'bg-stone-200' : ''}`} onClick={() => setView('preview')}>Preview</button>
            <button className={`rounded px-2 py-0.5 ${view === 'source' ? 'bg-stone-200' : ''}`} onClick={() => setView('source')}>Source</button>
          </div>
          {isAdmin && item && !item.builtin && <button className="btn" onClick={() => confirm('Reset to the built-in version?') && reset.mutate()}><RotateCcw size={13} />Reset to built-in</button>}
          {isAdmin && <button className="btn btn-primary" disabled={content === initial && !!item && !item.builtin === true} onClick={() => save.mutate()}><Save size={13} />{item?.builtin ? 'Save as project version' : 'Save'}</button>}
        </div>
      </div>
      <div className="px-4"><ErrorText error={save.error ?? reset.error} /></div>
      {!isAdmin && <p className="bg-stone-100 px-4 py-1.5 text-xs text-stone-500">Read-only: project admins customize the library.</p>}
      <div className="min-h-0 flex-1 overflow-auto">
        {view === 'source' ? (
          <textarea className="h-full min-h-[60vh] w-full resize-none border-0 p-4 font-mono text-[13px] outline-none" value={content} readOnly={!isAdmin} onChange={(e) => setContent(e.target.value)} spellCheck={false} aria-label="Source" />
        ) : type === 'flow' ? (flow ? <>{ruled && view === 'preview' && <p className="bg-indigo-50 px-4 py-1.5 text-xs text-indigo-900">Includes the steps, owners and signers your roles' flow rules add (People &amp; roles). The source holds the flow as written.</p>}<FlowPreview flow={flow} doc={item?.meta?.doc} /></> : <p className="p-4 text-rose-700">Invalid JSON</p>) : <div className="max-w-3xl p-6"><Markdown>{content.replace(/^---[\s\S]*?---\n/, '')}</Markdown></div>}
      </div>
    </div>
  );
}

function FlowPreview({ flow, doc }: { flow: Flow; doc?: string }) {
  return (
    <div className="grid gap-6 p-4 sm:p-6 lg:grid-cols-2">
      <div className="min-w-0">
        <h2 className="font-semibold">{flow.name}</h2>
        <p className="mb-4 text-sm text-stone-500">{flow.when} · default tier {flow.tier}</p>
        <ol className="space-y-1.5">
          {flow.steps.map((s, i) => (
            <li key={s.id} className={`card flex items-start gap-3 p-2.5 ${s.kind === 'gate' ? 'border-amber-300 bg-amber-50' : ''}`}>
              <span className="w-5 text-right font-mono text-xs text-stone-400">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">{s.title} {s.optional && <span className="text-xs font-normal text-stone-400">optional</span>}</div>
                <div className="break-words text-xs text-stone-500">{s.stage} · {s.kind}{s.skill ? ` · ${s.skill}` : ''}{s.agent ? ` · ${s.agent}` : ''}{s.artifact ? ` → ${s.artifact}` : ''}</div>
                {s.gate && <div className="mt-1 text-xs">Signers: {s.gate.signers.join(', ').toUpperCase()}{s.gate.peer ? ' · peer' : ''}{s.gate.review ? ' · needs goldfish' : ''}</div>}
              </div>
              <div className="flex max-w-24 shrink-0 flex-wrap justify-end gap-0.5 sm:max-w-none">{s.owners.map((r) => <RoleChip key={r} role={r} />)}</div>
            </li>
          ))}
        </ol>
      </div>
      {doc && <div className="card h-fit min-w-0 p-4"><Markdown>{doc.replace(/^---[\s\S]*?---\n/, '')}</Markdown></div>}
    </div>
  );
}
