import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Trash2, Plus } from 'lucide-react';
import { api } from '../lib/api.ts';
import { queryClient } from '../lib/query.ts';
import { useProject, useProjectKey } from '../lib/hooks.ts';
import { ErrorText, Modal, PageHeader } from '../components/ui.tsx';
import { RunnersSection } from '../components/Runners.tsx';
import { ContextDocsSection } from '../components/ContextDocs.tsx';

type Provider = { id: string; name: string; kind: string; base_url: string | null; models: Record<string, string>; has_key: boolean; env_key: boolean; defaults: Record<string, string> };

export function SettingsPage() {
  const key = useProjectKey();
  const project = useProject();
  const isAdmin = project.data?.me.access === 'admin';
  const providers = useQuery({ queryKey: ['providers', key], queryFn: () => api<Provider[]>(`/api/projects/${key}/providers`) });
  const [info, setInfo] = useState({ name: '', description: '' });
  useEffect(() => { if (project.data) setInfo({ name: project.data.name, description: project.data.description }); }, [project.data]);
  const patch = useMutation({ mutationFn: (body: object) => api(`/api/projects/${key}`, { method: 'PATCH', body }), onSuccess: () => queryClient.invalidateQueries({ queryKey: ['project'] }) });
  const del = useMutation({ mutationFn: (id: string) => api(`/api/projects/${key}/providers/${id}`, { method: 'DELETE' }), onSuccess: () => queryClient.invalidateQueries({ queryKey: ['providers'] }) });
  const [editing, setEditing] = useState<Provider | 'new' | null>(null);
  const s = project.data?.settings ?? {};
  const def = providers.data?.find((p) => p.id === s.default_provider_id);
  const gold = providers.data?.find((p) => p.id === s.goldfish_provider_id);
  return (
    <div className="mx-auto max-w-4xl space-y-6 p-4 sm:p-6">
      <PageHeader title="Settings" />
      <section className="card space-y-3 p-4 sm:p-5">
        <h2 className="font-semibold">Project</h2>
        <div><label className="label">Name</label><input className="input" disabled={!isAdmin} value={info.name} onChange={(e) => setInfo({ ...info, name: e.target.value })} /></div>
        <div><label className="label">Description</label><textarea className="input" rows={2} disabled={!isAdmin} value={info.description} onChange={(e) => setInfo({ ...info, description: e.target.value })} /></div>
        {isAdmin && <button className="btn btn-primary" onClick={() => patch.mutate(info)}>Save</button>}
      </section>

      <ContextDocsSection projectKey={key} />

      <section className="card space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">AI providers</h2>{isAdmin && <button className="btn" onClick={() => setEditing('new')}><Plus size={14} />Add provider</button>}</div>
        <p className="text-sm text-stone-600">Each agent has a tier (strong, mid, fast); each provider maps tiers to models. Keys are encrypted at rest. The offline mock lets the whole flow work without keys; it never passes a review by itself.</p>
        <div className="divide-y divide-stone-100">
          {providers.data?.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
              <b>{p.name}</b><span className="chip bg-stone-100">{p.kind}</span>
              <span className="text-xs text-stone-500">{['strong', 'mid', 'fast'].map((t) => `${t}: ${p.models[t] || p.defaults[t]}`).join(' · ')}</span>
              <span className="text-xs">{p.kind === 'mock' ? '' : p.has_key ? 'key stored' : p.env_key ? 'key from server env' : <span className="text-amber-700">no key</span>}</span>
              {isAdmin && <span className="ml-auto flex gap-1"><button className="btn" onClick={() => setEditing(p)}>Edit</button><button className="btn btn-ghost p-1" onClick={() => confirm('Delete provider?') && del.mutate(p.id)} aria-label="Delete"><Trash2 size={14} /></button></span>}
            </div>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label">Default provider</label>
            <select className="input" disabled={!isAdmin} value={s.default_provider_id ?? ''} onChange={(e) => patch.mutate({ settings: { default_provider_id: e.target.value } })}>
              <option value="">First real provider, else mock</option>
              {providers.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div>
            <label className="label">Goldfish provider (reviews)</label>
            <select className="input" disabled={!isAdmin} value={s.goldfish_provider_id ?? ''} onChange={(e) => patch.mutate({ settings: { goldfish_provider_id: e.target.value } })}>
              <option value="">Same as default</option>
              {providers.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
        </div>
        {def && gold && def.id === gold.id && def.kind !== 'mock' && <p className="text-xs text-amber-700">Reviews run on the same provider as authoring. Independent versions still fail together (N-version programming): prefer a different model family for the goldfish.</p>}
        <ErrorText error={patch.error} />
      </section>
      <RunnersSection isAdmin={isAdmin} />
      {editing && <ProviderForm p={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function ProviderForm({ p, onClose }: { p?: Provider; onClose: () => void }) {
  const key = useProjectKey();
  const [f, setF] = useState({ name: p?.name ?? 'Anthropic', kind: p?.kind ?? 'anthropic', base_url: p?.base_url ?? '', models: p?.models ?? {}, api_key: '' });
  const save = useMutation({
    mutationFn: () => api(`/api/projects/${key}/providers${p ? `/${p.id}` : ''}`, { method: p ? 'PUT' : 'POST', body: { ...f, base_url: f.kind === 'mock' ? '' : f.base_url.trim(), api_key: f.api_key || undefined } }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['providers'] }); onClose(); },
  });
  const placeholder: Record<string, Record<string, string>> = {
    anthropic: { strong: 'claude-opus-5-5', mid: 'claude-sonnet-5-5', fast: 'claude-haiku-5-5' },
    openai: { strong: 'gpt-5', mid: 'gpt-5-mini', fast: 'gpt-5-nano' },
    openai_compatible: { strong: 'llama3.1', mid: 'llama3.1', fast: 'llama3.1' },
    copilot: { strong: 'auto', mid: 'auto', fast: 'auto' },
    mock: {},
  };
  return (
    <Modal title={p ? `Edit ${p.name}` : 'Add AI provider'} onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className="label">Name</label><input className="input" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
          <div><label className="label">Kind</label>
            <select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
              <option value="anthropic">Anthropic (Claude)</option><option value="openai">OpenAI</option><option value="openai_compatible">OpenAI-compatible (OpenRouter, Azure, Ollama…)</option><option value="copilot">GitHub Copilot</option><option value="mock">Offline mock</option>
            </select>
          </div>
        </div>
        {f.kind !== 'mock' && <div><label className="label">{f.kind === 'copilot' ? 'GitHub Enterprise host (optional; empty for github.com)' : `Base URL ${f.kind === 'openai_compatible' ? '' : '(optional)'}`}</label><input className="input" placeholder={f.kind === 'openai_compatible' ? 'https://openrouter.ai/api/v1 (or http://localhost:11434/v1)' : f.kind === 'copilot' ? 'your-tenant.ghe.com' : ''} value={f.base_url} onChange={(e) => setF({ ...f, base_url: e.target.value })} /></div>}
        {f.kind !== 'mock' && <div><label className="label">{f.kind === 'copilot' ? 'GitHub token (Copilot-enabled)' : 'API key'} {p?.has_key && '(leave empty to keep)'}</label><input className="input" type="password" value={f.api_key} onChange={(e) => setF({ ...f, api_key: e.target.value })} /></div>}
        <div className="grid gap-2 sm:grid-cols-3">
          {(['strong', 'mid', 'fast'] as const).map((t) => (
            <div key={t}><label className="label">{t} model</label><input className="input font-mono text-xs" placeholder={placeholder[f.kind]?.[t]} value={f.models[t] ?? ''} onChange={(e) => setF({ ...f, models: { ...f.models, [t]: e.target.value } })} /></div>
          ))}
        </div>
        <p className="text-xs text-stone-500">Elephant and goldfish run on strong, builder on mid, scout and scribe on fast (edit tiers in Library → Agents).</p>
        <ErrorText error={save.error} />
        <div className="flex justify-end gap-2"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary">Save</button></div>
      </form>
    </Modal>
  );
}
