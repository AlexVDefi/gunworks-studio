import type { Layout } from './layout';
import { applyMarker, type EmittedFile } from './ownership';
import { xClipToGlb } from '../anim/glbwrite';

export const GUN_VAR = 'GunFullType';
export const STEP_VAR = 'GunworksReloadStep';
export const VANILLA_DBL_MS = 2500;

export interface VanillaDblInput {
  gunType: string;
  openModel: string;
  prefix: string;
  load: { animName: string; text: string; openAt: number | null; seconds?: number };
  rack: { animName: string; text: string; closeAt: number | null; seconds?: number };
  rackAim?: { animName: string; text: string; closeAt: number | null; seconds?: number } | null;
  unload?: { animName: string; text: string; openAt: number | null } | null;
}

type Ev = { name: string; at: 'Start' | 'End' | number; param: string };

const enc = new TextEncoder();
const xmlEsc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const pc = (n: number) => String(Math.round(Math.min(1, Math.max(0, n)) * 10000) / 10000);

function nodeXml(o: {
  name: string; anim: string; early: boolean; transitionTo: string | string[] | null;
  conditions: Array<{ name: string; type: 'STRING' | 'BOOL'; value: string }>; events: Ev[];
}): string {
  const lines = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<animNode>',
    `\t<m_Name>${xmlEsc(o.name)}</m_Name>`,
    `\t<m_AnimName>${xmlEsc(o.anim)}</m_AnimName>`,
    '\t<m_Looped>false</m_Looped>',
    '\t<m_BlendTime>0.40</m_BlendTime>',
    ...(o.early ? ['\t<m_EarlyTransitionOut>true</m_EarlyTransitionOut>'] : []),
    '\t<m_SpeedScale>ReloadSpeed</m_SpeedScale>',
    '\t<m_SyncTrackingEnabled>false</m_SyncTrackingEnabled>',
  ];
  for (const c of o.conditions) {
    lines.push('\t<m_Conditions>', `\t\t<m_Name>${xmlEsc(c.name)}</m_Name>`, `\t\t<m_Type>${c.type}</m_Type>`, `\t\t<m_Value>${xmlEsc(c.value)}</m_Value>`, '\t</m_Conditions>');
  }
  for (const e of o.events) {
    const when = typeof e.at === 'number' ? `\t\t<m_TimePc>${pc(e.at)}</m_TimePc>` : `\t\t<m_Time>${e.at}</m_Time>`;
    lines.push('\t<m_Events>', `\t\t<m_EventName>${e.name}</m_EventName>`, when, `\t\t<m_ParameterValue>${xmlEsc(e.param)}</m_ParameterValue>`, '\t</m_Events>');
  }
  for (const to of o.transitionTo == null ? [] : Array.isArray(o.transitionTo) ? o.transitionTo : [o.transitionTo]) {
    lines.push('\t<m_Transitions>', `\t\t<m_Target>${xmlEsc(to)}</m_Target>`, '\t\t<m_blendInTime>0.2</m_blendInTime>', '\t\t<m_blendOutTime>0.2</m_blendOutTime>', '\t</m_Transitions>');
  }
  lines.push('</animNode>', '');
  return lines.join('\n');
}

type Step = 'load' | 'rack' | 'rackAim' | 'unload';
const conditionsFor = (step: Step, gunType: string) => [
  { name: 'PerformingAction', type: 'STRING' as const, value: 'Reload' },
  { name: 'WeaponReloadType', type: 'STRING' as const, value: 'doublebarrelshotgun' },
  { name: GUN_VAR, type: 'STRING' as const, value: gunType },
  { name: STEP_VAR, type: 'STRING' as const, value: step },
];

