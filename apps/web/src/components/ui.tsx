import { createContext, useContext, useEffect, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { X, Sunrise, SunMedium, Sun, Sunset, Moon, Loader2 } from 'lucide-react';
import type { Role, RoleColor, RoleDef } from '../lib/types.ts';
import { useNavigate } from 'react-router';

export const ROLE_COLOR: Record<RoleColor, string> = {
  amber: 'bg-amber-100 text-amber-800', lime: 'bg-lime-100 text-lime-800', teal: 'bg-teal-100 text-teal-800',
  fuchsia: 'bg-fuchsia-100 text-fuchsia-800', violet: 'bg-violet-100 text-violet-800', sky: 'bg-sky-100 text-sky-800',
  rose: 'bg-rose-100 text-rose-800', orange: 'bg-orange-100 text-orange-800', emerald: 'bg-emerald-100 text-emerald-800',
  indigo: 'bg-indigo-100 text-indigo-800', stone: 'bg-stone-200 text-stone-700',
};

// The current project's roles. ProjectLayout provides them; pages outside a project pass `defs`.
const RolesContext = createContext<RoleDef[]>([]);
export const RolesProvider = RolesContext.Provider;
export const useRoleDefs = () => useContext(RolesContext);
/** A role's definition, or a plain stand-in for a key the project no longer has. */
export const roleDef = (defs: RoleDef[], key: Role): RoleDef => defs.find((d) => d.key === key) ?? { key, label: key.toUpperCase(), name: key, color: 'stone' };

export function RoleChip({ role, muted, defs }: { role: Role; muted?: boolean; defs?: RoleDef[] }) {
  const ctx = useRoleDefs();
  const d = roleDef(defs ?? ctx, role);
  return <span className={`chip ${muted ? 'bg-stone-100 text-stone-500' : ROLE_COLOR[d.color] ?? ROLE_COLOR.stone}`} title={d.name}>{d.label}</span>;
}

export const PHASE_STYLE: Record<string, { icon: typeof Sun; text: string; bg: string; border: string }> = {
  sunrise: { icon: Sunrise, text: 'text-amber-600', bg: 'bg-amber-50', border: 'border-amber-300' },
  morning: { icon: SunMedium, text: 'text-emerald-600', bg: 'bg-emerald-50', border: 'border-emerald-300' },
  noon: { icon: Sun, text: 'text-sky-600', bg: 'bg-sky-50', border: 'border-sky-300' },
  sunset: { icon: Sunset, text: 'text-rose-600', bg: 'bg-rose-50', border: 'border-rose-300' },
  midnight: { icon: Moon, text: 'text-indigo-600', bg: 'bg-indigo-50', border: 'border-indigo-300' },
};
export const STAGE_PHASE: Record<string, string> = {
  discover: 'sunrise', shape: 'sunrise', specify: 'morning', plan: 'morning', build: 'noon', verify: 'noon', release: 'sunset', learn: 'sunset', done: 'midnight',
};

export function StageBadge({ stage }: { stage: string }) {
  const s = PHASE_STYLE[STAGE_PHASE[stage] ?? 'noon'];
  const Icon = s.icon;
  return <span className={`chip ${s.bg} ${s.text}`}><Icon size={11} />{stage}</span>;
}

export function VerdictBadge({ verdict }: { verdict?: string | null }) {
  if (!verdict) return null;
  const good = verdict === 'PASS' || verdict === 'GO';
  const bad = verdict === 'FAIL' || verdict === 'NO-GO';
  return <span className={`chip ${good ? 'bg-emerald-100 text-emerald-800' : bad ? 'bg-rose-100 text-rose-800' : 'bg-stone-200 text-stone-700'}`}>{verdict}</span>;
}

export function Avatar({ name, size = 24, ring }: { name: string; size?: number; ring?: boolean }) {
  const hue = [...name].reduce((h, c) => h + c.charCodeAt(0), 0) % 360;
  const initials = (name.match(/\p{L}+/gu) ?? ['?']).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  return (
    <span title={name} className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white ${ring ? 'ring-2 ring-white' : ''}`} style={{ width: size, height: size, fontSize: size * 0.4, background: `hsl(${hue} 55% 45%)`, color: '#fff' }}>
      {initials}
    </span>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-2 pt-4 sm:p-4 sm:pt-[8vh]" onMouseDown={onClose}>
      <div className={`card w-full ${wide ? 'max-w-3xl' : 'max-w-lg'} shadow-xl`} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="flex items-center justify-between border-b border-stone-200 px-4 py-3">
          <h2 className="font-semibold">{title}</h2>
          <button className="btn btn-ghost p-1" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

/** A panel that slides in from a side on small screens. Escape or a tap outside closes it. */
export function Drawer({ open, onClose, side = 'left', title, children }: { open: boolean; onClose: () => void; side?: 'left' | 'right'; title: string; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex bg-black/40" onMouseDown={onClose}>
      <div role="dialog" aria-label={title} onMouseDown={(e) => e.stopPropagation()}
        className={`flex h-full w-[85vw] max-w-sm flex-col bg-white shadow-xl ${side === 'right' ? 'ml-auto' : ''}`}>
        <div className="flex items-center justify-between border-b border-stone-200 px-3 py-2">
          <h2 className="text-sm font-semibold">{title}</h2>
          <button className="btn btn-ghost p-1.5" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: ReactNode }[]; value: T; onChange: (t: T) => void }) {
  return (
    <div className="no-scrollbar flex gap-1 overflow-x-auto border-b border-stone-200" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={value === t.id} onClick={() => onChange(t.id)}
          className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${value === t.id ? 'border-stone-900 text-stone-900' : 'border-transparent text-stone-500 hover:text-stone-800'}`}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Rendered markdown. `docLink` turns a link to another doc (a relative .md link) into a link inside Helion:
 * it gets the href and returns where to go, or undefined to leave the link as it is.
 */
export function Markdown({ children, docLink }: { children: string; docLink?: (href: string) => string | undefined }) {
  const navigate = useNavigate();
  return (
    <div className="prose-doc">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={docLink ? {
        a: ({ href = '', children: c }) => {
          const to = docLink(decodeURI(href.split('#')[0]));
          if (to) return <a href={to} className="doc-link" onClick={(e) => { e.preventDefault(); navigate(to); }} title={`Open ${href}`}>{c}</a>;
          if (/\.md(#.*)?$/i.test(href) && !/^[a-z]+:/i.test(href)) return <span className="text-rose-700 underline decoration-dotted" title={`No doc at ${href} yet`}>{c}</span>;
          return <a href={href} target="_blank" rel="noreferrer">{c}</a>;
        },
      } : undefined}>{children}</ReactMarkdown>
    </div>
  );
}

export function ErrorText({ error }: { error: unknown }) {
  if (!error) return null;
  return <p className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-700">{(error as Error).message}</p>;
}

export function Spinner({ size = 14 }: { size?: number }) {
  return <Loader2 size={size} className="animate-spin text-stone-400" />;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-dashed border-stone-300 p-6 text-center text-sm text-stone-500">{children}</div>;
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-stone-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function timeAgo(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}
