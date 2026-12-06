import type { PackLayout } from '../model/project';

export interface Layout {
  modInfo(): string;
  buildMedia(rel: string): string;
  assetMedia(rel: string): string;
  script(rel: string): string;
  sharedLua(file: string): string;
  serverLua(file: string): string;
  clientLua(file: string): string;
  registries(): string;
  animNode(state: string, file: string): string;
  animClip(file: string): string;
  model(rel: string): string;
  texture(rel: string): string;
  icon(icon: string): string;
  sound(rel: string): string;
  translation(lang: string, file: string): string;
  packRoot(rel: string): string;
}

const clean = (s: string) => s.replace(/^\/+|\/+$/g, '');

export function makeLayout(l: PackLayout, modId: string): Layout {
  const base = l.kind === 'contents' ? `Contents/mods/${l.modFolder || modId}` : '';
  const buildRoot = base ? `${base}/${l.buildFolder}` : l.buildFolder;
  const commonRoot = base ? `${base}/common` : 'common';
  const assetRoot = l.mediaSplit === 'common' ? `${commonRoot}/media` : `${buildRoot}/media`;
  const buildMediaRoot = `${buildRoot}/media`;
  const ns = l.luaNamespace || modId;
  const scriptFolder = l.scriptFolder || modId;

  const bm = (rel: string) => (rel ? `${buildMediaRoot}/${clean(rel)}` : buildMediaRoot);
  const am = (rel: string) => (rel ? `${assetRoot}/${clean(rel)}` : assetRoot);

  return {
    modInfo: () => `${buildRoot}/mod.info`,
    buildMedia: bm,
    assetMedia: am,
    script: (rel) => bm(`scripts/${scriptFolder}/${clean(rel)}`),
    sharedLua: (file) => bm(`lua/shared/${ns}/${clean(file)}`),
    serverLua: (file) => bm(`lua/server/${ns}/${clean(file)}`),
    clientLua: (file) => bm(`lua/client/${ns}/${clean(file)}`),
    registries: () => bm('registries.lua'),
    animNode: (state, file) => bm(`AnimSets/player/${clean(state)}/${clean(file)}`),
    animClip: (file) => am(`anims_X/Bob/${clean(file)}`),
    model: (rel) => am(`models_X/${clean(rel)}`),
    texture: (rel) => am(`textures/${clean(rel)}`),
    icon: (icon) => am(`textures/Item_${clean(icon)}.png`),
    sound: (rel) => am(`sound/${clean(rel)}`),
    translation: (lang, file) => bm(`lua/shared/Translate/${lang}/${clean(file)}`),
    packRoot: (rel) => (base ? `${base}/${clean(rel)}` : clean(rel)),
  };
}

export async function detectLayout(
  list: (relDir: string) => Promise<Array<{ name: string; kind: 'file' | 'dir' }>>,
): Promise<Partial<PackLayout> | null> {
  const isBuildDir = (n: string) => /^\d+(\.\d+)*$/.test(n);
  const top = await list('');

  if (top.some((e) => e.kind === 'dir' && e.name.toLowerCase() === 'contents')) {
    const contents = await list('Contents');
    const modsDir = contents.find((e) => e.kind === 'dir' && e.name.toLowerCase() === 'mods');
    if (modsDir) {
      const mods = await list(`Contents/${modsDir.name}`);
      const first = mods.find((e) => e.kind === 'dir');
      if (first) {
        const inner = await list(`Contents/${modsDir.name}/${first.name}`);
        const build = inner.find((e) => e.kind === 'dir' && isBuildDir(e.name));
        return {
          kind: 'contents',
          modFolder: first.name,
          buildFolder: build?.name ?? '42.13',
          mediaSplit: inner.some((e) => e.kind === 'dir' && e.name.toLowerCase() === 'common') ? 'common' : 'build',
        };
      }
    }
  }

  const build = top.find((e) => e.kind === 'dir' && isBuildDir(e.name));
  if (build) {
    return {
      kind: 'repo',
      buildFolder: build.name,
      mediaSplit: top.some((e) => e.kind === 'dir' && e.name.toLowerCase() === 'common') ? 'common' : 'build',
    };
  }
  return null;
}
