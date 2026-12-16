import { useQuery } from '@tanstack/react-query';
import { api } from './api.ts';
import { useProjectKey } from './hooks.ts';
import type { Flow, LibraryItem } from './types.ts';

export function useLibrary(type?: string) {
  const key = useProjectKey();
  return useQuery({ queryKey: ['library', key, type ?? 'all'], queryFn: () => api<LibraryItem[]>(`/api/projects/${key}/library${type ? `?type=${type}` : ''}`) });
}

export function useFlows() {
  const lib = useLibrary('flow');
  // effective: the flow as the project runs it, with its roles' rules applied.
  const flows: Flow[] = (lib.data ?? []).map((f) => JSON.parse(f.effective ?? f.content));
  const order = ['flow-lite', 'flow-feature', 'flow-bug', 'flow-migrate', 'flow-risky-release', 'flow-spike'];
  flows.sort((a, b) => (order.indexOf(a.key) + 99) % 100 - (order.indexOf(b.key) + 99) % 100);
  return { flows, byKey: Object.fromEntries(flows.map((f) => [f.key, f])) as Record<string, Flow>, isLoading: lib.isLoading };
}
