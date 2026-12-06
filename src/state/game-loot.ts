import { useSyncExternalStore } from 'react';
import type { ItemKind, LootContainerInfo } from '@core/model/project';

type Loot = Readonly<Record<string, LootContainerInfo>>;

let loot: Loot | undefined;
let kinds: Readonly<Record<string, ItemKind>> = {};
const listeners = new Set<() => void>();

export function setGameLoot(next: Loot | undefined, itemKinds: Readonly<Record<string, ItemKind>> = {}): void {
  if (next === loot && itemKinds === kinds) return;
  loot = next;
  kinds = itemKinds;
  for (const l of listeners) l();
}

export function useGameLoot(): Loot | undefined {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    () => loot,
    () => loot,
  );
}

export function useGameItemKinds(): Readonly<Record<string, ItemKind>> {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    () => kinds,
    () => kinds,
  );
}
