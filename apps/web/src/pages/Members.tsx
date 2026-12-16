import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, Link2, Plus, Trash2, UserCog } from 'lucide-react';
import { api } from '../lib/api.ts';
import { queryClient } from '../lib/query.ts';
import { useMe, useMeta, useProject, useProjectKey } from '../lib/hooks.ts';
import { Avatar, ErrorText, Markdown, PageHeader, ROLE_COLOR, RoleChip, roleDef } from '../components/ui.tsx';
import { useFlows, useLibrary } from '../lib/flows.ts';
import type { Access, Role, RoleColor, RoleDef, RoleRules } from '../lib/types.ts';
import { CopyBlock } from './Profile.tsx';

type RoleUse = { flow: string; step: string; title: string; as: 'signer' | 'optional signer' | 'owner' };
type RolesData = {
  roles: RoleDef[];
  usage: Record<string, { flows: RoleUse[]; ruled: RoleUse[]; members: number; invites: number }>;
  suggestions: (RoleDef & { preset: boolean })[];
};
const COLORS = Object.keys(ROLE_COLOR) as RoleColor[];
const EMPTY = { key: '', label: '', name: '', description: '', color: 'stone' as RoleColor };

export function MembersPage() {
  const key = useProjectKey();
  const project = useProject();
  const me = useMe();
  const matrix = useLibrary('prompt');
  const data = useQuery({ queryKey: ['members', key], queryFn: () => api<{ members: any[]; invites: any[] }>(`/api/projects/${key}/members`) });
  const isAdmin = project.data?.me.access === 'admin';
  const inv = () => queryClient.invalidateQueries({ queryKey: ['members'] });
  const update = useMutation({ mutationFn: (m: { id: string; access: Access; roles: Role[] }) => api(`/api/projects/${key}/members/${m.id}`, { method: 'PUT', body: { access: m.access, roles: m.roles } }), onSuccess: () => { inv(); queryClient.invalidateQueries({ queryKey: ['project'] }); queryClient.invalidateQueries({ queryKey: ['roles'] }); } });
  const remove = useMutation({ mutationFn: (id: string) => api(`/api/projects/${key}/members/${id}`, { method: 'DELETE' }), onSuccess: inv });
  const [invite, setInvite] = useState({ email: '', access: 'editor' as Access, roles: [] as Role[] });
  const createInvite = useMutation({ mutationFn: () => api(`/api/projects/${key}/invites`, { body: { ...invite, email: invite.email || undefined } }), onSuccess: inv });
  const roles = project.data?.roles ?? [];
  const label = (r: Role) => roleDef(roles, r).label;
  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6">
      <PageHeader title="People & roles" subtitle="Access decides what you may change. Roles decide which gates you sign and which steps wait for you. One person can wear several hats, and each project defines its own roles." />
      <div data-x-scroll className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-stone-50 text-left text-xs uppercase text-stone-500">
            <tr><th className="sticky left-0 z-10 bg-stone-50 p-3">Person</th><th className="p-3">Access</th>{roles.map((r) => <th key={r.key} className="p-3 text-center normal-case"><RoleChip role={r.key} /></th>)}<th /></tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {data.data?.members.map((m) => (
              <tr key={m.id}>
                <td className="sticky left-0 z-10 max-w-40 bg-white p-3 sm:max-w-none"><div className="flex items-center gap-2"><Avatar name={m.name} size={26} /><div className="min-w-0 break-words"><div className="font-medium">{m.name}{m.id === me.data?.user?.id && ' (you)'}</div><div className="text-xs text-stone-500">{m.email}</div></div></div></td>
                <td className="p-3">
                  <select className="input w-auto py-1" disabled={!isAdmin} value={m.access} onChange={(e) => update.mutate({ id: m.id, access: e.target.value as Access, roles: m.roles })}>
                    <option value="admin">admin</option><option value="editor">editor</option><option value="viewer">viewer</option>
                  </select>
                </td>
                {roles.map(({ key: r, name }) => (
                  <td key={r} className="p-3 text-center">
                    <input type="checkbox" aria-label={`${m.name} ${name}`} disabled={!isAdmin} checked={m.roles.includes(r)}
                      onChange={(e) => update.mutate({ id: m.id, access: m.access, roles: e.target.checked ? [...m.roles, r] : m.roles.filter((x: Role) => x !== r) })} />
                  </td>
                ))}
                <td className="p-3 text-right">{isAdmin && m.id !== me.data?.user?.id && <button className="btn btn-ghost p-1" onClick={() => confirm(`Remove ${m.name}?`) && remove.mutate(m.id)} aria-label="Remove"><Trash2 size={14} /></button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ErrorText error={update.error} />
      {isAdmin && (
        <div className="card mt-6 space-y-3 p-4">
          <h2 className="flex items-center gap-2 font-semibold"><Link2 size={16} />Invite</h2>
          <div className="flex flex-wrap items-center gap-3">
            <input className="input w-full sm:w-64" placeholder="email (optional, for your records)" value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} />
            <select className="input w-auto" value={invite.access} onChange={(e) => setInvite({ ...invite, access: e.target.value as Access })}><option value="editor">editor</option><option value="viewer">viewer</option><option value="admin">admin</option></select>
            {roles.map(({ key: r }) => <label key={r} className="flex items-center gap-1 text-sm"><input type="checkbox" checked={invite.roles.includes(r)} onChange={(e) => setInvite({ ...invite, roles: e.target.checked ? [...invite.roles, r] : invite.roles.filter((x) => x !== r) })} />{label(r)}</label>)}
            <button className="btn btn-primary" onClick={() => createInvite.mutate()}>Create invite link</button>
          </div>
          <ErrorText error={createInvite.error} />
          {data.data?.invites.map((i) => (
            <div key={i.id} className="text-sm">
              <div className="mb-1 text-xs text-stone-500">{i.email ?? 'anyone with the link'} · {i.access} · {i.roles.map(label).join(', ') || 'no roles'}</div>
              <CopyBlock text={`${location.origin}/invite/${i.token}`} />
            </div>
          ))}
        </div>
      )}
      <RolesEditor projectKey={key} isAdmin={isAdmin} />
      <div className="card mt-6 p-4">
        <Markdown>{matrix.data?.find((m) => m.name === 'roles-matrix')?.content ?? ''}</Markdown>
      </div>
    </div>
  );
}

/** The project's roles: start from the suggested preset, then rename, add and remove. */
function RolesEditor({ projectKey, isAdmin }: { projectKey: string; isAdmin: boolean }) {
  const data = useQuery({ queryKey: ['roles', projectKey], queryFn: () => api<RolesData>(`/api/projects/${projectKey}/roles`) });
  const refresh = () => ['roles', 'project', 'members', 'projects'].forEach((k) => queryClient.invalidateQueries({ queryKey: [k] }));
  const save = useMutation({ mutationFn: ({ key, ...patch }: Partial<RoleDef> & { key: string }) => api(`/api/projects/${projectKey}/roles/${key}`, { method: 'PATCH', body: patch }), onSuccess: refresh });
  const add = useMutation({ mutationFn: (r: Omit<RoleDef, 'position'>) => api(`/api/projects/${projectKey}/roles`, { body: r }), onSuccess: () => { refresh(); setDraft(EMPTY); } });
  const del = useMutation({ mutationFn: (key: string) => api(`/api/projects/${projectKey}/roles/${key}`, { method: 'DELETE' }), onSuccess: refresh });
  const [draft, setDraft] = useState(EMPTY);
  const [open, setOpen] = useState<string | null>(null);
  const d = data.data;
  return (
    <div className="card mt-6 p-4">
      <h2 className="flex items-center gap-2 font-semibold"><UserCog size={16} />Roles in this project</h2>
      <p className="mb-3 text-sm text-stone-500">
        The project started from the suggested preset. Flows refer to roles by key: a gate is signed by people holding its signer roles.
        A role that still signs a gate cannot be removed; change the flow in the Library first.
        Each role has one definition here: its card, and <b>flow rules</b> that add it to every flow (sign a gate, own a stage, produce an artifact).
      </p>
      <div className="divide-y divide-stone-100">
        {d?.roles.map((r) => {
          const use = d.usage[r.key];
          const signs = (use?.flows ?? []).filter((u) => u.as === 'signer');
          const other = (use?.flows ?? []).filter((u) => u.as !== 'signer');
          return (
            <div key={r.key} className="grid gap-2 py-3 md:grid-cols-[7rem_1fr_auto]">
              <div className="flex items-start gap-2">
                <RoleChip role={r.key} defs={d.roles} />
                <code className="text-xs text-stone-400">{r.key}</code>
              </div>
              <div className="space-y-1.5">
                {isAdmin ? (
                  <>
                    <div className="flex flex-wrap gap-2">
                      <input className="input w-24 py-1" aria-label={`${r.key} label`} defaultValue={r.label} onBlur={(e) => e.target.value !== r.label && save.mutate({ key: r.key, label: e.target.value })} />
                      <input className="input w-full py-1 sm:w-56" aria-label={`${r.key} name`} defaultValue={r.name} onBlur={(e) => e.target.value !== r.name && save.mutate({ key: r.key, name: e.target.value })} />
                      <ColorPick value={r.color} onChange={(color) => save.mutate({ key: r.key, color })} />
                    </div>
                    <input className="input py-1 text-xs" aria-label={`${r.key} description`} placeholder="What this role does here (agents and the role card show it)" defaultValue={r.description} onBlur={(e) => e.target.value !== r.description && save.mutate({ key: r.key, description: e.target.value })} />
                  </>
                ) : (
                  <div><div className="text-sm font-medium">{r.name}</div><div className="text-xs text-stone-500">{r.description}</div></div>
                )}
                <div className="text-xs text-stone-500">
                  {use?.members ?? 0} {use?.members === 1 ? 'person' : 'people'}
                  {signs.length > 0 && <> · signs {[...new Set(signs.map((u) => u.title))].join(', ')}</>}
                  {other.length > 0 && <> · also in {new Set(other.map((u) => u.flow)).size} flow(s) as owner or optional signer</>}
                  {(use?.ruled.length ?? 0) > 0 && <> · its rules add it to {use!.ruled.length} step(s)</>}
                  {!use?.flows.length && !use?.ruled.length && <> · no flow uses it yet</>}
                </div>
                <button className="flex items-center gap-1 text-xs text-stone-600 underline" onClick={() => setOpen(open === r.key ? null : r.key)}>
                  {open === r.key ? <ChevronDown size={12} /> : <ChevronRight size={12} />}Card &amp; flow rules
                </button>
                {open === r.key && <RoleDetails role={r} isAdmin={isAdmin} ruled={use?.ruled ?? []} onSave={(patch) => save.mutate({ key: r.key, ...patch })} />}
              </div>
              {isAdmin && (
                <button className="btn btn-ghost h-fit p-1 disabled:opacity-30" aria-label={`Remove ${r.name}`} disabled={signs.length > 0}
                  title={signs.length ? `Signs ${signs.map((u) => `${u.title} (${u.flow})`).join(', ')}` : 'Remove this role'}
                  onClick={() => confirm(`Remove the ${r.name} role? ${use?.members ? `${use.members} people lose it.` : ''}`) && del.mutate(r.key)}>
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          );
        })}
      </div>
      <ErrorText error={save.error ?? del.error} />
      {isAdmin && d && (
        <div className="mt-4 space-y-3 border-t border-stone-100 pt-4">
          {d.suggestions.length > 0 && (
            <div>
              <div className="label">Suggested roles</div>
              <div className="flex flex-wrap gap-2">
                {d.suggestions.map((s) => (
                  <button key={s.key} className="btn py-1 text-xs" title={s.description} onClick={() => add.mutate(s)}>
                    <Plus size={12} />{s.name}{s.preset && <span className="text-stone-400">preset</span>}
                  </button>
                ))}
              </div>
            </div>
          )}
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(draft); }}>
            <div><label className="label">Key</label><input className="input w-28 py-1 font-mono" placeholder="sec" required value={draft.key} onChange={(e) => setDraft({ ...draft, key: e.target.value.toLowerCase(), label: draft.label || e.target.value.slice(0, 4) })} /></div>
            <div><label className="label">Label</label><input className="input w-24 py-1" placeholder="Sec" required value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} /></div>
            <div><label className="label">Name</label><input className="input w-48 py-1" placeholder="Security reviewer" required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></div>
            <div><label className="label">Color</label><ColorPick value={draft.color} onChange={(color) => setDraft({ ...draft, color })} /></div>
            <div className="min-w-48 flex-1"><label className="label">Description</label><input className="input py-1" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></div>
            <button className="btn btn-primary" disabled={add.isPending}><Plus size={14} />Add role</button>
          </form>
          <ErrorText error={add.error} />
        </div>
      )}
    </div>
  );
}

function ColorPick({ value, onChange }: { value: RoleColor; onChange: (c: RoleColor) => void }) {
  return (
    <div className="flex items-center gap-1" role="radiogroup" aria-label="Color">
      {COLORS.map((c) => (
        <button type="button" key={c} role="radio" aria-checked={value === c} aria-label={c} onClick={() => onChange(c)}
          className={`h-5 w-5 rounded-full ${ROLE_COLOR[c].split(' ')[0]} ${value === c ? 'ring-2 ring-stone-900 ring-offset-1 ring-offset-white' : ''}`} />
      ))}
    </div>
  );
}

const NO_RULES: RoleRules = { signs: [], maySign: [], ownsStages: [], produces: [], flows: [], context: [] };

/** A role's card and the rules that add it to every flow of the project. */
function RoleDetails({ role, isAdmin, ruled, onSave }: { role: RoleDef; isAdmin: boolean; ruled: RoleUse[]; onSave: (p: Partial<RoleDef>) => void }) {
  const meta = useMeta();
  const { flows } = useFlows();
  const [card, setCard] = useState(role.card ?? '');
  const [rules, setRules] = useState<RoleRules>({ ...NO_RULES, ...role.rules });
  const [produce, setProduce] = useState({ path: '', stage: 'specify' });
  const [keep, setKeep] = useState('');
  const kept = rules.context ?? [];
  const gates = [...new Set(['G1', 'G2', 'G3', 'G4', 'G5', ...Object.keys(meta.data?.gates ?? {})])];
  const stages = (meta.data?.stages ?? []).filter((x) => x !== 'done');
  const toggle = (k: 'signs' | 'maySign' | 'ownsStages' | 'flows', v: string) => {
    const has = rules[k].includes(v);
    const next = { ...rules, [k]: has ? rules[k].filter((x) => x !== v) : [...rules[k], v] };
    if (!has && k === 'signs') next.maySign = next.maySign.filter((x) => x !== v);
    if (!has && k === 'maySign') next.signs = next.signs.filter((x) => x !== v);
    setRules(next);
  };
  const dirty = card !== (role.card ?? '') || JSON.stringify(rules) !== JSON.stringify({ ...NO_RULES, ...role.rules });
  const label = meta.data?.gates ?? {};
  return (
    <div className="mt-2 space-y-3 rounded-md border border-stone-200 bg-stone-50 p-3 text-sm">
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <div className="label">Role card</div>
          {isAdmin ? <textarea className="input h-48 font-mono text-xs" value={card} onChange={(e) => setCard(e.target.value)} aria-label={`${role.key} card`} />
            : <div className="max-h-64 overflow-auto rounded bg-white p-2"><Markdown>{card}</Markdown></div>}
        </div>
        <div className="space-y-2">
          <div className="label">Flow rules</div>
          <fieldset disabled={!isAdmin} className="space-y-2">
            <div><div className="text-xs text-stone-500">Must sign (required at every gate with this key)</div>
              <div className="flex flex-wrap gap-2">{gates.map((g) => <label key={g} className="flex items-center gap-1 text-xs" title={label[g]?.question}><input type="checkbox" checked={rules.signs.includes(g)} onChange={() => toggle('signs', g)} />{label[g]?.label ?? g}</label>)}</div></div>
            <div><div className="text-xs text-stone-500">May co-sign</div>
              <div className="flex flex-wrap gap-2">{gates.map((g) => <label key={g} className="flex items-center gap-1 text-xs"><input type="checkbox" checked={rules.maySign.includes(g)} onChange={() => toggle('maySign', g)} />{label[g]?.label ?? g}</label>)}</div></div>
            <div><div className="text-xs text-stone-500">Owns the steps of these stages (they wait on this role too)</div>
              <div className="flex flex-wrap gap-2">{stages.map((st) => <label key={st} className="flex items-center gap-1 text-xs"><input type="checkbox" checked={rules.ownsStages.includes(st)} onChange={() => toggle('ownsStages', st)} />{st}</label>)}</div></div>
            <div><div className="text-xs text-stone-500">Produces (a required doc step in flows that have the stage)</div>
              <ul className="space-y-0.5">{rules.produces.map((p, i) => (
                <li key={i} className="flex items-center gap-2 text-xs"><code>{p.path}</code> in {p.stage}
                  <label className="flex items-center gap-1"><input type="checkbox" checked={!!p.optional} onChange={() => setRules({ ...rules, produces: rules.produces.map((x, j) => (j === i ? { ...x, optional: !x.optional } : x)) })} />optional</label>
                  {isAdmin && <button type="button" className="text-stone-400" aria-label={`Remove ${p.path}`} onClick={() => setRules({ ...rules, produces: rules.produces.filter((_, j) => j !== i) })}><Trash2 size={11} /></button>}
                </li>))}</ul>
              {isAdmin && <div className="mt-1 flex gap-1">
                <input className="input w-40 py-0.5 font-mono text-xs" placeholder="architecture.md" value={produce.path} onChange={(e) => setProduce({ ...produce, path: e.target.value })} />
                <select className="input w-auto py-0.5 text-xs" value={produce.stage} onChange={(e) => setProduce({ ...produce, stage: e.target.value })}>{stages.map((st) => <option key={st}>{st}</option>)}</select>
                <button type="button" className="btn py-0.5 text-xs" disabled={!produce.path.trim()} onClick={() => { setRules({ ...rules, produces: [...rules.produces, { path: produce.path.trim(), stage: produce.stage }] }); setProduce({ ...produce, path: '' }); }}><Plus size={11} />Add</button>
              </div>}</div>
            <div><div className="text-xs text-stone-500">Keeps these context docs (everyone and every agent reads them; only this role changes them)</div>
              <ul className="space-y-0.5">{kept.map((c, i) => (
                <li key={c.path} className="flex items-center gap-2 text-xs"><code>{c.path}</code>
                  <label className="flex items-center gap-1" title="Off: agents get it listed and read it when they need it"><input type="checkbox" checked={(c.include ?? 'always') === 'always'} onChange={() => setRules({ ...rules, context: kept.map((x, j) => (j === i ? { ...x, include: (x.include ?? 'always') === 'always' ? 'index' : 'always' } : x)) })} />every agent reads it</label>
                  {isAdmin && <button type="button" className="text-stone-400" aria-label={`Remove ${c.path}`} onClick={() => setRules({ ...rules, context: kept.filter((_, j) => j !== i) })}><Trash2 size={11} /></button>}
                </li>))}</ul>
              {isAdmin && <div className="mt-1 flex gap-1">
                <input className="input w-56 py-0.5 font-mono text-xs" placeholder="context/coding-guidelines.md" value={keep} onChange={(e) => setKeep(e.target.value)} aria-label="Context doc path" />
                <button type="button" className="btn py-0.5 text-xs" disabled={!keep.trim()} onClick={() => { const p = keep.trim().replace(/^\/+/, ''); setRules({ ...rules, context: [...kept, { path: p.startsWith('context/') ? p : `context/${p}`, include: 'always' }] }); setKeep(''); }}><Plus size={11} />Add</button>
              </div>}</div>
            <div><div className="text-xs text-stone-500">Only in these flows (none ticked: every flow)</div>
              <div className="flex flex-wrap gap-2">{flows.map((f) => <label key={f.key} className="flex items-center gap-1 text-xs"><input type="checkbox" checked={rules.flows.includes(f.key)} onChange={() => toggle('flows', f.key)} />{f.name}</label>)}</div></div>
          </fieldset>
          {ruled.length > 0 && <p className="text-xs text-stone-500">Now adds it to: {ruled.map((u) => `${u.title} (${u.flow.replace('flow-', '')}, ${u.as})`).join('; ')}</p>}
        </div>
      </div>
      {isAdmin && <div className="flex items-center gap-2">
        <button className="btn btn-primary py-1 text-xs" disabled={!dirty} onClick={() => onSave({ card, rules })}>Save card and rules</button>
        <span className="text-xs text-stone-500">Rules apply to open work at once; steps in stages an item has already passed are skipped.</span>
      </div>}
    </div>
  );
}
