import type { RecipeDef, WeaponPackProject } from './project';
import { isWeapon } from './project';

export const TIMED_ACTIONS = ['Making', 'Assembling', 'Disassembling', 'SharpenStakeWood', 'Welding'] as const;

export const CRAFT_PLACE_LABELS: Array<{ tag: string; label: string; hint: string }> = [
  { tag: 'InHandCraft', label: 'In their hands', hint: 'Anywhere, just the ingredients.' },
  { tag: 'AnySurfaceCraft', label: 'On any surface', hint: 'Needs a table or counter.' },
  { tag: 'Forge', label: 'At a forge', hint: 'Needs a built forge.' },
  { tag: 'PrimitiveForge', label: 'At a primitive forge', hint: 'The early, cruder forge.' },
  { tag: 'AdvancedForge', label: 'At an advanced forge', hint: 'The late-game forge.' },
  { tag: 'Furnace', label: 'At a furnace', hint: 'For smelting.' },
  { tag: 'StandingDrillPress', label: 'At a drill press', hint: 'For boring out barrels.' },
  { tag: 'Glassmaking', label: 'At a glassmaking bench', hint: 'For lenses and optics.' },
];

export const CRAFT_PERKS = ['Blacksmith', 'MetalWelding', 'Mechanics', 'Carving', 'Electricity', 'Tailoring'] as const;

let seq = 0;
const newId = () => `recipe_${Date.now().toString(36)}_${(seq++).toString(36)}`;

export function starterRecipe(project: WeaponPackProject, output: string): RecipeDef {
  const bare = output.includes('.') ? output.slice(output.lastIndexOf('.') + 1) : output;
  const name = `${project.meta.modId}_Make${bare}`.replace(/\W/g, '');
  return {
    id: newId(),
    name,
    inputs: [
      { count: 1, tags: ['base:screwdriver'], keep: true, flags: ['MayDegradeLight'] },
      { count: 5, items: ['Base.ScrapMetal'] },
    ],
    outputs: [{ item: output, count: 1 }],
    tags: ['InHandCraft'],
    category: project.meta.name || project.meta.modId,
    timedAction: 'Making',
    time: 500,
    skill: { perk: 'Blacksmith', level: 2 },
    xpAward: { perk: 'Blacksmith', amount: 50 },
    needToBeLearn: true,
    autoLearn: [{ perk: 'Blacksmith', level: 2 }],
    raw: {},
  };
}

export function craftableItems(project: WeaponPackProject): string[] {
  const all = Object.values(project.scripts.items);
  const guns = all.filter(isWeapon).map((i) => i.id).sort();
  const rest = all.filter((i) => !isWeapon(i)).map((i) => i.id).sort();
  return [...guns, ...rest];
}

export const recipesFor = (project: WeaponPackProject, fullType: string): RecipeDef[] =>
  Object.values(project.scripts.recipes)
    .filter((r) => r.outputs.some((o) => o.item === fullType))
    .sort((a, b) => a.name.localeCompare(b.name));
