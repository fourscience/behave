import { Link, NavLink } from 'react-router';
import { useMutation } from '@tanstack/react-query';
import { LogOut, Menu, MessagesSquare, Monitor, Moon, Sun, Wifi, WifiOff } from 'lucide-react';
import { setTheme, useTheme, type ThemeChoice } from '../lib/theme.ts';
import { api } from '../lib/api.ts';
import { queryClient } from '../lib/query.ts';
import { useConnection, useMe } from '../lib/hooks.ts';
import { Avatar } from './ui.tsx';
import { Logo } from '../pages/Auth.tsx';
import type { ReactNode } from 'react';

/** `onMenu` adds a menu button on small screens (the page's own navigation lives in a drawer there). */
export function TopBar({ children, onMenu }: { children?: ReactNode; onMenu?: () => void }) {
  const me = useMe();
  const conn = useConnection();
  const logout = useMutation({ mutationFn: () => api('/api/auth/logout', { body: {} }), onSuccess: () => { queryClient.clear(); location.href = '/'; } });
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-stone-200 bg-white px-2 sm:gap-4 sm:px-4">
      {onMenu && <button className="btn btn-ghost p-1.5 md:hidden" onClick={onMenu} aria-label="Open menu"><Menu size={18} /></button>}
      <Link to="/" className="shrink-0"><Logo small /></Link>
      <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">{children}</div>
      <NavLink to="/workspace" title="Workspace: chat with the elephant on any of your work items"
        className={({ isActive }) => `btn ${isActive ? 'btn-primary' : 'btn-ghost'} px-2`}>
        <MessagesSquare size={15} /><span className="hidden sm:inline">Workspace</span>
      </NavLink>
      <span title={conn === 'open' ? 'Live' : 'Reconnecting…'} className={conn === 'open' ? 'text-emerald-600' : 'text-stone-400'}>
        {conn === 'open' ? <Wifi size={15} /> : <WifiOff size={15} />}
      </span>
      {me.data?.user && (
        <Link to="/profile" className="flex items-center gap-2 text-sm text-stone-600 hover:text-stone-900">
          <Avatar name={me.data.user.name} size={26} />
          <span className="hidden sm:inline">{me.data.user.name}</span>
        </Link>
      )}
      <ThemeButton />
      <button className="btn btn-ghost p-1.5" title="Sign out" onClick={() => logout.mutate()}><LogOut size={15} /></button>
    </header>
  );
}

const NEXT: Record<ThemeChoice, ThemeChoice> = { system: 'light', light: 'dark', dark: 'system' };
const THEME_ICON = { system: Monitor, light: Sun, dark: Moon };

/** Cycles system, light and dark. */
export function ThemeButton() {
  const theme = useTheme();
  const Icon = THEME_ICON[theme];
  const label = `Theme: ${theme === 'system' ? 'follow the system' : theme}. Switch to ${NEXT[theme] === 'system' ? 'follow the system' : NEXT[theme]}.`;
  return <button className="btn btn-ghost p-1.5" title={label} aria-label={label} onClick={() => setTheme(NEXT[theme])}><Icon size={15} /></button>;
}
