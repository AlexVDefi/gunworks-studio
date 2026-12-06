export const VANILLA_PARTS: ReadonlyArray<{ item: string; model: string; partType: string; label: string }> = [
  { item: 'Base.x2Scope', model: 'Base.x2Scope', partType: 'Scope', label: 'x2 scope' },
  { item: 'Base.x4Scope', model: 'Base.x4Scope', partType: 'Scope', label: 'x4 scope' },
  { item: 'Base.x8Scope', model: 'Base.x8Scope', partType: 'Scope', label: 'x8 scope' },
  { item: 'Base.RedDot', model: 'Base.RedDot', partType: 'Scope', label: 'Red dot sight' },
  { item: 'Base.TritiumSights', model: 'Base.IronSight', partType: 'Scope', label: 'Tritium sights' },
  { item: 'Base.Laser', model: 'Base.Laser', partType: 'Canon', label: 'Laser' },
  { item: 'Base.GunLight', model: 'Base.GunLight', partType: 'Canon', label: 'Gun light' },
  { item: 'Base.ChokeTubeFull', model: 'Base.ChokeTube', partType: 'Canon', label: 'Full choke' },
  { item: 'Base.ChokeTubeImproved', model: 'Base.ChokeTube', partType: 'Canon', label: 'Improved choke' },
  { item: 'Base.RecoilPad', model: 'Base.RecoilPad', partType: 'RecoilPad', label: 'Recoil pad' },
];

export const vanillaPart = (item: string) => VANILLA_PARTS.find((p) => p.item === item);
