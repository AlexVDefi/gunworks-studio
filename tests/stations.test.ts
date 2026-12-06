import { describe, expect, it } from 'vitest';
import { addGunPatch, emptyProject, gunFromRecipe } from '@core/model/defaults';
import { recipeById } from '@core/model/recipes';
import { applyPatch, setPath } from '@core/model/patch';
import { validate } from '@core/validate/rules';
import { gunProgress, gunStations, isComplete, nextStation, worstStatus, STATIONS } from '../src/ui/stations';
import { setLoot } from '@core/world/loot';
import type { WeaponPackProject } from '@core/model/project';

function build(recipeId: string, name = 'Test Gun') {
  const p0 = emptyProject({ modId: 'TestGuns', name: 'Test Guns' });
  const g = gunFromRecipe(recipeById(recipeId)!, p0, { displayName: name });
  return { project: applyPatch(p0, addGunPatch(g, p0)).next, fullType: g.fullType, modelId: g.model.id };
}
const set = (p: WeaponPackProject, path: (string | number)[], v: unknown) =>
  applyPatch(p, setPath('t', path, v)).next;

const stationsFor = (p: WeaponPackProject, fullType: string) => gunStations(p, fullType, validate(p));

describe('progress', () => {
  it('starts a fresh gun with an empty model and a locked attachments station', () => {
    const { project, fullType } = build('assault-rifle');
    const s = stationsFor(project, fullType);
    expect(s.model.status).toBe('empty');
    expect(s.attachments.locked).toBe(true);
    expect(s.icon.locked).toBe(true);
  });

  it('counts placed spots and only calls them done when all are placed', () => {
    const { project, fullType, modelId } = build('assault-rifle');
    let p = set(project, ['scripts', 'models', modelId, 'attachments', 'muzzle'],
      { offset: [0, 0.4, 0], rotate: [0, 0, 0] });
    expect(stationsFor(p, fullType).attachments.status).toBe('doing');

    const model = p.scripts.models[modelId];
    const all = Object.fromEntries(Object.keys(model.attachments)
      .map((k) => [k, { offset: [0, 0.4, 0], rotate: [0, 0, 0] }]));
    p = set(p, ['scripts', 'models', modelId, 'attachments'], all);
    expect(stationsFor(p, fullType).attachments.status).toBe('done');
  });

  it('treats the vanilla animation as a finished state, not a problem', () => {
    const { project, fullType } = build('assault-rifle');
    const s = stationsFor(project, fullType);
    expect(s.animation.status).toBe('default');
    expect(s.animation.note).toMatch(/built-in/);
  });

  it('never reports a problem of its own when the validator is silent', () => {
    const { project, fullType } = build('assault-rifle');
    const s = gunStations(project, fullType, []);
    for (const st of STATIONS) {
      expect(['empty', 'default', 'doing', 'done', 'notNeeded']).toContain(s[st.id].status);
    }
  });

  it('shows nothing done on a fresh gun except the name the user gave it', () => {
    const { project, fullType } = build('assault-rifle');
    const s = gunStations(project, fullType, []);
    const done = STATIONS.filter((st) => s[st.id].status === 'done').map((st) => st.id);
    expect(done).toEqual(['text']);
    for (const id of ['stats', 'ammo', 'fire', 'sound', 'animation'] as const) expect(s[id].status).toBe('default');
    for (const id of ['rules', 'craft'] as const) expect(s[id].status).toBe('notNeeded');
  });

  it('calls a station done once a template value is changed, and default again when it is put back', () => {
    const { project, fullType } = build('assault-rifle');
    const was = project.scripts.items[fullType] as { stats: Record<string, number> };
    const key = Object.keys(was.stats).find((k) => typeof was.stats[k] === 'number')!;
    const edited = set(project, ['scripts', 'items', fullType, 'stats', key], was.stats[key] + 1);
    expect(gunStations(edited, fullType, []).stats.status).toBe('done');
    const back = set(edited, ['scripts', 'items', fullType, 'stats', key], was.stats[key]);
    expect(gunStations(back, fullType, []).stats.status).toBe('default');

    const fired = set(project, ['gunworks', 'rateOfFire', 'weapons', fullType, 'rpm'], 999);
    expect(gunStations(fired, fullType, []).fire.status).toBe('done');
  });

  it('treats a gun with no recipe snapshot as the mod author\'s own values', () => {
    const { project, fullType } = build('assault-rifle');
    const p = set(project, ['recipeDefaults'], {});
    expect(gunStations(p, fullType, []).stats.status).toBe('done');
  });
});

function finished() {
  const { project, fullType, modelId } = build('assault-rifle');
  let p = set(project, ['scripts', 'models', modelId, 'meshAssetId'], 'mesh1');
  const model = p.scripts.models[modelId];
  p = set(p, ['scripts', 'models', modelId, 'attachments'], Object.fromEntries(Object.keys(model.attachments)
    .map((k) => [k, { offset: [0, 0.4, 0], rotate: [0, 0, 0] }])));
  p = set(p, ['scripts', 'items', fullType, 'iconAssetId'], 'icon1');
  p = applyPatch(p, setLoot(p, fullType, [{ container: 'GunStoreShelf', weight: 2 }], 'Spawn it')).next;
  return { p, fullType };
}

