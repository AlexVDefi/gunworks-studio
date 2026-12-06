import { describe, expect, it } from 'vitest';
import { setBoneKey, boneLanes, type Keyframes } from '@core/anim/pose-edit';

const ZERO: [number, number, number] = [0, 0, 0];
const R: [number, number, number] = [0.4, 0, 0];

describe('keys the solver wrote, versus keys the user made', () => {
  it('hides an auto key from the dopesheet while keeping it in the data', () => {
    let k: Keyframes = {};
    k = setBoneKey(k, 'Bip01_Spine', 10, { rot: R, pos: ZERO }, { endTick: 60 });
    k = setBoneKey(k, 'Bip01_L_Calf', 10, { rot: R, pos: ZERO }, { endTick: 60, auto: true });

    expect(k['Bip01_L_Calf']).toBeDefined();
    const lanes = boneLanes(k, 2, (b) => b);
    expect(lanes.map((l) => l.bone)).toEqual(['Bip01_Spine']);
  });

  it('promotes an auto key the moment the user edits that bone directly', () => {
    let k: Keyframes = {};
    k = setBoneKey(k, 'Bip01_L_Calf', 10, { rot: R, pos: ZERO }, { endTick: 60, auto: true });
    expect(boneLanes(k, 2, (b) => b)).toHaveLength(0);

    k = setBoneKey(k, 'Bip01_L_Calf', 10, { rot: [0.9, 0, 0], pos: ZERO }, { endTick: 60 });
    expect(boneLanes(k, 2, (b) => b).map((l) => l.bone)).toEqual(['Bip01_L_Calf']);
  });

  it('never lets a later auto write hide a key the user made', () => {
    let k: Keyframes = {};
    k = setBoneKey(k, 'Bip01_L_Calf', 10, { rot: R, pos: ZERO }, { endTick: 60 });
    k = setBoneKey(k, 'Bip01_L_Calf', 10, { rot: [0.5, 0, 0], pos: ZERO }, { endTick: 60, auto: true });
    expect(k['Bip01_L_Calf'].find((x) => x.tick === 10)?.auto).toBeUndefined();
    expect(boneLanes(k, 2, (b) => b)).toHaveLength(1);
  });

  it('leaves a bone with only auto keys out of the sheet entirely', () => {
    let k: Keyframes = {};
    k = setBoneKey(k, 'Bip01_R_Foot', 5, { rot: R, pos: ZERO }, { endTick: 60, auto: true });
    k = setBoneKey(k, 'Bip01_R_Foot', 25, { rot: R, pos: ZERO }, { endTick: 60, auto: true });
    expect(boneLanes(k, 2, (b) => b)).toHaveLength(0);
  });
});
