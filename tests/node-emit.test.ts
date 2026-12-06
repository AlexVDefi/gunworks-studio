import { describe, expect, it } from 'vitest';
import { emitAnimNode, nodeFileName, stageNode } from '@core/anim/node-emit';
import { parseXml } from '@core/anim/xml';
import { NODE_INVARIANTS, STAGE_SPEC } from '@core/gunworks/stat-registry';

const parse = (xml: string) => parseXml(xml);

function texts(xml: string, tag: string): string[] {
  const root = parse(xml);
  return root.children.filter((c) => c.tag === tag).map((c) => c.text ?? '');
}
function blocks(xml: string, tag: string): Array<Record<string, string>> {
  const root = parse(xml);
  return root.children
    .filter((c) => c.tag === tag)
    .map((c) => Object.fromEntries(c.children.map((k) => [k.tag, k.text ?? ''])));
}

describe('a load node', () => {
  const node = stageNode({ animId: 'GateRifle', stage: 'load', animName: 'Bob_GateRifle' });
  const xml = emitAnimNode(node);

  it('parses as XML', () => {
    expect(() => parse(xml)).not.toThrow();
    expect(parse(xml).tag).toBe('animNode');
  });

  it('names itself the way the file is named, which the engine requires', () => {
    expect(texts(xml, 'm_Name')).toEqual(['GateRifle_Load']);
    expect(nodeFileName(node)).toBe('GateRifle_Load.xml');
  });

  it('carries the three conditions that select this gun and this stage', () => {
    const conds = blocks(xml, 'm_Conditions');
    expect(conds).toEqual(expect.arrayContaining([
      { m_Name: 'PerformingAction', m_Type: 'STRING', m_StringValue: 'Reload' },
      { m_Name: 'GunworksReloadAnim', m_Type: 'STRING', m_StringValue: 'GateRifle' },
      { m_Name: 'isLoading', m_Type: 'BOOL', m_BoolValue: 'true' },
    ]));
  });

  it('writes the typed value tag, not the generic one', () => {
    expect(xml).not.toContain('<m_Value>');
    expect(xml).toContain('<m_StringValue>');
    expect(xml).toContain('<m_BoolValue>');
  });

  it('ends with the completion event, or the reload never finishes', () => {
    const events = blocks(xml, 'm_Events');
    const finish = events.find((e) => e.m_EventName === 'loadFinished');
    expect(finish).toBeTruthy();
    expect(finish!.m_Time).toBe('End');
  });

  it('carries the framework invariants', () => {
    expect(texts(xml, 'm_SpeedScale')).toEqual([NODE_INVARIANTS.speedScale]);
    expect(texts(xml, 'm_ConditionPriority')).toEqual([String(NODE_INVARIANTS.conditionPriority)]);
    expect(texts(xml, 'm_Looped')).toEqual(['false']);
    expect(texts(xml, 'm_EarlyTransitionOut')).toEqual(['true']);
    expect(texts(xml, 'm_deferredBoneAxis')).toEqual(['Y']);
  });

  it('has no x_extends anywhere', () => {
    expect(xml).not.toContain('x_extends');
  });

  it('uses the stage blend time from the framework schema', () => {
    expect(texts(xml, 'm_BlendTime')).toEqual([STAGE_SPEC.load.blendTime.toFixed(2)]);
  });
});

describe('stage variants', () => {
  it.each([
    ['load', 'isLoading', 'loadFinished', 'Load'],
    ['loadShort', 'isLoadingShort', 'loadFinished', 'LoadShort'],
    ['rack', 'isRacking', 'rackingFinished', 'Rack'],
    ['unload', 'isUnloading', 'unloadFinished', 'Unload'],
  ] as const)('%s gates on %s and finishes with %s', (stage, stateVar, finish, suffix) => {
    const xml = emitAnimNode(stageNode({ animId: 'X', stage, animName: 'Bob_X' }));
    expect(blocks(xml, 'm_Conditions').some((c) => c.m_Name === stateVar && c.m_BoolValue === 'true')).toBe(true);
    expect(blocks(xml, 'm_Events').some((e) => e.m_EventName === finish)).toBe(true);
    expect(texts(xml, 'm_Name')).toEqual([`X_${suffix}`]);
  });
});

