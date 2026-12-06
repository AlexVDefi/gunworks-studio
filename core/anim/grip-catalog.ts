import { ALL_CLIPS } from './grip-clips.generated';

export const GRIP_CLASSES = ['Handgun', 'Rifle', 'Shotgun', 'Revolver', 'Spear', 'Bat'] as const;
export type GripClass = (typeof GRIP_CLASSES)[number];

export const GRIP_CLASS_LABEL: Record<GripClass, string> = {
  Handgun: 'Handgun',
  Rifle: 'Rifle',
  Shotgun: 'Shotgun',
  Revolver: 'Revolver',
  Spear: 'Spear',
  Bat: 'Bat (two-handed blunt)',
};

export const GRIP_PHASES = ['idle', 'aim', 'attack', 'reload', 'move'] as const;
export type GripPhase = (typeof GRIP_PHASES)[number];

export const GRIP_PHASE_LABEL: Record<GripPhase, string> = {
  idle: 'Standing',
  aim: 'Aiming',
  attack: 'Firing',
  reload: 'Reloading',
  move: 'Moving',
};

export const GRIP_PHASE_BLURB: Record<GripPhase, string> = {
  idle: 'Holding the gun, not aiming. The pose people see most, so it is the one worth getting right first.',
  aim: 'Sighted down the barrel, and the same pose turned up and down. These have to agree with standing or the gun jumps as the player raises it.',
  attack: 'The moment of firing, including the angled variants.',
  reload: 'The reload the game plays for this class. Separate from a reload of your own, which lives on the Animation step.',
  move: 'Walking and running with it, and slinging it on the back.',
};

const CLIPS: Record<GripClass, string[]> = {
  Handgun: [
    'Bob_IdleHandgun',
    'Bob_IdleAimHandgun', 'Bob_IdleAimHandgun_Up45', 'Bob_IdleAimHandgun_Up75',
    'Bob_IdleAimHandgun_Down', 'Bob_IdleAimHandgun_Down75',
    'Bob_IdleToAim_Handgun', 'Bob_AimToIdle_Handgun',
    'Bob_AttackHandgun', 'Bob_AttackHandgun_Up45', 'Bob_AttackHandgun_Up75',
    'Bob_AttackHandgun_Down45', 'Bob_AttackHandgun_Down75',
    'Bob_Reload_Handgun', 'Bob_Reload_Handgun_Load', 'Bob_Reload_Handgun_Rack',
    'Bob_WalkHandgun',
  ],
  Rifle: [
    'Bob_IdleRifle',
    'Bob_IdleAimRifle', 'Bob_IdleAimRifle_Up45', 'Bob_IdleAimRifle_Up75',
    'Bob_IdleAimRifle_Down', 'Bob_IdleAimRifle_Down75',
    'Bob_IdleToAim_Rifle', 'Bob_AimToIdle_Rifle',
    'Bob_AttackRifle', 'Bob_AttackRifleUp45', 'Bob_AttackRifleUp75',
    'Bob_AttackRifleDown45', 'Bob_AttackRifleDown75',
    'Bob_Reload_Rifle', 'Bob_Reload_Rifle_Load', 'Bob_Reload_Rifle_Rack',
    'Bob_RunRifle', 'Bob_WalkRifle', 'Bob_Equip_Rifle_Back',
  ],
  Shotgun: [
    'Bob_IdleRifle',
    'Bob_IdleAimRifle', 'Bob_IdleAimRifle_Up45', 'Bob_IdleAimRifle_Up75',
    'Bob_IdleAimRifle_Down', 'Bob_IdleAimRifle_Down75',
    'Bob_IdleToAim_Rifle', 'Bob_AimToIdle_Rifle',
    'Bob_AttackRifle', 'Bob_AttackRifleUp45', 'Bob_AttackRifleUp75',
    'Bob_AttackRifleDown45', 'Bob_AttackRifleDown75',
    'Bob_Reload_Shotgun', 'Bob_Reload_Shotgun_Load', 'Bob_Reload_Shotgun_Rack',
    'Bob_RunRifle', 'Bob_WalkRifle', 'Bob_Equip_Rifle_Back',
  ],
  Revolver: [],
  Spear: [
    'Bob_IdleAimSpear', 'Bob_IdleAimSpear_Up45', 'Bob_IdleAimSpear_Up75',
    'Bob_IdleAimSpear_Down', 'Bob_IdleAimSpear_Down75',
    'Bob_IdleToAim_Spear', 'Bob_AimToIdle_Spear',
  ],
  Bat: [
    'Bob_IdleBat',
    'Bob_IdleAimBat', 'Bob_IdleAimBat_Up45', 'Bob_IdleAimBat_Up75',
    'Bob_IdleAimBat_Down', 'Bob_IdleAimBat_Down75',
    'Bob_IdleToAim_Bat', 'Bob_AimToIdle_Bat',
    'Bob_AttackBat', 'Bob_RunBat', 'Bob_WalkBat',
  ],
};

export function gripPhaseOf(clip: string): GripPhase {
  if (/reload/i.test(clip)) return 'reload';
  if (/^Bob_Attack/i.test(clip)) return 'attack';
  if (/aim/i.test(clip)) return 'aim';
  if (/walk|run|equip/i.test(clip)) return 'move';
  return 'idle';
}

