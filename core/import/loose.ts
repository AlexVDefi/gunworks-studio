import { applyPatch, type Patch } from '../model/patch';
import { addGunPatch, emptyProject, gunFromRecipe, newId, safeName } from '../model/defaults';
import { fitMagazinePatch, newItemPatch, setItemModelPatch } from '../model/items';
import { gunMagazines, setGunMagazinesPatch } from '../model/ammo';
import { recipeById, type GunTypeRecipe } from '../model/recipes';
import { itemNameEntries } from '../emit/world-emit';
import type { AssetRecord, ModelScriptDef, PackLayout, WeaponPackProject } from '../model/project';

export const MESH_EXTS = ['.x', '.fbx', '.glb', '.gltf'];
export const IMAGE_EXTS = ['.png', '.jpg', '.jpeg'];

export interface LooseFile {
  rel: string;
  bytes: number;
}

export type TextureMatch = 'same name' | 'only one here' | 'similar name' | 'none';

export interface LooseMesh {
  key: string;
  name: string;
  rel: string;
  ext: string;
  bytes: number;
  folder: string;
  texture?: string;
  textureWhy: TextureMatch;
  icon?: string;
}

export interface LooseSurvey {
  suggestedName: string;
  meshes: LooseMesh[];
  spareImages: string[];
  images: string[];
  animations: string[];
  counts: { files: number; meshes: number; images: number };
}

const lower = (s: string) => s.toLowerCase();
const extOf = (rel: string): string => {
  const i = rel.lastIndexOf('.');
  return i < 0 ? '' : lower(rel.slice(i));
};
const stemOf = (rel: string): string => {
  const base = rel.slice(rel.lastIndexOf('/') + 1);
  const i = base.lastIndexOf('.');
  return i < 0 ? base : base.slice(0, i);
};
const folderOf = (rel: string): string => {
  const i = rel.lastIndexOf('/');
  return i < 0 ? '' : rel.slice(0, i);
};

export function surveyLooseFolder(files: LooseFile[], folderName = 'My Weapons'): LooseSurvey {
  const meshes: LooseFile[] = [];
  const images: LooseFile[] = [];
  const animations: string[] = [];
  for (const f of files) {
    const ext = extOf(f.rel);
    if (MESH_EXTS.includes(ext) && folderOf(f.rel).split('/').some((s) => /^anims/i.test(s))) animations.push(f.rel);
    else if (MESH_EXTS.includes(ext)) meshes.push(f);
    else if (IMAGE_EXTS.includes(ext)) images.push(f);
  }

  const imagesByFolder = new Map<string, LooseFile[]>();
  for (const img of images) {
    const list = imagesByFolder.get(folderOf(img.rel)) ?? [];
    list.push(img);
    imagesByFolder.set(folderOf(img.rel), list);
  }

  const used = new Set<string>();
  const out: LooseMesh[] = [];
  const textures = images.filter((i) => !isIconFor(i.rel, null));
  const icons = images.filter((i) => isIconFor(i.rel, null));

  for (const m of meshes) {
    const stem = stemOf(m.rel);
    const here = (imagesByFolder.get(folderOf(m.rel)) ?? []).filter((i) => !isIconFor(i.rel, null));

    const icon = (imagesByFolder.get(folderOf(m.rel)) ?? []).find((i) => isIconFor(i.rel, stem)) ?? iconByWords(stem, icons);

    let texture: LooseFile | undefined;
    let why: TextureMatch = 'none';

    const sameName = (list: LooseFile[]) => list.filter((i) => lower(stemOf(i.rel)) === lower(stem));
    texture = sameName(here)[0];
    if (!texture) { const all = sameName(textures); if (all.length === 1) [texture] = all; }
    if (texture) why = 'same name';

    if (!texture && here.length === 1) { [texture] = here; why = 'only one here'; }

    if (!texture) {
      texture = similarTo(stem, here) ?? similarTo(stem, textures);
      if (texture) why = 'similar name';
    }

    if (texture) used.add(texture.rel);
    if (icon) used.add(icon.rel);

    out.push({
      key: m.rel,
      name: stem,
      rel: m.rel,
      ext: extOf(m.rel),
      bytes: m.bytes,
      folder: folderOf(m.rel),
      texture: texture?.rel,
      textureWhy: why,
      icon: icon?.rel,
    });
  }

  out.sort((a, b) => a.name.localeCompare(b.name));
  return {
    suggestedName: folderName,
    meshes: out,
    spareImages: images.filter((i) => !used.has(i.rel)).map((i) => i.rel).sort(),
    images: textures.map((i) => i.rel).sort(),
    animations: animations.sort(),
    counts: { files: files.length, meshes: meshes.length, images: images.length },
  };
}

