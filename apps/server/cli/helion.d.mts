// Types for the dependency-free helion CLI, so tests can import its pure helpers.
export const VERSION: string;
export function parseArgs(argv: string[]): { pos: string[]; flags: Record<string, string | true> };
export function harnessCommand(harness: string, taskFile: string, headless: boolean): [string, string[]];
export function changes(cwd: string, base: string): { log: string; stat: string; untracked: string };
export function buildReport(o: { key: string; harness: string; host: string; exit: number; ch: { log: string; stat: string; untracked: string }; tail?: string }): string;
export function client(o: { url: string; token: string }, fetchImpl?: typeof fetch): (method: string, path: string, body?: unknown, o?: { raw?: boolean }) => Promise<any>;
export function main(argv: string[], io?: { out: (s: string) => void }): Promise<void>;
