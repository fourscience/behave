import { useEffect, useState, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { api } from './api.ts';
import { rt } from './realtime.ts';
import type { Meta, Project, User } from './types.ts';

export function useMe() {
  return useQuery({ queryKey: ['me'], queryFn: () => api<{ user: User | null; needsSetup: boolean }>('/api/auth/me'), staleTime: 60_000 });
}

export function useMeta() {
  return useQuery({ queryKey: ['meta'], queryFn: () => api<Meta>('/api/meta'), staleTime: Infinity });
}

export function useProjectKey() {
  return (useParams().key ?? '').toUpperCase();
}

export function useProject() {
  const key = useProjectKey();
  return useQuery({ queryKey: ['project', key], queryFn: () => api<Project>(`/api/projects/${key}`), enabled: !!key });
}

/** Re-render on every realtime message matching a filter. */
export function useRealtimeTick(filter: (m: Record<string, any>) => boolean) {
  const [tick, setTick] = useState(0);
  useEffect(() => rt.on((m) => filter(m) && setTick((t) => t + 1)), []); // eslint-disable-line react-hooks/exhaustive-deps
  return tick;
}

export function usePresence(projectId?: string) {
  return useSyncExternalStore(
    (cb) => rt.on((m) => (m.t === 'presence' && m.projectId === projectId) || m.t === 'status' ? cb() : undefined),
    () => (projectId ? rt.presenceByProject.get(projectId) ?? EMPTY : EMPTY),
  );
}
const EMPTY: never[] = [];

export function useRunText(runId?: string) {
  useRealtimeTick((m) => m.t === 'event' && m.type === 'run.delta' && m.id === runId);
  return runId ? rt.runText.get(runId) ?? '' : '';
}

export function useConnection() {
  return useSyncExternalStore((cb) => rt.on((m) => (m.t === 'status' ? cb() : undefined)), () => rt.status);
}

