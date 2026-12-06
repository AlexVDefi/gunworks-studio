import { useSyncExternalStore } from 'react';

let icons: ReadonlySet<string> | undefined;
const listeners = new Set<() => void>();

export function setGameIcons(next: ReadonlySet<string> | undefined): void {
  if (next === icons) return;
  icons = next;
  for (const l of listeners) l();
}

export function useGameIcons(): ReadonlySet<string> | undefined {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    () => icons,
    () => icons,
  );
}
