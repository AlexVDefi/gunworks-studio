import type { AnimNodeDef, ClipEvent, ReloadStage } from '../model/project';
import { STAGE_SPEC, NODE_INVARIANTS } from '../gunworks/stat-registry';
import { actionMoments } from './action';

const ANIM_VAR = 'GunworksReloadAnim';

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const f2 = (n: number): string => n.toFixed(2);
const f4 = (n: number): string => n.toFixed(4);

export interface StageNodeOptions {
  animId: string;
  stage: ReloadStage;
  animName: string;
  events?: ClipEvent[];
  blendTime?: number;
  reverse?: boolean;
  conditions?: AnimNodeDef['conditions'];
  magazine?: boolean;
}

const MID_CLIP = 0.3;

export const atEdge = (e: ClipEvent): ClipEvent => {
  if (e.time || e.timePc === undefined) return e;
  if (e.timePc <= 0 || e.timePc >= 1) { const { timePc, ...rest } = e; void timePc; return { ...rest, time: e.timePc <= 0 ? 'Start' : 'End' }; }
  return e;
};

function strokeAt(events: ClipEvent[], open: boolean): number {
  const m = actionMoments(events).find((x) => x.open === open);
  return m ? Math.min(0.99, Math.max(0.01, m.timePc)) : MID_CLIP;
}

export function stageNode(o: StageNodeOptions): AnimNodeDef {
  const spec = STAGE_SPEC[o.stage];
  const authored = (o.events ?? []).map(atEdge);

  const hasFinish = authored.some((e) => e.event === spec.finish);
  const events: ClipEvent[] = [...authored];
  if (!hasFinish) events.unshift({ event: spec.finish, time: NODE_INVARIANTS.completionEventTime as 'End' });

  if (!authored.some((e) => e.event === 'playReloadSound')) {
    events.push({ event: 'playReloadSound', time: 'Start', value: spec.startSound });
    if (o.magazine && spec.sound !== spec.startSound) events.push({ event: 'playReloadSound', timePc: MID_CLIP, value: spec.sound });
  }

  if (spec.finish === 'rackingFinished' && o.stage !== 'rackOpen' && !authored.some((e) => e.event === 'rackBullet')) {
    events.push({ event: 'rackBullet', timePc: o.stage === 'rackClose' ? strokeAt(authored, false) : MID_CLIP });
  }
  if (o.stage === 'rackOpen' && !authored.some((e) => e.event === 'rackStart')) {
    events.push({ event: 'rackStart', timePc: strokeAt(authored, true) });
  }
  if (o.stage === 'rackClose' && !authored.some((e) => e.event === 'rackEnd')) {
    events.push({ event: 'rackEnd', timePc: strokeAt(authored, false) });
  }

  return {
    id: `${o.animId}_${spec.suffix}`,
    nodeName: `${o.animId}_${spec.suffix}`,
    animName: o.animName,
    stage: o.stage,
    conditions: [
      { name: 'PerformingAction', type: 'STRING', value: 'Reload' },
      { name: ANIM_VAR, type: 'STRING', value: o.animId },
      { name: spec.stateVar, type: 'BOOL', value: 'true' },
      ...(spec.conditions ?? []),
      ...(o.conditions ?? []),
    ],
    events,
    blendTime: o.blendTime ?? spec.blendTime,
    reverse: o.reverse ?? false,
    speedScale: NODE_INVARIANTS.speedScale,
    conditionPriority: spec.priority ?? NODE_INVARIANTS.conditionPriority,
    looped: false,
    earlyTransitionOut: NODE_INVARIANTS.earlyTransitionOut,
    deferredBoneAxis: NODE_INVARIANTS.deferredBoneAxis as 'Y',
  };
}

export function emitAnimNode(node: AnimNodeDef): string {
  const L: string[] = ['<?xml version="1.0" encoding="utf-8"?>', '<animNode>'];
  const el = (name: string, value: string) => L.push(`  <${name}>${value}</${name}>`);

  el('m_Name', esc(node.nodeName));
  el('m_AnimName', esc(node.animName));
  el('m_deferredBoneAxis', node.deferredBoneAxis);
  el('m_Looped', 'false');
  el('m_SyncTrackingEnabled', 'false');
  el('m_EarlyTransitionOut', node.earlyTransitionOut ? 'true' : 'false');
  el('m_SpeedScale', esc(node.speedScale));
  el('m_ConditionPriority', String(node.conditionPriority));
  el('m_BlendTime', f2(node.blendTime));
  if (node.reverse) el('m_AnimReverse', 'true');

  for (const c of node.conditions) {
    L.push('  <m_Conditions>');
    L.push(`    <m_Name>${esc(c.name)}</m_Name>`);
    L.push(`    <m_Type>${c.type}</m_Type>`);
    L.push(c.type === 'BOOL'
      ? `    <m_BoolValue>${c.value === 'true' ? 'true' : 'false'}</m_BoolValue>`
      : `    <m_StringValue>${esc(c.value)}</m_StringValue>`);
    L.push('  </m_Conditions>');
  }

  for (const e of sortedEvents(node.events)) {
    L.push('  <m_Events>');
    L.push(`    <m_EventName>${esc(e.event)}</m_EventName>`);
    if (e.time) L.push(`    <m_Time>${e.time}</m_Time>`);
    else if ((e.timePc ?? 0) <= 0) L.push('    <m_Time>Start</m_Time>');
    else L.push(`    <m_TimePc>${f4(e.timePc ?? 0)}</m_TimePc>`);
    L.push(`    <m_ParameterValue>${esc(e.value ?? '')}</m_ParameterValue>`);
    L.push('  </m_Events>');
  }

  L.push('</animNode>', '');
  return L.join('\n');
}

function sortedEvents(events: ClipEvent[]): ClipEvent[] {
  const key = (e: ClipEvent): number => {
    if (e.time === 'Start' || (!e.time && (e.timePc ?? 0) <= 0)) return -1;
    if (e.time === 'End') return 2;
    return e.timePc ?? 0;
  };
  return [...events].sort((a, b) => key(a) - key(b) || a.event.localeCompare(b.event));
}

export const nodeFileName = (node: AnimNodeDef): string => `${node.nodeName}.xml`;
