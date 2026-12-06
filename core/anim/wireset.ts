import { child, childrenOf, childText, cloneElement, type XmlElement } from './xml';

export const GRIP_VARIABLE = 'GunworksGripAnim';

const el = (tag: string, text: string): XmlElement => ({ tag, attrs: {}, children: [], text });

const textOf = (e: XmlElement | undefined): string => (e?.text ?? '').trim();

export function poseAnimNames(node: XmlElement): string[] {
  const names: string[] = [];
  for (const c of node.children) {
    if (c.tag === 'm_AnimName' && c.text) names.push(c.text.trim());
    else if (c.tag === 'm_2DBlends') for (const n of allAnimNames(c)) names.push(n);
  }
  return names;
}

export function allAnimNames(node: XmlElement): string[] {
  const out: string[] = [];
  const walk = (e: XmlElement) => {
    if (e.tag === 'm_AnimName' && e.text) out.push(e.text.trim());
    for (const c of e.children) walk(c);
  };
  walk(node);
  return out;
}

export const gripCloneName = (nodeName: string, prefix: string): string => `${nodeName}_${prefix}`;

function setPriority(clone: XmlElement, priority: number): void {
  const existing = clone.children.find((c) => c.tag === 'm_ConditionPriority');
  if (existing) { existing.text = String(priority); existing.children = []; return; }
  let at = 1;
  clone.children.forEach((c, i) => {
    if (c.tag === 'm_Name' || c.tag === 'm_AnimName' || c.tag === 'm_BlendTime') at = i + 1;
  });
  clone.children.splice(at, 0, {
    tag: 'm_ConditionPriority', attrs: {}, children: [], text: String(priority),
  });
}

function addGate(clone: XmlElement, value: string): boolean {
  const gate: XmlElement = {
    tag: 'm_Conditions',
    attrs: {},
    text: null,
    children: [el('m_Name', GRIP_VARIABLE), el('m_Type', 'STRING'), el('m_StringValue', value)],
  };

  let firstCond = -1;
  let prioIdx = -1;
  let hasOr = false;
  clone.children.forEach((c, i) => {
    if (c.tag === 'm_ConditionPriority') prioIdx = i;
    else if (c.tag === 'm_Conditions') {
      if (firstCond < 0) firstCond = i;
      if (textOf(child(c, 'm_Type')) === 'OR') hasOr = true;
    }
  });

  if (firstCond >= 0) clone.children.splice(firstCond, 0, gate);
  else if (prioIdx >= 0) clone.children.splice(prioIdx + 1, 0, gate);
  else clone.children.push(gate);
  return hasOr;
}

const isIdleName = (name: string): boolean => name.toLowerCase().includes('idle');

const hasSneakingCondition = (node: XmlElement): boolean =>
  childrenOf(node, 'm_Conditions').some((c) => textOf(child(c, 'm_Name')) === 'sneaking');

export function needsSneakFalse(node: XmlElement, nodeName: string): boolean {
  if (hasSneakingCondition(node)) return false;
  const selfIdle = isIdleName(nodeName);
  return childrenOf(node, 'm_Transitions').some((tr) => {
    const target = textOf(child(tr, 'm_Target'));
    return target.toLowerCase().startsWith('sneak') && isIdleName(target) === selfIdle;
  });
}

function addSneakFalse(clone: XmlElement): void {
  const cond: XmlElement = {
    tag: 'm_Conditions',
    attrs: {},
    text: null,
    children: [el('m_Name', 'sneaking'), el('m_Type', 'BOOL'), el('m_Value', 'false')],
  };
  const first = clone.children.findIndex((c) => c.tag === 'm_Conditions');
  clone.children.splice(first < 0 ? clone.children.length : first + 1, 0, cond);
}

export function addGatedTransitions(clone: XmlElement, clonedByOrigin: Map<string, string>): number {
  let added = 0;
  for (let i = 0; i < clone.children.length; i++) {
    const tr = clone.children[i];
    if (tr.tag !== 'm_Transitions') continue;
    const target = child(tr, 'm_Target');
    const twin = target ? clonedByOrigin.get(textOf(target)) : undefined;
    if (!twin) continue;
    const dup = cloneElement(tr);
    const dupTarget = child(dup, 'm_Target');
    if (dupTarget) dupTarget.text = twin;
    clone.children.splice(i + 1, 0, dup);
    i++;
    added++;
  }
  return added;
}