describe('a marker on the first frame', () => {
  it('fires at Start, since a percentage event at 0 is never reached', () => {
    const xml = emitAnimNode(stageNode({
      animId: 'X', stage: 'load', animName: 'Bob_X',
      events: [{ event: 'gwSetProp', timePc: 0, value: 'M.Shell' }, { event: 'gwSetProp', timePc: 0.5, value: '' }],
    }));
    const props = blocks(xml, 'm_Events').filter((e) => e.m_EventName === 'gwSetProp');
    expect(props.find((e) => e.m_ParameterValue === 'M.Shell')).toMatchObject({ m_Time: 'Start' });
    expect(props.find((e) => e.m_ParameterValue === 'M.Shell')?.m_TimePc).toBeUndefined();
    expect(props.find((e) => !e.m_ParameterValue)?.m_TimePc).toBe('0.5000');
  });
});

describe('a magazine unload', () => {
  it('plays the load clip backwards when asked', () => {
    const xml = emitAnimNode(stageNode({ animId: 'X', stage: 'unload', animName: 'Bob_X', reverse: true }));
    expect(texts(xml, 'm_AnimReverse')).toEqual(['true']);
  });

  it('omits the flag entirely when it plays forwards', () => {
    const xml = emitAnimNode(stageNode({ animId: 'X', stage: 'unload', animName: 'Bob_X' }));
    expect(xml).not.toContain('m_AnimReverse');
  });
});

describe('markers', () => {
  const xml = emitAnimNode(stageNode({
    animId: 'X', stage: 'load', animName: 'Bob_X',
    events: [
      { event: 'gwPartToGun', timePc: 0.7668, value: 'Mod.RamRod' },
      { event: 'gwSetHandProp', timePc: 0.07, value: 'Mod.PaperCartridge' },
      { event: 'gwSetHandProp', timePc: 0.3722, value: '' },
    ],
  }));

  it('writes fractions of the clip, never seconds', () => {
    const events = blocks(xml, 'm_Events').filter((e) => e.m_EventName.startsWith('gw'));
    expect(events.every((e) => 'm_TimePc' in e)).toBe(true);
    expect(events.some((e) => e.m_TimePc === '0.7668')).toBe(true);
  });

  it('keeps an empty parameter, which is how a prop is cleared', () => {
    const clear = blocks(xml, 'm_Events').find((e) => e.m_EventName === 'gwSetHandProp' && e.m_TimePc === '0.3722');
    expect(clear).toBeTruthy();
    expect(clear!.m_ParameterValue).toBe('');
  });

  it('orders Start, then timed, then End', () => {
    const names = blocks(xml, 'm_Events');
    expect(names[0].m_Time).toBe('Start');
    expect(names[names.length - 1].m_Time).toBe('End');
  });

  it('does not add a second completion event when the author placed one', () => {
    const withOwn = emitAnimNode(stageNode({
      animId: 'X', stage: 'load', animName: 'Bob_X',
      events: [{ event: 'loadFinished', time: 'End' }],
    }));
    expect(blocks(withOwn, 'm_Events').filter((e) => e.m_EventName === 'loadFinished')).toHaveLength(1);
  });
});

describe('determinism and safety', () => {
  it('is byte-identical across two emits of the same node', () => {
    const make = () => emitAnimNode(stageNode({
      animId: 'X', stage: 'load', animName: 'Bob_X',
      events: [
        { event: 'gwSetProp', timePc: 0.5, value: 'A' },
        { event: 'gwSetProp', timePc: 0.2, value: 'B' },
      ],
    }));
    expect(make()).toBe(make());
  });

  it('escapes text rather than emitting broken XML', () => {
    const xml = emitAnimNode(stageNode({ animId: 'A&B', stage: 'load', animName: 'Bob_<X>' }));
    expect(xml).toContain('&amp;');
    expect(xml).toContain('&lt;X&gt;');
    expect(() => parse(xml)).not.toThrow();
  });
});

