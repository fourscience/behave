import { useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { useMe } from './lib/hooks.ts';
import { rt } from './lib/realtime.ts';
import { AuthPage, InvitePage } from './pages/Auth.tsx';
import { HomePage } from './pages/Home.tsx';
import { ProjectLayout } from './pages/ProjectLayout.tsx';
import { ProfilePage } from './pages/Profile.tsx';
import { AdminGithubAppPage } from './pages/AdminGithubApp.tsx';
import { WorkspacePage } from './pages/Workspace.tsx';
import { Spinner } from './components/ui.tsx';

export function App() {
  const me = useMe();
  useEffect(() => {
    if (me.data?.user) rt.connect();
  }, [me.data?.user]);
  if (me.isLoading) return <div className="grid h-full place-items-center"><Spinner size={24} /></div>;
  const user = me.data?.user;
  return (
    <Routes>
      <Route path="/invite/:token" element={<InvitePage />} />
      {!user ? (
        <>
          <Route path="/signup" element={<AuthPage mode="signup" />} />
          <Route path="*" element={<AuthPage mode={me.data?.needsSetup ? 'signup' : 'login'} />} />
        </>
      ) : (
        <>
          <Route path="/" element={<HomePage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/admin/github-app" element={<AdminGithubAppPage />} />
          <Route path="/workspace" element={<WorkspacePage />} />
          <Route path="/workspace/:key/:num" element={<WorkspacePage />} />
          <Route path="/p/:key/*" element={<ProjectLayout />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </>
      )}
    </Routes>
  );
}
