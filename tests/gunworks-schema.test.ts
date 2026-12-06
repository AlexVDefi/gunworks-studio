import { describe, expect, it } from 'vitest';
import {
  ANIM_VARS, ARCHETYPES, GW_EVENT_NAMES, NODE_INVARIANTS, STAGE_EMIT_ORDER, STAGE_SPEC,
  STAT_NAMES, STAT_REGISTRY, defaultBaseClip, isBooleanStat, isNonMagArchetype, isStatName,
  isStringStat, stagesFor, isAppOnlyStage, supportsArithmetic, GUNWORKS_SCHEMA,
} from '@core/gunworks/stat-registry';

describe('Gunworks schema', () => {
  it('carries the full StatsFactory registry', () => {
    expect(STAT_NAMES.length).toBeGreaterThanOrEqual(70);
    for (const s of ['MaxDamage', 'MinDamage', 'CritDmgMultiplier', 'RecoilDelay', 'MaxRange',
      'ConditionLowerChanceOneIn', 'RackAfterShot', 'WeaponSprite', 'FireModePossibilities']) {
      expect(isStatName(s), `${s} missing from the registry`).toBe(true);
    }
    expect(isStatName('NotAStat')).toBe(false);
  });

  it('preserves the getter names that do not follow get<Name>', () => {
    expect(STAT_REGISTRY.CritDmgMultiplier.get).toBe('getCriticalDamageMultiplier');
    expect(STAT_REGISTRY.ConditionLowerChanceOneIn.get).toBe('getConditionLowerChance');
    expect(STAT_REGISTRY.RackAfterShot.get).toBe('isRackAfterShoot');
  });

  it('classifies stats so the UI and emitter pick the right control and Lua type', () => {
    expect(isBooleanStat('PiercingBullets')).toBe(true);
    expect(isBooleanStat('MaxDamage')).toBe(false);
    expect(isStringStat('WeaponSprite')).toBe(true);
    expect(supportsArithmetic('MaxDamage')).toBe(true);
    expect(supportsArithmetic('WeaponSprite')).toBe(false);
    expect(supportsArithmetic('PiercingBullets')).toBe(false);
    expect(supportsArithmetic('FireModePossibilities')).toBe(false);
  });

  it('knows all seven archetypes and exactly which five are non-magazine', () => {
    expect(ARCHETYPES).toHaveLength(7);
    for (const a of ['shotgun', 'revolver', 'boltactionnomag', 'doublebarrel', 'lever']) {
      expect(isNonMagArchetype(a), `${a} should be non-mag`).toBe(true);
    }
    expect(isNonMagArchetype('magazine')).toBe(false);
    expect(isNonMagArchetype('magazinehandgun')).toBe(false);
  });

  it('gives magazine guns a short-load stage and non-magazine guns none', () => {
    expect(stagesFor('magazine')).toContain('loadShort');
    expect(stagesFor('magazinehandgun')).toContain('loadShort');
    for (const a of ['shotgun', 'revolver', 'boltactionnomag', 'doublebarrel', 'lever'] as const) {
      expect(stagesFor(a)).not.toContain('loadShort');
    }
  });

  it('always includes a rack stage', () => {
    for (const a of ARCHETYPES) expect(stagesFor(a), `${a} has no rack stage`).toContain('rack');
  });

  it('maps each stage to its gate variable and completion event', () => {
    expect(STAGE_SPEC.load.stateVar).toBe('isLoading');
    expect(STAGE_SPEC.loadShort.stateVar).toBe('isLoadingShort');
    expect(STAGE_SPEC.rack.stateVar).toBe('isRacking');
    expect(STAGE_SPEC.unload.stateVar).toBe('isUnloading');
    expect(STAGE_SPEC.load.finish).toBe('loadFinished');
    expect(STAGE_SPEC.loadShort.finish).toBe('loadFinished');
    expect(STAGE_SPEC.rack.finish).toBe('rackingFinished');
    expect(STAGE_SPEC.unload.finish).toBe('unloadFinished');
    expect(STAGE_EMIT_ORDER).toEqual(['unload', 'load', 'loadShort', 'loadChamber', 'clip', 'rack', 'rackAim', 'rackOpen', 'rackClose']);
  });

  it('gates the split rack strokes on GunworksRackPhase, above the aimed rack', () => {
    expect(STAGE_SPEC.rackOpen.conditions).toEqual([{ name: 'GunworksRackPhase', type: 'STRING', value: 'open' }]);
    expect(STAGE_SPEC.rackClose.conditions).toEqual([{ name: 'GunworksRackPhase', type: 'STRING', value: 'close' }]);
    expect(STAGE_SPEC.rackOpen.priority).toBeGreaterThan(STAGE_SPEC.rackAim.priority ?? 10);
    expect(STAGE_SPEC.loadChamber.conditions).toEqual([{ name: 'GunworksReloadStep', type: 'STRING', value: 'loadChamber' }]);
    expect(STAGE_SPEC.clip.conditions).toEqual([{ name: 'GunworksReloadStep', type: 'STRING', value: 'insertClip' }]);
  });

  it('gates the aimed rack on RackAiming, above the plain rack', () => {
    expect(STAGE_SPEC.rackAim.stateVar).toBe('isRacking');
    expect(STAGE_SPEC.rackAim.conditions).toEqual([{ name: 'RackAiming', type: 'BOOL', value: 'true' }]);
    expect(STAGE_SPEC.rackAim.priority).toBeGreaterThan(STAGE_SPEC.rack.priority ?? 10);
  });

  it('supplies a default base clip for every stage of every archetype', () => {
    for (const a of ARCHETYPES) {
      for (const stage of stagesFor(a)) {
        if (isAppOnlyStage(a, stage)) continue;
        expect(defaultBaseClip(a, stage), `${a}/${stage} has no base clip`).toBeTruthy();
      }
    }
    expect(defaultBaseClip('boltactionnomag', 'rack')).toBe('Bob_Reload_Bolt_Rack');
  });

  it('carries no invented per-round intervals', () => {
    expect(GUNWORKS_SCHEMA.archetypes).not.toHaveProperty('vanillaLoadSeconds');
  });

  it('gives archetypes that share a base clip the same base clip', () => {
    expect(defaultBaseClip('boltactionnomag', 'load')).toBe(defaultBaseClip('shotgun', 'load'));
  });

  it('carries the animation variables Gunworks actually derives', () => {
    expect(ANIM_VARS.reloadVariable).toBe('GunworksReloadAnim');
    expect(ANIM_VARS.gripVariable).toBe('GunworksGripAnim');
    expect(ANIM_VARS.magAttachLocation).toBe('GunworksReloadMag');
    expect(ANIM_VARS.handAttachLocation).toBe('GunworksReloadHand');
  });

  it('carries the five prop-marker events', () => {
    expect(GW_EVENT_NAMES.sort()).toEqual(
      ['gwPartToGun', 'gwPartToHand', 'gwSetHandProp', 'gwSetPart', 'gwSetProp'],
    );
  });

  it('pins the node invariants that fail silently when wrong', () => {
    expect(NODE_INVARIANTS.conditionPriority).toBe(10);
    expect(NODE_INVARIANTS.speedScale).toBe('ReloadSpeed');
    expect(NODE_INVARIANTS.looped).toBe(false);
    expect(NODE_INVARIANTS.completionEventTime).toBe('End');
    expect(NODE_INVARIANTS.forbidXExtends).toBe(true);
    expect(NODE_INVARIANTS.magazineUnloadReverse).toBe(true);
  });
});
