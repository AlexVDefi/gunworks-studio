import { KNOWN_MOUNTS } from '@core/model/mount-kinds';

export function humanName(name: string): string {
  const known = KNOWN_MOUNTS.find((m) => m.name === name)?.label;
  if (known) return known;
  if (name === 'world') return 'On the ground';
  const folded = /^(.*)_folded$/.exec(name);
  if (folded) return `${humanName(folded[1])}, folded`;
  return name.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}
