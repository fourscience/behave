import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Copy, GitBranch, KeyRound, Trash2 } from 'lucide-react';
import { Link } from 'react-router';
import { api } from '../lib/api.ts';
import { queryClient } from '../lib/query.ts';
import { useMe } from '../lib/hooks.ts';
import { TopBar } from '../components/TopBar.tsx';
import { ErrorText, PageHeader, timeAgo } from '../components/ui.tsx';

export function ProfilePage() {
  const me = useMe();
  const tokens = useQuery({ queryKey: ['tokens'], queryFn: () => api<any[]>('/api/auth/tokens') });
  const [name, setName] = useState('Claude Code');
  const [fresh, setFresh] = useState<string | null>(null);
  const create = useMutation({ mutationFn: () => api('/api/auth/tokens', { body: { name } }), onSuccess: (t) => { setFresh(t.token); queryClient.invalidateQueries({ queryKey: ['tokens'] }); } });
  const del = useMutation({ mutationFn: (id: string) => api(`/api/auth/tokens/${id}`, { method: 'DELETE' }), onSuccess: () => queryClient.invalidateQueries({ queryKey: ['tokens'] }) });
  const url = `${location.origin}/mcp`;
  return (
    <div className="flex h-full flex-col">
      <TopBar />
      <main className="mx-auto w-full max-w-3xl p-4 sm:p-6">
        <PageHeader title={me.data?.user?.name} subtitle={me.data?.user?.email + (me.data?.user?.is_admin ? ' · instance admin' : '')} />
        <section className="card p-4 sm:p-5">
          <h2 className="mb-1 flex items-center gap-2 font-semibold"><KeyRound size={16} />API tokens for harnesses</h2>
          <p className="mb-4 text-sm text-stone-600">Claude Code, GitHub Copilot, Codex or CI connect to Helion over MCP with a personal token. They act as you, with your project permissions. Agents can read tickets and write artifacts, but cannot decide gates.</p>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Token name" />
            <button className="btn btn-primary shrink-0">Create token</button>
          </form>
          <ErrorText error={create.error} />
          {fresh && (
            <div className="mt-4 space-y-2 rounded-md bg-amber-50 p-3 text-sm">
              <p className="font-medium">Copy it now: it will not be shown again.</p>
              <code className="block break-all rounded bg-white p-2 text-xs">{fresh}</code>
              <p className="font-medium">Claude Code</p>
              <CopyBlock text={`claude mcp add --transport http helion ${url} --header "Authorization: Bearer ${fresh}"`} />
              <p className="font-medium">VS Code / Copilot (.vscode/mcp.json)</p>
              <CopyBlock text={JSON.stringify({ servers: { helion: { type: 'http', url, headers: { Authorization: `Bearer ${fresh}` } } } }, null, 2)} />
            </div>
          )}
          <ul className="mt-4 divide-y divide-stone-100 text-sm">
            {tokens.data?.map((t) => (
              <li key={t.id} className="flex items-center justify-between py-2">
                <span>{t.name}</span>
                <span className="text-xs text-stone-500">{t.last_used_at ? `used ${timeAgo(t.last_used_at)}` : 'never used'} <button className="btn btn-ghost ml-2 p-1" onClick={() => del.mutate(t.id)} aria-label="Revoke"><Trash2 size={13} /></button></span>
              </li>
            ))}
          </ul>
        </section>
        {me.data?.user?.is_admin && (
          <section className="card mt-4 p-4 sm:p-5">
            <h2 className="mb-1 flex items-center gap-2 font-semibold"><GitBranch size={16} />Admin</h2>
            <p className="text-sm text-stone-600">Instance admins set up the GitHub App once, so project admins can connect repositories without tokens.</p>
            <Link to="/admin/github-app" className="btn mt-3 inline-flex">Admin › GitHub App</Link>
          </section>
        )}
      </main>
    </div>
  );
}

export function CopyBlock({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="relative">
      <pre className="overflow-x-auto whitespace-pre-wrap code-block break-all rounded bg-stone-900 p-2 pr-9 text-xs text-stone-100">{text}</pre>
      <button className="absolute right-1 top-1 rounded p-1 text-stone-300 hover:bg-stone-700" onClick={() => { navigator.clipboard?.writeText(text); setDone(true); setTimeout(() => setDone(false), 1200); }} aria-label="Copy">
        {done ? '✓' : <Copy size={13} />}
      </button>
    </div>
  );
}
