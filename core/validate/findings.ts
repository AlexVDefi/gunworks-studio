import type { PackTabId, StationId } from './stations-shared';

export type Severity = 'blocker' | 'warning' | 'info';

export interface FindingLocation {
  gun?: string;
  item?: string;
  station?: StationId;
  tab?: PackTabId;
  path?: string;
}

export type FindingTarget =
  | { kind: 'gun'; gun: string; station?: StationId }
  | { kind: 'tab'; tab: PackTabId; item?: string };

export function targetOf(f: Finding): FindingTarget | null {
  if (f.where.gun) return { kind: 'gun', gun: f.where.gun, station: f.where.station };
  if (f.where.tab) return { kind: 'tab', tab: f.where.tab, item: f.where.item };
  return null;
}

export interface Finding {
  id: string;
  rule: string;
  severity: Severity;
  title: string;
  why: string;
  howToFix: string;
  detail?: string;
  where: FindingLocation;
  fix?: { label: string; kind: string; args?: Record<string, unknown> };
}

export const blocks = (f: Finding[]): boolean => f.some((x) => x.severity === 'blocker');

export const bySeverity = (f: Finding[]): Finding[] => {
  const rank = { blocker: 0, warning: 1, info: 2 } as const;
  return [...f].sort((a, b) => rank[a.severity] - rank[b.severity] || a.rule.localeCompare(b.rule) || a.id.localeCompare(b.id));
};

export const forGun = (f: Finding[], fullType: string): Finding[] => f.filter((x) => x.where.gun === fullType);
