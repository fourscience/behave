// Types for the dependency-free runner, so the server can run it in-process as the local runner.
export const VERSION: string;
export const HARNESSES: string[];
export function detectHarnesses(env?: NodeJS.ProcessEnv): string[];
export function startRunner(o: {
  url: string;
  token: string;
  job?: string;
  once?: boolean;
  workdir?: string;
  harnesses?: string[];
  pollMs?: number;
  signal?: AbortSignal;
  env?: Record<string, string>;
  log?: (m: string) => void;
}): Promise<void>;
export function harnessEnv(env: NodeJS.ProcessEnv): Record<string, string>;
