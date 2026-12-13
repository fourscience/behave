import { Link } from 'react-router';
import { useMutation } from '@tanstack/react-query';
import { LogOut, Wifi, WifiOff } from 'lucide-react';
import { api } from '../lib/api.ts';
import { queryClient } from '../lib/query.ts';
import { useConnection, useMe } from '../lib/hooks.ts';
import { Avatar } from './ui.tsx';
import { Logo } from '../pages/Auth.tsx';
import type { ReactNode } from 'react';

export function TopBar({ children }: { children?: ReactNode }) {
  const me = useMe();
  const conn = useConnection();
  const logout = useMutation({ mutationFn: () => api('/api/auth/logout', { body: {} }), onSuccess: () => { queryClient.clear(); location.href = '/'; } });
  return (
    <header className="flex h-12 shrink-0 items-center gap-4 border-b border-stone-200 bg-white px-4">
      <Link to="/"><Logo small /></Link>
      <div className="flex min-w-0 flex-1 items-center gap-3">{children}</div>
      <span title={conn === 'open' ? 'Live' : 'Reconnecting…'} className={conn === 'open' ? 'text-emerald-600' : 'text-stone-400'}>
        {conn === 'open' ? <Wifi size={15} /> : <WifiOff size={15} />}
      </span>
      {me.data?.user && (
        <Link to="/profile" className="flex items-center gap-2 text-sm text-stone-600 hover:text-stone-900">
          <Avatar name={me.data.user.name} size={26} />
          <span className="hidden sm:inline">{me.data.user.name}</span>
        </Link>
      )}
      <button className="btn btn-ghost p-1.5" title="Sign out" onClick={() => logout.mutate()}><LogOut size={15} /></button>
    </header>
  );
}
