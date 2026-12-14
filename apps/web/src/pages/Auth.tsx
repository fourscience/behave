import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.ts';
import { queryClient } from '../lib/query.ts';
import { useMe } from '../lib/hooks.ts';
import { ErrorText, RoleChip } from '../components/ui.tsx';
import type { Role } from '../lib/types.ts';

export function Logo({ small }: { small?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <svg width={small ? 22 : 30} height={small ? 22 : 30} viewBox="0 0 64 64" aria-hidden className="text-stone-900">
        <defs>
          <linearGradient id="helion-sun" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#fbbf24" />
            <stop offset="1" stopColor="#f97316" />
          </linearGradient>
        </defs>
        <rect x="8" y="8" width="13" height="48" rx="6.5" fill="currentColor" />
        <rect x="43" y="8" width="13" height="48" rx="6.5" fill="currentColor" />
        <circle cx="32" cy="32" r="8" fill="url(#helion-sun)" />
      </svg>
      <span className={`font-semibold tracking-tight ${small ? 'text-base' : 'text-xl'}`}>helion</span>
    </div>
  );
}

export function AuthPage({ mode, invite }: { mode: 'login' | 'signup'; invite?: string }) {
  const me = useMe();
  const [form, setForm] = useState({ email: '', name: '', password: '' });
  const [m, setMode] = useState(mode);
  const submit = useMutation({
    mutationFn: () => api(`/api/auth/${m}`, { body: { ...form, invite } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['me'] }),
  });
  const first = me.data?.needsSetup;
  return (
    <div className="grid min-h-full place-items-center bg-gradient-to-b from-amber-50 via-stone-50 to-indigo-50 p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-2 text-center">
          <Logo />
          <p className="text-sm text-stone-500">Humans orchestrate. Agents work. Humans review.</p>
        </div>
        <form className="card space-y-3 p-4 sm:p-5 shadow-sm" onSubmit={(e) => { e.preventDefault(); submit.mutate(); }}>
          <h1 className="text-lg font-semibold">{first ? 'Set up Helion' : m === 'login' ? 'Sign in' : 'Create your account'}</h1>
          {first && <p className="text-sm text-stone-500">You are the first user, so you become the instance admin.</p>}
          {m === 'signup' && (
            <div><label className="label" htmlFor="name">Name</label><input id="name" className="input" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
          )}
          <div><label className="label" htmlFor="email">Email</label><input id="email" type="email" className="input" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
          <div><label className="label" htmlFor="password">Password</label><input id="password" type="password" className="input" required minLength={m === 'signup' ? 8 : 1} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></div>
          <ErrorText error={submit.error} />
          <button className="btn btn-primary w-full justify-center" disabled={submit.isPending}>{m === 'login' ? 'Sign in' : 'Create account'}</button>
          {!first && (
            <p className="text-center text-sm text-stone-500">
              {m === 'login' ? <>No account? <button type="button" className="underline" onClick={() => setMode('signup')}>Sign up</button></> : <>Have an account? <button type="button" className="underline" onClick={() => setMode('login')}>Sign in</button></>}
            </p>
          )}
        </form>
      </div>
    </div>
  );
}

export function InvitePage() {
  const { token } = useParams();
  const me = useMe();
  const nav = useNavigate();
  const inv = useQuery({ queryKey: ['invite', token], queryFn: () => api(`/api/invites/${token}`) });
  const accept = useMutation({
    mutationFn: () => api<{ key: string }>(`/api/invites/${token}/accept`, { body: {} }),
    onSuccess: (r) => { queryClient.invalidateQueries(); nav(`/p/${r.key}`); },
  });
  if (inv.error) return <div className="p-10"><ErrorText error={inv.error} /><Link className="underline" to="/">Home</Link></div>;
  if (!inv.data) return null;
  if (!me.data?.user) return (
    <div>
      <div className="bg-amber-100 p-3 text-center text-sm">You are invited to <b>{inv.data.project_name}</b>. Create an account or sign in, then accept.</div>
      <AuthPage mode="signup" invite={token} />
    </div>
  );
  return (
    <div className="grid min-h-full place-items-center p-4">
      <div className="card w-full max-w-sm space-y-3 p-4 sm:p-5">
        <h1 className="text-lg font-semibold">Join {inv.data.project_name}</h1>
        <p className="text-sm text-stone-600">Access: <b>{inv.data.access}</b></p>
        <div className="flex gap-1">{(inv.data.roles as Role[]).map((r) => <RoleChip key={r} role={r} defs={inv.data.role_defs} />)}</div>
        <ErrorText error={accept.error} />
        <button className="btn btn-primary w-full justify-center" onClick={() => accept.mutate()}>Accept invite</button>
      </div>
    </div>
  );
}
