import type { WeaponPackProject } from './project';

export type IconSampling = 'smooth' | 'sharp';

export interface IconSettings {
  turn: number;
  tilt: number;
  roll: number;
  padding: number;
  sampling: IconSampling;
  detail: number;
  flip: boolean;
  ambient: number;
  light: number;
  lightDir: [number, number, number];
  parts: Record<string, string>;
}

export const ICON_DEFAULTS: IconSettings = {
  turn: 0, tilt: 0, roll: 0,
  padding: 0.08,
  sampling: 'smooth',
  detail: 4,
  flip: false,
  ambient: 0.55,
  light: 0.5,
  lightDir: [0.12, 0.28, 1],
  parts: {},
};

export function iconSettings(p: WeaponPackProject, fullType: string): IconSettings {
  const s = p.iconSettings?.[fullType];
  return s ? { ...ICON_DEFAULTS, ...s, parts: { ...s.parts } } : { ...ICON_DEFAULTS, parts: {} };
}