describe('completeness', () => {
  it('reads a finished gun as complete, with defaults and optional stations counting', () => {
    const { p, fullType } = finished();
    const s = gunStations(p, fullType, []);
    expect(gunProgress(s)).toEqual({ done: STATIONS.length, total: STATIONS.length });
    expect(worstStatus(s)).toBe('done');
    expect(STATIONS.every((st) => isComplete(s[st.id].status))).toBe(true);
  });

  it('does not count a fresh gun as complete', () => {
    const { project, fullType } = build('assault-rifle');
    const { done, total } = gunProgress(gunStations(project, fullType, []));
    expect(done).toBeLessThan(total);
  });

  it('keeps a warning from completing a station', () => {
    const { p, fullType } = finished();
    const s = gunStations(p, fullType, [{ id: 'x', rule: 'T', severity: 'warning', title: 'Check', why: '', howToFix: '', where: { gun: fullType, station: 'sound' } } as never]);
    expect(s.sound.status).toBe('warn');
    expect(gunProgress(s).done).toBe(STATIONS.length - 1);
    expect(worstStatus(s)).toBe('warn');
  });
});

describe('problems come from findings', () => {
  it('shows a blocker on the station the finding names', () => {
    const { project, fullType } = build('assault-rifle');
    const p = set(project, ['scripts', 'items', fullType, 'magazineType'], undefined);
    const s = stationsFor(p, fullType);
    expect(s.ammo.status).toBe('blocked');
    expect(s.ammo.note).toMatch(/No magazine/);
  });

  it('warns about a missing texture rather than blocking, because the gun still renders', () => {
    const { project, fullType, modelId } = build('assault-rifle');
    const p = set(project, ['scripts', 'models', modelId, 'meshAssetId'], 'mesh1');
    const s = stationsFor(p, fullType);
    expect(s.model.status).toBe('warn');
    expect(s.model.note).toMatch(/No texture/);
  });

  it('uses the finding title verbatim, so the dot and the drawer say the same thing', () => {
    const { project, fullType } = build('assault-rifle');
    const p = set(project, ['scripts', 'items', fullType, 'magazineType'], undefined);
    const finding = validate(p).find((f) => f.where.station === 'ammo' && f.severity === 'blocker')!;
    expect(stationsFor(p, fullType).ammo.note).toBe(finding.title);
  });

  it('ignores a finding that names a different gun', () => {
    const { project, fullType } = build('assault-rifle');
    const other = gunFromRecipe(recipeById('revolver')!, project, { displayName: 'Other' });
    let p = applyPatch(project, addGunPatch(other, project)).next;
    p = set(p, ['scripts', 'items', other.fullType, 'magazineType'], undefined);

    const mine = stationsFor(p, fullType);
    const theirs = stationsFor(p, other.fullType);
    expect(mine.ammo.status).not.toBe('blocked');
    expect(theirs).toBeTruthy();
  });

  it('keeps the worst status when several findings hit one station', () => {
    const { project, fullType } = build('assault-rifle');
    const p = set(project, ['scripts', 'items', fullType, 'magazineType'], undefined);
    expect(worstStatus(stationsFor(p, fullType))).toBe('blocked');
  });

  it('warns that a gun with no distribution will never spawn', () => {
    const { project, fullType } = build('assault-rifle');
    expect(stationsFor(project, fullType).loot.status).toBe('warn');
  });
});

describe('navigation', () => {
  it('never points Next at a locked station', () => {
    const { project, fullType } = build('assault-rifle');
    const s = stationsFor(project, fullType);
    const next = nextStation(s, 'model');
    expect(next).toBeTruthy();
    expect(s[next!].locked).toBeFalsy();
  });

  it('skips defaults and not-needed stations, so Next only points at real work', () => {
    const { project, fullType } = build('assault-rifle');
    const s = gunStations(project, fullType, []);
    const next = nextStation(s, 'model')!;
    expect(isComplete(s[next].status)).toBe(false);
    expect(s[next].locked).toBeFalsy();
  });

  it('walks rail order and wraps round to an earlier open station', () => {
    const { p, fullType } = finished();
    const s = gunStations(p, fullType, []);
    s.model = { status: 'warn' };
    s.loot = { status: 'empty' };
    const order = STATIONS.map((x) => x.id);
    expect(nextStation(s, 'model')).toBe('loot');
    expect(nextStation(s, order[order.length - 1])).toBe('model');
  });

  it('points every lock at an earlier station on the rail', () => {
    const order = STATIONS.map((x) => x.id);
    for (const s of STATIONS) {
      if (!s.needs) continue;
      expect(order.indexOf(s.needs.station), `${s.id} needs ${s.needs.station}`).toBeGreaterThanOrEqual(0);
      expect(order.indexOf(s.needs.station)).toBeLessThan(order.indexOf(s.id));
    }
  });

  it('has nowhere to go on a finished gun', () => {
    const { p, fullType } = finished();
    expect(nextStation(gunStations(p, fullType, []), 'model')).toBeNull();
  });
});
