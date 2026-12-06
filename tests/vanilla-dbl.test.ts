import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { GUN_VAR, STEP_VAR, VANILLA_DBL_MS, reloadMs, vanillaDblFiles, type VanillaDblInput } from '@core/emit/vanilla-dbl';
import { makeLayout } from '@core/emit/layout';

const INSTALL = process.env.PZ_INSTALL || 'D:/Games/Steam/steamapps/common/ProjectZomboid';
const ANIMSETS = path.join(INSTALL, 'media/AnimSets');
const haveInstall = fs.existsSync(ANIMSETS);
const dec = new TextDecoder();
const IDENTITY = 'FrameTransformMatrix { 1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1;; }';
const clip = (set: string) => `xof 0303txt 0032
Frame Dummy01 {
 ${IDENTITY}
 Frame Bip01 {
  ${IDENTITY}
 }
}
AnimTicksPerSecond { 4800; }
AnimationSet ${set} {
 Animation { { Bip01 } AnimationKey { 2; 2; 0;3;0,0,0;;, 4800;3;1,0,0;;; } }
}
`;
const glbAnimName = (bytes: Uint8Array): string | null => {
  const len = new DataView(bytes.buffer, bytes.byteOffset).getUint32(12, true);
  return JSON.parse(dec.decode(bytes.subarray(20, 20 + len))).animations?.[0]?.name ?? null;
};

const layout = makeLayout({ kind: 'repo', buildFolder: '42', mediaSplit: 'common', luaNamespace: 'MyGuns', scriptFolder: 'MyGuns', defaultModule: 'MyGuns' } as never, 'MyGuns');
const input = (over: Partial<VanillaDblInput> = {}): VanillaDblInput => ({
  gunType: 'MyGuns.CoachGun',
  openModel: 'MyGuns.CoachGun_OPEN',
  prefix: 'CoachGun',
  load: { animName: 'Bob_CoachGun_load', text: clip('Bob_CoachGun_load'), openAt: 0.2 },
  rack: { animName: 'Bob_CoachGun_rack', text: clip('Bob_CoachGun_rack'), closeAt: 0.55 },
  ...over,
});
const byPath = (files: ReturnType<typeof vanillaDblFiles>) => new Map(files.map((f) => [f.path, dec.decode(f.bytes)]));

function facts(xml: string): string[] {
  const body = xml.replace(/\r/g, '').replace(/x_name="[^"]*"/g, '');
  const tag = (t: string) => [...body.matchAll(new RegExp(`<${t}>([^<]*)</${t}>`, 'g'))].map((m) => m[1]);
  const blocks = (t: string) => [...body.matchAll(new RegExp(`<${t}\\s*>([\\s\\S]*?)</${t}>`, 'g'))].map((m) => m[1].replace(/\s+/g, ''));
  return [
    ...['m_AnimName', 'm_Looped', 'm_BlendTime', 'm_EarlyTransitionOut', 'm_SpeedScale', 'm_SyncTrackingEnabled'].flatMap((t) => tag(t).map((v) => `${t}=${v}`)),
    ...blocks('m_Conditions').map((b) => `cond:${b}`),
    ...blocks('m_Events').map((b) => `event:${b}`),
    ...blocks('m_Transitions').map((b) => `transition:${b.replace(/<m_Target>[^<]*<\/m_Target>/, '')}`),
  ].sort();
}

