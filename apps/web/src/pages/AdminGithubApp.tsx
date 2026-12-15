import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ExternalLink, GitBranch, Trash2 } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../lib/api.ts';
import { queryClient } from '../lib/query.ts';
import { useMe } from '../lib/hooks.ts';
import { TopBar } from '../components/TopBar.tsx';
import { ErrorText, PageHeader, Spinner } from '../components/ui.tsx';

type AppState = { status: 'none' | 'ready' | 'unreadable'; slug?: string; owner?: string; html_url?: string; error?: string };
const ERRORS: Record<string, string> = {
  expired: 'This link expired. Start again.',
  exists: 'A GitHub App is already set up, so Helion did not keep the new one. GitHub may have just created an unused app: delete it on GitHub (Settings, Developer settings, GitHub Apps).',
  secret: 'Set APP_SECRET before using the GitHub App',
  forbidden: 'Only instance admins can manage the GitHub App.',
};
type Manifest = { action: string; manifest: unknown; state: string };

export function AdminGithubAppPage() {
  const me = useMe();
  const [params, setParams] = useSearchParams();
  const isAdmin = !!me.data?.user?.is_admin;
  const app = useQuery({ queryKey: ['github-app'], queryFn: () => api<AppState>('/api/github-app'), enabled: isAdmin });
  const [organization, setOrganization] = useState('');
  const [form, setForm] = useState<Manifest | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const create = useMutation({ mutationFn: () => api<Manifest>('/api/github-app/manifest', { body: organization.trim() ? { organization: organization.trim() } : {} }), onSuccess: setForm });
  // Kept from before the delete, so the reminder can still link to the app on GitHub.
  const [removed, setRemoved] = useState<{ url?: string } | null>(null);
  const del = useMutation({
    mutationFn: () => api('/api/github-app', { method: 'DELETE' }),
    onSuccess: () => { setRemoved({ url: app.data?.html_url }); queryClient.invalidateQueries({ queryKey: ['github-app'] }); setParams({}); },
  });
  // A real form post: GitHub's manifest flow needs the browser to send the manifest to GitHub.
  useEffect(() => { if (form) formRef.current?.submit(); }, [form]);

  const errorCode = params.get('github_app') === 'error' ? params.get('code') ?? '' : null;
  const redirectError = errorCode === null ? null
    : errorCode === 'conversion' ? `GitHub could not create the app${params.get('message') ? `: ${params.get('message')!.slice(0, 200)}` : '.'}`
    : ERRORS[errorCode] ?? 'GitHub App setup failed.';
  const error = redirectError ?? app.data?.error ?? null;

  return (
    <div className="flex h-full flex-col">
      <TopBar />
      <main className="mx-auto w-full max-w-3xl p-4 sm:p-6">
        <PageHeader title="Admin › GitHub App" subtitle="One GitHub App per Helion instance lets project admins connect repositories without pasting tokens." />
        {me.isLoading || (isAdmin && app.isLoading) ? <Spinner size={20} /> : !isAdmin ? (
          <p className="text-sm text-stone-600">Only instance admins can manage the GitHub App.</p>
        ) : (
          <section className="card space-y-4 p-4 sm:p-5">
            <h2 className="flex items-center gap-2 font-semibold"><GitBranch size={16} />GitHub App</h2>
            {removed && app.data?.status === 'none' && (
              <p className="rounded-md bg-amber-50 p-3 text-sm">
                App settings deleted. The app still exists on GitHub: delete it there too{removed.url && <> (<a className="text-indigo-700 hover:underline" href={removed.url} target="_blank" rel="noreferrer">open the app on GitHub</a>)</>}.
              </p>
            )}
            {error && (
              <div className="space-y-2 rounded-md bg-rose-50 p-3 text-sm text-rose-700">
                <p>{error}</p>
                {app.data?.status !== 'unreadable' && <button className="btn" onClick={() => setParams({})}>Try again</button>}
              </div>
            )}
            {app.data?.status === 'ready' ? (
              <div className="space-y-3 text-sm">
                <p className="font-medium">GitHub App <code>{app.data.slug}</code> is ready</p>
                <p className="text-stone-600">Owner: {app.data.owner}</p>
                <a className="inline-flex items-center gap-1 text-indigo-700 hover:underline" href={app.data.html_url} target="_blank" rel="noreferrer">Open the app on GitHub <ExternalLink size={13} /></a>
                <div>
                  <button className="btn text-rose-700" disabled={del.isPending} onClick={() => confirm('Delete the GitHub App settings from Helion? Delete the app on GitHub too (its settings page), or it stays installed there.') && del.mutate()}>
                    <Trash2 size={14} />Delete app settings
                  </button>
                </div>
              </div>
            ) : app.data?.status === 'unreadable' ? (
              <div><button className="btn text-rose-700" disabled={del.isPending} onClick={() => confirm('Delete the GitHub App settings from Helion? Delete the app on GitHub too (its settings page), or it stays installed there.') && del.mutate()}><Trash2 size={14} />Delete app settings</button></div>
            ) : (
              <div className="space-y-3 text-sm">
                <p className="text-stone-600">No GitHub App yet. Helion sends GitHub a manifest and GitHub asks you to confirm. GitHub must be able to reach <code>PUBLIC_API_URL</code> for webhooks.</p>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-stone-600">Organization (optional)</span>
                  <input className="input" value={organization} onChange={(e) => setOrganization(e.target.value)} placeholder="acme" />
                </label>
                <button className="btn btn-primary" disabled={create.isPending || !!form} onClick={() => create.mutate()}>Create GitHub App</button>
              </div>
            )}
            <ErrorText error={create.error ?? del.error} />
            {form && (
              <form ref={formRef} method="post" action={form.action} className="hidden">
                <input type="hidden" name="manifest" value={JSON.stringify(form.manifest)} />
              </form>
            )}
          </section>
        )}
        <p className="mt-4 text-sm"><Link to="/profile" className="text-stone-500 hover:underline">Back to profile</Link></p>
      </main>
    </div>
  );
}