function similarTo(stem: string, list: LooseFile[]): LooseFile | undefined {
  const s = lower(stem);
  const holds = list.filter((i) => { const t = lower(stemOf(i.rel)); return t.includes(s) || s.includes(t); });
  if (holds.length) {
    const len = (i: LooseFile) => stemOf(i.rel).length;
    const best = Math.max(...holds.map(len));
    const top = holds.filter((i) => len(i) === best);
    return top.length === 1 ? top[0] : undefined;
  }
  const everywhere = (w: string) => list.length > 1 && list.every((i) => nameWords(stemOf(i.rel)).includes(w));
  const mine = nameWords(stem).filter((w) => !FILLER.has(w) && !everywhere(w));
  let best: LooseFile | undefined;
  let bestScore = 0;
  for (const i of list) {
    const theirs = new Set(nameWords(stemOf(i.rel)));
    const shared = mine.filter((w) => theirs.has(w)).length;
    if (shared > bestScore) { best = i; bestScore = shared; } else if (shared === bestScore) best = undefined;
  }
  return bestScore ? best : undefined;
}

function iconByWords(stem: string, icons: LooseFile[]): LooseFile | undefined {
  const words = nameWords(stem);
  const isMag = words.some((w) => MAGAZINE_WORDS.has(w));
  const mine = new Set(words.filter((w) => !MAGAZINE_WORDS.has(w)));
  let best: LooseFile | undefined;
  let bestScore = 0;
  for (const i of icons) {
    const theirs = nameWords(stemOf(i.rel).replace(/^item_/i, ''));
    const core = theirs.filter((w) => !MAGAZINE_WORDS.has(w));
    if (!core.length || theirs.some((w) => MAGAZINE_WORDS.has(w)) !== isMag || !core.every((w) => mine.has(w))) continue;
    if (core.length > bestScore) { best = i; bestScore = core.length; } else if (core.length === bestScore) best = undefined;
  }
  return best;
}

function isIconFor(rel: string, stem: string | null): boolean {
  const s = stemOf(rel);
  if (!/^item_/i.test(s)) return false;
  return stem === null || lower(s) === `item_${lower(stem)}`;
}

export interface LooseChoice {
  key: string;
  recipeId: string | null;
  displayName: string;
  texture?: string | null;
  magazineFor?: string | null;
}

export interface LooseAssets {
  byRel: Record<string, AssetRecord>;
}

export interface LooseOptions {
  survey: LooseSurvey;
  choices: LooseChoice[];
  assets: LooseAssets;
  modId: string;
  packName: string;
  author?: string;
  layout?: Partial<PackLayout>;
  into?: WeaponPackProject;
}

export interface LooseResult {
  project: WeaponPackProject;
  notes: string[];
}