function shimLua(gunType: string, aimed: boolean): string {
  return [
    'require "TimedActions/ISReloadWeaponAction"',
    'require "TimedActions/ISRackFirearm"',
    'require "TimedActions/ISUnloadBulletsFromFirearm"',
    '',
    `local GUN = "${gunType}"`,
    `local VAR = "${GUN_VAR}"`,
    `local STEP = "${STEP_VAR}"`,
    `local AIMED_RACK = ${aimed}`,
    '',
    'local function isThisGun(action)',
    '    return action.gun ~= nil and action.gun:getFullType() == GUN',
    'end',
    '',
    'local function tagReloads(action, step)',
    '    local start = action.start',
    '    action.start = function(self)',
    '        if isThisGun(self) then',
    '            self:setAnimVariable("WeaponReloadType", tostring(self.gun:getWeaponReloadType()))',
    '            self:setAnimVariable(VAR, GUN)',
    '            self:setAnimVariable(STEP, step)',
    '        end',
    '        start(self)',
    '    end',
    'end',
    '',
    'local animEvent = ISReloadWeaponAction.animEvent',
    'ISReloadWeaponAction.animEvent = function(self, event, parameter)',
    '    if isThisGun(self) then',
    '        if event == "loadFinished" then',
    '            local aimed = AIMED_RACK and self.character:isAiming() and not self.character:getVehicle()',
    '            self:setAnimVariable(STEP, aimed and "rackAim" or "rack")',
    '        elseif event == "rackingFinished" and isClient() then',
    '            return',
    '        end',
    '    end',
    '    animEvent(self, event, parameter)',
    'end',
    '',
    'tagReloads(ISReloadWeaponAction, "load")',
    'tagReloads(ISRackFirearm, "unload")',
    'tagReloads(ISUnloadBulletsFromFirearm, "unload")',
    '',
    'if isClient() then',
    '    addVariableToSyncList(STEP)',
    'end',
    '',
  ].join('\n');
}

function serverShimLua(gunType: string, reloadMs: number): string {
  return [
    'require "TimedActions/ISReloadWeaponAction"',
    '',
    `local GUN = "${gunType}"`,
    `local RELOAD_MS = ${reloadMs}`,
    '',
    'local serverStart = ISReloadWeaponAction.serverStart',
    'ISReloadWeaponAction.serverStart = function(self)',
    '    if not (self.gun and self.gun:getFullType() == GUN) then',
    '        serverStart(self)',
    '        return',
    '    end',
    '    self:initVars()',
    '    self:ejectSpentRounds()',
    '    if not self.bullets then',
    '        self.netAction:forceComplete()',
    '    end',
    '    emulateAnimEvent(self.netAction, ISReloadWeaponAction.getReloadTime(self.character, RELOAD_MS), "loadFinished", nil)',
    'end',
    '',
  ].join('\n');
}

export function reloadMs(input: VanillaDblInput): number {
  const close = Math.max(input.rack.seconds ?? 0, input.rackAim?.seconds ?? 0);
  if (!input.load.seconds || !close) return VANILLA_DBL_MS;
  return Math.round((input.load.seconds + close) * 1000) + 100;
}