export interface GripClone {
  clone: XmlElement;
  nodeName: string;
  remapped: Array<{ from: string; to: string }>;
  hasOr: boolean;
  sneakScoped: boolean;
}

export function makeGripClone(
  node: XmlElement,
  nodeName: string,
  editedMap: Map<string, string>,
  animId: string,
  prefix: string,
  priority = 100,
): GripClone {
  const clone = cloneElement(node);

  const remapped: Array<{ from: string; to: string }> = [];
  const remap = (e: XmlElement) => {
    if (e.tag === 'm_AnimName' && e.text) {
      const to = editedMap.get(e.text.trim());
      if (to) { remapped.push({ from: e.text.trim(), to }); e.text = to; }
    }
    for (const c of e.children) remap(c);
  };
  remap(clone);

  const cloneName = gripCloneName(nodeName, prefix);
  const nameEl = child(clone, 'm_Name');
  if (nameEl) { nameEl.text = cloneName; nameEl.children = []; }
  else clone.children.unshift(el('m_Name', cloneName));

  setPriority(clone, priority);
  const hasOr = addGate(clone, animId);
  const sneakScoped = needsSneakFalse(node, nodeName);
  if (sneakScoped) addSneakFalse(clone);

  return { clone, nodeName: cloneName, remapped, hasOr, sneakScoped };
}

export interface GripCandidate {
  state: string;
  nodeName: string;
  flat: XmlElement;
  modId?: string;
}

export function selectGripCandidates(
  nodes: Iterable<GripCandidate>,
  editedMap: Map<string, string>,
): GripCandidate[] {
  const picked = new Map<string, GripCandidate>();
  const order: string[] = [];
  for (const node of nodes) {
    if (!poseAnimNames(node.flat).some((a) => editedMap.has(a))) continue;
    const key = `${node.state}/${node.nodeName}`;
    if (!picked.has(key)) order.push(key);
    picked.set(key, node);
  }
  return order.map((k) => picked.get(k)!);
}

export interface WiredNode {
  state: string;
  nodeName: string;
  from: string;
  modId?: string;
  clone: XmlElement;
  remapped: Array<{ from: string; to: string }>;
  sneakScoped: boolean;
}

export interface WiredGripSet {
  nodes: WiredNode[];
  gatedTransitions: number;
  warnings: string[];
}

export function wireGripSet(
  candidates: GripCandidate[],
  editedMap: Map<string, string>,
  opts: { animId: string; prefix: string; priority?: number },
): WiredGripSet {
  const warnings: string[] = [];
  const seen = new Set<string>();
  const staged: Array<{ candidate: GripCandidate; made: GripClone }> = [];

  for (const candidate of candidates) {
    const made = makeGripClone(
      candidate.flat, candidate.nodeName, editedMap, opts.animId, opts.prefix, opts.priority ?? 100,
    );
    const key = `${candidate.state}/${made.nodeName}`;
    if (seen.has(key)) {
      warnings.push(`Two of the game's animations are both called "${candidate.nodeName}", so this grip would write ${made.nodeName} twice. Only the first is used.`);
      continue;
    }
    seen.add(key);
    if (made.hasOr) {
      warnings.push(`"${candidate.nodeName}" picks itself with an either/or condition, so the gun check was added in a place worth looking at before shipping.`);
    }
    staged.push({ candidate, made });
  }

  const clonedByOrigin = new Map(staged.map((s) => [s.candidate.nodeName, s.made.nodeName]));

  let gatedTransitions = 0;
  const nodes: WiredNode[] = staged.map(({ candidate, made }) => {
    gatedTransitions += addGatedTransitions(made.clone, clonedByOrigin);
    return {
      state: candidate.state,
      nodeName: made.nodeName,
      from: candidate.nodeName,
      modId: candidate.modId,
      clone: made.clone,
      remapped: made.remapped,
      sneakScoped: made.sneakScoped,
    };
  });

  return { nodes, gatedTransitions, warnings };
}

export const isGripClone = (node: XmlElement): boolean =>
  childrenOf(node, 'm_Conditions').some((c) => textOf(child(c, 'm_Name')) === GRIP_VARIABLE);

export function gripAnimId(node: XmlElement): string | null {
  for (const c of childrenOf(node, 'm_Conditions')) {
    if (textOf(child(c, 'm_Name')) === GRIP_VARIABLE) return childText(c, 'm_StringValue');
  }
  return null;
}
