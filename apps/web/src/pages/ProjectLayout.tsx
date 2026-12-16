import { useEffect, useState } from 'react';
import { NavLink, Route, Routes, useLocation, Navigate } from 'react-router';
import { LayoutDashboard, KanbanSquare, FileText, ShieldCheck, Bot, Library, Plug, Users, Activity, Settings, ListTree, Package } from 'lucide-react';
import { useProject, usePresence } from '../lib/hooks.ts';
import { rt } from '../lib/realtime.ts';
import { TopBar } from '../components/TopBar.tsx';
import { Avatar, Drawer, ErrorText, RolesProvider, roleDef, Spinner } from '../components/ui.tsx';
import { OverviewPage } from './Overview.tsx';
import { BoardPage } from './Board.tsx';
import { WorkItemPage } from './WorkItem.tsx';
import { DocsPage } from './Docs.tsx';
import { ReviewsPage } from './Reviews.tsx';
import { AgentsPage } from './Agents.tsx';
import { LibraryPage } from './LibraryPage.tsx';
import { IntegrationsPage } from './Integrations.tsx';
import { MembersPage } from './Members.tsx';
import { ActivityPage } from './ActivityPage.tsx';
import { SettingsPage } from './Settings.tsx';
import { MapPage } from './Map.tsx';
import { ReleasesPage } from './Releases.tsx';

const NAV = [
  { to: '', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: 'map', label: 'Map', icon: ListTree },
  { to: 'board', label: 'Board', icon: KanbanSquare },
  { to: 'releases', label: 'Releases', icon: Package },
  { to: 'docs', label: 'Docs', icon: FileText },
  { to: 'reviews', label: 'Reviews & gates', icon: ShieldCheck },
  { to: 'agents', label: 'Agents', icon: Bot },
  { to: 'library', label: 'Library', icon: Library },
  { to: 'sources', label: 'Sources', icon: Plug },
  { to: 'members', label: 'People & roles', icon: Users },
  { to: 'activity', label: 'Activity log', icon: Activity },
  { to: 'settings', label: 'Settings', icon: Settings },
];

export function ProjectLayout() {
  const project = useProject();
  const loc = useLocation();
  const p = project.data;
  const presence = usePresence(p?.id);
  const [menu, setMenu] = useState(false);
  useEffect(() => setMenu(false), [loc.pathname]);
  useEffect(() => {
    if (!p) return;
    rt.subscribe(p.id);
  }, [p?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!p) return;
    const view = loc.pathname.split('/').slice(3).join('/') || 'overview';
    if (!view.startsWith('w/')) rt.setPresence({ projectId: p.id, view });
  }, [p?.id, loc.pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  if (project.error) return <div className="p-10"><ErrorText error={project.error} /></div>;
  if (!p) return <div className="grid h-full place-items-center"><Spinner size={24} /></div>;
  const people = [...new Map(presence.map((u) => [u.userId, u])).values()];
  return (
    <RolesProvider value={p.roles ?? []}>
    <div className="flex h-full flex-col">
      <TopBar onMenu={() => setMenu(true)}>
        <span className="rounded bg-stone-900 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-white">{p.key}</span>
        <span className="hidden truncate font-medium sm:inline">{p.name}</span>
        <div className="ml-auto hidden -space-x-1.5 sm:flex" aria-label="People here now">
          {people.map((u) => <Avatar key={u.userId} name={u.name} size={24} ring />)}
        </div>
      </TopBar>
      <div className="flex min-h-0 flex-1">
        <nav className="hidden w-52 shrink-0 flex-col gap-0.5 border-r border-stone-200 bg-white p-2 md:flex"><ProjectNav /></nav>
        <Drawer open={menu} onClose={() => setMenu(false)} title={`${p.key} · ${p.name}`}>
          <nav className="flex min-h-full flex-col gap-0.5 p-2"><ProjectNav /></nav>
        </Drawer>
        <main className="min-w-0 flex-1 overflow-auto">
          <Routes>
            <Route index element={<OverviewPage />} />
            <Route path="overview" element={<OverviewPage />} />
            <Route path="board" element={<BoardPage />} />
            <Route path="map" element={<MapPage />} />
            <Route path="w/:num" element={<WorkItemPage />} />
            <Route path="releases" element={<ReleasesPage />} />
            <Route path="docs" element={<DocsPage />} />
            <Route path="reviews" element={<ReviewsPage />} />
            <Route path="agents" element={<AgentsPage />} />
            <Route path="library" element={<LibraryPage />} />
            <Route path="sources" element={<IntegrationsPage />} />
            <Route path="integrations" element={<IntegrationsPage />} />
            <Route path="members" element={<MembersPage />} />
            <Route path="activity" element={<ActivityPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to={`/p/${p.key}`} replace />} />
          </Routes>
        </main>
      </div>
    </div>
    </RolesProvider>
  );
}

function ProjectNav() {
  const p = useProject().data!;
  return (
    <>
      {NAV.map((n) => (
        <NavLink key={n.to} to={`/p/${p.key}/${n.to}`} end={n.end}
          className={({ isActive }) => `flex items-center gap-2 rounded-md px-2.5 py-2 text-sm md:py-1.5 ${isActive ? 'bg-stone-900 text-white' : 'text-stone-600 hover:bg-stone-100'}`}>
          <n.icon size={15} />{n.label}
        </NavLink>
      ))}
      <div className="mt-auto rounded-md bg-stone-50 p-2 text-[11px] leading-snug text-stone-500">
        You: <b>{p.me.access}</b>{p.me.roles.length ? ` · ${p.me.roles.map((r) => roleDef(p.roles, r).label).join(', ')}` : ''}
      </div>
    </>
  );
}