import fs from 'node:fs';
import path from 'node:path';

const SHIPPED = path.join(
  process.env.PZ_MODS || 'C:/dev/mods',
  'Gunsmithing/Contents/mods/Gunsmithing/42/media/AnimSets/player/actions/FlintlockShotgun_Load.xml',
);
const shippedExists = fs.existsSync(SHIPPED);

describe.skipIf(!shippedExists)('against a shipped Gunworks node', () => {
  const real = fs.readFileSync(SHIPPED, 'utf8');
  const mine = emitAnimNode(stageNode({
    animId: 'FlintlockShotgun', stage: 'load', animName: 'Bob_FlintlockShotgun',
    events: [{ event: 'gwSetHandProp', timePc: 0.07, value: 'Gunsmithing.PaperCartridge' }],
  }));

  it('emits every element the shipped node carries', () => {
    const tagsOf = (xml: string) => new Set(parse(xml).children.map((c) => c.tag));
    const missing = [...tagsOf(real)].filter((t) => !tagsOf(mine).has(t));
    expect(missing).toEqual([]);
  });

  it('matches its conditions field for field', () => {
    const shape = (xml: string) => blocks(xml, 'm_Conditions')
      .map((c) => `${c.m_Name}:${c.m_Type}`).sort();
    expect(shape(mine)).toEqual(shape(real));
  });

  it('agrees on the invariants the framework depends on', () => {
    for (const tag of ['m_SpeedScale', 'm_ConditionPriority', 'm_Looped', 'm_EarlyTransitionOut', 'm_deferredBoneAxis']) {
      expect(texts(mine, tag)).toEqual(texts(real, tag));
    }
  });

  it('agrees that the completion event sits at End', () => {
    const finishOf = (xml: string) => blocks(xml, 'm_Events').find((e) => e.m_EventName === 'loadFinished');
    expect(finishOf(mine)!.m_Time).toBe(finishOf(real)!.m_Time);
  });
});

describe('what the game itself puts part-way through the clip', () => {
  it('chambers the round on a rack, which nothing else does', () => {
    for (const stage of ['rack', 'rackAim'] as const) {
      const events = blocks(emitAnimNode(stageNode({ animId: 'GateRifle', stage, animName: 'Bob_Rack' })), 'm_Events');
      const chamber = events.find((e) => e.m_EventName === 'rackBullet');
      expect(chamber, stage).toBeTruthy();
      expect(Number(chamber!.m_TimePc)).toBeCloseTo(0.3);
    }
  });

  it('does not chamber twice when the author timed it', () => {
    const node = stageNode({ animId: 'GateRifle', stage: 'rack', animName: 'Bob_Rack', events: [{ event: 'rackBullet', timePc: 0.6 }] });
    expect(blocks(emitAnimNode(node), 'm_Events').filter((e) => e.m_EventName === 'rackBullet')).toHaveLength(1);
  });

  it('plays the magazine going in, for a gun that takes one', () => {
    const events = blocks(emitAnimNode(stageNode({ animId: 'GateRifle', stage: 'load', animName: 'Bob_Load', magazine: true })), 'm_Events');
    const sounds = events.filter((e) => e.m_EventName === 'playReloadSound').map((e) => [e.m_ParameterValue, e.m_Time ?? Number(e.m_TimePc)]);
    expect(sounds).toEqual([['insertAmmoStart', 'Start'], ['load', 0.3]]);
  });

  it('leaves a round-by-round load with its one sound', () => {
    const events = blocks(emitAnimNode(stageNode({ animId: 'GateRifle', stage: 'load', animName: 'Bob_Load' })), 'm_Events');
    expect(events.filter((e) => e.m_EventName === 'playReloadSound')).toHaveLength(1);
    expect(events.some((e) => e.m_EventName === 'rackBullet')).toBe(false);
  });
});
