// Light, dark or follow the system. The choice lives in localStorage; index.html applies it before
// the first paint so the page never flashes light. The .dark class swaps the palettes (index.css).
import { useSyncExternalStore } from 'react';

export type ThemeChoice = 'system' | 'light' | 'dark';
const KEY = 'helion-theme';
const media = () => window.matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
let memory: ThemeChoice = 'system'; // used when the browser blocks site data

export function getTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return memory;
  }
}

export const isDark = () => {
  const t = getTheme();
  return t === 'dark' || (t === 'system' && media().matches);
};

function apply() {
  const dark = isDark();
  document.documentElement.classList.toggle('dark', dark);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#1c1a19' : '#ffffff');
}

export function setTheme(t: ThemeChoice) {
  memory = t;
  try {
    if (t === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, t);
  } catch { /* blocked storage: the choice lasts until reload */ }
  apply();
  notify();
}

media().addEventListener('change', () => { apply(); notify(); });
// Another tab changed the theme.
window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) { apply(); notify(); } });
apply();

const subscribe = (cb: () => void) => { listeners.add(cb); return () => void listeners.delete(cb); };
export function useTheme() {
  return useSyncExternalStore(subscribe, getTheme);
}
