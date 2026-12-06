export const GAME_PART_TYPES: ReadonlyArray<{ type: string; label: string }> = [
  { type: 'Scope', label: 'Scopes and sights' },
  { type: 'Canon', label: 'Lasers, lights and chokes' },
  { type: 'RecoilPad', label: 'Recoil pads' },
  { type: 'Sling', label: 'Slings and ammo straps' },
];

export const KNOWN_MOUNTS: Array<{ name: string; label: string; partType: string }> = [
  { name: 'rail_up', label: 'Top rail', partType: 'Scope' },
  { name: 'muzzle', label: 'Muzzle', partType: 'Canon' },
  { name: 'rail_down', label: 'Under rail', partType: 'Canon' },
  { name: 'rail_left', label: 'Left rail', partType: 'Canon' },
  { name: 'rail_right', label: 'Right rail', partType: 'Canon' },
  { name: 'recoilpad', label: 'Recoil pad', partType: 'RecoilPad' },
  { name: 'sling', label: 'Sling', partType: 'Sling' },
  { name: 'stock', label: 'Stock', partType: 'Stock' },
  { name: 'foregrip', label: 'Foregrip', partType: 'Foregrip' },
  { name: 'bipod', label: 'Bipod', partType: 'Bipod' },
  { name: 'bayonet', label: 'Bayonet', partType: 'Bayonet' },
  { name: 'magazine', label: 'Magazine well', partType: 'Clip' },
];

export const mountPartType = (name: string): string | undefined => KNOWN_MOUNTS.find((m) => m.name === name)?.partType;