describe('the vanilla double-barrel export', () => {
  it('writes the clips, six self-contained nodes and the shim where the game loads them', () => {
    const files = byPath(vanillaDblFiles(input(), layout));
    expect([...files.keys()].sort()).toEqual([
      '42/media/AnimSets/player-vehicle/actions/CoachGunLoadDblBarrel.xml',
      '42/media/AnimSets/player-vehicle/actions/CoachGunRackDblBarrel.xml',
      '42/media/AnimSets/player-vehicle/actions/CoachGunUnloadDblBarrel.xml',
      '42/media/AnimSets/player/actions/CoachGunLoadDblBarrel.xml',
      '42/media/AnimSets/player/actions/CoachGunRackDblBarrel.xml',
      '42/media/AnimSets/player/actions/CoachGunUnloadDblBarrel.xml',
      '42/media/lua/client/MyGuns/CoachGunDblBarrelReload.lua',
      '42/media/lua/server/MyGuns/CoachGunDblBarrelReloadServer.lua',
      'common/media/anims_X/Bob/Bob_CoachGun_load.glb',
      'common/media/anims_X/Bob/Bob_CoachGun_rack.glb',
    ]);
    for (const [p, text] of files) if (p.endsWith('.xml')) expect(text).not.toContain('x_extends');
  });

  it('outranks vanilla only for this gun, and swaps to its open model at the marked moments', () => {
    const files = byPath(vanillaDblFiles(input(), layout));
    const load = files.get('42/media/AnimSets/player/actions/CoachGunLoadDblBarrel.xml')!;
    const rack = files.get('42/media/AnimSets/player/actions/CoachGunRackDblBarrel.xml')!;
    expect(load).toContain(`<m_Name>${GUN_VAR}</m_Name>`);
    expect(load).toContain('<m_Value>MyGuns.CoachGun</m_Value>');
    expect(load.match(/<m_Conditions>/g)).toHaveLength(4);
    expect(load).toMatch(/changeWeaponSprite<\/m_EventName>\s*<m_TimePc>0\.2<\/m_TimePc>\s*<m_ParameterValue>MyGuns\.CoachGun_OPEN</);
    expect(rack).toMatch(/changeWeaponSprite<\/m_EventName>\s*<m_TimePc>0\.55<\/m_TimePc>\s*<m_ParameterValue>original</);
    expect(load).toContain('<m_Target>CoachGunRackDblBarrel</m_Target>');
  });

  it('falls back to vanilla timing when no moments are marked, and unloads with the load clip', () => {
    const files = byPath(vanillaDblFiles(input({ load: { animName: 'L', text: clip('Bob_Base'), openAt: null }, rack: { animName: 'R', text: clip('Bob_Base'), closeAt: null } }), layout));
    expect(files.get('42/media/AnimSets/player/actions/CoachGunLoadDblBarrel.xml')).toContain('<m_TimePc>0.14</m_TimePc>');
    expect(files.get('42/media/AnimSets/player/actions/CoachGunRackDblBarrel.xml')).toContain('<m_TimePc>0.42</m_TimePc>');
    expect(files.get('42/media/AnimSets/player-vehicle/actions/CoachGunRackDblBarrel.xml')).toContain('<m_TimePc>0.4</m_TimePc>');
    expect(files.get('42/media/AnimSets/player/actions/CoachGunUnloadDblBarrel.xml')).toContain('<m_AnimName>L</m_AnimName>');
  });

  it('tags only this gun in a shim that keeps vanilla behaviour', () => {
    const lua = byPath(vanillaDblFiles(input(), layout)).get('42/media/lua/client/MyGuns/CoachGunDblBarrelReload.lua')!;
    expect(lua).toContain('local GUN = "MyGuns.CoachGun"');
    expect(lua).toContain('start(self)');
    expect(lua).not.toMatch(/\bipairs\b|\bpcall\b|\bnext\(/);
    expect(lua).not.toContain('\t');
  });

  it('plays the aimed rack, ending in the aim pose, when the reload started while aiming', () => {
    const plain = byPath(vanillaDblFiles(input(), layout));
    expect([...plain.keys()].some((p) => p.includes('RackDblBarrelAim'))).toBe(false);
    const emitted = vanillaDblFiles(input({ rackAim: { animName: 'Bob_CoachGun_rackAim', text: clip('Bob_CoachGun_rackAim'), closeAt: 0.5 } }), layout);
    const files = byPath(emitted);
    const aimClip = emitted.find((f) => f.path === 'common/media/anims_X/Bob/Bob_CoachGun_rackAim.glb');
    expect(aimClip && glbAnimName(aimClip.bytes)).toBe('Bob_CoachGun_rackAim');
    const aim = files.get('42/media/AnimSets/player/actions/CoachGunRackDblBarrelAim.xml')!;
    expect(aim).toContain('<m_AnimName>Bob_CoachGun_rackAim</m_AnimName>');
    expect(aim).toMatch(new RegExp(`<m_Name>${STEP_VAR}</m_Name>\\s*<m_Type>STRING</m_Type>\\s*<m_Value>rackAim<`));
    expect(aim.match(/<m_Conditions>/g)).toHaveLength(4);
    expect(aim).not.toContain('m_EarlyTransitionOut');
    expect(files.get('42/media/AnimSets/player/actions/CoachGunRackDblBarrel.xml')).toContain('<m_EarlyTransitionOut>true</m_EarlyTransitionOut>');
    expect(aim).toMatch(/changeWeaponSprite<\/m_EventName>\s*<m_TimePc>0\.5<\/m_TimePc>\s*<m_ParameterValue>original</);
    const load = files.get('42/media/AnimSets/player/actions/CoachGunLoadDblBarrel.xml')!;
    expect(load).toContain('<m_Target>CoachGunRackDblBarrel</m_Target>');
    expect(load).toContain('<m_Target>CoachGunRackDblBarrelAim</m_Target>');
    const lua = files.get('42/media/lua/client/MyGuns/CoachGunDblBarrelReload.lua')!;
    expect(lua).toContain('local AIMED_RACK = true');
    expect(plain.get('42/media/lua/client/MyGuns/CoachGunDblBarrelReload.lua')).toContain('local AIMED_RACK = false');
  });

  it('reaches other players and the MP reloader: every node selects on a synced step, set before vanilla start', () => {
    const files = byPath(vanillaDblFiles(input(), layout));
    for (const [p, xml] of files) {
      if (!p.endsWith('.xml')) continue;
      expect(xml).toContain(`<m_Name>${STEP_VAR}</m_Name>`);
      expect(xml).not.toMatch(/<m_Name>(isLoading|isRacking|isUnloading|RackAiming)<\/m_Name>/);
    }
    const lua = files.get('42/media/lua/client/MyGuns/CoachGunDblBarrelReload.lua')!;
    expect(lua.indexOf('self:setAnimVariable(STEP, step)')).toBeLessThan(lua.indexOf('        start(self)'));
    expect(lua).toContain('addVariableToSyncList(STEP)');
    expect(lua).toContain('event == "loadFinished"');
    expect(lua).not.toMatch(/\bipairs\b|\bpcall\b|\bnext\(/);
    const server = files.get('42/media/lua/server/MyGuns/CoachGunDblBarrelReloadServer.lua')!;
    expect(server).toContain(`local RELOAD_MS = ${VANILLA_DBL_MS}`);
    expect(server).toContain('emulateAnimEvent(self.netAction, ISReloadWeaponAction.getReloadTime(self.character, RELOAD_MS), "loadFinished", nil)');
  });

  it('times the server reload by the load plus the longer close', () => {
    const base = input();
    expect(reloadMs(base)).toBe(VANILLA_DBL_MS);
    expect(reloadMs({ ...base, load: { ...base.load, seconds: 1.6 }, rack: { ...base.rack, seconds: 1.2 }, rackAim: { animName: 'a', text: clip('Bob_Base'), closeAt: null, seconds: 1.3 } })).toBe(3000);
  });

  describe.skipIf(!haveInstall)('against the game files', () => {
    const vanilla = (dir: string) => fs.readFileSync(path.join(ANIMSETS, dir, 'actions/LoadDblBarrel.xml'), 'utf8')
      .replace(/<m_Conditions[^>]*>\s*<m_Name>isLoading<\/m_Name>[\s\S]*?<\/m_Conditions>\s*/, '');
    const mine = (dir: string) => {
      const files = byPath(vanillaDblFiles(input({
        prefix: '', openModel: 'ShotgunDoubleBarrel_OPEN',
        load: { animName: 'Bob_Reload_DBShotgun_Load', text: clip('Bob_Base'), openAt: null },
        rack: { animName: 'Bob_Reload_DBShotgun_Rack', text: clip('Bob_Base'), closeAt: null },
      }), layout));
      return files.get(`42/media/AnimSets/${dir}/actions/LoadDblBarrel.xml`)!
        .replace(new RegExp(`<m_Conditions>\\s*<m_Name>(${GUN_VAR}|${STEP_VAR})</m_Name>[\\s\\S]*?</m_Conditions>\\s*`, 'g'), '');
    };

    it('matches vanilla LoadDblBarrel on foot, apart from selecting on this gun and its step', () => {
      const v = facts(vanilla('player'));
      expect(v.filter((f) => f.startsWith('cond:'))).toHaveLength(2);
      expect(v.filter((f) => f.startsWith('event:'))).toHaveLength(4);
      expect(v.filter((f) => f.startsWith('transition:'))).toHaveLength(1);
      expect(facts(mine('player'))).toEqual(v);
    });
    it('matches vanilla LoadDblBarrel in a vehicle, apart from selecting on this gun and its step', () => {
      expect(facts(mine('player-vehicle'))).toEqual(facts(vanilla('player-vehicle')));
    });
  });
});
