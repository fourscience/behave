// Light, dark or follow the system. The choice lives in localStorage; index.html applies it before
// the first paint so the page never flashes light. The .dark class swaps the palettes (index.css).
import { useSyncExternalStore } from 'react';

export type ThemeChoice = 'system' | 'light' | 'dark';
const KEY = 'helion-theme';
const media = () => window.matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();

export function getTheme(): ThemeChoice {
  const v = localStorage.getItem(KEY);
  return v === 'light' || v === 'dark' ? v : 'system';
}

function apply() {
  const t = getTheme();
  const dark = t === 'dark' || (t === 'system' && media().matches);
  document.documentElement.classList.toggle('dark', dark);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#1c1a19' : '#ffffff');
}

export function setTheme(t: ThemeChoice) {
  if (t === 'system') localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, t);
  apply();
  listeners.forEach((l) => l());
}

media().addEventListener('change', () => getTheme() === 'system' && apply());
apply();

export function useTheme() {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, getTheme);
}
