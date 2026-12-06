import schema from './schema.json';

export const VANILLA_AMMO_TYPES: ReadonlyArray<{ id: string; label: string; item: string; worldModel: string }> = [
  { id: 'base:bullets_9mm', label: '9mm', item: 'Base.Bullets9mm', worldModel: 'Base.9mmRounds' },
  { id: 'base:bullets_45', label: '.45 Auto', item: 'Base.Bullets45', worldModel: 'Base.9mmRounds' },
  { id: 'base:bullets_44', label: '.44 Magnum', item: 'Base.Bullets44', worldModel: 'Base.9mmRounds' },
  { id: 'base:bullets_38', label: '.38 Special', item: 'Base.Bullets38', worldModel: 'Base.38SpecialBullets' },
  { id: 'base:bullets_357', label: '.357 Magnum', item: 'Base.Bullets357', worldModel: 'Base.38SpecialBullets' },
  { id: 'base:bullets_556', label: '5.56mm', item: 'Base.556Bullets', worldModel: 'Base.RifleAmmo' },
  { id: 'base:bullets_308', label: '.308', item: 'Base.308Bullets', worldModel: 'Base.RifleAmmo' },
  { id: 'base:bullets_3030', label: '.30-30', item: 'Base.3030Bullets', worldModel: 'Base.RifleAmmo' },
  { id: 'base:shotgun_shells', label: 'Shotgun shells', item: 'Base.ShotgunShells', worldModel: 'Base.ShotGunShells' },
  { id: 'base:cap_gun_cap', label: 'Cap gun caps', item: 'Base.CapGunCap', worldModel: 'Base.CapGunCap' },
];

export const GUNWORKS_AMMO_TYPES: ReadonlyArray<{ id: string; label: string; item: string; worldModel: string }> = schema.ammoLibrary;

const STOCK_AMMO = [...VANILLA_AMMO_TYPES, ...GUNWORKS_AMMO_TYPES];

export const isVanillaAmmoType = (id: string): boolean =>
  STOCK_AMMO.some((a) => a.id === id.toLowerCase());

export const vanillaAmmo = (id: string | undefined) =>
  (id ? STOCK_AMMO.find((a) => a.id === id.toLowerCase()) : undefined);

export const vanillaRound = (item: string) => STOCK_AMMO.find((a) => a.item === item);

const ALIASES: Record<string, string> = {
  'base:bullets_9mm': '9x19mm parabellum luger',
  'base:bullets_45': '.45 ACP',
  'base:bullets_556': '5.56x45mm .223 NATO',
  'base:bullets_308': '7.62x51mm .308 Winchester NATO',
  'base:bullets_3030': '.30-30 Winchester',
  'base:shotgun_shells': '12 gauge 12g buckshot shotgun shell',
};

export interface StockRound { id: string; label: string; item: string; from: 'game' | 'gunworks' }

const STOP = new Set(['round', 'rounds', 'bullet', 'bullets', 'ammo', 'cartridge', 'cartridges', 'the', 'for', 'new']);
const digits = (s: string) => s.replace(/[^0-9]/g, '');

export function matchStockRounds(query: string, limit = 6): StockRound[] {
  const q = query.toLowerCase();
  const qd = digits(q);
  const words = (q.match(/[a-z]+/g) ?? []).filter((w) => w.length >= 3 && !STOP.has(w));
  if (!qd && !words.length) return [];
  const scored = STOCK_AMMO.map((a, i) => {
    const from: StockRound['from'] = i < VANILLA_AMMO_TYPES.length ? 'game' : 'gunworks';
    const text = `${a.label} ${ALIASES[a.id] ?? ''} ${a.id}`.toLowerCase();
    let num = 0;
    if (qd) {
      for (const token of text.split(/\s+/)) {
        const d = digits(token);
        if (!d) continue;
        if (d === qd) num = Math.max(num, 3);
        else if (d.startsWith(qd) || (qd.startsWith(d) && d.length >= 2)) num = Math.max(num, 2);
      }
      if (!num) return null;
    }
    const hits = words.filter((w) => text.includes(w)).length;
    if (!qd && !hits) return null;
    return { round: { id: a.id, label: a.label, item: a.item, from }, score: num * 2 + hits * 2 +(from === 'game' ? 0.5 : 0) };
  }).filter((x): x is { round: StockRound; score: number } => x !== null);
  return scored.sort((a, b) => b.score - a.score).slice(0, limit).map((x) => x.round);
}