export function allGripClips(cls: GripClass): string[] {
  if (cls === 'Revolver') return asRevolver(ALL_CLIPS.Handgun ?? []);
  return ALL_CLIPS[cls] ?? CLIPS[cls] ?? [];
}

const asRevolver = (handgun: string[]): string[] => [
  ...handgun.filter((c) => !/^Bob_Reload_Handgun/i.test(c)),
  ...(ALL_CLIPS.Revolver ?? []),
];

export function gripCatalogue(cls: GripClass, opts: { all?: boolean } = {}): string[] {
  return opts.all ? allGripClips(cls) : gripClips(cls);
}

export const GRIP_ROLES = ['idle', 'aim', 'fire', 'melee', 'walk', 'run', 'crouch', 'sit', 'reload', 'draw', 'hit', 'fall', 'vault', 'emote', 'other'] as const;
export type GripRole = (typeof GRIP_ROLES)[number];

export const GRIP_ROLE_LABEL: Record<GripRole, string> = {
  idle: 'Standing', aim: 'Aiming', fire: 'Firing', melee: 'Melee', walk: 'Walking', run: 'Running', crouch: 'Crouching', sit: 'Sitting',
  reload: 'Reloading', draw: 'Drawing', hit: 'Getting hit', fall: 'Falling', vault: 'Climbing', emote: 'Gestures', other: 'Other',
};

const words = (clip: string): string => ` ${clip.replace(/^Bob_/i, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase()} `;

const ROLE_RULES: Array<[GripRole, RegExp]> = [
  ['sit', / (sit|sat|seated|sitting|chair|bed)\b| sit ?(down|ground|chair)| to sit/],
  ['vault', / (vault|valult|climb)/],
  ['fall', / (fall|falling|landing|scramble|getup|get up|knocked)/],
  ['crouch', / (sneak|crawl|crouch)| low sneak/],
  ['hit', / (hit react|bite|bump|death|dying|stagger|grapple)/],
  ['melee', / (shove|stomp|stamp|butt|strike)| attack (floor|prone|shove|bat|spear)/],
  ['reload', / (reload|unload)| insert| eject/],
  ['draw', / (equip|unequip|holster|draw)\b/],
  ['fire', / (attack|shoot|fire|recoil)/],
  ['emote', / (emote|taunt|wave)/],
  ['run', / (run|sprint|jog|charge)/],
  ['walk', / (walk|strafe|limp|turn)/],
  ['aim', / aim/],
  ['idle', / (idle|stand|breathing)/],
];

export function gripRoleOf(clip: string): GripRole {
  const n = words(clip);
  for (const [role, re] of ROLE_RULES) if (re.test(n)) return role;
  return 'other';
}

export function gripRoles(clips: string[]): GripRole[] {
  const seen = new Set(clips.map(gripRoleOf));
  return GRIP_ROLES.filter((r) => seen.has(r));
}

export function gripClipLabel(clip: string): string {
  const rest = clip
    .replace(/^Bob_/, '')
    .replace(/Handgun|Rifle|Shotgun|Revolver|Spear|Bat/gi, '')
    .replace(/^_+|_+$/g, '');
  if (!rest) return 'Standing';
  const words = rest
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Za-z])(\d)/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const nice = words
    .replace(/^Idle Aim/i, 'Aim')
    .replace(/^Idle To Aim/i, 'Raising')
    .replace(/^Aim To Idle/i, 'Lowering')
    .replace(/^Idle$/i, 'Standing')
    .replace(/\bUp 45\b/i, 'up 45')
    .replace(/\bUp 75\b/i, 'up 75')
    .replace(/\bDown 75\b/i, 'down 75')
    .replace(/\bDown 45\b/i, 'down 45')
    .replace(/\bDown\b/i, 'down');
  return nice.charAt(0).toUpperCase() + nice.slice(1);
}

export function gripPlan(cls: GripClass): Array<{ phase: GripPhase; clips: string[] }> {
  const clips = cls === 'Revolver' ? asRevolver(CLIPS.Handgun) : CLIPS[cls] ?? [];
  return GRIP_PHASES
    .map((phase) => ({ phase, clips: clips.filter((c) => gripPhaseOf(c) === phase) }))
    .filter((g) => g.clips.length);
}

export function gripClips(cls: GripClass): string[] {
  return gripPlan(cls).flatMap((g) => g.clips);
}

export function gripClassOf(archetype: string | undefined, swingAnim?: string): GripClass | null {
  const a = (archetype ?? '').toLowerCase();
  const s = (swingAnim ?? '').toLowerCase();
  if (a.includes('revolver')) return 'Revolver';
  if (a.includes('shotgun') || a === 'doublebarrel') return 'Shotgun';
  if (s === 'handgun') return 'Handgun';
  if (s === 'rifle') return 'Rifle';
  if (s === 'spear') return 'Spear';
  if (s === 'bat') return 'Bat';
  if (a.includes('handgun') || a.includes('pistol')) return 'Handgun';
  const rifle = ['magazine', 'boltactionnomag', 'lever'].includes(a) || /rifle|smg/.test(a);
  return rifle ? 'Rifle' : null;
}