export function looseProject(o: LooseOptions): LooseResult {
  const notes: string[] = [];
  let project = o.into ?? emptyProject({
    modId: o.modId,
    name: o.packName,
    author: o.author,
    layoutKind: o.layout?.kind ?? 'contents',
    buildFolder: o.layout?.buildFolder ?? '42.13',
  });

  const byKey = new Map(o.survey.meshes.map((m) => [m.key, m]));
  const seenNames = new Set<string>(Object.values(project.scripts.items).map((i) => i.name));

  const gunByKey = new Map<string, string>();
  const ordered = [...o.choices.filter((c) => c.magazineFor === undefined), ...o.choices.filter((c) => c.magazineFor !== undefined)];
  for (const choice of ordered) {
    const mesh = byKey.get(choice.key);
    if (!mesh) { notes.push(`"${choice.key}" isn't in that folder any more, so it was skipped.`); continue; }

    const meshRec = o.assets.byRel[mesh.rel];
    if (!meshRec) {
      notes.push(`Couldn't read "${mesh.name}", so it was left out. Export it again as .fbx or .glb.`);
      continue;
    }
    const texRel = choice.texture !== undefined ? choice.texture ?? undefined : mesh.texture;
    const texRec = texRel ? o.assets.byRel[texRel] : undefined;
    const iconRec = mesh.icon ? o.assets.byRel[mesh.icon] : undefined;
    if (texRel && !texRec) notes.push(`The texture for "${mesh.name}" couldn't be read, so it will show up white.`);
    if (!texRel) notes.push(`No texture found for "${mesh.name}", so it shows up white until you add one.`);

    project = addRecord(project, meshRec);
    if (texRec) project = addRecord(project, texRec);
    if (iconRec) project = addRecord(project, iconRec);

    const recipe = choice.recipeId ? recipeById(choice.recipeId) : null;
    if (choice.recipeId && !recipe) {
      notes.push(`"${choice.displayName}" is a gun type this app doesn't know, so it came in as a model only.`);
    }

    if (recipe && choice.magazineFor === undefined) {
      const made = addGun(project, recipe, choice, mesh, meshRec, texRec, iconRec, seenNames);
      project = made.project;
      gunByKey.set(choice.key, made.fullType);
    } else {
      const id = uniqueModelId(project, safeName(choice.displayName || mesh.name));
      const model: ModelScriptDef = {
        id,
        meshAssetId: meshRec.id,
        textureAssetId: texRec?.id,
        scale: 1,
        isStatic: true,
        attachments: {},
      };
      project = { ...project, scripts: { ...project.scripts, models: { ...project.scripts.models, [id]: model } } };
      if (choice.magazineFor !== undefined) {
        project = addMagazine(project, id, choice.displayName || mesh.name, choice.magazineFor ? gunByKey.get(choice.magazineFor) : undefined, notes, iconRec?.id);
      }
    }
  }

  const names = { ...itemNameEntries(project), ...(o.into ? project.i18n.entries.ItemName : {}) };
  project = { ...project, i18n: { ...project.i18n, entries: { ...project.i18n.entries, ItemName: names } } };

  const guns = gunByKey.size;
  if (!guns && !o.into) notes.push("No guns were made, only models. Add a gun when you're ready.");
  return { project, notes };
}

function addGun(
  project: WeaponPackProject,
  recipe: GunTypeRecipe,
  choice: LooseChoice,
  mesh: LooseMesh,
  meshRec: AssetRecord,
  texRec: AssetRecord | undefined,
  iconRec: AssetRecord | undefined,
  seenNames: Set<string>,
): { project: WeaponPackProject; fullType: string } {
  let itemName = safeName(choice.displayName || mesh.name);
  if (seenNames.has(itemName)) {
    let n = 2;
    while (seenNames.has(`${itemName}${n}`)) n++;
    itemName = `${itemName}${n}`;
  }
  seenNames.add(itemName);

  const built = gunFromRecipe(recipe, project, {
    displayName: choice.displayName || mesh.name,
    itemName,
    meshAssetId: meshRec.id,
    textureAssetId: texRec?.id,
  });

  let next = applyPatch(project, addGunPatch(built, project)).next;

  if (iconRec) {
    const weapon = next.scripts.items[built.fullType];
    next = {
      ...next,
      scripts: {
        ...next.scripts,
        items: { ...next.scripts.items, [built.fullType]: { ...weapon, iconAssetId: iconRec.id } },
      },
    };
  }
  return { project: next, fullType: built.fullType };
}

const addRecord = (p: WeaponPackProject, rec: AssetRecord): WeaponPackProject =>
  (p.assets.records[rec.id]
    ? p
    : { ...p, assets: { records: { ...p.assets.records, [rec.id]: rec } } });

function uniqueModelId(p: WeaponPackProject, base: string): string {
  if (!p.scripts.models[base]) return base;
  let n = 2;
  while (p.scripts.models[`${base}${n}`]) n++;
  return `${base}${n}`;
}

const apply = (p: WeaponPackProject, patch: Patch | null): WeaponPackProject => (patch ? applyPatch(p, patch).next : p);