export function vanillaDblFiles(input: VanillaDblInput, layout: Layout): EmittedFile[] {
  const P = input.prefix;
  const names = { load: `${P}LoadDblBarrel`, rack: `${P}RackDblBarrel`, rackAim: `${P}RackDblBarrelAim`, unload: `${P}UnloadDblBarrel` };
  const rackTargets = input.rackAim ? [names.rack, names.rackAim] : names.rack;
  const openAt = input.load.openAt ?? 0.14;
  const unload = input.unload ?? { animName: input.load.animName, openAt: input.load.openAt };
  const unloadOpenAt = unload.openAt ?? openAt;
  const open = input.openModel;

  const onFoot = {
    load: nodeXml({
      name: names.load, anim: input.load.animName, early: true, transitionTo: rackTargets, conditions: conditionsFor('load', input.gunType),
      events: [
        { name: 'loadFinished', at: 'End', param: '' },
        { name: 'playReloadSound', at: 0.4, param: 'load' },
        { name: 'changeWeaponSprite', at: openAt, param: open },
        { name: 'playReloadSound', at: 'Start', param: 'insertAmmoStart' },
      ],
    }),
    rack: nodeXml({
      name: names.rack, anim: input.rack.animName, early: true, transitionTo: names.rack, conditions: conditionsFor('rack', input.gunType),
      events: [
        { name: 'rackingFinished', at: 'End', param: '' },
        { name: 'playReloadSound', at: 0.15, param: 'rack' },
        { name: 'changeWeaponSprite', at: input.rack.closeAt ?? 0.42, param: 'original' },
        { name: 'playReloadSound', at: 'Start', param: 'insertAmmoStart' },
        { name: 'rackBullet', at: 0.3, param: '' },
      ],
    }),
    rackAim: input.rackAim ? nodeXml({
      name: names.rackAim, anim: input.rackAim.animName, early: false, transitionTo: names.rackAim, conditions: conditionsFor('rackAim', input.gunType),
      events: [
        { name: 'rackingFinished', at: 'End', param: '' },
        { name: 'playReloadSound', at: 0.15, param: 'rack' },
        { name: 'changeWeaponSprite', at: input.rackAim.closeAt ?? input.rack.closeAt ?? 0.42, param: 'original' },
        { name: 'playReloadSound', at: 'Start', param: 'insertAmmoStart' },
        { name: 'rackBullet', at: 0.3, param: '' },
      ],
    }) : null,
    unload: nodeXml({
      name: names.unload, anim: unload.animName, early: true, transitionTo: names.rack, conditions: conditionsFor('unload', input.gunType),
      events: [
        { name: 'unloadFinished', at: 'End', param: '' },
        { name: 'playReloadSound', at: 0.1, param: 'unload' },
        { name: 'changeWeaponSprite', at: unloadOpenAt, param: open },
        { name: 'playReloadSound', at: 'Start', param: 'ejectAmmoStart' },
      ],
    }),
  };
  const inVehicle = {
    load: nodeXml({
      name: names.load, anim: input.load.animName, early: false, transitionTo: null, conditions: conditionsFor('load', input.gunType),
      events: [
        { name: 'loadFinished', at: 'End', param: '' },
        { name: 'playReloadSound', at: 0.4, param: 'load' },
        { name: 'changeWeaponSprite', at: openAt, param: open },
      ],
    }),
    rack: nodeXml({
      name: names.rack, anim: input.rack.animName, early: false, transitionTo: null, conditions: conditionsFor('rack', input.gunType),
      events: [
        { name: 'rackingFinished', at: 'End', param: '' },
        { name: 'playReloadSound', at: 0.15, param: 'rack' },
        { name: 'changeWeaponSprite', at: 'Start', param: open },
        { name: 'changeWeaponSprite', at: input.rack.closeAt ?? 0.4, param: 'original' },
        { name: 'rackBullet', at: 0.3, param: '' },
      ],
    }),
    unload: nodeXml({
      name: names.unload, anim: unload.animName, early: false, transitionTo: null, conditions: conditionsFor('unload', input.gunType),
      events: [
        { name: 'unloadFinished', at: 'End', param: '' },
        { name: 'playReloadSound', at: 0.1, param: 'unload' },
        { name: 'changeWeaponSprite', at: unloadOpenAt, param: open },
      ],
    }),
  };

  const node = (dir: 'player' | 'player-vehicle', key: keyof typeof names, xml: string): EmittedFile => ({
    path: layout.buildMedia(`AnimSets/${dir}/actions/${names[key]}.xml`),
    bytes: enc.encode(xml),
    generator: 'vanilla-dbl/node',
    markerStyle: 'none',
  });
  const clip = (animName: string, text: string): EmittedFile => ({
    path: layout.animClip(`${animName}.glb`), bytes: xClipToGlb(text, animName), generator: 'vanilla-dbl/clip', markerStyle: 'none',
  });

  const files: EmittedFile[] = [
    clip(input.load.animName, input.load.text),
    clip(input.rack.animName, input.rack.text),
    ...(input.rackAim ? [clip(input.rackAim.animName, input.rackAim.text)] : []),
    ...(input.unload && input.unload.animName !== input.load.animName ? [clip(input.unload.animName, input.unload.text)] : []),
    node('player', 'load', onFoot.load), node('player', 'rack', onFoot.rack), node('player', 'unload', onFoot.unload),
    ...(onFoot.rackAim ? [node('player', 'rackAim', onFoot.rackAim)] : []),
    node('player-vehicle', 'load', inVehicle.load), node('player-vehicle', 'rack', inVehicle.rack), node('player-vehicle', 'unload', inVehicle.unload),
    {
      path: layout.clientLua(`${P}DblBarrelReload.lua`),
      bytes: enc.encode(applyMarker(shimLua(input.gunType, !!input.rackAim), 'lua', 'vanilla-dbl/shim')),
      generator: 'vanilla-dbl/shim',
      markerStyle: 'lua',
    },
    {
      path: layout.serverLua(`${P}DblBarrelReloadServer.lua`),
      bytes: enc.encode(applyMarker(serverShimLua(input.gunType, reloadMs(input)), 'lua', 'vanilla-dbl/shim')),
      generator: 'vanilla-dbl/shim',
      markerStyle: 'lua',
    },
  ];
  return files;
}