function addMagazine(p: WeaponPackProject, modelId: string, displayName: string, gun: string | undefined, notes: string[], iconId?: string): WeaponPackProject {
  if (!gun) {
    const made = newItemPatch(p, { kind: 'magazine', displayName, modelId });
    return withIcon(apply(p, made.patch), made.fullType, iconId);
  }
  const accepted = gunMagazines(p, gun);
  const bare = accepted.find((m) => p.scripts.items[m]?.kind === 'magazine' && !p.scripts.items[m].staticModel);
  let next = p;
  let target: string;
  if (bare) {
    next = apply(next, setItemModelPatch(bare, modelId, next));
    target = bare;
  } else if (accepted[0] && next.scripts.items[accepted[0]]) {
    const like = next.scripts.items[accepted[0]];
    const made = newItemPatch(next, { kind: 'magazine', displayName, modelId });
    target = made.fullType;
    next = apply(next, made.patch);
    next = apply(next, { label: 'Copy the magazine', ops: [{ op: 'set', path: ['scripts', 'items', made.fullType, 'raw'], value: { ...like.raw } }] });
    next = apply(next, setGunMagazinesPatch(next, gun, [...accepted, made.fullType], 'Add a magazine'));
  } else {
    notes.push(`${p.scripts.items[gun]?.displayName ?? gun} doesn't load from a magazine, so "${displayName}" came in as a model only.`);
    return next;
  }
  return withIcon(apply(next, fitMagazinePatch(next, gun)), target, iconId);
}

function withIcon(p: WeaponPackProject, fullType: string, iconId: string | undefined): WeaponPackProject {
  const item = p.scripts.items[fullType];
  if (!iconId || !item) return p;
  return { ...p, scripts: { ...p.scripts, items: { ...p.scripts.items, [fullType]: { ...item, iconAssetId: iconId } } } };
}

export function defaultChoices(survey: LooseSurvey, recipeId = 'assault-rifle'): LooseChoice[] {
  const guns = survey.meshes.filter((m) => !nameWords(m.name).some((w) => NOT_A_GUN.has(w)));
  return survey.meshes.map((m) => {
    const words = nameWords(m.name);
    const magazine = words.some((w) => MAGAZINE_WORDS.has(w));
    return {
      key: m.key,
      recipeId: guns.includes(m) ? recipeId : null,
      displayName: guns.includes(m) ? gunName(m.name) : prettyName(m.name),
      ...(magazine ? { magazineFor: gunForMagazine(m.name, guns)?.key ?? null } : {}),
    };
  });
}

export function nameWords(stem: string): string[] {
  return stem
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([A-Za-z])(\d)/g, '$1 $2')
    .replace(/(\d)([A-Za-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

const MAGAZINE_WORDS = new Set(['mag', 'mags', 'magazine', 'magazines', 'clip', 'drum']);
const NOT_A_GUN = new Set([...MAGAZINE_WORDS, 'stock', 'scope', 'sight', 'sights', 'suppressor', 'silencer', 'grip', 'foregrip',
  'bipod', 'rail', 'laser', 'light', 'bayonet', 'sling', 'round', 'rounds', 'bullet', 'bullets', 'shell', 'shells']);
const FILLER = new Set([...MAGAZINE_WORDS, 'nomag', 'body', 'gun', 'model', 'mesh', 'lod', 'low', 'high', 'lp', 'hp', 'final', 'new', 'extended', 'ext']);

export function gunForMagazine<T extends { name: string }>(magName: string, guns: T[]): T | undefined {
  if (guns.length === 1) return guns[0];
  const mine = nameWords(magName).filter((w) => !FILLER.has(w));
  let best: T | undefined;
  let bestScore = 0;
  for (const g of guns) {
    const theirs = new Set(nameWords(g.name).filter((w) => !FILLER.has(w)));
    const shared = mine.filter((w) => theirs.has(w)).length;
    if (shared > bestScore) { best = g; bestScore = shared; } else if (shared === bestScore) best = undefined;
  }
  return bestScore ? best : undefined;
}

export function prettyName(stem: string): string {
  return stem
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim() || stem;
}

const GENERIC_FOLDER = /^(media|common|contents|mods|models|models_x|weapons|textures|meshes|export|exports|\d+(\.\d+)*)$/i;

export function nameFromPath(path: string | null, fallback: string): string {
  const segs = (path ?? '').split(/[\\/]+/).filter(Boolean);
  for (let i = segs.length - 1; i >= 0 && i >= segs.length - 6; i--) if (!GENERIC_FOLDER.test(segs[i]) && !/:$/.test(segs[i])) return segs[i];
  return fallback;
}

export function gunName(stem: string): string {
  const words = prettyName(stem).split(' ');
  const kept = words.filter((w) => !/^(nomag|body)$/i.test(w));
  return kept.length ? kept.join(' ') : prettyName(stem);
}

export const idFromFolder = (folderName: string): string => safeName(folderName.replace(/\s+/g, '')) || newId('pack');
