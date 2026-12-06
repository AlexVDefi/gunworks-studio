import { resolveBody, resolveSkinTexture, resolveClip, resolveClipSource, resolveClothing, resolveHeldItem, resolveHairStyle, resolveAttachmentPart } from '@core/scripts/character-core.js';
import { THREE, makeSkinnedMaterial, makeMaterial, CHAR_LIGHTING, partMatrix, makeOrbit } from '../render/three-core';
import { assembleVehicle, type VehicleAsset } from '../render/vehicle-model';
import { glbToGltf, isolateSubMesh, bytesToTexture, sourceToTexture } from '../render/loaders';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { normaliseClip, retargetAttachments, boneRestMap, normalizeClothingRig, captureSkeletonBind, type SkeletonBind } from '../render/anim';
import { applyDelta, applyTranslationDelta, applyRotTimeline, applyPosTimeline, renameSet, appDeltaToX, appPosToX, clipTickSpan, clipFrameTicks, scaleSetTicks, trimSetEnd, holdSetFrom, ticksPerSecond, type Quat, type Vec3 as XVec3 } from '@core/anim/xedit';
import { CONVERTIBLE_CLIP_FORMATS, isEditableClipFormat, appQuatToX, appVecToX, xTemplateHeader, xTemplateNodes, writeXClip, type XNodeKeys, type XTemplateNode } from '@core/anim/xwrite';
import { composeBody } from '../render/canvas-image-ops';
import { RigSet } from '../render/rigset';
import { shapeRigs, footBindFor } from '../render/body-shape';
import { LensBlur } from '../render/lens-blur';
import { orbitToAngles, anglesToOrbit, aimFrom, fovForLens, lensForFov, fovHorizontal, dollyFor, lensDisk, pixelJitter, blurRadiusPx, samplesForBlur, cleanShot, STOCK_FOV, LENS_MIN, LENS_MAX, FSTOP_MIN, FSTOP_MAX, type CameraShot, type CameraInfo, type Vec3 as ShotVec3 } from '../render/camera-shot';
import { pack as packBody, unpack as unpackBody, isDefault as isDefaultBody, type BodyRig } from '../body/plz-body';
import type { Worklist, WorklistItem, WorklistStatus } from '../anim-worklist';
import type { KeyCurve, Interp, EaseDir, HandleType, FKey } from '@core/anim/fcurve';
import { sampleBone, samplePos, sampleCam, boneCurves, sceneCurves, camCurves, copyCurve, curvesEqual, scaleHandleTime, legacySceneCurve, setChannelValue, moveHandle, setHandleType, setInterp, setEasing, BONE_CHANNELS, SCENE_CHANNELS, CAM_CHANNELS, type Chan, type CamVals } from './keycurves';
import { PLACE_BONE, propsAt, type PropPlace } from '@core/anim/markers';
import type { ClipEvent } from '@core/model/project';

export interface Ctx { resolver: unknown; converter: unknown; }
const UP_AXIS = new THREE.Vector3(0, 1, 0);
const ROOT_MOTION_COLOR = 0xb6ff3b;
function rootMotionGeometry(): THREE.BufferGeometry {
  const tip = new THREE.Shape(); tip.moveTo(-0.026, 0.068); tip.lineTo(0.026, 0.068); tip.lineTo(0, 0.108); tip.closePath();
  const g = mergeGeometries([new THREE.CircleGeometry(0.03, 24), new THREE.RingGeometry(0.048, 0.06, 36), new THREE.ShapeGeometry(tip)])!;
  return g.rotateX(Math.PI / 2);
}
const DOWN_AXIS = new THREE.Vector3(0, -1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const X_TEMPLATE_REL = 'media/anims_x/Bob/Bob_Idle.x';
type XConversion = { text: string; glb: Uint8Array };
function restTreeOf(src: THREE.Object3D): THREE.Object3D {
  const o = new THREE.Object3D();
  o.name = src.name; o.position.copy(src.position); o.quaternion.copy(src.quaternion); o.scale.copy(src.scale);
  for (const c of src.children) o.add(restTreeOf(c));
  return o;
}
type Clip = { id: string; name: string; format: string; rel: string };
type BoneKey = { tick: number; rot: THREE.Quaternion; pos: THREE.Vector3; auto?: boolean; pole?: boolean; knee?: number } & KeyCurve;
type LimbTrack = { chain: string[]; ticks: number[]; ease: (Interp | undefined)[]; smooth: boolean[]; d: THREE.Vector3[]; q: THREE.Quaternion[] };
type EditSnap = { keys: BoneKey[] | null; pending: { rot: THREE.Quaternion; pos: THREE.Vector3 } | null };
type HandleRole = 'ik' | 'pole' | 'aim' | 'move' | 'free';
type Handle = { bone: string; role: HandleRole; chain?: string[] };
type SecDrag = { bone: string; role: HandleRole; chain?: string[]; affected: string[]; p0: THREE.Vector3; l1: number; l2: number; pole0?: THREE.Vector3; axis0?: THREE.Vector3; handTarget?: THREE.Vector3; endQuat?: THREE.Quaternion; tip0?: THREE.Vector3 };
type SerCurve = { i?: Interp; ea?: EaseDir; h?: KeyCurve['h'] };
type SerKey = { tick: number; rot: [number, number, number, number]; pos: [number, number, number]; c?: SerCurve; a?: 1; p?: 1; n?: number };
type GripKey = { tick: number; w: number; pos: THREE.Vector3; rot: THREE.Quaternion };
export type GripFollow = { x: boolean; y: boolean; z: boolean; rot: boolean };
type GripTrack = { follow: GripFollow; keys: GripKey[] };
export type SerGrip = { hand: string; f: [number, number, number, number]; keys: { t: number; w: number; p: [number, number, number]; q: [number, number, number, number] }[] };
export type SeqEdit = { lengthScale?: number; clipEnd?: number | null; freezeAt?: number | null; bones: Record<string, { tick: number; rot: number[]; pos: number[] }[]>; baked?: Record<string, SerKey[]> };
export type SeqItem = { clip: Clip; edit?: SeqEdit | null; label: string; loops: number; blend: number };
export type SeqSegment = { label: string; start: number; dur: number; blend: number };
type ProjEntry = { clip: Clip; keys: Map<string, BoneKey[]>; lengthScale: number; clipEnd: number | null; freezeAt?: number | null; editedAt: number; baked?: Map<string, BoneKey[]>; grips?: Map<string, GripTrack> };
type NodeXfer = {
  clip: string; tick: number; span: [number, number];
  nodes: { bone: string; label: string; bones: string[]; animated: boolean }[];
  keys: Map<string, { rot: THREE.Quaternion; pos: THREE.Vector3; keys: BoneKey[] }>;
};
export type AnimProject = { version: 1; clips: { rel: string; name: string; format: string; id?: string; lengthScale?: number; clipEnd?: number | null; freezeAt?: number | null; editedAt?: number; bones: Record<string, SerKey[]>; baked?: Record<string, SerKey[]>; grips?: SerGrip[] }[]; setDeltas: { match: string; bones: Record<string, SerKey[]> }[]; worklist?: Worklist | null };

interface Equip { kind: string; maskTextures: Uint8Array[]; baseTextures: Uint8Array[]; tint: number[] | null; hatCategory: string | null; headMasked: boolean; layer: number; variant: ClothVariant; }
export type ClothVariant = { textureChoice?: number | null; baseTexture?: number | null };
type Socket = { offset: number[]; rotate: number[]; scale?: number };
export type BodyTransform = { bone: string; offset: number[]; rotate: number[]; scale?: number };
export type BodyAttachItem = { name: string; mesh: string; texture?: string; scale?: number; prop?: string; allAttachments?: Record<string, Socket> };
export type AttachOption = { partName: string; mesh: string; texture?: string; parentAttachment: Socket; selfAttachment: Socket | null };
type HeldEntry = { holder: THREE.Object3D; prop: string; item: { name: string }; gunObj: THREE.Object3D; gripMatrix: THREE.Matrix4; parts: Map<string, THREE.Object3D>; attachSel: Map<string, AttachOption> };

type IsoCam = THREE.OrthographicCamera & { __aspect?: number };
export type TileBrushPart = { tex: THREE.Texture; fullW: number; fullH: number; dx: number; dy: number; name?: string };
export type TileBrush = { tex: THREE.Texture; kind: 'floor' | 'rug' | 'object'; objectSlot?: 'wall' | 'furniture'; name?: string; fullW?: number; fullH?: number; parts?: TileBrushPart[] };
type Cell = { floor?: THREE.Mesh; rug?: THREE.Mesh; walls: THREE.Mesh[]; furniture: THREE.Mesh[] };
export type PropXf = { flipU: boolean; flipV: boolean; rot: number };
type PropAttach = { kind: 'bone' | 'prop'; boneName?: string; actorId?: string; targetObj?: THREE.Object3D | null; offset: THREE.Matrix4; charScale: number };
type PlacedProp = {
  id: string;
  obj: THREE.Object3D; baseScale: number; uvMeshes: { geo: THREE.BufferGeometry; orig: Float32Array }[]; uvXf: PropXf;
  sticky: boolean;
  align: boolean;
  attach: PropAttach | null;
  parts?: Map<string, THREE.Object3D>;
  attachSel?: Map<string, AttachOption>;
  posKeys?: PosKey[];
  home?: THREE.Vector3;
};
export type PropSave = {
  item: string; id: string; pos: number[]; quat: number[]; scl: number[]; uvXf: PropXf; sticky: boolean; align: boolean;
  attach: null | { kind: 'bone'; boneName: string; actorId?: string; offset: number[] } | { kind: 'prop'; targetId: string; offset: number[] };
  attachments: { slot: string; partName: string }[];
  vehicle?: { skin: number; paint: number[]; unit?: number };
};
export type VehicleInfo = { key: string; skin: number; paint: number[] };
export type SavedPropAttachment = { slot: string; option: AttachOption };
export type TileSave = { gx: number; gy: number; name: string; slot: 'floor' | 'rug' | 'wall' | 'furniture' };
export type SavedPropInput = { glb: Uint8Array; texture: Uint8Array | null; subMesh: string | null; baseScale: number; save: PropSave; attachments: SavedPropAttachment[]; wornBone?: string | null };
type PropState = { kind: 'prop'; xform: Xform; attach: PropAttach | null };
type ActorState = { kind: 'actor'; pos: THREE.Vector3; facing: number; charScale: number; stick: boolean; autoFace: boolean; follow: FollowCfg | null };
type ObjState = PropState | ActorState;
export type AnimalSpec = { key: string; label: string; texture: string | null };
export type ActorPlacement = {
  id: string; name: string;
  animal?: AnimalSpec | null;
  pos: [number, number, number]; facing: number;
  hidden: boolean; locked: boolean; stick: boolean; autoFace: boolean;
  follow: { target: string; bone: string | null; offset: [number, number, number]; lag: number } | null;
  startOffset: number; clipSpeed: number; clipLoop: boolean;
  clip: { id: string; name: string; format: string; rel: string } | null;
  posKeys: { f: number; p: [number, number, number]; e?: 'linear' | 'smooth'; c?: SerCurve }[];
  anim: AnimProject;
};
export type ActorInfo = {
  id: string; name: string; animal: AnimalSpec | null; gender: 'male' | 'female'; scale: number; heldWorldSize: boolean;
  pos: [number, number, number]; driven: boolean; facing: number;
  hidden: boolean; locked: boolean; stick: boolean; autoFace: boolean;
  follow: { target: string; bone: string | null; offset: [number, number, number]; lag: number } | null;
  clip: { name: string | null; start: number; speed: number; loop: boolean };
  keys: number;
};
export type SceneObject = { kind: 'actor'; actor: Actor } | { kind: 'prop'; prop: PlacedProp };
type SurfacePick = { point: THREE.Vector3; onBody: boolean; actor: Actor | null; propRoot: THREE.Object3D | null; normal: THREE.Vector3 | null; mesh?: THREE.SkinnedMesh | null; face?: { a: number; b: number; c: number } | null };
type ModalItem = { o: SceneObject; startPos: THREE.Vector3; startQuat: THREE.Quaternion; startScale: THREE.Vector3; startFacing: number; startCharScale: number; before: ObjState };
type ModalXform = {
  mode: 'move' | 'rotate' | 'scale'; axis: 'x' | 'y' | 'z' | null;
  items: ModalItem[]; pivot: THREE.Vector3;
  plane: THREE.Plane; planeStart: THREE.Vector3; center: { x: number; y: number };
  startAngle: number; startDist: number; axisT0: number;
};
type TouchGesture = { items: ModalItem[]; pivot: THREE.Vector3; startAngle: number; startDist: number };
export type CameraView = 'frame' | 'front' | 'back' | 'right' | 'left' | 'top' | 'bottom' | 'opposite' | 'orbitLeft' | 'orbitRight' | 'orbitUp' | 'orbitDown';

type Xform = { pos: THREE.Vector3; quat: THREE.Quaternion; scale: THREE.Vector3 };
type HistoryEntry =
  | { kind: 'cells'; before: Map<string, Cell | null>; after: Map<string, Cell | null> }
  | { kind: 'props'; undo: () => void; redo: () => void };

export type FollowCfg = { targetId: string; boneName: string | null; offset: THREE.Vector3; lagFrames: number };
export type PosKey = { f: number; pos: THREE.Vector3; cam?: CamVals } & KeyCurve;
type CamKey = PosKey & { cam: CamVals };
export type LaneKind = 'actor' | 'prop' | 'camera';
export type SceneKeyRef = { kind: LaneKind; id: string; frame: number };
export type SerCamKey = { f: number; p: [number, number, number]; v: [number, number, number, number, number]; c?: SerCurve };
export type KeyOwnerRef = { owner: string; t: number };
export type GraphChannel = { id: string; owner: string; kind: 'bone' | LaneKind; label: string; chan: Chan; unit: 'tick' | 'frame'; keys: FKey[]; hidden: boolean[] };
export type GraphEdit = { owner: string; t0: number; chan: Chan; part: 'key' | 'l' | 'r'; t: number; v: number };

export type PartStyle = { name: string; model?: string; texture?: string; alternates?: Record<string, string> };
type PartPick = { style: PartStyle; color: number[] | null };

export class Actor {
  readonly id: string;
  name: string;
  animal: AnimalSpec | null = null;
  hairBase: PartPick | null = null;
  beardBase: PartPick | null = null;
  partKey: Record<string, string> = {};
  partSeq: Record<string, number> = {};
  bodySeq = 0;
  label: THREE.Sprite | null = null;
  root = new THREE.Group();
  rigs: RigSet;
  shadow: THREE.Mesh | null = null;
  ring: THREE.Mesh | null = null;

  pos = new THREE.Vector3();
  facing = 0;
  travelYaw = 0;
  autoFace = false;
  stickToFloor = false;
  locked = false;
  visible = true;
  follow: FollowCfg | null = null;
  posKeys: PosKey[] = [];

  startOffset = 0;
  clipSpeed = 1;
  clipLoop = true;
  finished = false;
  spanSecCache: number | null = null;

  gender: 'male' | 'female' = 'male';
  charScale = 1;
  heldWorldSize = true;
  bodyShape: BodyRig | null = null;
  currentBody: { skinTexture: Uint8Array } | null = null;
  textureSource: unknown = null;
  uvVerdictVal: { score: number; compatible: boolean } | null = null;
  equipped = new Map<string, Equip>();
  statics = new Map<string, THREE.Object3D>();
  held = new Map<string, HeldEntry>();
  bodyAttached = new Map<string, { obj: THREE.Object3D; itemName: string; attachmentName: string; transform: BodyTransform }>();
  hidden = new Set<string>();
  itemTint = new Map<string, number[]>();

  bodyMeshes: THREE.SkinnedMesh[] = [];
  bodyBones = new Map<string, THREE.Bone>();
  bodyRest = new Map<string, THREE.Quaternion>();
  bodySkel: SkeletonBind | null = null;
  bodyRestTree: THREE.Object3D | null = null;
  bodyBounds: { minY: number; maxY: number; cx: number; cz: number } | null = null;
  dressMeshes: THREE.SkinnedMesh[] = [];
  showDressUser = false;
  dressWorn = false;

  boneKeys = new Map<string, BoneKey[]>();
  grips = new Map<string, GripTrack>();
  boneBase = new Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3 }>();
  liveEdits = new Map<string, { rot: THREE.Quaternion; pos: THREE.Vector3 }>();
  poleTargets = new Map<string, THREE.Vector3>();
  selectedBones: string[] = [];
  propRest = new Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3 }>();
  propFollow = new Map<string, boolean>();
  propClipRel = new Map<string, THREE.Matrix4>();
  project = new Map<string, ProjEntry>();
  editClipKey: string | null = null;
  currentClip: Clip | null = null;
  editText: string | null = null;
  editClipName: string | null = null;
  lengthScale = 1;
  clipEnd: number | null = null;
  freezeAt: number | null = null;
  holdTick: number | null = null;
  loadingClip = false;
  framesCache: number[] | null = null;
  seqLayout: SeqSegment[] | null = null;

  constructor(id: string, name: string, parent: THREE.Object3D) {
    this.id = id; this.name = name;
    this.root.name = 'actor:' + id;
    parent.add(this.root);
    this.rigs = new RigSet(this.root);
  }

  bodyRoot() { return this.rigs.bodyRig()?.root ?? null; }
  dressVisibleNow() { return this.showDressUser || this.dressWorn; }
  hitMeshes(): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    for (const rig of this.rigs.rigs) rig.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) out.push(o); });
    for (const o of this.statics.values()) out.push(o);
    for (const h of this.held.values()) out.push(h.holder);
    return out;
  }
}

export class CharacterEngine {
  actors: Actor[] = [];
  active: Actor;
  private actorSeq = 0;
  private loadDepth = 0;
  private pendingActive: Actor | null = null;
  private get rigs() { return this.active.rigs; }
  get gender() { return this.active.gender; } set gender(v: 'male' | 'female') { this.active.gender = v; }
  private get finished() { return this.active.finished; } private set finished(v) { this.active.finished = v; }
  private get shadow() { return this.active.shadow; } private set shadow(v) { this.active.shadow = v; }
  private get bodyBounds() { return this.active.bodyBounds; } private set bodyBounds(v) { this.active.bodyBounds = v; }
  private get bodyMeshes() { return this.active.bodyMeshes; } private set bodyMeshes(v) { this.active.bodyMeshes = v; }
  private get charScale() { return this.active.charScale; } private set charScale(v) { this.active.charScale = v; }
  private get heldWorldSize() { return this.active.heldWorldSize; } private set heldWorldSize(v) { this.active.heldWorldSize = v; }
  private get bodyRest() { return this.active.bodyRest; } private set bodyRest(v) { this.active.bodyRest = v; }
  private get bodySkel() { return this.active.bodySkel; } private set bodySkel(v) { this.active.bodySkel = v; }
  private get editText() { return this.active.editText; } private set editText(v) { this.active.editText = v; }
  private get editClipName() { return this.active.editClipName; } private set editClipName(v) { this.active.editClipName = v; }
  private get boneKeys() { return this.active.boneKeys; } private set boneKeys(v) { this.active.boneKeys = v; }
  private get grips() { return this.active.grips; } private set grips(v) { this.active.grips = v; }
  private get project() { return this.active.project; } private set project(v) { this.active.project = v; }
  private get lengthScale() { return this.active.lengthScale; } private set lengthScale(v) { this.active.lengthScale = v; }
  private get clipEnd() { return this.active.clipEnd; } private set clipEnd(v) { this.active.clipEnd = v; }
  private get freezeAt() { return this.active.freezeAt; } private set freezeAt(v) { this.active.freezeAt = v; }
  private get holdTick() { return this.active.holdTick; } private set holdTick(v) { this.active.holdTick = v; }
  private get framesCache() { return this.active.framesCache; } private set framesCache(v) { this.active.framesCache = v; }
  private get editClipKey() { return this.active.editClipKey; } private set editClipKey(v) { this.active.editClipKey = v; }
  private get currentClip() { return this.active.currentClip; } private set currentClip(v) { this.active.currentClip = v; }
  private get liveEdits() { return this.active.liveEdits; } private set liveEdits(v) { this.active.liveEdits = v; }
  private get boneBase() { return this.active.boneBase; } private set boneBase(v) { this.active.boneBase = v; }
  private get bodyBones() { return this.active.bodyBones; } private set bodyBones(v) { this.active.bodyBones = v; }
  private get selectedBones() { return this.active.selectedBones; } private set selectedBones(v) { this.active.selectedBones = v; }
  private get dressMeshes() { return this.active.dressMeshes; } private set dressMeshes(v) { this.active.dressMeshes = v; }
  private get showDressUser() { return this.active.showDressUser; } private set showDressUser(v) { this.active.showDressUser = v; }
  private get dressWorn() { return this.active.dressWorn; } private set dressWorn(v) { this.active.dressWorn = v; }
  private get propRest() { return this.active.propRest; } private set propRest(v) { this.active.propRest = v; }
  private get propFollow() { return this.active.propFollow; } private set propFollow(v) { this.active.propFollow = v; }
  private get propClipRel() { return this.active.propClipRel; } private set propClipRel(v) { this.active.propClipRel = v; }
  private get poleTargets() { return this.active.poleTargets; } private set poleTargets(v) { this.active.poleTargets = v; }
  private get currentBody() { return this.active.currentBody; } private set currentBody(v) { this.active.currentBody = v; }
  private get textureSource() { return this.active.textureSource; } private set textureSource(v) { this.active.textureSource = v; }
  private get uvVerdictVal() { return this.active.uvVerdictVal; } private set uvVerdictVal(v) { this.active.uvVerdictVal = v; }
  private get equipped() { return this.active.equipped; } private set equipped(v) { this.active.equipped = v; }
  private get statics() { return this.active.statics; } private set statics(v) { this.active.statics = v; }
  private get held() { return this.active.held; } private set held(v) { this.active.held = v; }
  private get bodyAttached() { return this.active.bodyAttached; } private set bodyAttached(v) { this.active.bodyAttached = v; }
  private get hidden() { return this.active.hidden; } private set hidden(v) { this.active.hidden = v; }
  private get itemTint() { return this.active.itemTint; }
  private withActor<T>(a: Actor, fn: () => T): T {
    const prev = this.active; this.active = a;
    try { return fn(); } finally { this.active = prev; }
  }
  private async withActorAsync<T>(a: Actor, fn: () => Promise<T>): Promise<T> {
    const prev = this.active;
    this.active = a; this.loadDepth++;
    try { return await fn(); } finally {
      this.loadDepth--;
      if (this.loadDepth === 0 && this.pendingActive) { const n = this.pendingActive; this.pendingActive = null; this.active = prev; this.setActiveActor(n); }
      else this.active = this.actors.includes(prev) ? prev : a;
    }
  }
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  perspCam = new THREE.PerspectiveCamera(35, 1, 0.01, 100);
  isoCam: IsoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 100);
  camera: THREE.Camera = this.perspCam;
  camMode: 'orbit' | 'iso' = 'orbit';
  orbit: ReturnType<typeof makeOrbit>;
  clock = new THREE.Clock();
  ctx: Ctx;
  playing = true;
  speed = 1;
  light = { ambient: CHAR_LIGHTING.ambient[0], keyBright: CHAR_LIGHTING.keyColour[0], keyDir: [...CHAR_LIGHTING.keyDir] as number[] };

  private grid: THREE.GridHelper;
  private fitBuf: Uint8Array | null = null;
  private floorMat: THREE.MeshBasicMaterial | null = null;
  private raf = 0;
  private disposed = false;
  private vw = 1; private vh = 1;
  private viewRect: { x: number; y: number; w: number; h: number } | null = null;
  private exportAspect: number | null = null;
  private autoFrame = false;
  private turntable = false;
  private spin = 0;
  private preset: 'orbit' | 'iso' | 'front' | 'portrait' = 'orbit';
  private lensMm: number | null = null;
  private fstop: number | null = null;
  private focusDist: number | null = null;
  private focusActorId: string | null = null;
  private lensBlur: LensBlur | null = null;
  private blurSig = NaN;
  private blurWant = 0;
  private blurOff = 0;
  private exportQuality: 'still' | 'frames' | 'realtime' = 'frames';
  private shotSig = '';
  private sigF = new Float32Array(1);
  private sigI = new Int32Array(this.sigF.buffer);
  onShot?: (info: CameraInfo) => void;
  private paused = false;
  private t = 0;
  private fps = 30;
  private sceneFramesOverride: number | null = null;
  private camKeys: CamKey[] = [];
  private camAt = NaN;
  private editActor: Actor | null = null;
  private followOrder: Actor[] | null = null;
  private brokenFollows = new Set<string>();
  private pathLines = new Map<string, THREE.Line>();
  private showPaths = true;
  private shadowOn = true;
  onViewfinder?: (rect: { left: number; top: number; width: number; height: number } | null) => void;
  private editMode = false;
  private editDownEmpty: { x: number; y: number } | null = null;
  private editToggleOff: string | null = null;
  private boneClipboard = new Map<string, BoneKey[]>();
  private nodeXfer: NodeXfer | null = null;
  private lastBulk: { label: string; before: Map<string, ProjEntry | null>; setDeltas?: { match: string; keys: Map<string, BoneKey[]> }[]; worklist?: Worklist | null } | null = null;
  private worklistDoc: Worklist | null = null;
  private worklistIdx = new Map<string, WorklistItem>();
  private spanCache = new Map<string, [number, number] | null>();
  private setDeltas: { match: string; keys: Map<string, BoneKey[]> }[] = [];
  private autoKey = true;
  private autoEndpoints = true;
  private static readonly PROP_HAND: [string, string][] = [['Bip01_Prop1', 'Bip01_R_Hand'], ['Bip01_Prop2', 'Bip01_L_Hand']];
  onDressState?: (info: { worn: boolean; shown: boolean }) => void;
  onEditState?: (info: { active: boolean; clip: string | null; editable: boolean; bones: string[] }) => void;
  onBoneSelect?: (names: string[]) => void;
  onBoneEdit?: () => void;
  onProjectChange?: () => void;
  private hoverBone: string | null = null;
  private boneOverlay: THREE.Group | null = null;
  private nodeStyle: { scale: number; opacity: number; selectedOpacity: number; colors: Record<string, number> } = { scale: 1, opacity: 0.4, selectedOpacity: 0.4, colors: { ik: 0x5b8cff, pole: 0xff3db1, aim: 0x33cc99, move: 0xcc66ff, free: 0xffb034 } };
  private drag: { mode: 'ik' | 'pole' | 'aim' | 'move' | 'free' | 'grip'; grip?: string; grab: string; affected: string[]; chain?: string[]; l1: number; l2: number; twistDir?: number; handTarget?: THREE.Vector3; endQuat?: THREE.Quaternion; planePt?: THREE.Vector3; offset?: THREE.Vector3; pins?: { chain: string[]; target: THREE.Vector3; pole: THREE.Vector3; l1: number; l2: number; footQuat: THREE.Quaternion }[]; headHold?: THREE.Quaternion; lastX?: number; lastY?: number; axisLock?: THREE.Vector3; ikAxis0?: THREE.Vector3; downX?: number; downY?: number; moved?: boolean; p0?: THREE.Vector3; secs?: SecDrag[]; anchor?: THREE.Vector3; twist?: string; twisted?: boolean } | null = null;
  private twistAxis: 'view' | 'x' | 'y' | 'z' = 'view';
  onTwist?: (info: { x: number; y: number; axis: 'view' | 'x' | 'y' | 'z'; dir: { x: number; y: number }; tilt: number } | null) => void;
  private dragBefore: Map<string, EditSnap> | null = null;
  private dragMove: { x: number; y: number } | null = null;
  private vanillaUvSig = new Map<'male' | 'female', Set<number>>();
  private static readonly SCALE_MIN = 0.1;
  private static readonly SCALE_MAX = 2;
  private static readonly RIGHT_PROP = 'Bip01_Prop1';
  private static readonly LEFT_PROP = 'Bip01_Prop2';
  private whiteTex: THREE.Texture | null = null;
  onClipName?: (s: string) => void;
  onFrame?: (time: number, duration: number) => void;
  onPlaying?: (playing: boolean) => void;
  onCamMode?: (mode: 'orbit' | 'iso') => void;

  constructor(canvas: HTMLCanvasElement, ctx: Ctx) {
    this.ctx = ctx;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.autoClear = false;
    this.grid = new THREE.GridHelper(4, 16, 0x2b2b34, 0x24242c);
    this.scene.add(this.grid);
    this.active = new Actor('a1', 'Survivor 1', this.scene);
    this.actors.push(this.active);
    this.addShadow();
    this.buildActorRing(this.active);
    this.orbit = makeOrbit(() => this.camera as THREE.PerspectiveCamera, canvas);
    this.orbit.onInteract = () => { this.autoFrame = false; if (this.camMode === 'iso') this.setCamMode('orbit'); };
    this.orbit.onAdjust = () => { this.autoFrame = false; };
    this.orbit.suspendTouch = (n) => this.propMode && !this.camLock && n >= 2 && this.selection.length > 0;
    this.initTileInput(canvas);
    this.fit();
    const loop = () => {
      if (this.disposed) return;
      this.raf = requestAnimationFrame(loop);
      if (this.paused || this.liveHolds > 0) return;
      const dt = this.clock.getDelta();
      if (this.turntable) this.spin = (this.spin + dt * 0.6) % (Math.PI * 2);
      if (this.playing) { this.advanceMaster(dt); this.poseAllActors(); }
      this.updateSceneTransforms();
      this.updateCameraKeys();
      this.onSceneFrame?.(this.t * this.fps, this.sceneFrameCount());
      if (this.dragMove && !this.paused) { const mv = this.dragMove; this.dragMove = null; if (this.boneModal) this.updateBoneModal(mv.x, mv.y); else if (this.drag) this.updateDrag({ clientX: mv.x, clientY: mv.y }); }
      if (this.rigs.clip) this.onFrame?.(this.rigs.time(), this.rigs.duration());
      if (this.billboards.length) this.updateBillboards();
      this.updateStickyProps();
      this.applyLaneProps();
      if (this.outline.length) this.updateOutline();
      if (this.editMode) this.updateBoneHighlight();
      this.drawFrame();
      if (this.onShot) this.emitShot();
    };
    loop();
  }

  private poseAllActors() {
    for (const a of this.actors) {
      if (!a.rigs.clip) continue;
      this.withActor(a, () => {
        const posing = !a.loadingClip && (this.editMode || this.previewActive());
        if (posing) this.restoreBase();
        this.applyTick(this.tickOf(a, this.t));
        if (posing) { this.captureBoneBase(); this.applyBoneOverrides(); }
      });
    }
  }
  private advanceMaster(dt: number) {
    if (!this.actors.some((a) => a.rigs.clip) && this.camKeys.length < 2) return;
    const end = this.sceneDuration();
    this.t += dt * this.speed;
    if (this.t < end - 1e-9) return;
    if (this.actors.some((a) => a.clipLoop && a.rigs.clip)) { this.t = end > 1e-9 ? this.t % end : 0; return; }
    this.t = end; this.playing = false;
    for (const a of this.actors) a.finished = true;
    this.onPlaying?.(false);
  }
  private editSpanSec(a: Actor): number {
    if (a.spanSecCache != null) return a.spanSecCache;
    const v = this.withActor(a, () => {
      const [lo, hi] = this.clipTickRange(), se = this.scaledEnd(), dur = this.rigs.duration();
      return (se > lo && dur > 1e-6) ? (hi - lo) * dur * this.lengthScale / (se - lo) : 0;
    });
    a.spanSecCache = v; return v;
  }
  private tickOf(a: Actor, T: number): number {
    return this.withActor(a, () => {
      const [lo, hi] = this.clipTickRange(), span = this.editSpanSec(a);
      if (span <= 1e-9) return lo;
      let u = (T - a.startOffset) * a.clipSpeed;
      if (u < 0) u = a.clipLoop ? ((u % span) + span) % span : 0;
      else if (u >= span) { if (a.clipLoop) u %= span; else { u = span; a.finished = true; } }
      return lo + (u / span) * (hi - lo);
    });
  }
  private applyTick(tick: number) {
    const [lo, hi] = this.clipTickRange(), se = this.scaledEnd(), hf = this.holdFrom(), dur = this.rigs.duration();
    const af = se > lo ? Math.max(0, Math.min(1, (Math.min(tick, hf) - lo) / (se - lo))) : 0;
    this.rigs.setTime(Math.min(af * dur, dur * (1 - 1e-6)));
    this.holdTick = tick > hf + 1e-6 ? Math.min(tick, hi) : null;
  }
  private holdFrom(): number { const se = this.scaledEnd(); return this.freezeAt != null ? Math.min(this.freezeAt, se) : se; }
  sceneDuration(): number {
    let d = 0;
    for (const a of this.actors) if (a.rigs.clip) d = Math.max(d, a.startOffset + this.editSpanSec(a) / Math.max(1e-6, a.clipSpeed));
    if (this.camKeys.length) d = Math.max(d, this.camKeys[this.camKeys.length - 1].f / this.fps);
    return d || 1;
  }
  sceneTimeline(): {
    frames: number; fps: number; frame: number;
    lanes: { kind: LaneKind; id: string; label: string; locked: boolean; hidden: boolean; follow: boolean; keys: { frame: number; interp: Interp }[] }[];
    clip: { start: number; len: number; loops: number; lo: number; hi: number } | null;
  } {
    const frames = this.sceneFrameCount();
    const lanes = [
      { kind: 'camera' as const, id: 'cam', label: 'Camera', locked: false, hidden: false, follow: false, keys: this.camKeys.map((k) => ({ frame: k.f, interp: k.interp ?? 'bezier' })) },
      ...this.actors.map((a) => ({ kind: 'actor' as const, id: a.id, label: a.name, locked: a.locked, hidden: !a.visible, follow: !!a.follow, keys: a.posKeys.map((k) => ({ frame: k.f, interp: k.interp ?? 'bezier' })) })),
      ...this.props.filter((p) => p.posKeys?.length).map((p) => ({ kind: 'prop' as const, id: p.id, label: (p.obj.userData.propName as string) || 'prop', locked: false, hidden: false, follow: !!p.attach, keys: p.posKeys!.map((k) => ({ frame: k.f, interp: k.interp ?? 'bezier' })) })),
    ];
    const a = this.active;
    let clip: { start: number; len: number; loops: number; lo: number; hi: number } | null = null;
    if (a.rigs.clip) {
      const [lo, hi] = this.clipTickRange();
      const len = this.editSpanSec(a) / Math.max(1e-6, a.clipSpeed) * this.fps;
      const start = a.startOffset * this.fps;
      if (len > 1e-6) clip = { start, len, loops: a.clipLoop ? Math.max(1, Math.ceil((frames - start) / len)) : 1, lo, hi };
    }
    return { frames, fps: this.fps, frame: this.t * this.fps, lanes, clip };
  }
  private laneKeys(kind: LaneKind, id: string): PosKey[] | null {
    if (kind === 'camera') return this.camKeys;
    if (kind === 'actor') return this.actorById(id)?.posKeys ?? null;
    const p = this.props.find((x) => x.id === id);
    if (!p) return null;
    if (!p.posKeys) { p.posKeys = []; p.home = p.obj.position.clone(); }
    return p.posKeys;
  }
  private laneChanged(kind: LaneKind, id: string) {
    if (kind === 'actor') { const a = this.actorById(id); if (a) this.rebuildPathLine(a); }
    if (kind === 'camera') { this.camAt = NaN; this.updateCameraKeys(); }
    this.onProjectChange?.();
  }
  addSceneKeyAtPlayhead() {
    const frame = Math.round(this.t * this.fps);
    const targets: SceneObject[] = this.selection.length ? this.selection : [{ kind: 'actor', actor: this.active }];
    for (const o of targets) {
      if (o.kind === 'actor') this.setPosKey(o.actor, frame, o.actor.root.position.clone());
      else {
        const keys = this.laneKeys('prop', o.prop.id)!;
        const i = keys.findIndex((k) => k.f === frame);
        const v = o.prop.obj.position.clone();
        if (i >= 0) keys[i] = { ...copyCurve(keys[i]), f: frame, pos: v }; else { keys.push({ f: frame, pos: v }); keys.sort((x, y) => x.f - y.f); }
      }
    }
    this.onProjectChange?.();
  }
  deleteSceneKeys(refs: SceneKeyRef[]) {
    for (const r of refs) {
      const keys = this.laneKeys(r.kind, r.id); if (!keys) continue;
      const i = keys.findIndex((k) => k.f === r.frame); if (i >= 0) keys.splice(i, 1);
      this.laneChanged(r.kind, r.id);
    }
  }
  moveSceneKeys(refs: SceneKeyRef[], d: number): SceneKeyRef[] {
    if (!d) return refs;
    const out: SceneKeyRef[] = [];
    const order = [...refs].sort((a, b) => (d > 0 ? b.frame - a.frame : a.frame - b.frame));
    for (const r of order) {
      const keys = this.laneKeys(r.kind, r.id); if (!keys) continue;
      const i = keys.findIndex((k) => k.f === r.frame); if (i < 0) continue;
      const nf = Math.max(0, Math.round(r.frame + d));
      const clash = keys.findIndex((k) => k.f === nf);
      if (clash >= 0 && clash !== i) keys.splice(clash, 1);
      const j = keys.findIndex((k) => k.f === r.frame);
      keys[j] = { ...copyCurve(keys[j]), f: nf, pos: keys[j].pos, ...(keys[j].cam ? { cam: keys[j].cam } : {}) };
      keys.sort((x, y) => x.f - y.f);
      out.push({ ...r, frame: nf });
      this.laneChanged(r.kind, r.id);
    }
    return out;
  }
  clearSceneKeys(kind: LaneKind, id: string) { const k = this.laneKeys(kind, id); if (k) { k.length = 0; this.laneChanged(kind, id); } }
  showPathsOn() { return this.showPaths; }
  sceneFrameNow(): number { return this.t * this.fps; }
  private camNow(): { target: THREE.Vector3; cam: CamVals } {
    const st = this.orbit.state, a = orbitToAngles(st.theta, st.phi);
    return { target: st.target.clone(), cam: { dist: st.radius, yaw: a.yaw, pitch: a.pitch, roll: st.roll * 180 / Math.PI, lens: this.lensNow() } };
  }
  private updateCameraKeys() {
    if (!this.camKeys.length || this.t === this.camAt) return;
    this.camAt = this.t;
    const { target, cam } = sampleCam(this.camKeys, this.t * this.fps), st = this.orbit.state;
    if (this.camMode === 'iso') this.setCamMode('orbit');
    this.autoFrame = false;
    st.target.copy(target);
    st.radius = Math.max(this.orbit.minRadius, Math.min(this.orbit.maxRadius, cam.dist));
    const o = anglesToOrbit(cam.yaw, cam.pitch);
    st.theta = o.theta; st.phi = o.phi; st.roll = cam.roll * Math.PI / 180;
    this.lensMm = Math.max(LENS_MIN, Math.min(LENS_MAX, cam.lens));
    this.applyLens();
    this.orbit.apply();
  }
  private camEdit(change: () => void) {
    const before = this.cloneScene(this.camKeys);
    change();
    const after = this.cloneScene(this.camKeys);
    const set = (keys: PosKey[]) => { this.camKeys.length = 0; this.camKeys.push(...(this.cloneScene(keys) as CamKey[])); this.laneChanged('camera', 'cam'); };
    this.laneChanged('camera', 'cam');
    this.pushProp(() => set(before), () => set(after));
  }
  keyCameraAtPlayhead(): number {
    const f = Math.round(this.t * this.fps), now = this.camNow();
    if (this.camKeys.length) {
      const ref = sampleCam(this.camKeys, f).cam, near = (v: number, r: number) => v + 360 * Math.round((r - v) / 360);
      now.cam.yaw = near(now.cam.yaw, ref.yaw); now.cam.roll = near(now.cam.roll, ref.roll);
    }
    this.camEdit(() => {
      const i = this.camKeys.findIndex((k) => k.f === f);
      const k: CamKey = { ...(i >= 0 ? copyCurve(this.camKeys[i]) : {}), f, pos: now.target, cam: now.cam };
      if (i >= 0) this.camKeys[i] = k; else { this.camKeys.push(k); this.camKeys.sort((x, y) => x.f - y.f); }
    });
    this.camAt = this.t;
    return f;
  }
  deleteCameraKeyAtPlayhead(): boolean {
    const f = Math.round(this.t * this.fps), i = this.camKeys.findIndex((k) => k.f === f);
    if (i < 0) return false;
    this.camEdit(() => { this.camKeys.splice(i, 1); });
    return true;
  }
  clearCameraKeys() { if (this.camKeys.length) this.camEdit(() => { this.camKeys.length = 0; }); }
  stepCameraKey(dir: -1 | 1): boolean {
    const f = this.t * this.fps;
    const k = dir > 0 ? this.camKeys.find((x) => x.f > f + 1e-6) : [...this.camKeys].reverse().find((x) => x.f < f - 1e-6);
    if (!k) return false;
    this.seekScene(k.f);
    return true;
  }
  private cameraAnim(): CameraInfo['anim'] {
    if (!this.camKeys.length) return null;
    const f = Math.round(this.t * this.fps), want = sampleCam(this.camKeys, this.t * this.fps), now = this.camNow();
    const turn = (a: number, b: number) => Math.abs(((a - b) % 360 + 540) % 360 - 180);
    const changed = now.target.distanceTo(want.target) > 1e-3 || Math.abs(now.cam.dist - want.cam.dist) > 1e-3 || turn(now.cam.yaw, want.cam.yaw) > 0.05
      || Math.abs(now.cam.pitch - Math.max(-87, Math.min(87, want.cam.pitch))) > 0.05 || turn(now.cam.roll, want.cam.roll) > 0.05 || Math.abs(now.cam.lens - want.cam.lens) > 0.05;
    return { keys: this.camKeys.length, frame: f, onKey: this.camKeys.some((k) => k.f === f), changed };
  }
  cameraKeysState(): SerCamKey[] {
    return this.camKeys.map((k) => ({ f: k.f, p: [k.pos.x, k.pos.y, k.pos.z], v: [k.cam.dist, k.cam.yaw, k.cam.pitch, k.cam.roll, k.cam.lens], c: this.serCurve(k) }));
  }
  setCameraKeys(raw: unknown) {
    const ok = (v: unknown, n: number): v is number[] => Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number' && Number.isFinite(x));
    const keys: CamKey[] = [];
    for (const k of Array.isArray(raw) ? raw as SerCamKey[] : []) {
      if (!k || typeof k.f !== 'number' || !ok(k.p, 3) || !ok(k.v, 5) || keys.some((x) => x.f === Math.round(k.f))) continue;
      keys.push({ ...(k.c ? this.desCurve(k.c) : {}), f: Math.max(0, Math.round(k.f)), pos: new THREE.Vector3(k.p[0], k.p[1], k.p[2]), cam: { dist: k.v[0], yaw: k.v[1], pitch: k.v[2], roll: k.v[3], lens: k.v[4] } });
    }
    keys.sort((a, b) => a.f - b.f);
    this.camKeys.length = 0; this.camKeys.push(...keys);
    this.laneChanged('camera', 'cam');
  }
  private graphSnap: { bones: Map<string, EditSnap>; scene: Map<string, PosKey[]> } | null = null;
  private static isSceneOwner(o: string) { return o.startsWith('actor:') || o.startsWith('prop:') || o.startsWith('camera:'); }
  private static chansOf(o: string): readonly Chan[] { return o.startsWith('camera:') ? CAM_CHANNELS : CharacterEngine.isSceneOwner(o) ? SCENE_CHANNELS : BONE_CHANNELS; }
  private sceneOwnerKeys(o: string): PosKey[] | null { const c = o.indexOf(':'); return this.laneKeys(o.slice(0, c) as LaneKind, o.slice(c + 1)); }
  private ownerKeyList(o: string): (BoneKey | PosKey)[] | null { return CharacterEngine.isSceneOwner(o) ? this.sceneOwnerKeys(o) : this.boneKeys.get(o) ?? null; }
  private static keyTime(k: BoneKey | PosKey): number { return 'tick' in k ? k.tick : k.f; }
  private cloneScene(keys: PosKey[]): PosKey[] { return keys.map((k) => ({ ...copyCurve(k), f: k.f, pos: k.pos.clone(), ...(k.cam ? { cam: { ...k.cam } } : {}) })); }
  private ownerCurves(o: string, keys: (BoneKey | PosKey)[]): { curves: Record<string, FKey[]>; eulers: [number, number, number][] | null } {
    if (o.startsWith('camera:')) return { curves: camCurves(keys as CamKey[]), eulers: null };
    if (CharacterEngine.isSceneOwner(o)) return { curves: sceneCurves(keys as PosKey[]), eulers: null };
    const bc = boneCurves(keys as BoneKey[]);
    return { curves: bc.curves, eulers: bc.eulers.map((e) => [e[0], e[1], e[2]] as [number, number, number]) };
  }
  graphChannels(bones: string[], lanes: { kind: LaneKind; id: string }[]): GraphChannel[] {
    const out: GraphChannel[] = [];
    for (const bone of bones) {
      const keys = this.boneKeys.get(bone); if (!keys?.length) continue;
      const { curves } = boneCurves(keys), hidden = keys.map((k) => !!k.auto);
      for (const chan of BONE_CHANNELS) out.push({ id: bone + ':' + chan, owner: bone, kind: 'bone', label: bone.replace(/^Bip01_?/, ''), chan, unit: 'tick', keys: curves[chan], hidden });
    }
    for (const L of lanes) {
      const keys = this.laneKeysIfAny(L.kind, L.id); if (!keys?.length) continue;
      const owner = L.kind + ':' + L.id, curves = this.ownerCurves(owner, keys).curves, hidden = keys.map(() => false);
      const label = L.kind === 'camera' ? 'Camera' : L.kind === 'actor' ? this.actorById(L.id)?.name ?? 'survivor' : (this.props.find((x) => x.id === L.id)?.obj.userData.propName as string) || 'prop';
      for (const chan of CharacterEngine.chansOf(owner)) out.push({ id: owner + ':' + chan, owner, kind: L.kind, label, chan, unit: 'frame', keys: curves[chan], hidden });
    }
    return out;
  }
  private laneKeysIfAny(kind: LaneKind, id: string): PosKey[] | null { return kind === 'camera' ? this.camKeys : kind === 'actor' ? this.actorById(id)?.posKeys ?? null : this.props.find((x) => x.id === id)?.posKeys ?? null; }
  graphBegin(owners: string[]) {
    const bones = owners.filter((o) => !CharacterEngine.isSceneOwner(o));
    const scene = new Map<string, PosKey[]>();
    for (const o of owners) if (CharacterEngine.isSceneOwner(o)) { const k = this.sceneOwnerKeys(o); if (k) scene.set(o, this.cloneScene(k)); }
    this.graphSnap = { bones: this.snapshotEdits(bones), scene };
  }
  private graphRestore(snap: { bones: Map<string, EditSnap>; scene: Map<string, PosKey[]> }) {
    for (const [n, e] of snap.bones) { if (e.keys) this.boneKeys.set(n, this.cloneKeys(e.keys)); else this.boneKeys.delete(n); }
    for (const [o, keys] of snap.scene) { const live = this.sceneOwnerKeys(o); if (live) { live.length = 0; live.push(...this.cloneScene(keys)); } }
  }
  private graphRefresh(sceneOwners: Iterable<string>) {
    for (const o of sceneOwners) { const c = o.indexOf(':'); this.laneChanged(o.slice(0, c) as LaneKind, o.slice(c + 1)); }
    this.solveScene();
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
  }
  graphApply(edits: GraphEdit[]): { owner: string; t0: number; t: number }[] {
    const snap = this.graphSnap; if (!snap) return [];
    this.graphRestore(snap);
    const byOwner = new Map<string, GraphEdit[]>();
    for (const e of edits) { let l = byOwner.get(e.owner); if (!l) { l = []; byOwner.set(e.owner, l); } l.push(e); }
    const moves: { owner: string; t0: number; t: number }[] = [];
    const [lo, hi] = this.clipTickRange();
    for (const [owner, list] of byOwner) {
      const keys = this.ownerKeyList(owner); if (!keys?.length) continue;
      const scene = CharacterEngine.isSceneOwner(owner), { curves, eulers } = this.ownerCurves(owner, keys);
      const newTime = new Map<number, number>();
      for (const e of list) {
        const i = keys.findIndex((k) => CharacterEngine.keyTime(k) === e.t0); if (i < 0) continue;
        if (e.part === 'key') { setChannelValue(keys[i] as BoneKey, e.chan, e.v, eulers ? eulers[i] : null); if (!newTime.has(i)) newTime.set(i, e.t); }
        else moveHandle(keys[i], e.chan, e.part, curves[e.chan][i], e.t, e.v);
      }
      if (!newTime.size) continue;
      const moved = [...newTime].map(([i, t]) => ({ k: keys[i], t0: CharacterEngine.keyTime(keys[i]), t: scene ? Math.max(0, Math.round(t)) : this.snapTick(Math.max(lo, Math.min(hi, t))) }));
      const movedSet = new Set(moved.map((m) => m.k));
      let rest = keys.filter((k) => !movedSet.has(k));
      for (const m of moved) {
        rest = rest.filter((k) => CharacterEngine.keyTime(k) !== m.t);
        if ('tick' in m.k) m.k.tick = m.t; else m.k.f = m.t;
        rest.push(m.k);
        moves.push({ owner, t0: m.t0, t: m.t });
      }
      rest.sort((a, b) => CharacterEngine.keyTime(a) - CharacterEngine.keyTime(b));
      keys.length = 0; keys.push(...rest);
    }
    this.graphRefresh(snap.scene.keys());
    return moves;
  }
  graphEnd(commit: boolean) {
    const snap = this.graphSnap; if (!snap) return;
    this.graphSnap = null;
    if (!commit) { this.graphRestore(snap); this.graphRefresh(snap.scene.keys()); return; }
    const after = { bones: this.snapshotEdits([...snap.bones.keys()]), scene: new Map([...snap.scene.keys()].map((o) => [o, this.cloneScene(this.sceneOwnerKeys(o) ?? [])] as const)) };
    const sceneSig = (m: Map<string, PosKey[]>) => JSON.stringify([...m].map(([o, ks]) => [o, ks.map((k) => [k.f, k.pos.toArray(), k.cam ?? null, copyCurve(k)])]));
    const boneChanged = [...snap.bones].some(([n, b]) => !this.keysEqual(b.keys, after.bones.get(n)?.keys ?? null));
    if (!boneChanged && sceneSig(snap.scene) === sceneSig(after.scene)) return;
    const apply = (st: typeof snap) => { this.graphRestore(st); this.graphRefresh(st.scene.keys()); };
    this.pushProp(() => apply(snap), () => apply(after));
    this.onBoneEdit?.();
  }
  graphBatching(): boolean { return this.graphSnap != null; }
  setKeyCurves(refs: { owner: string; t: number; chan?: Chan; side?: 'l' | 'r' | 'both' }[], op: { interp?: Interp; easing?: EaseDir; handle?: HandleType }) {
    refs = refs.filter((r) => !this.isGripLane(r.owner));
    const owners = [...new Set(refs.map((r) => r.owner))];
    if (!owners.length) return;
    this.graphBegin(owners);
    const cache = new Map<string, Record<string, FKey[]>>();
    for (const r of refs) {
      const keys = this.ownerKeyList(r.owner); if (!keys) continue;
      const i = keys.findIndex((k) => CharacterEngine.keyTime(k) === r.t); if (i < 0) continue;
      const k = keys[i];
      if (op.interp) setInterp(k, op.interp);
      if (op.easing) setEasing(k, op.easing);
      if (op.handle) {
        let curves = cache.get(r.owner);
        if (!curves) { curves = this.ownerCurves(r.owner, keys).curves; cache.set(r.owner, curves); }
        const chans = r.chan ? [r.chan] : CharacterEngine.chansOf(r.owner);
        for (const c of chans) setHandleType(k, c, curves[c][i], op.handle, r.side ?? 'both');
      }
    }
    this.graphRefresh(this.graphSnap!.scene.keys());
    this.graphEnd(true);
  }
  smoothKeys(refs: { owner: string; t: number }[]) {
    refs = refs.filter((r) => !this.isGripLane(r.owner));
    const bones = refs.filter((r) => !CharacterEngine.isSceneOwner(r.owner)).map((r) => ({ bone: r.owner, tick: r.t }));
    const all = [...refs.filter((r) => CharacterEngine.isSceneOwner(r.owner)), ...this.withLimbs(bones).map((b) => ({ owner: b.bone, t: b.tick }))];
    const owners = [...new Set(all.map((r) => r.owner))];
    if (!owners.length) return;
    this.graphBegin(owners);
    for (const owner of owners) {
      const keys = this.ownerKeyList(owner); if (!keys?.length) continue;
      const curves = this.ownerCurves(owner, keys).curves, chans = CharacterEngine.chansOf(owner);
      const first = CharacterEngine.keyTime(keys[0]), last = CharacterEngine.keyTime(keys[keys.length - 1]);
      for (const r of all) {
        if (r.owner !== owner) continue;
        const i = keys.findIndex((k) => CharacterEngine.keyTime(k) === r.t); if (i < 0) continue;
        setInterp(keys[i], 'bezier');
        for (const c of chans) setHandleType(keys[i], c, curves[c][i], r.t === first || r.t === last ? 'auto_clamped' : 'auto', 'both');
      }
    }
    this.graphRefresh(this.graphSnap!.scene.keys());
    this.graphEnd(true);
  }
  keyCurveState(refs: { owner: string; t: number; chan?: Chan }[]): { interp: Interp | 'mixed' | null; easing: EaseDir | 'mixed' | null; handle: HandleType | 'mixed' | null } {
    const ip = new Set<string>(), ea = new Set<string>(), hd = new Set<string>();
    for (const r of refs) {
      const k = this.ownerKeyList(r.owner)?.find((x) => CharacterEngine.keyTime(x) === r.t); if (!k) continue;
      ip.add(k.interp ?? 'bezier'); ea.add(k.easing ?? 'auto');
      const chans = r.chan ? [r.chan] : CharacterEngine.chansOf(r.owner);
      for (const c of chans) { const h = k.h?.[c]; hd.add(h ? h.hl : 'auto_clamped'); hd.add(h ? h.hr : 'auto_clamped'); }
    }
    const one = <T,>(s: Set<string>) => (s.size === 0 ? null : s.size > 1 ? 'mixed' : [...s][0]) as T | 'mixed' | null;
    return { interp: one<Interp>(ip), easing: one<EaseDir>(ea), handle: one<HandleType>(hd) };
  }
  actorPlacement(id: string): ActorPlacement | null {
    const a = this.actorById(id); if (!a) return null;
    return {
      id: a.id, name: a.name, animal: a.animal ? { ...a.animal } : null,
      pos: [a.pos.x, a.pos.y, a.pos.z], facing: a.facing,
      hidden: !a.visible, locked: a.locked, stick: a.stickToFloor, autoFace: a.autoFace,
      follow: a.follow ? { target: a.follow.targetId, bone: a.follow.boneName, offset: [a.follow.offset.x, a.follow.offset.y, a.follow.offset.z], lag: a.follow.lagFrames } : null,
      startOffset: a.startOffset, clipSpeed: a.clipSpeed, clipLoop: a.clipLoop,
      clip: a.currentClip ? { ...a.currentClip } : null,
      posKeys: a.posKeys.map((k) => ({ f: k.f, p: [k.pos.x, k.pos.y, k.pos.z] as [number, number, number], c: this.serCurve(k) })),
      anim: this.withActor(a, () => this.exportProject()),
    };
  }
  applyActorPlacement(id: string, v: Partial<ActorPlacement>) {
    const a = this.actorById(id); if (!a) return;
    if (v.name) a.name = v.name;
    if (v.pos) a.pos.set(v.pos[0], v.pos[1], v.pos[2]);
    if (v.facing != null) a.facing = v.facing;
    if (v.hidden != null) { a.visible = !v.hidden; a.root.visible = !v.hidden; }
    if (v.locked != null) a.locked = v.locked;
    if (v.stick != null) a.stickToFloor = v.stick;
    if (v.autoFace != null) a.autoFace = v.autoFace;
    if (v.startOffset != null) a.startOffset = v.startOffset;
    if (v.clipSpeed != null) a.clipSpeed = Math.max(0.05, v.clipSpeed);
    if (v.clipLoop != null) { a.clipLoop = v.clipLoop; a.rigs.setLoop(v.clipLoop); }
    if (v.posKeys) a.posKeys = v.posKeys.map((k) => ({ ...(k.c ? this.desCurve(k.c) : legacySceneCurve(k.e ?? 'linear')), f: k.f, pos: new THREE.Vector3(k.p[0], k.p[1], k.p[2]) }));
    if (v.anim) this.withActor(a, () => this.importProject(v.anim!));
    if (v.follow !== undefined) a.follow = v.follow ? { targetId: v.follow.target, boneName: v.follow.bone, offset: new THREE.Vector3(...v.follow.offset), lagFrames: v.follow.lag } : null;
    this.followOrder = null;
    a.spanSecCache = null;
    this.applyActorTransform(a); this.solveScene(); this.rebuildPathLine(a); this.emitActors();
  }
  lookStateOf(id: string) {
    const a = this.actorById(id); if (!a) return null;
    return this.withActor(a, () => ({
      clothing: this.clothingState(),
      held: this.heldState(),
      bodyAttachments: this.bodyAttachState().map((b) => ({ slot: b.slotType, name: b.itemName, tint: b.tint })),
      bodyShape: this.bodyShapeCode(),
    }));
  }
  sceneFramesValue() { return this.sceneFramesOverride; }
  resetActors() {
    const keep = this.actors.find((x) => !x.animal) ?? this.actors[0];
    for (const x of this.actors.filter((y) => y !== keep)) this.removeActor(x);
    const a = keep;
    a.pos.set(0, 0, 0); a.facing = 0; a.travelYaw = 0; a.posKeys = []; a.follow = null;
    a.stickToFloor = false; a.autoFace = false; a.locked = false; a.visible = true; a.root.visible = true;
    a.startOffset = 0; a.clipSpeed = 1; a.clipLoop = true;
    this.followOrder = null;
    this.camKeys.length = 0;
    this.applyActorTransform(a); this.rebuildPathLine(a); this.emitActors();
  }
  sceneFps() { return this.fps; }
  sceneFrameCount(): number { return this.sceneFramesOverride ?? Math.max(1, Math.round(this.sceneDuration() * this.fps)); }
  private applyActorYaw(a: Actor) { a.root.rotation.y = (a.autoFace ? a.travelYaw : a.facing) + this.spin; }
  private updateSceneTransforms() {
    const deepMatrices = this.actors.some((x) => x.follow?.boneName);
    for (const a of this.followOrderCached()) {
      const p = this.actorWorldAt(a, this.t, 0);
      a.root.position.set(p.x, p.y, p.z);
      if (a.autoFace) a.travelYaw = this.travelYawOf(a, this.t);
      this.applyActorYaw(a);
      if (a.stickToFloor) a.root.position.y = this.floorYUnder(a);
      if (deepMatrices) a.root.updateMatrixWorld(true); else a.root.updateWorldMatrix(false, false);
      if (a.ring) a.ring.visible = a.visible && this.selection.some((o) => o.kind === 'actor' && o.actor === a);
    }
  }
  private followOrderCached(): Actor[] {
    if (this.followOrder) return this.followOrder;
    const byId = new Map(this.actors.map((a) => [a.id, a] as const));
    const mark = new Map<string, number>();
    const out: Actor[] = [];
    this.brokenFollows.clear();
    const visit = (a: Actor) => {
      const m = mark.get(a.id) ?? 0;
      if (m === 2) return;
      if (m === 1) { this.brokenFollows.add(a.id); return; }
      mark.set(a.id, 1);
      const tg = a.follow ? byId.get(a.follow.targetId) : undefined;
      if (tg) visit(tg);
      mark.set(a.id, 2); out.push(a);
    };
    for (const a of this.actors) visit(a);
    this.followOrder = out;
    if (this.brokenFollows.size) this.onActorWarn?.('follow loop broken: ' + [...this.brokenFollows].join(', '));
    return out;
  }
  private posKeyAt(a: Actor, t: number): THREE.Vector3 { return this.sampleKeys(a.posKeys, t, a.pos); }
  private sampleKeys(k: PosKey[], t: number, home: THREE.Vector3): THREE.Vector3 { return k.length ? samplePos(k, t * this.fps) : home.clone(); }
  private yawOf(a: Actor, t: number): number { return (a.autoFace ? this.travelYawOf(a, t) : a.facing) + this.spin; }
  private actorWorldAt(a: Actor, t: number, depth: number): THREE.Vector3 {
    const own = this.posKeyAt(a, t);
    const f = a.follow;
    if (!f || depth > 8 || this.brokenFollows.has(a.id)) return own;
    const target = this.actors.find((x) => x.id === f.targetId);
    if (!target || target === a) return own;
    const tl = t - f.lagFrames / this.fps;
    const base = this.actorWorldAt(target, tl, depth + 1);
    if (f.boneName) {
      if (!target.bodyBones.size && target.rigs.bodyRig()) this.withActor(target, () => this.buildBoneMap());
      const bone = target.bodyBones.get(f.boneName);
      if (bone) { const w = new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld); base.add(w).sub(target.root.position); }
    }
    const off = f.offset.clone().applyAxisAngle(UP_AXIS, this.yawOf(target, tl));
    return base.add(off).add(own).sub(a.pos);
  }
  private travelYawOf(a: Actor, t: number): number {
    if (!a.posKeys.length && !a.follow) return a.travelYaw;
    const h = 1 / this.fps;
    const p0 = this.actorWorldAt(a, t - h, 0), p1 = this.actorWorldAt(a, t + h, 0);
    const dx = p1.x - p0.x, dz = p1.z - p0.z;
    if (dx * dx + dz * dz < 1e-8) return a.travelYaw;
    return Math.atan2(dx, dz);
  }
  private floorYUnder(a: Actor): number {
    const o = a.root.position;
    this.raycaster.set(new THREE.Vector3(o.x, o.y + 3, o.z), DOWN_AXIS);
    this.raycaster.far = 12;
    const targets: THREE.Object3D[] = [];
    for (const p of this.props) if (!(p.attach?.kind === 'bone' && p.attach.actorId === a.id)) targets.push(p.obj);
    targets.push(this.tileGroup);
    if (this.floorMesh) targets.push(this.floorMesh);
    const hit = this.raycaster.intersectObjects(targets, true)[0];
    this.raycaster.far = Infinity;
    return hit ? hit.point.y : 0;
  }
  private solveScene() { this.updateSceneTransforms(); this.updatePropKeys(); this.updateStickyProps(); this.updateCameraKeys(); }
  private updatePropKeys() {
    for (const p of this.props) {
      if (!p.posKeys?.length || p.attach || p.obj === this.propDragging) continue;
      p.obj.position.copy(this.sampleKeys(p.posKeys, this.t, p.home ?? p.obj.position));
      p.obj.updateMatrixWorld(true);
    }
  }
  private drawFrame() {
    const r = this.renderer, pr = r.getPixelRatio();
    const blur = this.blurActive();
    const shaped = this.actors.filter((a) => a.bodyShape && a.visible && a.rigs.bodyRig());
    const manual = shaped.length > 0 || this.nameLabels || blur;
    if (manual) {
      this.scene.updateMatrixWorld();
      for (const a of shaped) {
        const body = a.rigs.bodyRig()!;
        shapeRigs([body.root, ...a.rigs.rigs.filter((x) => x !== body).map((x) => x.root)], a.bodyShape!, footBindFor(body.root), new THREE.Vector3().setFromMatrixPosition(a.root.matrixWorld));
      }
      if (this.nameLabels) this.placeNameLabels();
    }
    if (blur && this.blurSettled()) return;
    r.setScissorTest(false);
    r.setViewport(0, 0, this.vw / pr, this.vh / pr);
    r.clear();
    if (this.viewRect) {
      const v = this.viewRect;
      r.setViewport(v.x / pr, v.y / pr, v.w / pr, v.h / pr);
      r.setScissor(v.x / pr, v.y / pr, v.w / pr, v.h / pr);
      r.setScissorTest(true);
    }
    if (manual) this.scene.matrixWorldAutoUpdate = false;
    if (blur) this.renderLensBlur(); else { r.render(this.scene, this.camera); this.blurSig = NaN; }
    this.scene.matrixWorldAutoUpdate = true;
  }

  private ensureBlur(): LensBlur { return this.lensBlur ?? (this.lensBlur = new LensBlur(this.renderer)); }
  private blurActive(): boolean {
    return this.fstop != null && this.camera === this.perspCam && this.blurOff === 0 && !this.editMode && this.ensureBlur().supported;
  }
  private lensNow(): number { return this.lensMm ?? lensForFov(this.perspCam.fov, this.perspCam.aspect || 1); }
  private apertureM(): number { return this.lensNow() / 1000 / (this.fstop ?? 1); }
  private applyLens() {
    this.perspCam.fov = this.lensMm == null ? STOCK_FOV : fovForLens(this.lensMm, this.perspCam.aspect || 1);
    this.perspCam.updateProjectionMatrix();
  }
  private fitDistance(height: number): number { return dollyFor(Math.max(height, 1) * 1.9, STOCK_FOV, this.perspCam.fov); }
  private depthOf(p: THREE.Vector3): number {
    const cam = this.perspCam;
    return p.clone().sub(cam.position).dot(cam.getWorldDirection(new THREE.Vector3()));
  }
  private actorChest(a: Actor): THREE.Vector3 { return a.root.position.clone().add(new THREE.Vector3(0, 0.7 * a.charScale, 0)); }
  private focusDistance(): number {
    const a = this.focusActorId ? this.actorById(this.focusActorId) : null;
    if (a && a.visible) return Math.max(0.05, this.depthOf(this.actorChest(a)));
    return Math.max(0.05, this.focusDist ?? this.orbit.state.radius);
  }
  private blurSamples(): number {
    const cam = this.perspCam, w = this.viewRect?.w ?? this.vw;
    const cap = !this.paused ? 160 : this.exportQuality === 'still' ? 400 : this.exportQuality === 'frames' ? 48 : 32;
    const focus = this.focusDistance(), ap = this.apertureM(), sx = cam.projectionMatrix.elements[0];
    let worst = this.floorMesh ? blurRadiusPx(ap, focus, 1e6, sx, w) : 0;
    const see = (p: THREE.Vector3, reach: number) => {
      const d = this.depthOf(p);
      worst = Math.max(worst, blurRadiusPx(ap, focus, Math.max(d - reach, cam.near), sx, w), blurRadiusPx(ap, focus, Math.max(d + reach, cam.near), sx, w));
    };
    for (const a of this.actors) if (a.visible) see(a.root.position, 0.4 * a.charScale);
    for (const p of this.props) see(p.obj.getWorldPosition(new THREE.Vector3()), 0.3);
    return samplesForBlur(worst, cap);
  }
  private sceneSignature(): number {
    const f = this.sigF, n = this.sigI;
    let h = 0x811c9dc5 | 0;
    const mix = (v: number) => { f[0] = v; h = Math.imul(h ^ n[0], 16777619); };
    const value = (v: unknown) => {
      if (typeof v === 'number') { mix(v); return; }
      if (!v || typeof v !== 'object') { mix(v ? 1 : 0); return; }
      const o = v as { isTexture?: boolean; id?: number; version?: number; isColor?: boolean; r?: number; g?: number; b?: number; x?: number; y?: number; z?: number; w?: number; length?: number } & ArrayLike<unknown>;
      if (o.isTexture) { mix(o.id!); mix(o.version!); }
      else if (o.isColor) { mix(o.r!); mix(o.g!); mix(o.b!); }
      else if (typeof o.x === 'number') { mix(o.x); mix(o.y ?? 0); mix(o.z ?? 0); mix(o.w ?? 0); }
      else if (typeof o.length === 'number') for (let i = 0; i < o.length && i < 16; i++) if (typeof o[i] === 'number') mix(o[i] as number);
    };
    const material = (m: THREE.Material) => {
      const x = m as THREE.Material & { color?: THREE.Color; map?: THREE.Texture | null; uniforms?: Record<string, { value: unknown }> };
      mix(m.id); mix(m.version); mix(m.opacity); mix(m.visible ? 1 : 0);
      if (x.color) value(x.color);
      if (x.map) value(x.map);
      if (x.uniforms) for (const k in x.uniforms) value(x.uniforms[k].value);
    };
    const visit = (o: THREE.Object3D) => {
      if (!o.visible) return;
      const e = o.matrixWorld.elements;
      mix(e[0]); mix(e[1]); mix(e[2]); mix(e[4]); mix(e[5]); mix(e[6]); mix(e[8]); mix(e[9]); mix(e[10]); mix(e[12]); mix(e[13]); mix(e[14]);
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (m) { if (Array.isArray(m)) for (const one of m) material(one); else material(m); }
      const c = o.children;
      for (let i = 0; i < c.length; i++) visit(c[i]);
    };
    visit(this.scene);
    const cam = this.perspCam, p = cam.projectionMatrix.elements, v = this.viewRect;
    value(cam.position); value(cam.quaternion);
    mix(p[0]); mix(p[5]); mix(p[10]); mix(p[14]);
    mix(this.vw); mix(this.vh); mix(v ? v.x : -1); mix(v ? v.y : -1); mix(v ? v.w : -1); mix(v ? v.h : -1);
    mix(this.focusDistance()); mix(this.apertureM());
    return h;
  }
  private blurSettled(): boolean {
    const lb = this.ensureBlur(), sig = this.paused ? NaN : this.sceneSignature();
    if (sig !== this.blurSig) { lb.reset(); this.blurSig = sig; this.blurWant = this.blurSamples(); return false; }
    return lb.count >= this.blurWant;
  }
  private renderLensBlur() {
    const lb = this.ensureBlur(), r = this.renderer, cam = this.perspCam;
    const rect = this.viewRect ?? { x: 0, y: 0, w: this.vw, h: this.vh };
    const focus = this.focusDistance(), half = this.apertureM() / 2;
    const budget = !this.paused || this.exportQuality === 'realtime' ? 12 : Infinity;
    const started = performance.now();
    const e = cam.projectionMatrix.elements, e8 = e[8], e9 = e[9];
    const home = cam.position.clone();
    cam.updateMatrixWorld();
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0), up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    let first = true;
    do {
      const [lx, ly] = lensDisk(lb.count), [jx, jy] = pixelJitter(lb.count);
      const ox = lx * half, oy = ly * half;
      cam.position.copy(home).addScaledVector(right, ox).addScaledVector(up, oy);
      e[8] = e8 - (ox / focus) * e[0] + (jx * 2) / rect.w;
      e[9] = e9 - (oy / focus) * e[5] + (jy * 2) / rect.h;
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
      if (!first) r.clear();
      first = false;
      r.render(this.scene, cam);
      lb.add(rect);
    } while (lb.count < this.blurWant && performance.now() - started < budget);
    cam.position.copy(home); e[8] = e8; e[9] = e9;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    cam.updateMatrixWorld();
    lb.show();
  }

  getShot(): CameraShot {
    const st = this.orbit.state, a = orbitToAngles(st.theta, st.phi);
    const r = (v: number, d: number) => Math.round(v * d) / d;
    return {
      target: [r(st.target.x, 1e4), r(st.target.y, 1e4), r(st.target.z, 1e4)], distance: r(st.radius, 1e4),
      yaw: r(a.yaw, 100), pitch: r(a.pitch, 100), roll: r(st.roll * 180 / Math.PI, 100),
      lens: this.lensMm, fstop: this.fstop, focus: this.focusDist, focusActor: this.focusActorId,
    };
  }
  cameraInfo(): CameraInfo {
    const cam = this.perspCam, p = this.camera.position;
    const r = (v: number, d: number) => Math.round(v * d) / d;
    const lb = this.fstop != null ? this.ensureBlur() : null;
    return {
      shot: this.getShot(), mode: this.camMode, position: [r(p.x, 1e3), r(p.y, 1e3), r(p.z, 1e3)],
      lensMm: r(this.lensNow(), 10), fovH: r(fovHorizontal(cam.fov, cam.aspect || 1), 10), focusAt: r(this.focusDistance(), 1e3),
      blur: lb ? { supported: lb.supported, have: Math.min(lb.count, this.blurWant), want: this.blurWant } : null,
      anim: this.cameraAnim(),
    };
  }
  private emitShot() {
    const info = this.cameraInfo(), sig = JSON.stringify(info);
    if (sig === this.shotSig) return;
    this.shotSig = sig;
    this.onShot?.(info);
  }
  setShot(patch: Partial<CameraShot>, opt: { keepFraming?: boolean; keepMode?: boolean } = {}) {
    const st = this.orbit.state, turn = patch.yaw != null || patch.pitch != null || patch.roll != null;
    if (this.camMode === 'iso' && !opt.keepMode && (turn || patch.lens !== undefined || patch.fstop != null)) this.setCamMode('orbit');
    if (this.camMode === 'iso') patch = { ...patch, yaw: undefined, pitch: undefined, roll: undefined };
    this.autoFrame = false;
    if (patch.lens !== undefined) {
      const before = this.perspCam.fov;
      this.lensMm = patch.lens == null ? null : Math.max(LENS_MIN, Math.min(LENS_MAX, Math.round(patch.lens * 10) / 10));
      this.applyLens();
      if (opt.keepFraming) st.radius = dollyFor(st.radius, before, this.perspCam.fov);
    }
    if (patch.target) st.target.set(patch.target[0], patch.target[1], patch.target[2]);
    if (patch.distance != null) st.radius = patch.distance;
    if (patch.yaw != null || patch.pitch != null) {
      const now = orbitToAngles(st.theta, st.phi), o = anglesToOrbit(patch.yaw ?? now.yaw, patch.pitch ?? now.pitch);
      st.theta = o.theta; st.phi = o.phi;
    }
    if (patch.roll != null) st.roll = patch.roll * Math.PI / 180;
    if (patch.fstop !== undefined) this.fstop = patch.fstop == null || patch.fstop <= 0 ? null : Math.max(FSTOP_MIN, Math.min(FSTOP_MAX, Math.round(patch.fstop * 100) / 100));
    if (patch.focus !== undefined) this.focusDist = patch.focus == null || patch.focus <= 0 ? null : Math.round(patch.focus * 1000) / 1000;
    if (patch.focusActor !== undefined) this.focusActorId = patch.focusActor;
    st.radius = Math.max(this.orbit.minRadius, Math.min(this.orbit.maxRadius, st.radius));
    this.orbit.apply();
  }
  applyShot(raw: unknown): boolean {
    const s = cleanShot(raw);
    if (!s) return false;
    this.setShot({ ...s, focusActor: s.focusActor && this.actorById(s.focusActor) ? s.focusActor : null }, { keepMode: true });
    return true;
  }
  setCameraPosition(pos: ShotVec3) {
    const t = this.orbit.state.target;
    this.setShot(aimFrom(pos, [t.x, t.y, t.z]));
  }
  aimAtActive() {
    const c = this.actorChest(this.active);
    this.setShot({ target: [c.x, c.y, c.z] });
  }
  focusAtClient(cx: number, cy: number): boolean {
    let best: Actor | null = null, bestD = Infinity;
    for (const a of this.actors) {
      if (!a.visible) continue;
      const feet = this.worldToScreen(a.root.position), head = this.worldToScreen(a.root.position.clone().add(new THREE.Vector3(0, 1.05 * a.charScale, 0)));
      const sx = head.x - feet.x, sy = head.y - feet.y, len2 = sx * sx + sy * sy || 1;
      const t = Math.max(0, Math.min(1, ((cx - feet.x) * sx + (cy - feet.y) * sy) / len2));
      const d = Math.hypot(cx - (feet.x + sx * t), cy - (feet.y + sy * t));
      if (d < Math.max(10, Math.sqrt(len2) * 0.22) && d < bestD && this.depthOf(a.root.position) > 0) { best = a; bestD = d; }
    }
    if (best) { this.setShot({ focusActor: best.id, focus: null }); return true; }
    this.setRayClient(cx, cy);
    const hit = this.raycaster.ray.intersectPlane(new THREE.Plane(UP_AXIS, 0), new THREE.Vector3());
    if (!hit) return false;
    this.setShot({ focusActor: null, focus: Math.max(0.05, this.depthOf(hit)) });
    return true;
  }
  armFocusPick(done: (hit: boolean) => void): () => void {
    const canvas = this.renderer.domElement, cursor = canvas.style.cursor;
    const off = () => { canvas.removeEventListener('pointerdown', down, true); canvas.style.cursor = cursor; };
    const down = (e: PointerEvent) => {
      e.preventDefault(); e.stopImmediatePropagation();
      off();
      done(this.focusAtClient(e.clientX, e.clientY));
    };
    canvas.addEventListener('pointerdown', down, true);
    canvas.style.cursor = 'crosshair';
    return off;
  }
  setExportQuality(q: 'still' | 'frames' | 'realtime') { this.exportQuality = q; }

  bodyShapeCode(): string | null { return this.active.bodyShape ? packBody(this.active.bodyShape) : null; }
  bodyShapeValue(): BodyRig | null { return this.active.bodyShape; }
  setBodyShape(shape: BodyRig | string | null) {
    const rig = typeof shape === 'string' ? unpackBody(shape) : shape;
    this.active.bodyShape = rig && !isDefaultBody(rig) ? rig : null;
  }

  fit() {
    const canvas = this.renderer.domElement;
    const wrap = canvas.parentElement!;
    const w = wrap.clientWidth, h = wrap.clientHeight;
    const pr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.vw = Math.round(w * pr); this.vh = Math.round(h * pr);
    const aspect = this.exportAspect;
    if (aspect) {
      let rw = w, rh = w / aspect;
      if (rh > h) { rh = h; rw = h * aspect; }
      const left = (w - rw) / 2, top = (h - rh) / 2;
      this.viewRect = { x: Math.round(left * pr), y: Math.round((h - top - rh) * pr), w: Math.round(rw * pr), h: Math.round(rh * pr) };
      this.perspCam.aspect = aspect; this.isoCam.__aspect = aspect;
      this.onViewfinder?.({ left, top, width: rw, height: rh });
    } else {
      this.viewRect = null;
      this.perspCam.aspect = w / h; this.isoCam.__aspect = w / h;
      this.onViewfinder?.(null);
    }
    this.blurSig = NaN;
    this.applyLens();
    this.orbit.apply();
  }

  setExportAspect(aspect: number | null) { this.exportAspect = aspect; this.fit(); }

  resize() { this.fit(); if (this.autoFrame && this.bodyMeshes.length) this.frameToBody(); }

  setAutoFrame(on: boolean) { this.autoFrame = on; }

  setCamMode(mode: 'orbit' | 'iso') {
    this.camMode = mode;
    this.preset = mode;
    this.camera = mode === 'iso' ? this.isoCam : this.perspCam;
    if (mode === 'iso') { this.orbit.state.theta = Math.PI / 4; this.orbit.state.phi = Math.PI / 3; this.orbit.state.roll = 0; }
    this.fit();
    this.onCamMode?.(mode);
  }

  applyCameraPreset(preset: 'orbit' | 'iso' | 'front' | 'portrait') {
    if (preset === 'iso' || preset === 'orbit') { this.setCamMode(preset); return; }
    this.autoFrame = false;
    this.preset = preset;
    this.camMode = 'orbit';
    this.camera = this.perspCam;
    this.measureBodyBounds();
    const b = this.bodyBounds;
    const H = b ? b.maxY - b.minY : 1;
    this.lensMm = preset === 'portrait' ? 60 : 35;
    this.applyLens();
    const extent = preset === 'portrait' ? 0.40 * H : 1.28 * H;
    const ty = preset === 'portrait' ? (b ? b.maxY : H) - 0.11 * H : (b ? b.minY : 0) + 0.54 * H;
    const fovV = this.perspCam.fov * Math.PI / 180;
    this.orbit.setTarget(new THREE.Vector3(b ? b.cx : 0, ty, b ? b.cz : 0));
    this.orbit.state.radius = (extent / 2) / Math.tan(fovV / 2);
    this.orbit.state.theta = Math.PI / 2;
    this.orbit.state.phi = Math.PI / 2;
    this.orbit.state.roll = 0;
    this.orbit.apply();
    this.onCamMode?.('orbit');
  }

  recenter() {
    this.camMode = 'orbit'; this.preset = 'orbit'; this.camera = this.perspCam;
    this.measureBodyBounds();
    const b = this.bodyBounds, st = this.orbit.state;
    const cy = b ? (b.minY + b.maxY) / 2 : 0.5, h = b ? b.maxY - b.minY : 1;
    st.theta = Math.PI / 2; st.phi = Math.PI * 0.42; st.roll = 0; st.radius = this.fitDistance(h);
    this.orbit.setTarget(new THREE.Vector3(b ? b.cx : 0, cy, b ? b.cz : 0));
    this.onCamMode?.('orbit');
    if (this.autoFrame && this.bodyMeshes.length) this.frameToBody();
  }

  frameCrowd(opt: { downDeg?: number; yawDeg?: number; fill?: number } = {}) {
    const fill = Math.max(0.3, Math.min(1, opt.fill ?? 0.92)), height = 1.25;
    const shown = this.actors.filter((a) => a.visible);
    if (!shown.length) return;
    const pts: THREE.Vector3[] = [];
    for (const a of shown) {
      const p = a.root.position, r = 0.3 * a.charScale;
      for (const [dx, dz] of [[-r, 0], [r, 0], [0, -r], [0, r]]) {
        pts.push(new THREE.Vector3(p.x + dx, p.y, p.z + dz), new THREE.Vector3(p.x + dx, p.y + height * a.charScale, p.z + dz));
      }
    }
    this.camMode = 'orbit'; this.preset = 'orbit'; this.camera = this.perspCam; this.autoFrame = false;
    if (this.lensMm == null) this.lensMm = 35;
    this.applyLens();
    const box = new THREE.Box3().setFromPoints(pts), st = this.orbit.state, cam = this.perspCam;
    const now = orbitToAngles(st.theta, st.phi), aim = anglesToOrbit(opt.yawDeg ?? now.yaw, opt.downDeg ?? now.pitch);
    st.theta = aim.theta; st.phi = aim.phi;
    st.radius = Math.max(4, box.getSize(new THREE.Vector3()).length() * 1.2);
    this.orbit.setTarget(box.getCenter(new THREE.Vector3()));
    const right = new THREE.Vector3(), up = new THREE.Vector3(), ndc = new THREE.Vector3();
    const fovV = cam.fov * Math.PI / 180;
    for (let i = 0; i < 12; i++) {
      cam.updateMatrixWorld(true);
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const p of pts) { ndc.copy(p).project(cam); x0 = Math.min(x0, ndc.x); x1 = Math.max(x1, ndc.x); y0 = Math.min(y0, ndc.y); y1 = Math.max(y1, ndc.y); }
      const halfH = st.radius * Math.tan(fovV / 2), halfW = halfH * (cam.aspect || 1);
      right.setFromMatrixColumn(cam.matrixWorld, 0); up.setFromMatrixColumn(cam.matrixWorld, 1);
      st.target.addScaledVector(right, (x0 + x1) / 2 * halfW).addScaledVector(up, (y0 + y1) / 2 * halfH);
      st.radius = Math.max(this.orbit.minRadius, Math.min(this.orbit.maxRadius, st.radius * Math.max((x1 - x0) / 2, (y1 - y0) / 2) / fill));
      this.orbit.apply();
    }
    this.onCamMode?.('orbit');
  }

  viewNumpad(view: CameraView) {
    const st = this.orbit.state, step = Math.PI / 12, EDGE = 0.05;
    if (view === 'frame') { const { theta, phi } = st; this.recenter(); this.autoFrame = false; st.theta = theta; st.phi = phi; this.orbit.apply(); return; }
    if (this.camMode !== 'orbit') this.recenter();
    this.autoFrame = false;
    const f = this.active.root.getWorldDirection(new THREE.Vector3()).setY(0);
    if (f.lengthSq() < 1e-9) f.set(0, 0, 1);
    f.normalize();
    const right = new THREE.Vector3().crossVectors(f, new THREE.Vector3(0, 1, 0));
    const from = (d: THREE.Vector3, phi: number) => { st.theta = Math.atan2(d.z, d.x); st.phi = phi; };
    switch (view) {
      case 'front': from(f, Math.PI / 2); break;
      case 'back': from(f.clone().negate(), Math.PI / 2); break;
      case 'right': from(right, Math.PI / 2); break;
      case 'left': from(right.clone().negate(), Math.PI / 2); break;
      case 'top': from(f, EDGE); break;
      case 'bottom': from(f, Math.PI - EDGE); break;
      case 'opposite': st.theta += Math.PI; st.phi = Math.PI - st.phi; break;
      case 'orbitLeft': st.theta += step; break;
      case 'orbitRight': st.theta -= step; break;
      case 'orbitUp': st.phi = Math.max(EDGE, st.phi - step); break;
      case 'orbitDown': st.phi = Math.min(Math.PI - EDGE, st.phi + step); break;
    }
    this.orbit.apply();
  }

  frameToBody() {
    if (!this.bodyMeshes.length || this.camMode !== 'orbit') return;
    this.blurOff++;
    try { this.fitSilhouette(); } finally { this.blurOff--; }
  }
  private fitSilhouette() {
    const cam = this.perspCam, orbit = this.orbit;
    const gl = this.renderer.getContext();
    const w = this.vw, h = this.vh, need = w * h * 4;
    if (!this.fitBuf || this.fitBuf.length < need) this.fitBuf = new Uint8Array(need);
    const buf = this.fitBuf;
    const STEP = Math.max(1, Math.floor(Math.min(w, h) / 200));
    const gV = this.grid.visible, sV = this.shadow?.visible ?? false, fV = this.floorMesh?.visible ?? false;
    const hidOthers = this.actors.filter((a) => a !== this.active && a.root.visible);
    for (const a of hidOthers) a.root.visible = false;
    const labelsOn = this.nameLabels; this.nameLabels = false;
    for (const a of this.actors) if (a.label) a.label.visible = false;
    this.grid.visible = false; for (const a of this.actors) if (a.shadow) a.shadow.visible = false;
    if (this.floorMesh) this.floorMesh.visible = false;
    const aspect = cam.aspect || 1, fovV = cam.fov * Math.PI / 180;
    const right = new THREE.Vector3(), up = new THREE.Vector3(), tmp = new THREE.Vector3();
    const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
    const WANT = 1.5;
    const measure = () => {
      this.drawFrame();
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      let minX = 1e9, maxX = -1, minY = 1e9, maxY = -1, cnt = 0;
      for (let y = 0; y < h; y += STEP) for (let x = 0; x < w; x += STEP) { if (buf[(y * w + x) * 4 + 3] > 40) { cnt++; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; } }
      if (!cnt) return null;
      const xL = minX / w * 2 - 1, xR = maxX / w * 2 - 1, yB = minY / h * 2 - 1, yT = maxY / h * 2 - 1;
      return { cx: (xL + xR) / 2, cy: (yB + yT) / 2, span: Math.max(xR - xL, yT - yB), edge: xL < -0.95 || xR > 0.95 || yB < -0.95 || yT > 0.95 };
    };
    const panToCentre = (cx: number, cy: number, gain: number) => {
      cam.updateMatrixWorld(true);
      right.setFromMatrixColumn(cam.matrixWorld, 0); up.setFromMatrixColumn(cam.matrixWorld, 1);
      const halfH = orbit.state.radius * Math.tan(fovV / 2), halfW = halfH * aspect;
      orbit.state.target.add(tmp.copy(right).multiplyScalar(cx * halfW * gain)).add(tmp.copy(up).multiplyScalar(cy * halfH * gain));
    };
    orbit.state.radius = 12; orbit.apply();
    for (let i = 0; i < 16; i++) {
      const s = measure();
      if (!s) { orbit.state.radius = clamp(orbit.state.radius * 1.5, 0.6, 25); orbit.apply(); continue; }
      panToCentre(s.cx, s.cy, 0.7);
      const zf = s.edge ? Math.max(s.span / WANT, 1.2) : s.span / WANT;
      orbit.state.radius = clamp(orbit.state.radius * clamp(zf, 0.6, 1.6), 0.6, 25);
      orbit.apply();
      if (!s.edge && Math.abs(s.span - WANT) < 0.08 && Math.abs(s.cx) < 0.04 && Math.abs(s.cy) < 0.04) break;
    }
    for (let i = 0; i < 6; i++) {
      const s = measure();
      if (!s) break;
      if (Math.abs(s.cx) < 0.02 && Math.abs(s.cy) < 0.02) break;
      panToCentre(s.cx, s.cy, 0.9);
      orbit.apply();
    }
    for (const a of hidOthers) a.root.visible = true;
    this.nameLabels = labelsOn;
    this.grid.visible = gV; for (const a of this.actors) if (a.shadow) a.shadow.visible = sV; if (this.floorMesh) this.floorMesh.visible = fV;
    this.drawFrame();
  }

  setTurntable(on: boolean) { this.turntable = on; }
  setSpinAngle(rad: number) { this.spin = rad; for (const a of this.actors) this.applyActorYaw(a); }

  get webglCanvas() { return this.renderer.domElement; }
  getCurrentAspect() { return this.exportAspect ?? this.perspCam.aspect; }

  beginExport(w: number, h: number): () => void {
    const prev = { vw: this.vw, vh: this.vh, rect: this.viewRect, aspect: this.perspCam.aspect, pr: this.renderer.getPixelRatio(), playing: this.playing, turntable: this.turntable, t: this.t, spin: this.spin };
    this.paused = true;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(w, h, false);
    this.vw = w; this.vh = h; this.viewRect = null;
    this.perspCam.aspect = w / h;
    this.applyLens();
    this.isoCam.__aspect = w / h;
    this.orbit.apply();
    return () => {
      this.renderer.setPixelRatio(prev.pr);
      this.renderer.setSize(prev.vw / prev.pr, prev.vh / prev.pr, false);
      this.perspCam.aspect = prev.aspect; this.perspCam.updateProjectionMatrix();
      this.isoCam.__aspect = prev.aspect;
      this.playing = prev.playing; this.turntable = prev.turntable;
      this.t = prev.t; this.spin = prev.spin;
      this.paused = false; this.exportQuality = 'frames';
      this.poseAllActors(); this.solveScene();
      this.fit();
    };
  }

  private laneProps = new Map<string, THREE.Object3D>();
  private propEvents: ClipEvent[] = [];
  private laneGun: THREE.Object3D | null = null;
  private static readonly LANE_BONE: Record<Exclude<PropPlace, 'gun' | 'hidden'>, string> = PLACE_BONE;

  async attachHeldBytes(
    name: string,
    input: { glb: Uint8Array; texture?: Uint8Array | null; subMesh?: string | null; scale?: number },
    socket: Socket | null = null,
    hand: 'right' | 'left' = 'right',
  ): Promise<boolean> {
    const body = this.rigs.bodyRig();
    if (!body) return false;
    const prop = hand === 'left' ? CharacterEngine.LEFT_PROP : CharacterEngine.RIGHT_PROP;
    const bone = body.root.getObjectByName(prop) || body.root.getObjectByName(CharacterEngine.RIGHT_PROP);
    if (!bone) throw new Error(`hand bone not found: ${prop}`);
    this.unequipHeld(name);
    const gltf = await glbToGltf(input.glb);
    const obj = gltf.scene;
    isolateSubMesh(obj, input.subMesh ?? null);
    const tex = input.texture ? await bytesToTexture(input.texture, false) : this.white();
    const mat = makeMaterial(tex, this.lightingObj(), true);
    obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { if (!m.geometry.getAttribute('normal')) m.geometry.computeVertexNormals(); m.material = mat; m.frustumCulled = false; } });
    if (input.scale && input.scale !== 1) obj.scale.setScalar(input.scale);
    const holder = new THREE.Object3D();
    holder.matrixAutoUpdate = false;
    const gripMatrix = partMatrix(null, socket);
    holder.add(obj);
    bone.add(holder);
    this.held.set(name, { holder, prop, item: { name }, gunObj: obj, gripMatrix, parts: new Map(), attachSel: new Map() });
    this.applyHeldGrip(this.held.get(name)!);
    this.laneGun = holder;
    return true;
  }

  setPropTimeline(events: ClipEvent[]): void {
    this.propEvents = events;
    this.applyLaneProps();
  }

  async setLaneProp(item: string, input: { glb: Uint8Array; texture?: Uint8Array | null; subMesh?: string | null; scale?: number; gunSocket?: { parent: Socket | null; self: Socket | null } | null; handSocket?: Partial<Record<Exclude<PropPlace, 'gun' | 'hidden'>, Socket | null>> }): Promise<void> {
    const old = this.laneProps.get(item);
    if (old?.parent) old.parent.remove(old);
    this.laneProps.delete(item);
    const gltf = await glbToGltf(input.glb);
    const obj = gltf.scene;
    isolateSubMesh(obj, input.subMesh ?? null);
    const tex = input.texture ? await bytesToTexture(input.texture, false) : this.white();
    const mat = makeMaterial(tex, this.lightingObj(), true);
    obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { if (!m.geometry.getAttribute('normal')) m.geometry.computeVertexNormals(); m.material = mat; m.frustumCulled = false; } });
    if (input.scale && input.scale !== 1) obj.scale.setScalar(input.scale);
    const holder = new THREE.Object3D();
    holder.matrixAutoUpdate = false;
    holder.userData.gunSocket = input.gunSocket ?? null;
    holder.userData.handSocket = input.handSocket ?? {};
    holder.add(obj);
    holder.visible = false;
    this.scene.add(holder);
    this.laneProps.set(item, holder);
    this.applyLaneProps();
  }

  removeLaneProp(item: string): void {
    const o = this.laneProps.get(item);
    if (o?.parent) o.parent.remove(o);
    this.laneProps.delete(item);
  }

  private applyLaneProps(): void {
    if (!this.laneProps.size) return;
    const dur = this.rigs.duration();
    const t = dur > 1e-6 ? Math.max(0, Math.min(1, this.rigs.time() / dur)) : 0;
    const shots = new Map(propsAt(this.propEvents, t).map((s) => [s.item, s.place]));
    const root = this.rigs.bodyRig()?.root;
    for (const [item, holder] of this.laneProps) {
      const place = shots.get(item);
      if (!place) { holder.visible = false; continue; }
      const target = place === 'gun'
        ? (this.laneGun ?? this.scene)
        : ((root?.getObjectByName(CharacterEngine.LANE_BONE[place]) ?? root?.getObjectByName('Bip01_Prop1')) ?? this.scene);
      if (holder.parent !== target || holder.userData.place !== place) {
        target.add(holder);
        const sockets = (holder.userData.handSocket ?? {}) as Partial<Record<string, Socket | null>>;
        const gun = (holder.userData.gunSocket ?? null) as { parent: Socket | null; self: Socket | null } | null;
        holder.matrix.copy(place === 'gun'
          ? partMatrix(gun?.parent ?? null, gun?.self ?? null)
          : partMatrix(null, sockets[place] ?? null));
        holder.userData.place = place;
      }
      holder.visible = true;
    }
  }

  private liveHolds = 0;
  holdLiveLoop(on: boolean) { this.liveHolds = Math.max(0, this.liveHolds + (on ? 1 : -1)); if (!on && this.liveHolds === 0) { this.poseAllActors(); this.solveScene(); } }
  renderFrame() { this.solveScene(); this.applyLaneProps(); this.drawFrame(); }

  snapshotFront(w: number, h: number, bgColor: string): string {
    const cb = this.onCamMode; this.onCamMode = undefined;
    const prev = {
      camera: this.camera, preset: this.preset, camMode: this.camMode, facing: this.actors.map((a) => [a.id, a.facing] as const),
      orbit: { radius: this.orbit.state.radius, theta: this.orbit.state.theta, phi: this.orbit.state.phi, target: this.orbit.state.target.clone(), roll: this.orbit.state.roll },
      lens: this.lensMm,
    };
    const restore = this.beginExport(w, h);
    this.blurOff++;
    const others = this.actors.filter((a) => a !== this.active && a.root.visible);
    for (const a of others) a.root.visible = false;
    try {
      this.applyCameraPreset('front');
      for (const a of this.actors) { a.facing = 0; this.applyActorYaw(a); }
      this.drawFrame();
      const cap = document.createElement('canvas'); cap.width = w; cap.height = h;
      const ctx = cap.getContext('2d')!;
      ctx.fillStyle = bgColor; ctx.fillRect(0, 0, w, h);
      ctx.drawImage(this.webglCanvas, 0, 0, w, h);
      return cap.toDataURL('image/jpeg', 0.72);
    } finally {
      this.blurOff--;
      for (const a of others) a.root.visible = true;
      this.camera = prev.camera; this.preset = prev.preset; this.camMode = prev.camMode; this.lensMm = prev.lens;
      this.orbit.state.radius = prev.orbit.radius; this.orbit.state.theta = prev.orbit.theta; this.orbit.state.phi = prev.orbit.phi; this.orbit.state.roll = prev.orbit.roll;
      this.orbit.setTarget(prev.orbit.target);
      for (const [id, f] of prev.facing) { const a = this.actorById(id); if (a) { a.facing = f; this.applyActorYaw(a); } }
      restore();
      this.onCamMode = cb;
    }
  }

  setFacing(deg: number) { const r = -deg * Math.PI / 180; for (const a of this.actors) { a.facing = r; this.applyActorYaw(a); } this.emitActors(); }
  private gridWanted = true;
  setGridVisible(on: boolean) { this.gridWanted = on; if (!this.floorMesh) this.grid.visible = on; }

  private floorMesh: THREE.Mesh | null = null;
  setFloor(tex: THREE.Texture | null, tilesAcross = 1) {
    if (this.floorMesh) {
      this.scene.remove(this.floorMesh);
      this.floorMesh.geometry.dispose();
      (this.floorMesh.material as THREE.Material).dispose();
      this.floorMesh = null; this.floorMat = null;
    }
    if (!tex) { this.grid.visible = this.gridWanted; return; }
    const SIZE = 40, TILE = 0.45;
    const rep = SIZE / (TILE * tilesAcross);
    tex.repeat.set(rep, rep);
    const mat = new THREE.MeshBasicMaterial({ map: tex, depthWrite: false });
    mat.color.setScalar(this.light.ambient);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(SIZE, SIZE), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0;
    mesh.renderOrder = -1;
    this.scene.add(mesh);
    this.floorMesh = mesh; this.floorMat = mat;
    this.grid.visible = false;
  }

  private static readonly TILE = 0.45;
  private static readonly OBJ_PX = (0.45 * Math.SQRT2) / 128;
  private static readonly OBJ_ANCHOR = 32 / 256;
  private tileGroup = new THREE.Group();
  private propGroup = new THREE.Group();
  private props: PlacedProp[] = [];
  private propSeq = 0;
  private pendingPropLinks: { rec: PlacedProp; targetId: string }[] = [];
  private propMult = 0.6;
  private static readonly VEHICLE_UNIT = 1 / 1.5;
  private vehicleMatOwner = new WeakMap<THREE.Material, THREE.Object3D>();
  private placeSeq = 0;
  private paintBefore: { obj: THREE.Object3D; look: { paint: number[]; skin: number; map: THREE.Texture } } | null = null;
  private pending: { obj: THREE.Object3D; uvMeshes: { geo: THREE.BufferGeometry; orig: Float32Array }[]; baseScale: number; dup?: { sticky: boolean; align: boolean; uvXf: PropXf; attachSel?: Map<string, AttachOption> } } | null = null;
  private pendingDown: { x: number; y: number } | null = null;
  private pendingSpin = 0;
  private pendingBaseQuat = new THREE.Quaternion();
  private pendingPick: SurfacePick | null = null;
  private propMode = false;
  private selectedProp: THREE.Object3D | null = null;
  private selection: SceneObject[] = [];
  private marquee: { x0: number; y0: number; add: boolean; hit: SceneObject | null; moved: boolean; bones?: boolean } | null = null;
  private dragGroup: { o: SceneObject; start: THREE.Vector3; before: ObjState }[] | null = null;
  private dragGround: THREE.Vector3 | null = null;
  private touchGesture: TouchGesture | null = null;
  private propPointers = new Map<number, { x: number; y: number }>();
  private camLock = false;
  private selectMode = false;
  private gizmo: TransformControls | null = null;
  private propDown: { x: number; y: number; sel: SceneObject | null } | null = null;
  private grabOffset = new THREE.Vector3();
  private propDragging: THREE.Object3D | null = null;
  private dragBeforeState: ObjState | null = null;
  private dragFrame = 0;
  private gizmoBeforeState: PropState | null = null;
  private showGizmo = false;
  private stickyDefault = true;
  private alignDefault = true;
  private lastPointer: { x: number; y: number } | null = null;
  private modal: ModalXform | null = null;
  private plantAnchors = new Map<string, { at: string; target: THREE.Vector3; footQuat: THREE.Quaternion }>();
  private boneModal: { mode: 'move' | 'rotate'; axis: 'view' | 'x' | 'y' | 'z'; bones: string[]; start: Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3 }>; centerScreen: { x: number; y: number }; startAngle: number; pins?: ReturnType<CharacterEngine['buildPins']> } | null = null;
  private static readonly MODAL_AXIS = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) } as const;
  private outline: { src: THREE.Mesh; out: THREE.Mesh }[] = [];
  private outlineMat: THREE.ShaderMaterial | null = null;
  onPropSelect?: (info: { name: string; count: number; texXf: PropXf; sticky: boolean; align: boolean; attached: string | null; attachments: { slot: string; partName: string }[]; vehicle: VehicleInfo | null } | null) => void;
  onActorWarn?: (msg: string) => void;
  onActors?: (list: ActorInfo[], activeId: string) => void;
  onSceneSelect?: (sel: { actors: string[]; props: number }) => void;
  onSceneFrame?: (frame: number, total: number) => void;
  onMarquee?: (rect: { x: number; y: number; w: number; h: number } | null) => void;
  onPlacementHint?: (target: 'character' | 'prop' | 'floor' | null) => void;
  onPlacing?: (name: string | null) => void;
  onModalChange?: (label: string | null) => void;
  private cells = new Map<string, Cell>();
  private billboards: THREE.Mesh[] = [];
  tileDepth?: (tileName: string) => Promise<THREE.Texture | null>;
  private tileGrid: THREE.GridHelper | null = null;
  private ghost: THREE.Mesh | null = null;
  private ghostParts: { mesh: THREE.Mesh; dx: number; dy: number }[] = [];
  private brush: TileBrush | null = null;
  private brushDown: { x: number; y: number } | null = null;
  private painting = false;
  private strokeCells = new Set<string>();
  private shiftAnchor: { gx: number; gy: number } | null = null;
  private lastHover: { clientX: number; clientY: number } | null = null;
  private hovering = false;
  private rectAnchor: { gx: number; gy: number } | null = null;
  private rectPreview: THREE.Mesh | null = null;
  private static readonly RECT_MAX = 64;
  private buildMode: 'place' | 'erase' = 'place';
  private rectMode = false;
  private activePointers = new Set<number>();
  private multiTouch = false;
  private touchTap: { x: number; y: number; cell: { gx: number; gy: number } | null } | null = null;
  private static readonly TOUCH_AIM = 44;
  private static readonly TOUCH_PICK_R = 22;
  private eraseLayer = 0;
  private eraseHover: { gx: number; gy: number } | null = null;
  private eraseTarget: THREE.Mesh | null = null;
  private eraseTargetColor = new THREE.Color();
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  private txBefore: Map<string, Cell | null> | null = null;
  private static readonly HISTORY_CAP = 100;
  onHistory?: (canUndo: boolean, canRedo: boolean) => void;
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  setBuildMode(mode: 'place' | 'erase') { this.buildMode = mode; if (mode !== 'erase') this.clearEraseHighlight(); this.eraseLayer = 0; if (this.hovering && this.lastHover && this.brush) this.moveGhost(this.lastHover); }
  setRectMode(on: boolean) { this.rectMode = on; if (!on && !this.painting) { this.rectAnchor = null; this.clearRectPreview(); } }
  cycleEraseLayer(dir: number) {
    const cell = this.eraseHover && this.cells.get(`${this.eraseHover.gx},${this.eraseHover.gy}`);
    const n = cell ? this.eraseOrder(cell).length : 0;
    if (n > 0) this.eraseLayer = ((this.eraseLayer + dir) % n + n) % n;
    if (this.eraseHover) this.updateEraseHighlight(this.eraseHover.gx, this.eraseHover.gy);
  }
  setEraseLayer(index: number) { this.eraseLayer = Math.max(0, index); if (this.eraseHover) this.updateEraseHighlight(this.eraseHover.gx, this.eraseHover.gy); }
  eraseLayerInfo(): { index: number; count: number } {
    const cell = this.eraseHover && this.cells.get(`${this.eraseHover.gx},${this.eraseHover.gy}`);
    return { index: this.eraseLayer, count: cell ? this.eraseOrder(cell).length : 0 };
  }
  canUndo() { return this.undoStack.length > 0; }
  canRedo() { return this.redoStack.length > 0; }
  undo() { const a = this.undoStack.pop(); if (!a) return; this.clearEraseHighlight(); if (a.kind === 'cells') { for (const [k, s] of a.before) this.applyCellSnapshot(k, s); } else a.undo(); this.redoStack.push(a); this.onHistory?.(this.canUndo(), this.canRedo()); }
  redo() { const a = this.redoStack.pop(); if (!a) return; this.clearEraseHighlight(); if (a.kind === 'cells') { for (const [k, s] of a.after) this.applyCellSnapshot(k, s); } else a.redo(); this.undoStack.push(a); this.onHistory?.(this.canUndo(), this.canRedo()); }

  private cloneCell(c: Cell | undefined): Cell | null { return c ? { floor: c.floor, rug: c.rug, walls: [...c.walls], furniture: [...c.furniture] } : null; }
  private cellMeshes(c: Cell): THREE.Mesh[] { return [c.floor, c.rug, ...c.walls, ...c.furniture].filter(Boolean) as THREE.Mesh[]; }
  private attachMesh(m: THREE.Mesh) { this.tileGroup.add(m); if (m.userData.billboard && this.billboards.indexOf(m) < 0) this.billboards.push(m); }
  private beginAction() { if (!this.txBefore) this.txBefore = new Map(); }
  private snapshotCell(key: string) { if (this.txBefore && !this.txBefore.has(key)) this.txBefore.set(key, this.cloneCell(this.cells.get(key))); }
  private commitAction() {
    const before = this.txBefore; this.txBefore = null; if (!before || !before.size) return;
    const after = new Map<string, Cell | null>();
    let changed = false;
    for (const key of before.keys()) { const snap = this.cloneCell(this.cells.get(key)); after.set(key, snap); if (!changed && !this.sameCell(before.get(key) ?? null, snap)) changed = true; }
    if (!changed) return;
    this.undoStack.push({ kind: 'cells', before, after });
    if (this.undoStack.length > CharacterEngine.HISTORY_CAP) this.undoStack.shift();
    this.redoStack = [];
    this.onHistory?.(this.canUndo(), this.canRedo());
  }
  private sameCell(a: Cell | null, b: Cell | null): boolean {
    if (!a || !b) return a === b;
    return a.floor === b.floor && a.rug === b.rug && a.walls.length === b.walls.length && a.furniture.length === b.furniture.length
      && a.walls.every((m, i) => m === b.walls[i]) && a.furniture.every((m, i) => m === b.furniture[i]);
  }
  private applyCellSnapshot(key: string, snap: Cell | null) {
    const cur = this.cells.get(key); if (cur) for (const m of this.cellMeshes(cur)) this.dropMesh(m);
    if (snap) { const cell: Cell = { floor: snap.floor, rug: snap.rug, walls: [...snap.walls], furniture: [...snap.furniture] }; this.cells.set(key, cell); for (const m of this.cellMeshes(cell)) this.attachMesh(m); }
    else this.cells.delete(key);
  }

  private act(gx: number, gy: number, cycle = false) { if (this.buildMode === 'erase') this.eraseAt(gx, gy, cycle ? this.eraseLayer : 0); else this.placeBrush(gx, gy); }
  private axisLock(c: { gx: number; gy: number }, shift: boolean): { gx: number; gy: number } {
    if (!shift || !this.painting) { this.shiftAnchor = null; return c; }
    if (!this.shiftAnchor) this.shiftAnchor = c;
    const a = this.shiftAnchor;
    return Math.abs(c.gx - a.gx) >= Math.abs(c.gy - a.gy) ? { gx: c.gx, gy: a.gy } : { gx: a.gx, gy: c.gy };
  }
  private initTileInput(canvas: HTMLCanvasElement) {
    this.scene.add(this.tileGroup);
    const lift = (e: PointerEvent) => e.pointerType === 'touch' ? CharacterEngine.TOUCH_AIM : 0;
    const actAt = (e: PointerEvent, cycle = false) => {
      let c = this.cellFromClient(e, lift(e)); if (!c) return;
      c = this.axisLock(c, e.shiftKey);
      const key = `${c.gx},${c.gy}`;
      if (this.strokeCells.has(key)) return;
      this.strokeCells.add(key);
      this.act(c.gx, c.gy, cycle);
    };
    const startRect = (c: { gx: number; gy: number }) => { this.rectAnchor = c; if (this.ghost) this.ghost.visible = false; this.updateRectPreview(c.gx, c.gy, c.gx, c.gy); };
    const startPaint = () => { this.beginAction(); this.painting = true; this.strokeCells.clear(); };

    canvas.addEventListener('pointerdown', (e) => {
      if (this.modal || this.boneModal) return;
      if (this.pending) { this.pendingDown = { x: e.clientX, y: e.clientY }; return; }
      if (this.editMode) {
        const h = e.button === 0 ? this.handleFromHit(e) : null;
        this.editDownEmpty = null; this.editToggleOff = null;
        if (h) {
          if (e.shiftKey) {
            if (!this.selectedBones.includes(h.bone)) this.selectBones([...this.selectedBones, h.bone]);
            else this.editToggleOff = h.bone;
          } else if (!this.selectedBones.includes(h.bone)) this.selectBone(h.bone);
          this.startDrag(h, e); this.renderer.domElement.style.cursor = 'grabbing';
        } else {
          const pick = e.button === 0 ? this.pickSceneObject(e, e.pointerType === 'touch') : null;
          if (pick?.kind === 'actor' && pick.actor !== this.active) { this.applySelection([pick]); return; }
          if (e.shiftKey) { this.orbit.enabled = false; this.marquee = { x0: e.clientX, y0: e.clientY, add: true, hit: null, moved: false, bones: true }; }
          else if (e.button === 0) { this.editDownEmpty = { x: e.clientX, y: e.clientY }; }
        }
        return;
      }
      if (this.propMode && !this.brush) {
        if (this.gizmo?.axis) return;
        const hit = this.pickSceneObject(e, e.pointerType === 'touch');
        if (e.shiftKey || this.selectMode) { this.orbit.enabled = false; this.marquee = { x0: e.clientX, y0: e.clientY, add: true, hit, moved: false }; return; }
        if (e.pointerType === 'touch') {
          this.propPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (this.propPointers.size >= 2) {
            if (this.selection.length && !this.camLock) { const [a, b] = [...this.propPointers.values()]; this.startTouchGesture(a, b); }
            else { this.propDown = null; this.orbit.enabled = true; }
            return;
          }
        }
        this.propDown = { x: e.clientX, y: e.clientY, sel: hit };
        if (hit?.kind === 'actor') this.setActiveActor(hit.actor);
        this.dragFrame = Math.round(this.t * this.fps);
        if (hit && !(hit.kind === 'actor' && hit.actor.locked)) {
          this.orbit.enabled = false;
          if (this.selection.length > 1 && this.inSel(hit)) {
            this.dragGround = this.worldFromClient(e);
            this.dragGroup = this.selection.map((o) => ({ o, start: this.objPos(o).clone(), before: this.captureObjState(o) }));
          } else {
            this.dragBeforeState = this.captureObjState(hit);
            const g = this.worldFromClient(e); this.grabOffset.copy(g ? this.objPos(hit).clone().sub(g) : new THREE.Vector3()); this.grabOffset.y = 0;
          }
        } else if (hit) this.propDown.sel = null;
        return;
      }
      if (!this.brush) return;
      this.activePointers.add(e.pointerId);
      if (this.activePointers.size >= 2) {
        this.painting = false; this.strokeCells.clear(); this.commitAction();
        this.multiTouch = true; this.rectAnchor = null; this.clearRectPreview(); this.touchTap = null;
        if (this.ghost) this.ghost.visible = false; return;
      }
      this.brushDown = { x: e.clientX, y: e.clientY };
      if (e.pointerType === 'touch') {
        this.touchTap = { x: e.clientX, y: e.clientY, cell: this.cellFromClient(e, lift(e)) };
        this.moveGhost(e, lift(e));
        return;
      }
      if (e.button !== 0) return;
      try { canvas.setPointerCapture(e.pointerId); } catch {  }
      if (this.rectMode || e.shiftKey) { const c = this.cellFromClient(e); if (c) startRect(c); }
      else { startPaint(); actAt(e, true); }
    });

    canvas.addEventListener('pointermove', (e) => {
      this.lastPointer = { x: e.clientX, y: e.clientY };
      if (this.modal) { this.updateModal(e.clientX, e.clientY); return; }
      if (this.boneModal) { this.dragMove = { x: e.clientX, y: e.clientY }; return; }
      if (this.marquee && (e.buttons & 1)) {
        if (!this.marquee.moved && Math.hypot(e.clientX - this.marquee.x0, e.clientY - this.marquee.y0) >= 4) this.marquee.moved = true;
        const r = this.renderer.domElement.getBoundingClientRect();
        this.onMarquee?.({ x: Math.min(this.marquee.x0, e.clientX) - r.left, y: Math.min(this.marquee.y0, e.clientY) - r.top, w: Math.abs(e.clientX - this.marquee.x0), h: Math.abs(e.clientY - this.marquee.y0) });
        return;
      }
      if (this.pending) { if (e.pointerType === 'touch' || !(e.buttons & 3)) this.movePending(this.aimClient(e)); return; }
      if (this.editMode) {
        if (this.drag && (e.buttons & 1)) { if (!this.drag.moved) { if (Math.hypot(e.clientX - (this.drag.downX ?? e.clientX), e.clientY - (this.drag.downY ?? e.clientY)) < 3) return; this.drag.moved = true; } this.dragMove = { x: e.clientX, y: e.clientY }; return; }
        if (!(e.buttons & 1)) this.setHoverFromPointer(e);
        return;
      }
      if (this.propMode && !this.brush) {
        if (e.pointerType === 'touch' && this.propPointers.has(e.pointerId)) this.propPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.touchGesture) { const [a, b] = [...this.propPointers.values()]; if (a && b) this.updateTouchGesture(a, b); return; }
        if (this.dragGroup && (e.buttons & 1)) {
          const g = this.worldFromClient(this.aimClient(e));
          if (g && this.dragGround) {
            const dx = g.x - this.dragGround.x, dz = g.z - this.dragGround.z;
            for (const it of this.dragGroup) {
              const np = new THREE.Vector3(it.start.x + dx, it.start.y, it.start.z + dz);
              if (it.o.kind === 'actor') { this.setObjPos(it.o, np, true); if (it.o.actor.stickToFloor) { it.o.actor.root.position.y = this.floorYUnder(it.o.actor); it.o.actor.root.updateMatrixWorld(true); } }
              else { it.o.prop.obj.position.copy(np); this.groundProp(it.o.prop.obj); this.propDragging = it.o.prop.obj; }
            }
          }
          return;
        }
        if (this.propDown?.sel?.kind === 'actor' && (e.buttons & 1)) {
          const a = this.propDown.sel.actor, g = this.worldFromClient(this.aimClient(e));
          if (g) { a.pos.set(g.x + this.grabOffset.x, a.pos.y, g.z + this.grabOffset.z); this.writeDragPos(a); this.applyActorTransform(a); if (a.stickToFloor) { a.root.position.y = this.floorYUnder(a); a.root.updateMatrixWorld(true); } }
          this.onPlacementHint?.('floor');
          return;
        }
        if (this.propDown?.sel?.kind === 'prop' && (e.buttons & 1)) {
          const rec = this.propDown.sel.prop, o = rec.obj; this.propDragging = o;
          if (rec.sticky) {
            const pick = this.pickSurface(this.aimClient(e), o);
            if (pick) {
              o.position.copy(pick.point);
              const onSurface = pick.onBody || pick.propRoot;
              if (rec.align) { if (onSurface && pick.normal) o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pick.normal); else if (this.dragBeforeState?.kind === 'prop') o.quaternion.copy(this.dragBeforeState.xform.quat); }
              if (!onSurface) this.groundProp(o); else o.updateMatrixWorld(true);
              this.onPlacementHint?.(this.pickHint(pick));
            }
          }
          else { const g = this.worldFromClient(this.aimClient(e)); if (g) { o.position.set(g.x + this.grabOffset.x, o.position.y, g.z + this.grabOffset.z); this.groundProp(o); } }
        }
        return;
      }
      if (!this.brush || this.multiTouch) return;
      if (this.rectAnchor) { const c = this.cellFromClient(e, lift(e)); if (c) this.updateRectPreview(this.rectAnchor.gx, this.rectAnchor.gy, c.gx, c.gy); return; }
      if (e.pointerType === 'touch' && this.touchTap && !this.painting && this.activePointers.size === 1
          && Math.hypot(e.clientX - this.touchTap.x, e.clientY - this.touchTap.y) >= 8) {
        try { canvas.setPointerCapture(e.pointerId); } catch {  }
        const c = this.touchTap.cell; this.touchTap = null;
        if (this.rectMode) { if (c) startRect(c); return; }
        startPaint();
        if (c) { this.strokeCells.add(`${c.gx},${c.gy}`); this.act(c.gx, c.gy, false); }
      }
      if (e.pointerType !== 'touch') { this.lastHover = { clientX: e.clientX, clientY: e.clientY }; this.hovering = true; }
      this.moveGhost(e, lift(e), e.shiftKey);
      if (this.painting && (e.pointerType === 'touch' ? this.activePointers.size === 1 : (e.buttons & 1))) actAt(e);
    });
    canvas.addEventListener('pointerleave', () => { this.hovering = false; if (this.ghost) this.ghost.visible = false; this.clearEraseHighlight(); this.eraseHover = null; });
    canvas.addEventListener('pointercancel', (e) => { if (this.propPointers.delete(e.pointerId) && this.touchGesture && this.propPointers.size < 2) this.endTouchGesture(); });

    canvas.addEventListener('pointerup', (e) => {
      if (this.modal) { if (e.button === 2) this.modalCancel(); else this.modalConfirm(); return; }
      if (this.boneModal) { if (this.dragMove) { this.updateBoneModal(this.dragMove.x, this.dragMove.y); this.dragMove = null; } if (e.button === 2) this.cancelBoneModal(); else this.confirmBoneModal(); return; }
      if (this.editMode) {
        this.orbit.enabled = true;
        if (this.marquee?.bones) {
          const mq = this.marquee; this.marquee = null; this.onMarquee?.(null); this.editDownEmpty = null;
          if (mq.moved) { const inRect = this.handlesInRect(mq.x0, mq.y0, e.clientX, e.clientY); if (inRect.length) this.selectBones([...new Set([...this.selectedBones, ...inRect])]); }
          return;
        }
        if (this.drag?.moved && this.dragMove) this.updateDrag({ clientX: this.dragMove.x, clientY: this.dragMove.y });
        this.dragMove = null;
        if (this.drag) { if (this.drag.moved) this.commitDrag(); else { this.dragBefore = null; if (this.editToggleOff) this.selectBones(this.selectedBones.filter((n) => n !== this.editToggleOff)); } this.drag = null; this.onTwist?.(null); }
        else if (this.editDownEmpty && Math.hypot(e.clientX - this.editDownEmpty.x, e.clientY - this.editDownEmpty.y) < 5 && this.selectedBones.length) { this.selectedBones = []; this.onBoneSelect?.([]); this.updateBoneHighlight(); }
        this.editDownEmpty = null; this.editToggleOff = null;
        this.renderer.domElement.style.cursor = this.hoverBone ? 'grab' : '';
        return;
      }
      if (this.pending) {
        const d = this.pendingDown; this.pendingDown = null;
        if (e.button === 2) { this.cancelPropPlacement(); return; }
        if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) { if (e.pointerType === 'touch') this.movePending(this.aimClient(e)); this.commitPending(); }
        return;
      }
      if (this.marquee) {
        const mq = this.marquee; this.marquee = null; this.orbit.enabled = true; this.onMarquee?.(null);
        if (mq.moved) this.selectObjs(this.objectsInRect(mq.x0, mq.y0, e.clientX, e.clientY), true);
        else if (mq.hit) this.toggleSelect(mq.hit);
        return;
      }
      if (this.propMode && !this.brush) {
        if (e.pointerType === 'touch') { this.propPointers.delete(e.pointerId); if (this.touchGesture) { if (this.propPointers.size < 2) this.endTouchGesture(); return; } }
        const d = this.propDown; this.propDown = null; this.orbit.enabled = true; this.propDragging = null; this.onPlacementHint?.(null);
        const grp = this.dragGroup; this.dragGroup = null; this.dragGround = null;
        const moved = d ? Math.hypot(e.clientX - d.x, e.clientY - d.y) >= 5 : false;
        if (grp) {
          if (moved) {
            for (const it of grp) if (it.o.kind === 'prop') this.rebakeAttach(it.o.prop);
            this.pushMultiState(grp.map((it) => ({ o: it.o, before: it.before, after: this.captureObjState(it.o) })));
            this.refreshSelPrimary();
          } else if (d?.sel) this.applySelection([d.sel]);
          this.dragBeforeState = null;
          return;
        }
        if (d) {
          if (d.sel && moved) {
            if (d.sel.kind === 'prop') { const rec = d.sel.prop; this.resolveStick(rec, this.aimClient(e)); this.writePropDragKey(rec); if (this.dragBeforeState) this.pushObjStateHistory(d.sel, this.dragBeforeState, this.captureObjState(d.sel)); this.refreshSel(rec); }
            else if (this.dragBeforeState) { this.pushObjStateHistory(d.sel, this.dragBeforeState, this.captureObjState(d.sel)); this.emitActors(); }
          }
          if (!moved || d.sel) this.applySelection(d.sel ? [d.sel] : []);
        }
        this.dragBeforeState = null;
        return;
      }
      const wasMulti = this.multiTouch;
      this.activePointers.delete(e.pointerId);
      if (this.activePointers.size === 0) this.multiTouch = false;
      try { canvas.releasePointerCapture(e.pointerId); } catch {  }
      const down = this.brushDown; this.brushDown = null;
      const wasPainting = this.painting; this.painting = false; this.strokeCells.clear();
      const rectAnchor = this.rectAnchor; this.rectAnchor = null; this.clearRectPreview();
      const tap = this.touchTap; this.touchTap = null;
      if (!this.brush || wasMulti) { if (this.ghost) this.ghost.visible = false; return; }
      if (rectAnchor) { const c = this.cellFromClient(e, lift(e)); if (c) { this.beginAction(); this.fillRect(rectAnchor.gx, rectAnchor.gy, c.gx, c.gy); } }
      else if (e.pointerType === 'touch') { if (!wasPainting && tap?.cell) { this.beginAction(); this.act(tap.cell.gx, tap.cell.gy, true); } }
      else if (down && e.button === 2 && !wasPainting && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) {
        const c = this.cellFromClient(e); if (c) { this.beginAction(); this.eraseAt(c.gx, c.gy, this.eraseLayer); }
      }
      this.commitAction();
      if (e.pointerType === 'touch' && this.ghost) this.ghost.visible = false;
    });
    canvas.addEventListener('contextmenu', (e) => { if (this.brush || this.pending || this.modal || this.editMode) e.preventDefault(); });
    canvas.addEventListener('wheel', (e) => {
      if (this.pending && this.lastPointer) {
        e.preventDefault();
        this.pendingSpin += (e.deltaY < 0 ? 1 : -1) * (e.ctrlKey ? 3 : 15) * Math.PI / 180;
        this.movePending({ clientX: this.lastPointer.x, clientY: this.lastPointer.y });
        return;
      }
      if (!this.editMode || !this.drag || !this.lastPointer) return;
      e.preventDefault();
      const step = (e.ctrlKey ? 3 : 12) * Math.PI / 180;
      this.drag.moved = true; this.drag.twisted = true;
      this.applyTwist(this.bodyBones.get(this.drag.twist ?? this.drag.grab), (e.deltaY < 0 ? 1 : -1) * step * (this.drag.twistDir ?? 1));
      this.updateDrag({ clientX: this.lastPointer.x, clientY: this.lastPointer.y });
    }, { passive: false });
  }

  private rectBounds(x0: number, y0: number, x1: number, y1: number) {
    const M = CharacterEngine.RECT_MAX - 1;
    const minX = Math.min(x0, x1), minY = Math.min(y0, y1);
    return { minX, minY, maxX: Math.min(Math.max(x0, x1), minX + M), maxY: Math.min(Math.max(y0, y1), minY + M) };
  }
  private updateRectPreview(x0: number, y0: number, x1: number, y1: number) {
    const T = CharacterEngine.TILE, { minX, minY, maxX, maxY } = this.rectBounds(x0, y0, x1, y1);
    if (!this.rectPreview) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x5b8cff, transparent: true, opacity: 0.28, depthWrite: false });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
      m.rotation.x = -Math.PI / 2; m.renderOrder = 4;
      this.rectPreview = m; this.tileGroup.add(m);
    }
    const p = this.rectPreview;
    p.scale.set((maxX - minX + 1) * T, (maxY - minY + 1) * T, 1);
    p.position.set(((minX + maxX) / 2) * T, 0.011, ((minY + maxY) / 2) * T);
    p.visible = true;
  }
  private clearRectPreview() { if (this.rectPreview) this.rectPreview.visible = false; }
  private fillRect(x0: number, y0: number, x1: number, y1: number) {
    const { minX, minY, maxX, maxY } = this.rectBounds(x0, y0, x1, y1);
    for (let gx = minX; gx <= maxX; gx++) for (let gy = minY; gy <= maxY; gy++) this.act(gx, gy);
  }

  setBuildBrush(brush: TileBrush | null) {
    this.brush = brush;
    this.orbit.lockRotate = !!brush;
    this.rectAnchor = null; this.clearRectPreview();
    this.painting = false; this.touchTap = null; this.strokeCells.clear(); this.activePointers.clear(); this.multiTouch = false;
    this.shiftAnchor = null; this.clearEraseHighlight(); this.eraseHover = null;
    if (this.ghost) { this.dropMesh(this.ghost); this.ghost = null; }
    for (const g of this.ghostParts) this.dropMesh(g.mesh); this.ghostParts = [];
    if (!this.tileGrid) {
      const g = new THREE.GridHelper(CharacterEngine.TILE * 24, 24, 0x4a6a9a, 0x30425e);
      (g.material as THREE.Material).transparent = true; (g.material as THREE.Material).opacity = 0.5;
      g.position.set(CharacterEngine.TILE / 2, 0.0015, CharacterEngine.TILE / 2); this.scene.add(g); this.tileGrid = g;
    }
    this.tileGrid.visible = !!brush;
    this.grid.visible = brush ? false : !this.floorMesh;
    if (brush && this.hovering && this.lastHover) this.moveGhost(this.lastHover);
  }
  clearTiles() {
    if (!this.cells.size) return;
    this.beginAction();
    for (const [key, c] of this.cells) { this.snapshotCell(key); for (const m of this.cellMeshes(c)) this.tileGroup.remove(m); }
    this.cells.clear();
    this.billboards = this.billboards.filter((m) => m === this.ghost || this.ghostParts.some((g) => g.mesh === m));
    this.clearEraseHighlight();
    this.commitAction();
  }
  tilesState(): TileSave[] {
    const out: TileSave[] = [];
    for (const [key, cell] of this.cells) {
      const [gx, gy] = key.split(',').map(Number);
      const nm = (m: THREE.Mesh) => m.userData.tileName as string | undefined;
      if (cell.floor && nm(cell.floor)) out.push({ gx, gy, name: nm(cell.floor)!, slot: 'floor' });
      if (cell.rug && nm(cell.rug)) out.push({ gx, gy, name: nm(cell.rug)!, slot: 'rug' });
      for (const w of cell.walls) if (nm(w)) out.push({ gx, gy, name: nm(w)!, slot: 'wall' });
      for (const f of cell.furniture) if (nm(f)) out.push({ gx, gy, name: nm(f)!, slot: 'furniture' });
    }
    return out;
  }
  addSavedTile(gx: number, gy: number, brush: TileBrush) {
    if (!this.tileGroup.parent) this.scene.add(this.tileGroup);
    const prev = this.brush; this.brush = brush; this.placeBrush(gx, gy); this.brush = prev;
  }
  resetHistory() { this.undoStack = []; this.redoStack = []; this.txBefore = null; this.onHistory?.(false, false); }

  private applyUvXf(uvMeshes: { geo: THREE.BufferGeometry; orig: Float32Array }[], xf: PropXf) {
    const { flipU, flipV, rot } = xf;
    const a = (rot * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
    for (const { geo, orig } of uvMeshes) {
      const uv = geo.getAttribute('uv'); if (!uv) continue; const arr = uv.array as Float32Array;
      for (let i = 0; i < orig.length; i += 2) {
        let u = orig[i], v = orig[i + 1];
        if (flipU) u = 1 - u; if (flipV) v = 1 - v;
        if (rot) { const du = u - 0.5, dv = v - 0.5; u = 0.5 + du * cos - dv * sin; v = 0.5 + du * sin + dv * cos; }
        arr[i] = u; arr[i + 1] = v;
      }
      uv.needsUpdate = true;
    }
  }
  private async buildProp(glb: Uint8Array, texture: Uint8Array | null, baseScale: number, subMesh?: string | null, wornBone?: string | null): Promise<{ obj: THREE.Object3D; uvMeshes: { geo: THREE.BufferGeometry; orig: Float32Array }[] }> {
    const mesh = (await glbToGltf(glb)).scene;
    isolateSubMesh(mesh, subMesh);
    const obj = wornBone ? this.wornPropRoot(mesh, wornBone) : mesh;
    const tex = texture ? await bytesToTexture(texture, false) : this.white();
    const mat = makeMaterial(tex, this.lightingObj(), true);
    const uvMeshes: { geo: THREE.BufferGeometry; orig: Float32Array }[] = [];
    obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      if (!m.geometry.getAttribute('normal')) m.geometry.computeVertexNormals();
      m.material = mat; m.frustumCulled = false;
      const uv = m.geometry.getAttribute('uv'); if (uv) uvMeshes.push({ geo: m.geometry, orig: (uv.array as Float32Array).slice() });
    });
    obj.scale.setScalar(baseScale * this.propMult);
    return { obj, uvMeshes };
  }
  private wornPropRoot(mesh: THREE.Object3D, boneName: string): THREE.Object3D {
    const root = new THREE.Group();
    root.add(mesh);
    const human = this.actors.find((a) => !a.animal && a.bodyMeshes.length);
    const sm = human?.bodyMeshes[0];
    const i = sm ? sm.skeleton.bones.findIndex((b) => b.name === boneName) : -1;
    if (sm && human && i >= 0) {
      human.root.updateWorldMatrix(true, true);
      const bind = new THREE.Matrix4().copy(human.root.matrixWorld).invert().multiply(sm.matrixWorld).multiply(sm.bindMatrixInverse).multiply(new THREE.Matrix4().copy(sm.skeleton.boneInverses[i]).invert());
      const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
      bind.decompose(p, q, s);
      const rootScale = human.root.getWorldScale(new THREE.Vector3()).x;
      mesh.quaternion.copy(q);
      mesh.scale.setScalar((s.x * rootScale) / this.propMult);
    }
    mesh.updateMatrixWorld(true);
    const c = new THREE.Box3().setFromObject(mesh).getCenter(new THREE.Vector3());
    mesh.position.sub(c);
    return root;
  }
  private async buildVehicle(v: VehicleAsset, paint: number[]): Promise<{ obj: THREE.Object3D; uvMeshes: { geo: THREE.BufferGeometry; orig: Float32Array }[]; baseScale: number }> {
    const obj = await assembleVehicle(v, paint, this.lightingObj());
    const uvMeshes: { geo: THREE.BufferGeometry; orig: Float32Array }[] = [];
    obj.traverse((o) => { const m = o as THREE.Mesh; const uv = m.isMesh ? m.geometry.getAttribute('uv') : null; if (uv) uvMeshes.push({ geo: m.geometry, orig: (uv.array as Float32Array).slice() }); });
    const baseScale = CharacterEngine.VEHICLE_UNIT / this.propMult;
    obj.scale.setScalar(baseScale * this.propMult);
    obj.userData.vehicle = { key: v.key, skin: v.skin, paint: [...paint] } satisfies VehicleInfo;
    obj.userData.propName = v.key;
    this.vehicleMatOwner.set(this.vehicleBodyMats(obj)[0], obj);
    return { obj, uvMeshes, baseScale };
  }
  private vehicleBodyMats(obj: THREE.Object3D): THREE.ShaderMaterial[] {
    const out = new Set<THREE.ShaderMaterial>();
    obj.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.ShaderMaterial | undefined; if (m?.userData?.vehiclePaint) out.add(m); });
    return [...out];
  }
  private ownVehicleMat(obj: THREE.Object3D): THREE.ShaderMaterial | null {
    const cur = this.vehicleBodyMats(obj)[0]; if (!cur) return null;
    if (this.vehicleMatOwner.get(cur) === obj) return cur;
    const mat = cur.clone(); mat.uniforms.map.value = cur.uniforms.map.value; mat.userData.vehiclePaint = true;
    obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.material === cur) m.material = mat; });
    this.vehicleMatOwner.set(mat, obj);
    return mat;
  }
  private applyVehicleLook(obj: THREE.Object3D, look: { paint: number[]; skin: number; map: THREE.Texture }) {
    const mat = this.ownVehicleMat(obj); if (!mat) return;
    mat.uniforms.paint.value.set(look.paint[0], look.paint[1], look.paint[2], 1);
    mat.uniforms.map.value = look.map;
    const info = obj.userData.vehicle as VehicleInfo; info.paint = [...look.paint]; info.skin = look.skin;
    const p = this.props.find((r) => r.obj === obj); if (p) this.refreshSel(p);
  }
  private vehicleLook(obj: THREE.Object3D) {
    const info = obj.userData.vehicle as VehicleInfo, mat = this.vehicleBodyMats(obj)[0];
    return { paint: [...info.paint], skin: info.skin, map: mat.uniforms.map.value as THREE.Texture };
  }
  setSelectedVehiclePaint(paint: number[], commit: boolean) {
    const o = this.selectedProp; if (!o?.userData.vehicle) return;
    if (!this.paintBefore || this.paintBefore.obj !== o) this.paintBefore = { obj: o, look: this.vehicleLook(o) };
    this.applyVehicleLook(o, { ...this.vehicleLook(o), paint });
    if (!commit) return;
    const before = this.paintBefore.look, after = this.vehicleLook(o);
    this.paintBefore = null;
    if (before.paint.every((x, i) => x === after.paint[i])) return;
    this.pushProp(() => this.applyVehicleLook(o, before), () => this.applyVehicleLook(o, after));
  }
  async setSelectedVehicleSkin(skin: number, texture: Uint8Array | null) {
    const o = this.selectedProp; if (!o?.userData.vehicle) return;
    const map = texture ? await bytesToTexture(texture, false) : this.white();
    const before = this.vehicleLook(o), after = { ...before, skin, map };
    this.applyVehicleLook(o, after);
    this.pushProp(() => this.applyVehicleLook(o, before), () => this.applyVehicleLook(o, after));
  }
  async beginVehiclePlacement(v: VehicleAsset, paint: number[]): Promise<void> {
    if (!this.propGroup.parent) this.scene.add(this.propGroup);
    this.cancelPropPlacement();
    this.selectProp(null);
    const seq = ++this.placeSeq;
    const { obj, uvMeshes, baseScale } = await this.buildVehicle(v, paint);
    if (seq !== this.placeSeq) return;
    this.cancelPropPlacement();
    this.propGroup.add(obj); this.groundProp(obj);
    this.pending = { obj, uvMeshes, baseScale };
    this.pendingSpin = 0; this.pendingBaseQuat.copy(obj.quaternion); this.orbit.enabled = false;
    this.onPlacing?.(v.key);
    if (this.lastPointer) this.movePending({ clientX: this.lastPointer.x, clientY: this.lastPointer.y });
  }
  async addSavedVehicle(v: VehicleAsset, save: PropSave): Promise<void> {
    if (!this.propGroup.parent) this.scene.add(this.propGroup);
    const { obj, uvMeshes, baseScale } = await this.buildVehicle(v, save.vehicle?.paint ?? [0, 0.5, 0.5]);
    const k = CharacterEngine.VEHICLE_UNIT / (save.vehicle?.unit ?? 0.45);
    const rec = this.placeSavedProp(obj, uvMeshes, baseScale, { ...save, scl: save.scl.map((x) => x * k) });
    if (k !== 1 && !rec.attach) this.groundProp(obj);
  }
  private groundProp(obj: THREE.Object3D) { obj.position.y = 0; obj.updateMatrixWorld(true); const box = new THREE.Box3().setFromObject(obj); obj.position.y -= box.min.y; }
  private worldFromClient(e: { clientX: number; clientY: number }): THREE.Vector3 | null {
    this.setRayClient(e.clientX, e.clientY);
    const hit = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(this.groundPlane, hit) ? hit : null;
  }
  private pushProp(undo: () => void, redo: () => void) {
    this.undoStack.push({ kind: 'props', undo, redo });
    if (this.undoStack.length > CharacterEngine.HISTORY_CAP) this.undoStack.shift();
    this.redoStack = [];
    this.onHistory?.(this.canUndo(), this.canRedo());
  }
  private captureXform(o: THREE.Object3D): Xform { return { pos: o.position.clone(), quat: o.quaternion.clone(), scale: o.scale.clone() }; }
  private applyXform(o: THREE.Object3D, x: Xform) { o.position.copy(x.pos); o.quaternion.copy(x.quat); o.scale.copy(x.scale); o.updateMatrixWorld(true); }
  private sameXform(a: Xform, b: Xform) { return a.pos.equals(b.pos) && a.quat.equals(b.quat) && a.scale.equals(b.scale); }
  private cloneAttach(a: PropAttach | null): PropAttach | null { return a ? { kind: a.kind, boneName: a.boneName, actorId: a.actorId, targetObj: a.targetObj, offset: a.offset.clone(), charScale: a.charScale } : null; }
  private sameAttach(a: PropAttach | null, b: PropAttach | null) { if (!a && !b) return true; if (!a || !b) return false; return a.kind === b.kind && a.boneName === b.boneName && a.actorId === b.actorId && a.targetObj === b.targetObj && a.offset.equals(b.offset); }
  private capturePropState(p: PlacedProp): PropState { return { kind: 'prop', xform: this.captureXform(p.obj), attach: this.cloneAttach(p.attach) }; }
  private selProps(): PlacedProp[] { return this.selection.filter((o) => o.kind === 'prop').map((o) => (o as { prop: PlacedProp }).prop); }
  private selActors(): Actor[] { return this.selection.filter((o) => o.kind === 'actor').map((o) => (o as { actor: Actor }).actor); }
  private sameObj(a: SceneObject, b: SceneObject) { return a.kind === b.kind && (a.kind === 'actor' ? a.actor === (b as { actor: Actor }).actor : a.prop === (b as { prop: PlacedProp }).prop); }
  private inSel(o: SceneObject) { return this.selection.some((x) => this.sameObj(x, o)); }
  private objPos(o: SceneObject): THREE.Vector3 { return o.kind === 'actor' ? o.actor.pos : o.prop.obj.position; }
  private setObjPos(o: SceneObject, v: THREE.Vector3, key = false) {
    if (o.kind === 'actor') { o.actor.pos.copy(v); if (key) this.writeDragPos(o.actor); this.applyActorTransform(o.actor); }
    else { o.prop.obj.position.copy(v); if (key) this.writePropDragKey(o.prop); o.prop.obj.updateMatrixWorld(true); }
  }
  private applyActorTransform(a: Actor) { a.root.position.copy(a.pos); this.applyActorYaw(a); a.root.updateMatrixWorld(true); }
  private captureObjState(o: SceneObject): ObjState {
    if (o.kind === 'prop') return this.capturePropState(o.prop);
    const a = o.actor;
    return { kind: 'actor', pos: a.pos.clone(), facing: a.facing, charScale: a.charScale, stick: a.stickToFloor, autoFace: a.autoFace, follow: a.follow ? { ...a.follow, offset: a.follow.offset.clone() } : null };
  }
  private applyObjState(o: SceneObject, st: ObjState) {
    if (o.kind === 'prop' && st.kind === 'prop') { this.applyPropState(o.prop, st); return; }
    if (o.kind !== 'actor' || st.kind !== 'actor') return;
    const a = o.actor;
    a.pos.copy(st.pos); a.facing = st.facing; a.stickToFloor = st.stick; a.autoFace = st.autoFace;
    a.follow = st.follow ? { ...st.follow, offset: st.follow.offset.clone() } : null;
    this.followOrder = null;
    if (a.charScale !== st.charScale) this.withActor(a, () => this.setCharScale(st.charScale));
    this.applyActorTransform(a);
    this.emitActors();
  }
  private sameObjState(a: ObjState, b: ObjState): boolean {
    if (a.kind === 'prop' && b.kind === 'prop') return this.sameXform(a.xform, b.xform) && this.sameAttach(a.attach, b.attach);
    if (a.kind === 'actor' && b.kind === 'actor') return a.pos.equals(b.pos) && a.facing === b.facing && a.charScale === b.charScale && a.stick === b.stick && a.autoFace === b.autoFace && JSON.stringify(a.follow) === JSON.stringify(b.follow);
    return false;
  }
  private pushObjStateHistory(o: SceneObject, before: ObjState, after: ObjState) {
    if (this.sameObjState(before, after)) return;
    this.pushProp(() => this.applyObjState(o, before), () => this.applyObjState(o, after));
  }
  private applyPropState(p: PlacedProp, s: PropState) { void 0; p.attach = this.cloneAttach(s.attach); this.applyXform(p.obj, s.xform); if (this.selectedProp === p.obj) this.onPropSelect?.(this.propInfo(p)); }
  private pushPropStateHistory(p: PlacedProp, before: PropState, after: PropState) {
    if (this.sameXform(before.xform, after.xform) && this.sameAttach(before.attach, after.attach)) return;
    this.pushProp(() => this.applyPropState(p, before), () => this.applyPropState(p, after));
  }
  private pushPropAdd(rec: PlacedProp) {
    this.pushProp(
      () => { this.propGroup.remove(rec.obj); const i = this.props.indexOf(rec); if (i >= 0) this.props.splice(i, 1); if (this.selectedProp === rec.obj) this.selectProp(null); },
      () => { this.propGroup.add(rec.obj); if (this.props.indexOf(rec) < 0) this.props.push(rec); },
    );
  }
  private _followM = new THREE.Matrix4();
  private boneByName(name: string, actor?: Actor): THREE.Object3D | null {
    const act = actor ?? this.active;
    return act.bodyBones.get(name) ?? act.bodyMeshes[0]?.skeleton?.bones.find((b) => b.name === name)
      ?? act.bodyRoot()?.getObjectByName(name) ?? null;
  }
  actorById(id: string | undefined): Actor | null { return id ? (this.actors.find((a) => a.id === id) ?? null) : null; }
  private attachTarget(a: PropAttach): THREE.Object3D | null {
    if (a.kind !== 'bone') return a.targetObj ?? null;
    return this.boneByName(a.boneName || '', this.actorById(a.actorId) ?? this.actors[0]);
  }
  private updateStickyProps() {
    if (!this.props.length) return;
    for (const p of this.props) {
      const a = p.attach; if (!a || p.obj === this.propDragging || this.dragGroup?.some((d) => d.o.kind === 'prop' && d.o.prop === p) || this.modal?.items.some((it) => it.o.kind === 'prop' && it.o.prop === p) || this.touchGesture?.items.some((it) => it.o.kind === 'prop' && it.o.prop === p)) continue;
      const target = this.attachTarget(a);
      if (!target) continue;
      if (a.kind === 'prop' && !this.props.some((r) => r.obj === target)) continue;
      target.updateWorldMatrix(true, false);
      this._followM.multiplyMatrices(target.matrixWorld, a.offset);
      this._followM.decompose(p.obj.position, p.obj.quaternion, p.obj.scale);
      const owner = a.kind === 'bone' ? (this.actorById(a.actorId) ?? this.actors[0]) : null;
      if (owner && a.charScale !== owner.charScale) p.obj.scale.multiplyScalar(a.charScale / owner.charScale);
      p.obj.updateMatrixWorld(true);
    }
  }
  private isDescendantOf(o: THREE.Object3D | null, anc: THREE.Object3D): boolean { let c = o; while (c) { if (c === anc) return true; c = c.parent; } return false; }
  private boneFromFace(mesh: THREE.SkinnedMesh, face: { a: number; b: number; c: number }): THREE.Object3D | null {
    const geo = mesh?.geometry, skel = mesh?.skeleton;
    const si = geo?.getAttribute('skinIndex'), sw = geo?.getAttribute('skinWeight');
    if (!si || !sw || !skel) return null;
    const acc = new Map<number, number>();
    for (const v of [face.a, face.b, face.c]) for (let k = 0; k < 4; k++) {
      const idx = si.getComponent(v, k), w = sw.getComponent(v, k);
      if (w > 0) acc.set(idx, (acc.get(idx) ?? 0) + w);
    }
    let best = -1, bestW = 0;
    for (const [idx, w] of acc) if (w > bestW) { bestW = w; best = idx; }
    return best >= 0 ? (skel.bones[best] ?? null) : null;
  }
  private nearestBone(point: THREE.Vector3, actor?: Actor): THREE.Object3D | null {
    const act = actor ?? this.active;
    const skel = act.bodyMeshes[0]?.skeleton; if (!skel) return null;
    const skipDress = !act.dressVisibleNow();
    let best: THREE.Object3D | null = null, bd = Infinity; const wp = new THREE.Vector3();
    for (const b of skel.bones) {
      if (skipDress && CharacterEngine.DRESS_BONES.includes(b.name)) continue;
      b.getWorldPosition(wp); const d = wp.distanceToSquared(point); if (d < bd) { bd = d; best = b; }
    }
    return best;
  }
  private rebakeAttach(p: PlacedProp) {
    const a = p.attach; if (!a) return;
    const t = this.attachTarget(a); if (!t) return;
    a.offset.copy(this.offsetFrom(t, p.obj));
    a.charScale = (a.kind === 'bone' ? this.actorById(a.actorId) : null)?.charScale ?? this.charScale;
  }
  private offsetFrom(target: THREE.Object3D, obj: THREE.Object3D): THREE.Matrix4 {
    target.updateWorldMatrix(true, false); obj.updateMatrixWorld(true);
    return new THREE.Matrix4().copy(target.matrixWorld).invert().multiply(obj.matrixWorld);
  }
  private pickSurface(e: { clientX: number; clientY: number }, exclude: THREE.Object3D): SurfacePick | null {
    this.setRayClient(e.clientX, e.clientY);
    const bodies: { m: THREE.SkinnedMesh; a: Actor }[] = [];
    for (const a of this.actors) if (a.visible) for (const m of a.bodyMeshes) bodies.push({ m, a });
    const targets: THREE.Object3D[] = bodies.map((b) => b.m);
    for (const q of this.props) if (q.obj !== exclude) targets.push(q.obj);
    const hit = this.raycaster.intersectObjects(targets, true).find((h) => {
      if (this.isDescendantOf(h.object, exclude)) return false;
      const owner = bodies.find((b) => this.isDescendantOf(h.object, b.m));
      if (owner && !owner.a.dressVisibleNow() && h.face && this.withActor(owner.a, () => this.isDressFace(h.object as THREE.SkinnedMesh, h.face!))) return false;
      return true;
    });
    if (hit) {
      const owner = bodies.find((b) => this.isDescendantOf(hit.object, b.m));
      const onBody = !!owner;
      let propRoot: THREE.Object3D | null = null;
      if (!onBody) { let root: THREE.Object3D | null = hit.object; while (root && root.parent !== this.propGroup) root = root.parent; propRoot = root; }
      const normal = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize() : null;
      return { point: hit.point.clone(), onBody, actor: owner?.a ?? null, propRoot, normal, mesh: onBody ? (hit.object as THREE.SkinnedMesh) : null, face: hit.face ?? null };
    }
    const g = this.worldFromClient(e);
    return g ? { point: g, onBody: false, actor: null, propRoot: null, normal: new THREE.Vector3(0, 1, 0) } : null;
  }
  private pickHint(pick: SurfacePick | null): 'character' | 'prop' | 'floor' | null { return !pick ? null : pick.onBody ? 'character' : pick.propRoot ? 'prop' : 'floor'; }
  private attachFromPick(obj: THREE.Object3D, pick: SurfacePick, align: boolean, preserveOrient = false): PropAttach | null {
    obj.position.copy(pick.point);
    if (!preserveOrient && align && pick.normal) obj.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pick.normal);
    if (!pick.onBody && !pick.propRoot) this.groundProp(obj); else obj.updateMatrixWorld(true);
    if (pick.onBody && pick.actor) { const bone = (pick.mesh && pick.face ? this.boneFromFace(pick.mesh, pick.face) : null) ?? this.nearestBone(pick.point, pick.actor); if (bone) return { kind: 'bone', boneName: bone.name, actorId: pick.actor.id, offset: this.offsetFrom(bone, obj), charScale: pick.actor.charScale }; }
    if (pick.propRoot) return { kind: 'prop', targetObj: pick.propRoot, offset: this.offsetFrom(pick.propRoot, obj), charScale: this.charScale };
    return null;
  }
  private resolveStick(p: PlacedProp, e: { clientX: number; clientY: number }) {
    if (!p.sticky) { p.attach = null; return; }
    const pick = this.pickSurface(e, p.obj);
    p.attach = pick ? this.attachFromPick(p.obj, pick, p.align) : null;
  }
  private attachLabel(a: PropAttach | null): string | null {
    if (!a) return null;
    if (a.kind !== 'bone') return 'another prop';
    const who = this.actors.length > 1 ? (this.actorById(a.actorId)?.name ?? '?') + ' / ' : '';
    return `bone: ${who}${a.boneName}`;
  }
  private propInfo(p: PlacedProp) { const v = p.obj.userData.vehicle as VehicleInfo | undefined; return { name: (p.obj.userData.propName as string) || 'prop', count: this.selection.length,  texXf: { ...p.uvXf }, sticky: p.sticky, align: p.align, attached: this.attachLabel(p.attach), attachments: p.attachSel ? [...p.attachSel.entries()].map(([slot, o]) => ({ slot, partName: o.partName })) : [], vehicle: v ? { key: v.key, skin: v.skin, paint: [...v.paint] } : null }; }
  private refreshSel(p: PlacedProp) { if (this.selectedProp === p.obj) this.onPropSelect?.(this.propInfo(p)); }

  private ensureOutlineMat(): THREE.ShaderMaterial {
    if (this.outlineMat) return this.outlineMat;
    this.outlineMat = new THREE.ShaderMaterial({
      uniforms: { thickness: { value: 0.006 }, color: { value: new THREE.Color(0x6ea8fe) } },
      vertexShader: 'uniform float thickness; void main(){ vec4 clip = projectionMatrix * modelViewMatrix * vec4(position,1.0); vec3 vn = normalize(normalMatrix * normal); vec2 dir = normalize((projectionMatrix * vec4(vn,0.0)).xy); clip.xy += dir * thickness * clip.w; gl_Position = clip; }',
      fragmentShader: 'uniform vec3 color; void main(){ gl_FragColor = vec4(color, 1.0); }',
      side: THREE.BackSide, depthTest: true, depthWrite: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
    });
    return this.outlineMat;
  }
  private smoothNormalsGeometry(geo: THREE.BufferGeometry): THREE.BufferGeometry {
    const g = geo.clone();
    const pos = g.getAttribute('position'), nrm = g.getAttribute('normal');
    if (!pos || !nrm) return g;
    const sum = new Map<string, [number, number, number]>();
    const key = (i: number) => `${Math.round(pos.getX(i) * 1000)},${Math.round(pos.getY(i) * 1000)},${Math.round(pos.getZ(i) * 1000)}`;
    for (let i = 0; i < pos.count; i++) { const k = key(i); const a = sum.get(k) || [0, 0, 0]; a[0] += nrm.getX(i); a[1] += nrm.getY(i); a[2] += nrm.getZ(i); sum.set(k, a); }
    const out = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) { const a = sum.get(key(i))!; const l = Math.hypot(a[0], a[1], a[2]) || 1; out[i * 3] = a[0] / l; out[i * 3 + 1] = a[1] / l; out[i * 3 + 2] = a[2] / l; }
    g.setAttribute('normal', new THREE.BufferAttribute(out, 3));
    return g;
  }
  private rebuildOutline() {
    this.clearOutline();
    if (!this.selProps().length) return;
    const mat = this.ensureOutlineMat();
    for (const rec of this.selProps()) rec.obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.geometry.getAttribute('normal')) return;
      const out = new THREE.Mesh(this.smoothNormalsGeometry(m.geometry), mat);
      out.matrixAutoUpdate = false; out.matrixWorldAutoUpdate = false; out.matrixWorld.copy(m.matrixWorld);
      out.frustumCulled = false; out.renderOrder = -1; out.raycast = () => {};
      this.scene.add(out);
      this.outline.push({ src: m, out });
    });
  }
  private clearOutline() { for (const { out } of this.outline) { this.scene.remove(out); out.geometry.dispose(); } this.outline = []; }
  private updateOutline() { for (const { src, out } of this.outline) out.matrixWorld.copy(src.matrixWorld); }

  setShowGizmo(on: boolean) { this.showGizmo = on; const g = this.ensureGizmo(); if (on && this.selectedProp) g.attach(this.selectedProp); else g.detach(); }
  setStickyDefault(on: boolean) { this.stickyDefault = on; }
  setAlignDefault(on: boolean) { this.alignDefault = on; }
  private viewRectCss(): { x: number; y: number; w: number; h: number } {
    const r = this.renderer.domElement.getBoundingClientRect(), v = this.viewRect;
    if (!v || !this.vw || !this.vh) return { x: 0, y: 0, w: r.width, h: r.height };
    const sx = r.width / this.vw, sy = r.height / this.vh;
    return { x: v.x * sx, y: (this.vh - v.y - v.h) * sy, w: v.w * sx, h: v.h * sy };
  }
  private worldToScreen(v: THREE.Vector3): { x: number; y: number } {
    const p = v.clone().project(this.camera); const r = this.renderer.domElement.getBoundingClientRect(), vr = this.viewRectCss();
    return { x: r.left + vr.x + (p.x * 0.5 + 0.5) * vr.w, y: r.top + vr.y + (-p.y * 0.5 + 0.5) * vr.h };
  }
  private setRayClient(cx: number, cy: number) {
    const r = this.renderer.domElement.getBoundingClientRect(), vr = this.viewRectCss();
    this.raycaster.setFromCamera(new THREE.Vector2(((cx - r.left - vr.x) / vr.w) * 2 - 1, -((cy - r.top - vr.y) / vr.h) * 2 + 1), this.camera);
  }
  private axisIndex(a: 'x' | 'y' | 'z') { return a === 'x' ? 0 : a === 'y' ? 1 : 2; }
  private axisParam(P: THREE.Vector3, u: THREE.Vector3, cx: number, cy: number): number {
    this.setRayClient(cx, cy); const ray = this.raycaster.ray;
    const w0 = P.clone().sub(ray.origin), b = u.dot(ray.direction), d = u.dot(w0), eDot = ray.direction.dot(w0), denom = 1 - b * b;
    return Math.abs(denom) < 1e-6 ? d : (b * eDot - d) / denom;
  }
  private modalItem(o: SceneObject): ModalItem {
    const isA = o.kind === 'actor';
    return {
      o,
      startPos: this.objPos(o).clone(),
      startQuat: isA ? new THREE.Quaternion() : o.prop.obj.quaternion.clone(),
      startScale: isA ? new THREE.Vector3(1, 1, 1) : o.prop.obj.scale.clone(),
      startFacing: isA ? o.actor.facing : 0,
      startCharScale: isA ? o.actor.charScale : 1,
      before: this.captureObjState(o),
    };
  }
  private modalLabel(): string | null {
    const m = this.modal; if (!m) return null;
    const name = m.mode === 'move' ? 'Move' : m.mode === 'rotate' ? 'Rotate' : 'Scale';
    return m.axis ? `${name} ${m.axis.toUpperCase()}` : name;
  }
  startModalTransform(mode: 'move' | 'rotate' | 'scale') {
    if (this.modal || !this.propMode) return;
    const recs = this.selection.filter((o) => !(o.kind === 'actor' && o.actor.locked)); const sp = this.lastPointer; if (!recs.length || !sp) return;
    this.dragFrame = Math.round(this.t * this.fps);
    const items: ModalItem[] = recs.map((o) => this.modalItem(o));
    const pivot = new THREE.Vector3();
    for (const it of items) pivot.add(it.startPos);
    pivot.multiplyScalar(1 / items.length);
    const viewDir = this.camera.getWorldDirection(new THREE.Vector3());
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(viewDir, pivot);
    this.setRayClient(sp.x, sp.y);
    const planeStart = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(plane, planeStart)) planeStart.copy(pivot);
    const center = this.worldToScreen(pivot);
    this.modal = {
      mode, axis: null, items, pivot, plane, planeStart, center,
      startAngle: Math.atan2(sp.y - center.y, sp.x - center.x), startDist: Math.hypot(sp.x - center.x, sp.y - center.y) || 1, axisT0: 0,
    };
    this.propDragging = null; this.orbit.enabled = false;
    if (this.gizmo) this.gizmo.enabled = false;
    this.onModalChange?.(this.modalLabel());
  }
  modalSetAxis(axis: 'x' | 'y' | 'z') {
    const m = this.modal; if (!m) return;
    m.axis = m.axis === axis ? null : axis;
    if (m.axis && m.mode === 'move' && this.lastPointer) m.axisT0 = this.axisParam(m.pivot, CharacterEngine.MODAL_AXIS[m.axis], this.lastPointer.x, this.lastPointer.y);
    if (this.lastPointer) this.updateModal(this.lastPointer.x, this.lastPointer.y);
    this.onModalChange?.(this.modalLabel());
  }
  private updateModal(cx: number, cy: number) {
    const m = this.modal; if (!m) return;
    if (m.mode === 'move') {
      const delta = new THREE.Vector3();
      if (!m.axis) { this.setRayClient(cx, cy); const pt = new THREE.Vector3(); if (!this.raycaster.ray.intersectPlane(m.plane, pt)) return; delta.copy(pt).sub(m.planeStart); }
      else { const u = CharacterEngine.MODAL_AXIS[m.axis]; delta.copy(u).multiplyScalar(this.axisParam(m.pivot, u, cx, cy) - m.axisT0); }
      for (const it of m.items) this.setObjPos(it.o, new THREE.Vector3().copy(it.startPos).add(delta), true);
    } else if (m.mode === 'rotate') {
      const angle = Math.atan2(cy - m.center.y, cx - m.center.x) - m.startAngle;
      const viewDir = this.camera.getWorldDirection(new THREE.Vector3());
      const axisDir = m.axis ? CharacterEngine.MODAL_AXIS[m.axis] : viewDir;
      const sign = m.axis ? (Math.sign(axisDir.dot(viewDir)) || 1) : 1;
      const q = new THREE.Quaternion().setFromAxisAngle(axisDir, angle * sign);
      const yaw = new THREE.Euler().setFromQuaternion(q, 'YXZ').y;
      for (const it of m.items) {
        const np = new THREE.Vector3().copy(it.startPos).sub(m.pivot).applyQuaternion(q).add(m.pivot);
        if (it.o.kind === 'actor') { it.o.actor.facing = it.startFacing + yaw; this.setObjPos(it.o, np, true); }
        else { it.o.prop.obj.position.copy(np); it.o.prop.obj.quaternion.copy(q).multiply(it.startQuat); it.o.prop.obj.updateMatrixWorld(true); }
      }
    } else {
      const f = Math.hypot(cx - m.center.x, cy - m.center.y) / m.startDist;
      const i = m.axis ? this.axisIndex(m.axis) : -1;
      for (const it of m.items) {
        if (it.o.kind === 'actor') {
          this.setObjPos(it.o, new THREE.Vector3().copy(it.startPos).sub(m.pivot).multiplyScalar(f).add(m.pivot), true);
          const act = it.o.actor; this.withActor(act, () => this.setCharScale(it.startCharScale * f));
          continue;
        }
        const o = it.o.prop.obj;
        if (i < 0) { o.position.copy(it.startPos).sub(m.pivot).multiplyScalar(f).add(m.pivot); o.scale.copy(it.startScale).multiplyScalar(f); }
        else { o.position.copy(it.startPos); o.position.setComponent(i, m.pivot.getComponent(i) + (it.startPos.getComponent(i) - m.pivot.getComponent(i)) * f); o.scale.copy(it.startScale); o.scale.setComponent(i, it.startScale.getComponent(i) * f); }
        o.updateMatrixWorld(true);
      }
    }
  }
  private pushMultiState(entries: { o: SceneObject; before: ObjState; after: ObjState }[]) {
    const changed = entries.filter((e) => !this.sameObjState(e.before, e.after));
    if (!changed.length) return;
    this.pushProp(() => { for (const e of changed) this.applyObjState(e.o, e.before); }, () => { for (const e of changed) this.applyObjState(e.o, e.after); });
  }
  modalConfirm() {
    const m = this.modal; if (!m) return;
    this.modal = null; this.propDragging = null; this.orbit.enabled = true; if (this.gizmo) this.gizmo.enabled = true;
    for (const it of m.items) if (it.o.kind === 'prop') this.rebakeAttach(it.o.prop);
    this.pushMultiState(m.items.map((it) => ({ o: it.o, before: it.before, after: this.captureObjState(it.o) })));
    this.refreshSelPrimary(); this.emitActors(); this.onModalChange?.(null);
  }
  modalCancel() {
    const m = this.modal; if (!m) return;
    this.modal = null; this.propDragging = null; this.orbit.enabled = true; if (this.gizmo) this.gizmo.enabled = true;
    for (const it of m.items) this.applyObjState(it.o, it.before);
    this.refreshSelPrimary(); this.onModalChange?.(null);
    this.emitActors();
  }

  boneModalActive(): boolean { return !!this.boneModal; }
  private boneModalLabel(): string { const m = this.boneModal!; return (m.mode === 'move' ? 'Move' : 'Rotate') + (m.axis === 'view' ? '' : ' ' + m.axis.toUpperCase()); }
  startBoneModal(mode: 'move' | 'rotate') {
    if (!this.editMode || this.boneModal || this.drag) return;
    const names = this.selectedBones.filter((n) => this.bodyBones.has(n)); const sp = this.lastPointer;
    if (!names.length || !sp) return;
    const primary = names[names.length - 1];
    if (mode === 'move') {
      const handle = this.activeHandles().find((h) => h.bone === primary); if (!handle) return;
      this.startDrag(handle, { clientX: sp.x, clientY: sp.y });
      if (!this.drag) return;
      this.boneModal = { mode, axis: 'view', bones: names, start: new Map(), centerScreen: { x: 0, y: 0 }, startAngle: 0 };
    } else {
      const start = new Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3 }>(), pivot = new THREE.Vector3();
      for (const n of names) { const b = this.bodyBones.get(n)!; start.set(n, { quat: b.quaternion.clone(), pos: b.position.clone() }); pivot.add(b.getWorldPosition(new THREE.Vector3())); }
      pivot.multiplyScalar(1 / names.length);
      const centerScreen = this.worldToScreen(pivot);
      const pins = this.buildPins(this.legChainsBelow(names));
      this.dragBefore = this.snapshotEdits([...names, ...pins.flatMap((p) => p.chain)]);
      this.boneModal = { mode, axis: 'view', bones: names, start, centerScreen, startAngle: Math.atan2(sp.y - centerScreen.y, sp.x - centerScreen.x), pins };
      this.orbit.enabled = false;
      this.emitTwist(this.bodyBones.get(primary));
    }
    this.onModalChange?.(this.boneModalLabel());
  }
  boneModalAxis(axis: 'x' | 'y' | 'z') {
    const m = this.boneModal; if (!m) return;
    m.axis = m.axis === axis ? 'view' : axis;
    if (m.mode === 'move' && this.drag) this.drag.axisLock = m.axis === 'view' ? undefined : CharacterEngine.MODAL_AXIS[m.axis].clone();
    if (this.lastPointer) this.updateBoneModal(this.lastPointer.x, this.lastPointer.y);
    if (m.mode === 'rotate') this.emitTwist(this.bodyBones.get(m.bones[m.bones.length - 1]));
    this.onModalChange?.(this.boneModalLabel());
  }
  cycleBoneModalAxis() {
    const m = this.boneModal; if (!m || m.mode !== 'rotate') return;
    const order = ['view', 'x', 'y', 'z'] as const;
    const next = order[(order.indexOf(m.axis) + 1) % order.length];
    if (next === 'view') this.boneModalAxis(m.axis as 'x' | 'y' | 'z'); else this.boneModalAxis(next);
  }
  private updateBoneModal(cx: number, cy: number) {
    const m = this.boneModal; if (!m) return;
    if (m.mode === 'move') { this.updateDrag({ clientX: cx, clientY: cy }); return; }
    const angle = Math.atan2(cy - m.centerScreen.y, cx - m.centerScreen.x) - m.startAngle;
    const viewDir = this.camera.getWorldDirection(new THREE.Vector3());
    const axisDir = m.axis === 'view' ? viewDir : CharacterEngine.MODAL_AXIS[m.axis];
    const sign = m.axis === 'view' ? 1 : (Math.sign(axisDir.dot(viewDir)) || 1);
    const qWorld = new THREE.Quaternion().setFromAxisAngle(axisDir, angle * sign);
    for (const n of m.bones) { const b = this.bodyBones.get(n)!, st = m.start.get(n)!; const pq = b.parent ? b.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion(); const qLocal = pq.clone().invert().multiply(qWorld).multiply(pq); b.quaternion.copy(qLocal).multiply(st.quat); b.updateMatrixWorld(true); }
    this.rigs.bodyRig()?.root.updateMatrixWorld(true);
    for (const p of m.pins ?? []) this.applyPin(p);
    this.posePropFollow(); this.liveGripFollow(); this.syncEditRigsToBody(); this.updateBoneHighlight();
    this.emitTwist(this.bodyBones.get(m.bones[m.bones.length - 1]));
  }
  confirmBoneModal() {
    const m = this.boneModal; if (!m) return;
    this.boneModal = null; this.orbit.enabled = true;
    if (m.mode === 'move') { this.commitDrag(); this.drag = null; this.onTwist?.(null); this.onModalChange?.(null); return; }
    this.rigs.bodyRig()?.root.updateMatrixWorld(true);
    const gripped = m.bones.find((n) => this.gripHolding(n));
    if (gripped && m.bones.length === 1) { this.dragBefore = null; this.regripFromHand(gripped); this.onTwist?.(null); this.onModalChange?.(null); return; }
    const pinned = (m.pins ?? []).flatMap((p) => p.chain);
    this.recordPlantAnchors(m.pins);
    for (const name of [...m.bones, ...pinned]) { const bone = this.bodyBones.get(name), base = this.followPoseOf(name) ?? this.boneBase.get(name); if (!bone || !base) continue; this.writeEdit(name, base.quat.clone().invert().multiply(bone.quaternion), bone.position.clone().sub(base.pos), !m.bones.includes(name)); }
    this.applyBoneOverrides(); this.onBoneEdit?.();
    if (this.dragBefore) { this.pushBoneHistory(this.dragBefore, this.snapshotEdits([...m.bones, ...pinned])); this.dragBefore = null; }
    this.onTwist?.(null);
    this.onModalChange?.(null);
  }
  cancelBoneModal() {
    const m = this.boneModal; if (!m) return;
    this.boneModal = null; this.orbit.enabled = true;
    if (m.mode === 'move') this.drag = null;
    this.onTwist?.(null);
    if (this.dragBefore) { this.restoreEdits(this.dragBefore); this.dragBefore = null; }
    this.applyBoneOverrides();
    this.onModalChange?.(null);
  }
  private refreshSelPrimary() { const ps = this.selProps(); const p = ps[ps.length - 1]; if (p) this.refreshSel(p); }

  setCameraLock(on: boolean) { this.camLock = on; }
  setSelectMode(on: boolean) { this.selectMode = on; }
  private startTouchGesture(a: { x: number; y: number }, b: { x: number; y: number }) {
    const recs = this.selection.filter((o) => !(o.kind === 'actor' && o.actor.locked)); if (!recs.length) return;
    const items: ModalItem[] = recs.map((o) => this.modalItem(o));
    const pivot = new THREE.Vector3();
    for (const it of items) pivot.add(it.startPos);
    pivot.multiplyScalar(1 / items.length);
    this.touchGesture = { items, pivot, startAngle: Math.atan2(b.y - a.y, b.x - a.x), startDist: Math.hypot(b.x - a.x, b.y - a.y) || 1 };
    this.propDown = null; this.dragGroup = null; this.dragGround = null; this.propDragging = null; this.orbit.enabled = false;
  }
  private updateTouchGesture(a: { x: number; y: number }, b: { x: number; y: number }) {
    const g = this.touchGesture; if (!g) return;
    const angle = Math.atan2(b.y - a.y, b.x - a.x) - g.startAngle;
    const f = (Math.hypot(b.x - a.x, b.y - a.y) || 1) / g.startDist;
    const q = new THREE.Quaternion().setFromAxisAngle(this.camera.getWorldDirection(new THREE.Vector3()), angle);
    const off = new THREE.Vector3();
    const yaw = new THREE.Euler().setFromQuaternion(q, 'YXZ').y;
    for (const it of g.items) {
      off.copy(it.startPos).sub(g.pivot).multiplyScalar(f).applyQuaternion(q);
      const np = new THREE.Vector3().copy(g.pivot).add(off);
      if (it.o.kind === 'actor') {
        it.o.actor.facing = it.startFacing + yaw; this.setObjPos(it.o, np, true);
        const act = it.o.actor; this.withActor(act, () => this.setCharScale(it.startCharScale * f));
        continue;
      }
      it.o.prop.obj.position.copy(np);
      it.o.prop.obj.quaternion.copy(q).multiply(it.startQuat);
      it.o.prop.obj.scale.copy(it.startScale).multiplyScalar(f);
      it.o.prop.obj.updateMatrixWorld(true);
    }
  }
  private endTouchGesture() {
    const g = this.touchGesture; if (!g) return;
    this.touchGesture = null; this.orbit.enabled = true;
    for (const it of g.items) if (it.o.kind === 'prop') this.rebakeAttach(it.o.prop);
    this.pushMultiState(g.items.map((it) => ({ o: it.o, before: it.before, after: this.captureObjState(it.o) })));
    this.refreshSelPrimary(); this.emitActors();
  }
  async addProp(glb: Uint8Array, texture: Uint8Array | null, baseScale: number, name: string, subMesh?: string | null): Promise<void> {
    if (!this.propGroup.parent) this.scene.add(this.propGroup);
    const { obj, uvMeshes } = await this.buildProp(glb, texture, baseScale, subMesh);
    obj.position.set((this.props.length - 1.5) * 0.35, 0, 0.6);
    this.propGroup.add(obj); this.groundProp(obj);
    this.props.push({ id: this.nextPropId(), obj, baseScale, uvMeshes, uvXf: { flipU: false, flipV: false, rot: 0 }, sticky: false, align: false, attach: null });
    const s = new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3());
    console.log(`[prop] ${name}: base=${baseScale} mult=${this.propMult.toFixed(3)} -> ${s.x.toFixed(3)}x${s.y.toFixed(3)}x${s.z.toFixed(3)} units`);
  }
  async beginPropPlacement(glb: Uint8Array, texture: Uint8Array | null, baseScale: number, name: string, subMesh?: string | null, wornBone?: string | null): Promise<void> {
    if (!this.propGroup.parent) this.scene.add(this.propGroup);
    this.cancelPropPlacement();
    this.selectProp(null);
    const { obj, uvMeshes } = await this.buildProp(glb, texture, baseScale, subMesh, wornBone);
    obj.userData.propName = name;
    this.propGroup.add(obj); this.groundProp(obj);
    this.pending = { obj, uvMeshes, baseScale };
    this.pendingSpin = 0; this.pendingBaseQuat.copy(obj.quaternion); this.orbit.enabled = false;
    this.onPlacing?.(name);
  }
  cancelPropPlacement() { if (this.pending) { this.propGroup.remove(this.pending.obj); this.pending.obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); }); this.pending = null; } this.pendingDown = null; this.pendingPick = null; this.pendingSpin = 0; this.orbit.enabled = true; this.onPlacementHint?.(null); this.onPlacing?.(null); }
  private movePending(e: { clientX: number; clientY: number }) {
    if (!this.pending) return;
    if (this.pending.obj.userData.vehicle) { this.moveVehiclePending(e); return; }
    const pick = this.pickSurface(e, this.pending.obj); if (!pick) return;
    const o = this.pending.obj; o.position.copy(pick.point);
    const onSurface = pick.onBody || pick.propRoot;
    const sticky = this.pending.dup ? this.pending.dup.sticky : this.stickyDefault;
    const align = this.pending.dup ? this.pending.dup.align : this.alignDefault;
    if (align && onSurface && pick.normal) o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pick.normal);
    else o.quaternion.copy(this.pendingBaseQuat);
    if (!onSurface) this.groundProp(o);
    if (this.pendingSpin) {
      const axis = (sticky && align && onSurface && pick.normal) ? pick.normal.clone() : this.camera.getWorldDirection(new THREE.Vector3());
      const parentQ = o.parent ? o.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
      o.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(axis.applyQuaternion(parentQ.invert()).normalize(), this.pendingSpin));
    }
    o.updateMatrixWorld(true);
    this.pendingPick = pick;
    this.onPlacementHint?.(this.pickHint(pick));
  }
  private moveVehiclePending(e: { clientX: number; clientY: number }) {
    const o = this.pending!.obj, g = this.worldFromClient(e); if (!g) return;
    o.position.copy(g);
    o.quaternion.copy(this.pendingBaseQuat).premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.pendingSpin));
    this.groundProp(o);
    this.pendingPick = null;
    this.onPlacementHint?.('floor');
  }
  private commitPending() {
    if (!this.pending) return;
    const dup = this.pending.dup, vehicle = !!this.pending.obj.userData.vehicle;
    const align = dup ? dup.align : vehicle ? false : this.alignDefault;
    const rec: PlacedProp = { id: this.nextPropId(), obj: this.pending.obj, baseScale: this.pending.baseScale, uvMeshes: this.pending.uvMeshes, uvXf: dup ? dup.uvXf : { flipU: false, flipV: false, rot: 0 }, sticky: dup ? dup.sticky : vehicle ? false : this.stickyDefault, align, attach: null };
    const pick = this.pendingPick;
    if (pick && (pick.onBody || pick.propRoot)) { rec.attach = this.attachFromPick(rec.obj, pick, align, true); rec.sticky = true; }
    this.props.push(rec);
    this.pushPropAdd(rec);
    if (dup?.attachSel?.size) { rec.attachSel = dup.attachSel; const sel = [...dup.attachSel.entries()]; void (async () => { for (const [slot, opt] of sel) await this.mountPropPart(rec, slot, opt); if (this.selectedProp === rec.obj) { this.rebuildOutline(); this.refreshSel(rec); } })(); }
    this.pending = null; this.pendingDown = null; this.pendingPick = null; this.pendingSpin = 0; this.orbit.enabled = true; this.onPlacementHint?.(null); this.onPlacing?.(null);
    this.selectProp(rec.obj);
  }

  private ensureGizmo(): TransformControls {
    if (this.gizmo) return this.gizmo;
    const g = new TransformControls(this.camera, this.renderer.domElement);
    const keep: Record<string, Set<string>> = { translate: new Set(['X', 'Y', 'Z']), rotate: new Set(['X', 'Y', 'Z']), scale: new Set(['X', 'Y', 'Z', 'XYZ']) };
    const inner = (g as unknown as { _gizmo?: { gizmo: Record<string, THREE.Object3D>; picker: Record<string, THREE.Object3D> } })._gizmo;
    if (inner) for (const mode of ['translate', 'rotate', 'scale']) for (const grp of [inner.gizmo[mode], inner.picker[mode]]) { if (grp) for (const c of [...grp.children]) if (!keep[mode].has(c.name)) grp.remove(c); }
    g.addEventListener('dragging-changed', (e) => {
      const dragging = (e as unknown as { value: boolean }).value;
      this.orbit.enabled = !dragging;
      const p = this.selectedProp ? this.props.find((r) => r.obj === this.selectedProp) : null;
      if (dragging) { this.gizmoBeforeState = p ? this.capturePropState(p) : null; this.propDragging = p ? p.obj : null; }
      else if (p && this.gizmoBeforeState) {
        this.propDragging = null;
        this.rebakeAttach(p);
        this.pushPropStateHistory(p, this.gizmoBeforeState, this.capturePropState(p));
        this.gizmoBeforeState = null;
      } else this.propDragging = null;
    });
    this.scene.add(g.getHelper());
    this.gizmo = g;
    return g;
  }
  setPropMode(on: boolean) { this.propMode = on; this.propPointers.clear(); this.touchGesture = null; if (on) this.ensureGizmo().camera = this.camera; else { this.modalCancel(); this.selectProp(null); } }
  setGizmoMode(mode: 'translate' | 'rotate' | 'scale') { this.ensureGizmo().setMode(mode); }
  private aimClient(e: { clientX: number; clientY: number; pointerType?: string }): { clientX: number; clientY: number } {
    return e.pointerType === 'touch' ? { clientX: e.clientX, clientY: e.clientY - CharacterEngine.TOUCH_AIM } : { clientX: e.clientX, clientY: e.clientY };
  }
  private pickSceneObject(e: { clientX: number; clientY: number }, touch = false): SceneObject | null {
    const hit = this.raycastScene(e, touch);
    if (!hit) return null;
    let o: THREE.Object3D | null = hit;
    while (o) { if (o.parent === this.propGroup) { const rec = this.props.find((r) => r.obj === o); return rec ? { kind: 'prop', prop: rec } : null; } o = o.parent; }
    o = hit;
    while (o) { const a = this.actors.find((x) => x.root === o); if (a) return { kind: 'actor', actor: a }; o = o.parent; }
    return null;
  }
  private raycastScene(e: { clientX: number; clientY: number }, touch = false): THREE.Object3D | null {
    const targets: THREE.Object3D[] = this.props.map((p) => p.obj);
    for (const a of this.actors) if (a.visible && !a.locked) targets.push(...a.hitMeshes());
    if (!targets.length) return null;
    const cx = e.clientX, cy = e.clientY;
    const tryAt = (px: number, py: number): { obj: THREE.Object3D; dist: number } | null => {
      this.setRayClient(px, py);
      const hit = this.raycaster.intersectObjects(targets, true)[0];
      return hit ? { obj: hit.object, dist: hit.distance } : null;
    };
    const center = tryAt(cx, cy);
    if (center || !touch) return center?.obj ?? null;
    let best: { obj: THREE.Object3D; dist: number } | null = null;
    const R = CharacterEngine.TOUCH_PICK_R;
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; const h = tryAt(cx + Math.cos(a) * R, cy + Math.sin(a) * R); if (h && (!best || h.dist < best.dist)) best = h; }
    return best?.obj ?? null;
  }
  selectProp(obj: THREE.Object3D | null) {
    const rec = obj ? this.props.find((p) => p.obj === obj) : null;
    this.applySelection(rec ? [{ kind: 'prop', prop: rec }] : []);
  }
  clearSelection() { this.applySelection([]); }
  selectActor(a: Actor | null) { this.applySelection(a ? [{ kind: 'actor', actor: a }] : []); }
  toggleSelectProp(obj: THREE.Object3D) {
    const rec = this.props.find((p) => p.obj === obj); if (!rec) return;
    this.toggleSelect({ kind: 'prop', prop: rec });
  }
  private toggleSelect(o: SceneObject) {
    this.applySelection(this.inSel(o) ? this.selection.filter((x) => !this.sameObj(x, o)) : [...this.selection, o]);
  }
  selectObjs(objs: SceneObject[], additive: boolean) {
    if (!additive) { this.applySelection(objs); return; }
    const merged = [...this.selection];
    for (const o of objs) if (!merged.some((x) => this.sameObj(x, o))) merged.push(o);
    this.applySelection(merged);
  }
  private objectsInRect(x0: number, y0: number, x1: number, y1: number): SceneObject[] {
    const r = this.renderer.domElement.getBoundingClientRect();
    const minX = Math.min(x0, x1), maxX = Math.max(x0, x1), minY = Math.min(y0, y1), maxY = Math.max(y0, y1);
    const c = new THREE.Vector3(), box = new THREE.Box3(), out: SceneObject[] = [];
    const inBox = (v: THREE.Vector3) => {
      c.copy(v).project(this.camera); if (c.z >= 1) return false;
      const sx = r.left + (c.x * 0.5 + 0.5) * r.width, sy = r.top + (-c.y * 0.5 + 0.5) * r.height;
      return sx >= minX && sx <= maxX && sy >= minY && sy <= maxY;
    };
    for (const p of this.props) { box.setFromObject(p.obj); if (!box.isEmpty() && inBox(box.getCenter(new THREE.Vector3()))) out.push({ kind: 'prop', prop: p }); }
    for (const a of this.actors) {
      if (!a.visible || a.locked) continue;
      const b = a.bodyBounds;
      const mid = new THREE.Vector3(a.root.position.x, a.root.position.y + (b ? (b.maxY - b.minY) * 0.5 : 0.85), a.root.position.z);
      if (inBox(mid)) out.push({ kind: 'actor', actor: a });
    }
    return out;
  }
  private applySelection(objs: SceneObject[]) {
    this.selection = objs;
    const primary = objs.length ? objs[objs.length - 1] : null;
    const primProp = [...objs].reverse().find((o) => o.kind === 'prop') as { prop: PlacedProp } | undefined;
    this.selectedProp = primProp ? primProp.prop.obj : null;
    if (primary?.kind === 'actor') this.setActiveActor(primary.actor);
    const g = this.ensureGizmo();
    if (primProp && objs.length === 1 && this.showGizmo) g.attach(primProp.prop.obj); else g.detach();
    this.rebuildOutline();
    for (const a of this.actors) if (a.ring) a.ring.visible = objs.some((o) => o.kind === 'actor' && o.actor === a);
    this.onPropSelect?.(primProp ? this.propInfo(primProp.prop) : null);
    this.onSceneSelect?.({ actors: this.selActors().map((a) => a.id), props: this.selProps().length });
  }
  deleteSelectedProp() {
    for (const a of this.selActors()) if (this.actors.length > 1) this.removeActor(a);
    const recs = this.selProps(); if (!recs.length) { this.applySelection([]); return; }
    this.applySelection([]);
    for (const rec of recs) { this.propGroup.remove(rec.obj); const i = this.props.indexOf(rec); if (i >= 0) this.props.splice(i, 1); }
    this.pushProp(
      () => { for (const rec of recs) { this.propGroup.add(rec.obj); if (this.props.indexOf(rec) < 0) this.props.push(rec); } },
      () => { for (const rec of recs) { this.propGroup.remove(rec.obj); const j = this.props.indexOf(rec); if (j >= 0) this.props.splice(j, 1); } this.applySelection(this.selection.filter((o) => o.kind !== 'prop' || !recs.includes(o.prop))); },
    );
  }
  setPropMult(m: number) {
    this.propMult = m;
    for (const p of this.props) { p.obj.position.y = 0; p.obj.scale.setScalar(p.baseScale * m); p.obj.updateMatrixWorld(true); const box = new THREE.Box3().setFromObject(p.obj); p.obj.position.y -= box.min.y; }
  }
  setSelectedPropTexXf(xf: PropXf) {
    const o = this.selectedProp; if (!o) return;
    const p = this.props.find((r) => r.obj === o); if (!p) return;
    const before = { ...p.uvXf };
    const apply = (v: PropXf) => { p.uvXf = { ...v }; this.applyUvXf(p.uvMeshes, p.uvXf); this.refreshSel(p); };
    apply(xf);
    this.pushProp(() => apply(before), () => apply(xf));
  }
  private cloneProp(src: PlacedProp): PlacedProp {
    const obj = src.obj.clone(true);
    const stale: THREE.Object3D[] = [];
    obj.traverse((o) => { if (o.userData.isAttachment) stale.push(o); });
    for (const s of stale) s.parent?.remove(s);
    const uvMeshes: { geo: THREE.BufferGeometry; orig: Float32Array }[] = [];
    let k = 0;
    obj.traverse((o) => {
      const m = o as THREE.Mesh; if (!m.isMesh) return;
      m.geometry = m.geometry.clone();
      if (m.geometry.getAttribute('uv')) { uvMeshes.push({ geo: m.geometry, orig: src.uvMeshes[k].orig.slice() }); k++; }
    });
    obj.userData.propName = src.obj.userData.propName;
    obj.position.copy(src.obj.position); obj.scale.copy(src.obj.scale); obj.rotation.copy(src.obj.rotation);
    this.propGroup.add(obj);
    obj.position.x += 0.2; obj.position.z += 0.2;
    this.groundProp(obj);
    const rec: PlacedProp = { id: this.nextPropId(), obj, baseScale: src.baseScale, uvMeshes, uvXf: { ...src.uvXf }, sticky: src.sticky, align: src.align, attach: null };
    this.props.push(rec);
    if (rec.uvXf.flipU || rec.uvXf.flipV || rec.uvXf.rot) this.applyUvXf(uvMeshes, rec.uvXf);
    if (src.attachSel?.size) { const sel = [...src.attachSel.entries()]; void (async () => { for (const [slot, opt] of sel) await this.mountPropPart(rec, slot, opt); if (this.selectedProp === rec.obj) { this.rebuildOutline(); this.refreshSel(rec); } })(); }
    return rec;
  }
  private emitActors() {
    if (this.nameLabels) this.syncNameLabels();
    this.onActors?.(this.actors.map((a) => this.actorInfo(a)), this.active.id);
  }
  actorInfo(a: Actor): ActorInfo {
    return {
      id: a.id, name: a.name, animal: a.animal ? { ...a.animal } : null, gender: a.gender, scale: a.charScale, heldWorldSize: a.heldWorldSize,
      pos: (a.posKeys.length || a.follow) ? [a.root.position.x, a.root.position.y, a.root.position.z] : [a.pos.x, a.pos.y, a.pos.z],
      driven: a.posKeys.length > 0 || !!a.follow, facing: a.facing,
      hidden: !a.visible, locked: a.locked, stick: a.stickToFloor, autoFace: a.autoFace,
      follow: a.follow ? { target: a.follow.targetId, bone: a.follow.boneName, offset: [a.follow.offset.x, a.follow.offset.y, a.follow.offset.z], lag: a.follow.lagFrames } : null,
      clip: { name: a.editClipName, start: a.startOffset, speed: a.clipSpeed, loop: a.clipLoop },
      keys: a.posKeys.length,
    };
  }
  listActors(): ActorInfo[] { return this.actors.map((a) => this.actorInfo(a)); }
  activeActorId() { return this.active.id; }
  addActor(name?: string, animal?: AnimalSpec): Actor {
    const id = 'a' + (++this.actorSeq + 1);
    const a = new Actor(id, name || (animal ? animal.label : 'Survivor ' + (this.actors.length + 1)), this.scene);
    a.animal = animal ? { ...animal } : null;
    this.actors.push(a);
    this.followOrder = null;
    a.pos.set((this.actors.length - 1) * 0.7, 0, 0);
    this.withActor(a, () => { this.addShadow(); this.buildActorRing(a); });
    this.applyActorTransform(a);
    this.setActiveActor(a);
    this.emitActors();
    return a;
  }
  removeActor(a: Actor) {
    if (!a.animal && !this.actors.some((x) => x !== a && !x.animal)) return;
    const i = this.actors.indexOf(a); if (i < 0) return;
    for (const p of this.props) if (p.attach?.kind === 'bone' && p.attach.actorId === a.id) p.attach = null;
    for (const x of this.actors) if (x.follow?.targetId === a.id) x.follow = null;
    const line = this.pathLines.get(a.id);
    if (line) { this.scene.remove(line); line.geometry.dispose(); this.pathLines.delete(a.id); }
    this.actors.splice(i, 1);
    this.followOrder = null;
    this.applySelection(this.selection.filter((o) => !(o.kind === 'actor' && o.actor === a)));
    if (this.active === a) this.setActiveActor(this.actors[Math.min(i, this.actors.length - 1)]);
    for (const kind of [...new Set(a.rigs.rigs.map((r) => r.kind))]) a.rigs.removeKind(kind);
    a.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); });
    this.scene.remove(a.root);
    this.dropNameLabel(a);
    this.emitActors();
  }

  private nameLabels = false;
  setNameLabels(on: boolean) { this.nameLabels = on; this.syncNameLabels(); }
  private syncNameLabels() {
    for (const a of this.actors) {
      const want = this.nameLabels && !a.animal ? a.name : null;
      if (a.label && a.label.userData.text !== want) this.dropNameLabel(a);
      if (want && !a.label) a.label = this.makeNameLabel(want);
    }
  }
  private dropNameLabel(a: Actor) {
    if (!a.label) return;
    this.scene.remove(a.label);
    a.label.material.map?.dispose(); a.label.material.dispose();
    a.label = null;
  }
  private makeNameLabel(text: string): THREE.Sprite {
    const c = document.createElement('canvas'), ctx = c.getContext('2d')!, font = '600 44px system-ui, sans-serif';
    ctx.font = font;
    const w = Math.ceil(ctx.measureText(text).width) + 28, h = 64;
    c.width = w; c.height = h;
    ctx.font = font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    ctx.lineWidth = 8; ctx.strokeStyle = 'rgba(0,0,0,0.85)'; ctx.strokeText(text, w / 2, h / 2);
    ctx.fillStyle = '#fff'; ctx.fillText(text, w / 2, h / 2);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, depthWrite: false, transparent: true }));
    const height = 0.075;
    sprite.scale.set(height * w / h, height, 1);
    sprite.renderOrder = 10000;
    sprite.userData.text = text;
    this.scene.add(sprite);
    return sprite;
  }
  private placeNameLabels() {
    for (const a of this.actors) {
      if (!a.label) continue;
      const head = a.bodyMeshes[0]?.skeleton.bones.find((b) => b.name === 'Bip01_Head');
      a.label.visible = a.visible && !!head;
      if (!head) continue;
      a.label.position.setFromMatrixPosition(head.matrixWorld);
      a.label.position.y += 0.3 * a.charScale;
      a.label.updateMatrixWorld();
    }
  }
  setActiveActor(a: Actor) {
    if (!this.actors.includes(a)) return;
    if (this.loadDepth > 0) { this.pendingActive = a === this.active ? null : a; return; }
    if (a === this.active) return;
    const prev = this.active;
    if (this.editMode || this.withActor(prev, () => this.previewActive())) this.withActor(prev, () => this.restoreBase());
    this.active = a;
    if (this.editMode) this.retargetEditTo(a);
    else if (this.previewActive()) { this.buildBoneMap(); this.captureBoneBase(); this.applyBoneOverrides(); }
    this.refreshRingColors();
    this.onClipName?.(a.editClipName ?? '');
    this.onBoneSelect?.(a.selectedBones);
    this.onDressState?.({ worn: a.dressWorn, shown: a.dressVisibleNow() });
    this.onEditState?.({ active: this.editMode, clip: a.editClipName, editable: !!a.editText && !a.animal, bones: this.editMode ? this.handleList().map((h) => h.bone) : [] });
    this.emitActors();
  }
  setActiveActorId(id: string) { const a = this.actorById(id); if (a) this.setActiveActor(a); }
  renameActor(id: string, name: string) { const a = this.actorById(id); if (!a) return; a.name = name; this.emitActors(); }
  setActorHidden(id: string, on: boolean) {
    const a = this.actorById(id); if (!a) return;
    a.visible = !on; a.root.visible = !on;
    if (on) this.applySelection(this.selection.filter((o) => !(o.kind === 'actor' && o.actor === a)));
    this.emitActors();
  }
  setActorLocked(id: string, on: boolean) { const a = this.actorById(id); if (!a) return; a.locked = on; this.emitActors(); }
  setActorPos(id: string, x: number, y: number, z: number) {
    const a = this.actorById(id); if (!a) return;
    if (a.posKeys.length) { this.setPosKey(a, Math.round(this.t * this.fps), new THREE.Vector3(x, y, z)); this.solveScene(); this.emitActors(); return; }
    a.pos.set(x, y, z); this.solveScene(); this.emitActors();
  }
  setActorFacingDeg(id: string, deg: number) {
    const a = this.actorById(id); if (!a) return;
    a.facing = -deg * Math.PI / 180; this.solveScene(); this.emitActors();
  }
  setActorStick(id: string, on: boolean) { const a = this.actorById(id); if (!a) return; a.stickToFloor = on; this.solveScene(); this.emitActors(); }
  arrangeActors(list: { id: string; pos: [number, number, number]; facing: number; stick?: boolean }[]) {
    for (const v of list) {
      const a = this.actorById(v.id);
      if (!a || a.posKeys.length) continue;
      a.pos.set(v.pos[0], v.pos[1], v.pos[2]); a.facing = v.facing;
      if (v.stick != null) a.stickToFloor = v.stick;
      this.applyActorTransform(a);
    }
    this.solveScene(); this.emitActors();
  }
  setActorAutoFace(id: string, on: boolean) { const a = this.actorById(id); if (!a) return; a.autoFace = on; this.solveScene(); this.emitActors(); }
  setActorClipTiming(id: string, start: number, speed: number, loop: boolean) {
    const a = this.actorById(id); if (!a) return;
    a.startOffset = start; a.clipSpeed = Math.max(0.05, speed); a.clipLoop = loop;
    a.rigs.setLoop(loop); a.finished = false;
    this.emitActors();
  }
  setActorFollow(id: string, cfg: { target: string; bone: string | null; offset: [number, number, number]; lag: number } | null) {
    const a = this.actorById(id); if (!a) return;
    a.follow = cfg && cfg.target ? { targetId: cfg.target, boneName: cfg.bone, offset: new THREE.Vector3(...cfg.offset), lagFrames: Math.max(0, cfg.lag) } : null;
    this.followOrder = null;
    this.solveScene();
    this.emitActors();
  }
  private buildActorRing(a: Actor) {
    if (a.ring) return;
    const geo = new THREE.RingGeometry(0.30, 0.345, 48);
    const mat = new THREE.MeshBasicMaterial({ color: 0x5b8cff, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide });
    const m = new THREE.Mesh(geo, mat);
    m.rotation.x = -Math.PI / 2; m.position.y = 0.0075; m.renderOrder = 3; m.visible = false;
    a.root.add(m); a.ring = m;
  }
  private refreshRingColors() {
    for (const a of this.actors) if (a.ring) (a.ring.material as THREE.MeshBasicMaterial).color.setHex(a === this.active ? 0xffb034 : 0x5b8cff);
  }
  private writeDragPos(a: Actor) {
    if (!a.posKeys.length) return;
    this.setPosKey(a, this.dragFrame, a.pos.clone());
  }
  private writePropDragKey(p: PlacedProp) {
    if (!p.posKeys?.length) return;
    const f = this.dragFrame, i = p.posKeys.findIndex((k) => k.f === f);
    if (i >= 0) p.posKeys[i] = { ...copyCurve(p.posKeys[i]), f, pos: p.obj.position.clone() };
    else { p.posKeys.push({ f, pos: p.obj.position.clone() }); p.posKeys.sort((x, y) => x.f - y.f); }
  }
  setPosKey(a: Actor, frame: number, pos: THREE.Vector3) {
    const i = a.posKeys.findIndex((k) => k.f === frame);
    if (i >= 0) a.posKeys[i] = { ...copyCurve(a.posKeys[i]), f: frame, pos };
    else { a.posKeys.push({ f: frame, pos }); a.posKeys.sort((x, y) => x.f - y.f); }
    this.rebuildPathLine(a);
  }
  private rebuildPathLine(a: Actor) {
    const old = this.pathLines.get(a.id);
    if (old) { this.scene.remove(old); old.geometry.dispose(); this.pathLines.delete(a.id); }
    if (a.posKeys.length < 2 || !this.showPaths) return;
    const pts: THREE.Vector3[] = [];
    const f0 = a.posKeys[0].f, f1 = a.posKeys[a.posKeys.length - 1].f;
    const steps = Math.max(2, Math.min(240, f1 - f0));
    for (let i = 0; i <= steps; i++) { const t = (f0 + (f1 - f0) * (i / steps)) / this.fps; pts.push(this.actorWorldAt(a, t, 0).setY(0.02)); }
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xffb034, transparent: true, opacity: 0.7, depthWrite: false }));
    line.renderOrder = 2;
    this.scene.add(line); this.pathLines.set(a.id, line);
  }
  setShowPaths(on: boolean) { this.showPaths = on; for (const a of this.actors) this.rebuildPathLine(a); }
  onDuplicateActor?: (srcId: string) => void;
  copyPlacement(srcId: string, dstId: string) {
    const src = this.actorById(srcId), dst = this.actorById(dstId);
    if (!src || !dst) return;
    dst.pos.copy(src.pos).add(new THREE.Vector3(0.7, 0, 0));
    dst.facing = src.facing; dst.stickToFloor = src.stickToFloor; dst.autoFace = src.autoFace;
    dst.startOffset = src.startOffset; dst.clipSpeed = src.clipSpeed; dst.clipLoop = src.clipLoop;
    dst.posKeys = src.posKeys.map((k) => ({ ...copyCurve(k), f: k.f, pos: k.pos.clone() }));
    this.applyActorTransform(dst); this.rebuildPathLine(dst); this.emitActors();
  }
  activeHasBody() { return !!this.rigs.bodyRig(); }
  cancelBodyLoad() { this.active.bodySeq++; }
  activeHasClip() { return !!this.rigs.clip; }
  refreshActors() { this.emitActors(); this.onSceneSelect?.({ actors: [], props: 0 }); }
  duplicateSelectedProp() {
    for (const a of this.selActors()) this.onDuplicateActor?.(a.id);
    const srcs = this.selProps(); if (!srcs.length) return;
    const primary = srcs[srcs.length - 1];
    if (srcs.length === 1 && (primary.sticky || primary.attach)) { this.beginDuplicatePlacement(primary); return; }
    const copies = srcs.map((src) => this.cloneProp(src));
    this.pushProp(
      () => { for (const rec of copies) { this.propGroup.remove(rec.obj); const i = this.props.indexOf(rec); if (i >= 0) this.props.splice(i, 1); } this.applySelection(this.selection.filter((o) => o.kind !== 'prop' || !copies.includes(o.prop))); },
      () => { for (const rec of copies) { this.propGroup.add(rec.obj); if (this.props.indexOf(rec) < 0) this.props.push(rec); } },
    );
    this.applySelection(copies.map((prop) => ({ kind: 'prop', prop }) as SceneObject));
  }
  private beginDuplicatePlacement(src: PlacedProp) {
    if (!this.propGroup.parent) this.scene.add(this.propGroup);
    this.cancelPropPlacement();
    this.selectProp(null);
    const obj = src.obj.clone(true);
    const stale: THREE.Object3D[] = []; obj.traverse((o) => { if (o.userData.isAttachment) stale.push(o); }); for (const s of stale) s.parent?.remove(s);
    const uvMeshes: { geo: THREE.BufferGeometry; orig: Float32Array }[] = []; let k = 0;
    obj.traverse((o) => { const m = o as THREE.Mesh; if (!m.isMesh) return; m.geometry = m.geometry.clone(); if (m.geometry.getAttribute('uv')) { uvMeshes.push({ geo: m.geometry, orig: src.uvMeshes[k].orig.slice() }); k++; } });
    obj.userData.propName = src.obj.userData.propName;
    obj.rotation.copy(src.obj.rotation); obj.scale.copy(src.obj.scale);
    this.propGroup.add(obj);
    if (src.uvXf.flipU || src.uvXf.flipV || src.uvXf.rot) this.applyUvXf(uvMeshes, src.uvXf);
    this.pending = { obj, uvMeshes, baseScale: src.baseScale, dup: { sticky: src.sticky, align: src.align, uvXf: { ...src.uvXf }, attachSel: src.attachSel ? new Map(src.attachSel) : undefined } };
    this.pendingSpin = 0; this.pendingBaseQuat.copy(obj.quaternion); this.orbit.enabled = false;
    this.onPlacing?.((obj.userData.propName as string) ?? null);
    if (this.lastPointer) this.movePending({ clientX: this.lastPointer.x, clientY: this.lastPointer.y });
    else { this.groundProp(obj); this.onPlacementHint?.('floor'); }
  }
  resetSelectedProp() {
    const recs = this.selProps(); if (!recs.length) return;
    const entries = recs.map((p) => {
      const before = this.captureObjState({ kind: 'prop', prop: p });
      p.obj.rotation.set(0, 0, 0); p.obj.scale.setScalar(p.baseScale * this.propMult); this.groundProp(p.obj);
      this.rebakeAttach(p);
      return { o: { kind: 'prop', prop: p } as SceneObject, before, after: this.captureObjState({ kind: 'prop', prop: p }) };
    });
    this.pushMultiState(entries);
    this.refreshSelPrimary();
  }
  setSelectedPropSticky(on: boolean) {
    const recs = this.selProps().filter((p) => p.sticky !== on); if (!recs.length) return;
    const prev = recs.map((p) => ({ p, attach: this.cloneAttach(p.attach) }));
    for (const p of recs) { p.sticky = on; if (!on) p.attach = null; }
    this.pushProp(
      () => { for (const e of prev) { e.p.sticky = !on; e.p.attach = this.cloneAttach(e.attach); } this.refreshSelPrimary(); },
      () => { for (const e of prev) { e.p.sticky = on; if (!on) e.p.attach = null; } this.refreshSelPrimary(); },
    );
    this.refreshSelPrimary();
  }
  setSelectedPropAlign(on: boolean) {
    const recs = this.selProps().filter((p) => p.align !== on); if (!recs.length) return;
    for (const p of recs) p.align = on;
    this.pushProp(() => { for (const p of recs) p.align = !on; this.refreshSelPrimary(); }, () => { for (const p of recs) p.align = on; this.refreshSelPrimary(); });
    this.refreshSelPrimary();
  }
  detachSelectedProp() {
    const recs = this.selProps().filter((p) => p.attach); if (!recs.length) return;
    const prev = recs.map((p) => ({ p, attach: this.cloneAttach(p.attach) }));
    for (const p of recs) p.attach = null;
    this.pushProp(() => { for (const e of prev) e.p.attach = this.cloneAttach(e.attach); this.refreshSelPrimary(); }, () => { for (const e of prev) e.p.attach = null; this.refreshSelPrimary(); });
    this.refreshSelPrimary();
  }
  async setPropAttachment(slot: string, option: AttachOption | null) {
    const target = this.selectedProp; if (!target) return;
    const p = this.props.find((r) => r.obj === target); if (!p) return;
    const before = p.attachSel?.get(slot) ?? null;
    await this.applyPropAttachment(p, slot, option);
    if ((before?.partName ?? null) !== (option?.partName ?? null)) {
      this.pushProp(() => { void this.applyPropAttachment(p, slot, before); }, () => { void this.applyPropAttachment(p, slot, option); });
    }
  }
  private async applyPropAttachment(p: PlacedProp, slot: string, option: AttachOption | null) {
    await this.mountPropPart(p, slot, option);
    if (this.selectedProp === p.obj) this.rebuildOutline();
    this.refreshSel(p);
  }
  private async mountPropPart(p: PlacedProp, slot: string, option: AttachOption | null) {
    if (!p.parts) p.parts = new Map(); if (!p.attachSel) p.attachSel = new Map();
    const prev = p.parts.get(slot);
    if (prev) { prev.parent?.remove(prev); prev.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); }); p.parts.delete(slot); p.attachSel.delete(slot); }
    if (!option) return;
    const r = await resolveAttachmentPart(this.ctx, option);
    if (r.error || !this.props.includes(p)) return;
    const obj = (await glbToGltf(r.meshGlb)).scene;
    isolateSubMesh(obj, r.subMesh);
    const mat = makeMaterial(r.texture ? await bytesToTexture(r.texture, false) : this.white(), this.lightingObj(), true);
    obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { if (!m.geometry.getAttribute('normal')) m.geometry.computeVertexNormals(); m.material = mat; m.frustumCulled = false; } });
    const holder = new THREE.Object3D();
    holder.matrixAutoUpdate = false; holder.matrix.copy(partMatrix(r.parentAttachment, r.selfAttachment));
    holder.userData.isAttachment = true; holder.add(obj);
    p.obj.add(holder);
    p.parts.set(slot, holder); p.attachSel.set(slot, option);
  }
  clearProps() {
    for (const p of this.props) { this.propGroup.remove(p.obj); p.obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); }); }
    this.props = [];
    this.pendingPropLinks = [];
    this.selectProp(null);
    this.undoStack = this.undoStack.filter((e) => e.kind !== 'props');
    this.redoStack = this.redoStack.filter((e) => e.kind !== 'props');
    this.onHistory?.(this.canUndo(), this.canRedo());
  }
  private nextPropId(): string { return 'p' + (++this.propSeq); }

  propsState(): PropSave[] {
    const idOf = (obj: THREE.Object3D | null | undefined) => this.props.find((p) => p.obj === obj)?.id ?? '';
    return this.props.map((p) => ({
      item: (p.obj.userData.propName as string) || 'prop', id: p.id,
      pos: p.obj.position.toArray(), quat: p.obj.quaternion.toArray(), scl: p.obj.scale.toArray(),
      uvXf: { ...p.uvXf }, sticky: p.sticky, align: p.align,
      attach: !p.attach ? null : p.attach.kind === 'bone'
        ? { kind: 'bone', boneName: p.attach.boneName ?? '', actorId: p.attach.actorId, offset: p.attach.offset.toArray() }
        : { kind: 'prop', targetId: idOf(p.attach.targetObj), offset: p.attach.offset.toArray() },
      attachments: p.attachSel ? [...p.attachSel.entries()].map(([slot, o]) => ({ slot, partName: o.partName })) : [],
      ...(p.obj.userData.vehicle ? { vehicle: { skin: (p.obj.userData.vehicle as VehicleInfo).skin, paint: [...(p.obj.userData.vehicle as VehicleInfo).paint], unit: CharacterEngine.VEHICLE_UNIT } } : {}),
    }));
  }
  async addSavedProp(input: SavedPropInput): Promise<void> {
    if (!this.propGroup.parent) this.scene.add(this.propGroup);
    const { glb, texture, subMesh, baseScale, save, attachments, wornBone } = input;
    const { obj, uvMeshes } = await this.buildProp(glb, texture, baseScale, subMesh, wornBone);
    const rec = this.placeSavedProp(obj, uvMeshes, baseScale, save);
    for (const a of attachments) await this.mountPropPart(rec, a.slot, a.option);
  }
  private placeSavedProp(obj: THREE.Object3D, uvMeshes: { geo: THREE.BufferGeometry; orig: Float32Array }[], baseScale: number, save: PropSave): PlacedProp {
    obj.userData.propName = save.item;
    obj.position.fromArray(save.pos); obj.quaternion.fromArray(save.quat); obj.scale.fromArray(save.scl); obj.updateMatrixWorld(true);
    this.propGroup.add(obj);
    const rec: PlacedProp = { id: save.id, obj, baseScale, uvMeshes, uvXf: { ...save.uvXf }, sticky: save.sticky, align: save.align, attach: null };
    if (save.uvXf.flipU || save.uvXf.flipV || save.uvXf.rot) this.applyUvXf(uvMeshes, rec.uvXf);
    this.props.push(rec);
    const n = parseInt(save.id.replace(/\D/g, ''), 10); if (n > this.propSeq) this.propSeq = n;
    if (save.attach?.kind === 'bone') { const owner = this.actorById(save.attach.actorId) ?? this.actors[0]; rec.attach = { kind: 'bone', boneName: save.attach.boneName, actorId: owner.id, offset: new THREE.Matrix4().fromArray(save.attach.offset), charScale: owner.charScale }; }
    else if (save.attach?.kind === 'prop') { rec.attach = { kind: 'prop', targetObj: null, offset: new THREE.Matrix4().fromArray(save.attach.offset), charScale: this.charScale }; this.pendingPropLinks.push({ rec, targetId: save.attach.targetId }); }
    return rec;
  }
  relinkPropAttachments() {
    for (const link of this.pendingPropLinks) {
      const target = this.props.find((r) => r.id === link.targetId);
      if (target && link.rec.attach) link.rec.attach.targetObj = target.obj; else link.rec.attach = null;
    }
    this.pendingPropLinks = [];
  }
  private updateBillboards() {
    const q = this.camera.quaternion, iso = this.camera === this.isoCam, T = CharacterEngine.TILE, H = CharacterEngine.LEVEL_H;
    for (const m of this.billboards) {
      m.quaternion.copy(q);
      const u = (m.material as THREE.Material).userData.tileDepth; if (!u) continue;
      u.tileDepthOn.value = iso ? 1 : 0;
      u.tileNear.value.set(m.position.x + T / 2, m.position.y + H, m.position.z + T / 2);
      u.tileFar.value.set(m.position.x - T / 2, m.position.y, m.position.z - T / 2);
    }
  }
  private dropMesh(m: THREE.Mesh) { this.tileGroup.remove(m); const i = this.billboards.indexOf(m); if (i >= 0) this.billboards.splice(i, 1); }

  private cellFromClient(e: { clientX: number; clientY: number }, aimLift = 0): { gx: number; gy: number } | null {
    this.setRayClient(e.clientX, e.clientY - aimLift);
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.groundPlane, hit)) return null;
    const T = CharacterEngine.TILE;
    return { gx: Math.round(hit.x / T), gy: Math.round(hit.z / T) };
  }
  private flatQuad(tex: THREE.Texture, y: number, order: number, opacity = 1): THREE.Mesh {
    const T = CharacterEngine.TILE;
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.4, opacity, depthWrite: false });
    mat.color.setScalar(this.light.ambient);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(T, T), mat);
    m.rotation.x = -Math.PI / 2; m.position.y = y; m.renderOrder = order;
    return m;
  }
  private makeBillboard(tex: THREE.Texture, fullW: number, fullH: number, anchor: number, opacity = 1, name?: string): THREE.Mesh {
    const w = fullW * CharacterEngine.OBJ_PX, h = fullH * CharacterEngine.OBJ_PX;
    const geo = new THREE.PlaneGeometry(w, h);
    geo.translate(0, h * (0.5 - anchor), 0);
    const mat = new THREE.MeshBasicMaterial({ map: tex, alphaTest: 0.5, transparent: true, opacity, depthWrite: opacity >= 1 });
    mat.color.setScalar(this.light.ambient);
    const m = new THREE.Mesh(geo, mat); m.userData.billboard = true;
    m.renderOrder = opacity >= 1 ? 5 : 6;
    if (name && fullW === 128 && fullH === 256 && this.tileDepth) this.tileDepth(name).then((d) => { if (d) this.useTileDepth(mat, d); });
    return m;
  }
  private static readonly LEVEL_H = CharacterEngine.TILE * Math.sqrt(6);
  private useTileDepth(mat: THREE.MeshBasicMaterial, depth: THREE.Texture) {
    const u = { tileDepthMap: { value: depth }, tileDepthOn: { value: 0 }, tileNear: { value: new THREE.Vector3() }, tileFar: { value: new THREE.Vector3() } };
    mat.userData.tileDepth = u;
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = 'uniform vec3 tileNear;\nuniform vec3 tileFar;\nvarying float vDepthNear;\nvarying float vDepthFar;\n' + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
  vec4 tn = projectionMatrix * viewMatrix * vec4(tileNear, 1.0), tf = projectionMatrix * viewMatrix * vec4(tileFar, 1.0);
  vDepthNear = tn.z / tn.w * 0.5 + 0.5; vDepthFar = tf.z / tf.w * 0.5 + 0.5;`);
      sh.fragmentShader = 'uniform sampler2D tileDepthMap;\nuniform float tileDepthOn;\nvarying float vDepthNear;\nvarying float vDepthFar;\n' + sh.fragmentShader.replace(/}\s*$/, `  if (tileDepthOn > 0.5) {
    float d = texture2D(tileDepthMap, vMapUv).r;
    if (d <= 0.0) discard;
    gl_FragDepth = mix(vDepthNear, vDepthFar, d);
  } else gl_FragDepth = gl_FragCoord.z;
}`);
    };
    mat.customProgramCacheKey = () => 'tile-depth';
    mat.needsUpdate = true;
  }
  private addObjectMesh(gx: number, gy: number, tex: THREE.Texture, fullW: number, fullH: number, name: string | undefined, slot: 'wall' | 'furniture') {
    const key = `${gx},${gy}`; this.snapshotCell(key);
    let cell = this.cells.get(key); if (!cell) { cell = { walls: [], furniture: [] }; this.cells.set(key, cell); }
    const m = this.makeBillboard(tex, fullW, fullH, CharacterEngine.OBJ_ANCHOR, 1, name);
    this.billboards.push(m); m.userData.tileName = name;
    const list = slot === 'wall' ? cell.walls : cell.furniture;
    const dup = list.findIndex((w) => w.userData.tileName === name);
    if (dup >= 0) { this.dropMesh(list[dup]); list.splice(dup, 1); }
    list.push(m);
    if (slot !== 'wall') cell.furniture.forEach((f, i) => { f.renderOrder = 6 + i; });
    m.position.x = gx * CharacterEngine.TILE; m.position.z = gy * CharacterEngine.TILE; this.tileGroup.add(m);
  }
  private placeBrush(gx: number, gy: number) {
    const b = this.brush; if (!b) return;
    const T = CharacterEngine.TILE;
    if (b.kind === 'object') {
      const slot = b.objectSlot ?? 'furniture';
      this.addObjectMesh(gx, gy, b.tex, b.fullW ?? 128, b.fullH ?? 256, b.name, slot);
      if (b.parts) for (const p of b.parts) this.addObjectMesh(gx + p.dx, gy + p.dy, p.tex, p.fullW, p.fullH, p.name, slot);
      return;
    }
    const key = `${gx},${gy}`; this.snapshotCell(key);
    let cell = this.cells.get(key); if (!cell) { cell = { walls: [], furniture: [] }; this.cells.set(key, cell); }
    const m = this.flatQuad(b.tex, b.kind === 'rug' ? 0.004 : 0.002, b.kind === 'rug' ? 2 : 1);
    m.userData.tileName = b.name;
    const slot = b.kind === 'rug' ? 'rug' : 'floor';
    if (cell[slot]) this.dropMesh(cell[slot]!);
    cell[slot] = m;
    m.position.x = gx * T; m.position.z = gy * T; this.tileGroup.add(m);
  }
  private eraseOrder(cell: Cell): THREE.Mesh[] {
    const arr: THREE.Mesh[] = [];
    for (let i = cell.furniture.length - 1; i >= 0; i--) arr.push(cell.furniture[i]);
    for (let i = cell.walls.length - 1; i >= 0; i--) arr.push(cell.walls[i]);
    if (cell.rug) arr.push(cell.rug);
    if (cell.floor) arr.push(cell.floor);
    return arr;
  }
  private eraseAt(gx: number, gy: number, layer = 0) {
    const key = `${gx},${gy}`, cell = this.cells.get(key); if (!cell) return;
    const order = this.eraseOrder(cell); if (!order.length) return;
    const m = order[Math.min(Math.max(layer, 0), order.length - 1)];
    this.snapshotCell(key);
    if (this.eraseTarget === m) this.eraseTarget = null;
    const fi = cell.furniture.indexOf(m);
    if (fi >= 0) { cell.furniture.splice(fi, 1); cell.furniture.forEach((f, i) => { f.renderOrder = 6 + i; }); }
    else { const wi = cell.walls.indexOf(m); if (wi >= 0) cell.walls.splice(wi, 1); else if (cell.rug === m) cell.rug = undefined; else if (cell.floor === m) cell.floor = undefined; }
    this.dropMesh(m);
    if (!cell.furniture.length && !cell.walls.length && !cell.rug && !cell.floor) this.cells.delete(key);
  }
  private updateEraseHighlight(gx: number, gy: number) {
    this.eraseHover = { gx, gy };
    const cell = this.cells.get(`${gx},${gy}`);
    const order = cell ? this.eraseOrder(cell) : [];
    if (this.eraseLayer >= order.length) this.eraseLayer = order.length ? order.length - 1 : 0;
    const target = order.length ? order[this.eraseLayer] : null;
    if (target === this.eraseTarget) return;
    this.clearEraseHighlight();
    if (target) { this.eraseTarget = target; const mat = target.material as THREE.MeshBasicMaterial; this.eraseTargetColor.copy(mat.color); mat.color.setRGB(0.95, 0.18, 0.18); }
  }
  private clearEraseHighlight() {
    if (this.eraseTarget) { (this.eraseTarget.material as THREE.MeshBasicMaterial).color.copy(this.eraseTargetColor); this.eraseTarget = null; }
  }
  private hideGhost() { if (this.ghost) this.ghost.visible = false; for (const g of this.ghostParts) g.mesh.visible = false; }
  private moveGhost(e: { clientX: number; clientY: number }, aimLift = 0, shift = false) {
    let c = this.cellFromClient(e, aimLift); const b = this.brush;
    if (!c || !b) { this.hideGhost(); this.clearEraseHighlight(); this.eraseHover = null; return; }
    c = this.axisLock(c, shift);
    if (this.buildMode === 'erase') { this.hideGhost(); this.updateEraseHighlight(c.gx, c.gy); return; }
    this.clearEraseHighlight(); this.eraseHover = null;
    const T = CharacterEngine.TILE;
    if (!this.ghost) {
      this.ghost = b.kind === 'object' ? this.makeBillboard(b.tex, b.fullW ?? 128, b.fullH ?? 256, CharacterEngine.OBJ_ANCHOR, 0.55, b.name)
        : this.flatQuad(b.tex, b.kind === 'rug' ? 0.005 : 0.003, 3, 0.6);
      if (b.kind === 'object') this.billboards.push(this.ghost);
      this.tileGroup.add(this.ghost);
      if (b.kind === 'object' && b.parts) for (const p of b.parts) {
        const g = this.makeBillboard(p.tex, p.fullW, p.fullH, CharacterEngine.OBJ_ANCHOR, 0.55, p.name);
        this.billboards.push(g); this.tileGroup.add(g); this.ghostParts.push({ mesh: g, dx: p.dx, dy: p.dy });
      }
    }
    this.ghost.visible = true; this.ghost.position.x = c.gx * T; this.ghost.position.z = c.gy * T;
    for (const g of this.ghostParts) { g.mesh.visible = true; g.mesh.position.x = (c.gx + g.dx) * T; g.mesh.position.z = (c.gy + g.dy) * T; }
  }

  private addShadow() {
    const S = 256;
    const c = document.createElement('canvas'); c.width = c.height = S;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0, 'rgba(0,0,0,0.55)');
    g.addColorStop(0.32, 'rgba(0,0,0,0.28)');
    g.addColorStop(0.65, 'rgba(0,0,0,0.06)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
    const mat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false });
    const D = 0.8;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(D, D), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.006;
    mesh.renderOrder = 1;
    mesh.scale.setScalar(this.charScale);
    mesh.visible = this.shadowOn;
    this.active.root.add(mesh);
    this.shadow = mesh;
  }
  setShadowVisible(on: boolean) { this.shadowOn = on; for (const a of this.actors) if (a.shadow) a.shadow.visible = on; }

  lightingObj() {
    const l = this.light;
    return { ambient: [l.ambient, l.ambient, l.ambient], keyDir: l.keyDir.slice(), keyColour: [l.keyBright, l.keyBright, l.keyBright] };
  }
  applyLighting() {
    const set = (o: THREE.Object3D) => {
      const u = (o as THREE.Mesh & { material?: THREE.ShaderMaterial }).material?.uniforms;
      if (!u) return;
      u.ambient?.value.set(this.light.ambient, this.light.ambient, this.light.ambient);
      u.keyColour?.value.set(this.light.keyBright, this.light.keyBright, this.light.keyBright);
      u.keyDir?.value.set(this.light.keyDir[0], this.light.keyDir[1], this.light.keyDir[2]);
    };
    for (const a of this.actors) {
      for (const rig of a.rigs.rigs) rig.root.traverse(set);
      for (const st of a.statics.values()) st.traverse(set);
      for (const h of a.held.values()) h.holder.traverse(set);
    }
    if (this.floorMat) this.floorMat.color.setScalar(this.light.ambient);
    for (const c of this.cells.values()) for (const m of [c.floor, c.rug, ...c.walls, ...c.furniture]) if (m) (m.material as THREE.MeshBasicMaterial).color.setScalar(this.light.ambient);
    if (this.ghost) (this.ghost.material as THREE.MeshBasicMaterial).color.setScalar(this.light.ambient);
  }
  setLight(key: 'ambient' | 'keyBright' | 'kx' | 'ky' | 'kz', v: number) {
    if (key === 'kx') this.light.keyDir[0] = v; else if (key === 'ky') this.light.keyDir[1] = v; else if (key === 'kz') this.light.keyDir[2] = v;
    else this.light[key] = v;
    this.applyLighting();
  }
  resetLight() {
    this.light = { ambient: CHAR_LIGHTING.ambient[0], keyBright: CHAR_LIGHTING.keyColour[0], keyDir: [...CHAR_LIGHTING.keyDir] };
    this.applyLighting();
  }

  seekScene(frame: number) {
    this.t = Math.max(0, Math.min(this.sceneFrameCount(), frame)) / this.fps;
    this.camAt = NaN;
    this.poseAllActors();
    this.solveScene();
    this.onSceneFrame?.(this.t * this.fps, this.sceneFrameCount());
    this.emitActors();
  }
  sceneFrame() { return this.t * this.fps; }
  setSceneFps(n: number) { this.fps = Math.max(1, Math.min(120, Math.round(n))); for (const a of this.actors) a.spanSecCache = null; }
  setSceneFrames(n: number | null) { this.sceneFramesOverride = n == null ? null : Math.max(2, Math.round(n)); }
  seek(frac: number) { this.seekScene(Math.max(0, Math.min(1, frac)) * this.sceneFrameCount()); }
  private seekClip(frac: number) {
    const posing = this.editMode || this.previewActive();
    const [lo, hi] = this.clipTickRange(), se = this.scaledEnd(), hf = this.holdFrom(), dur = this.rigs.duration();
    const tick = lo + Math.max(0, Math.min(1, frac)) * (hi - lo);
    const af = se > lo ? Math.min(1, (Math.min(tick, hf) - lo) / (se - lo)) : 0;
    if (posing) this.restoreBase();
    this.rigs.setTime(Math.min(af * dur, dur * (1 - 1e-6)));
    this.holdTick = tick > hf ? Math.min(tick, hi) : null;
    if (posing) { if (this.editMode) this.liveEdits.clear(); this.captureBoneBase(); this.applyBoneOverrides(); }
  }
  private poseAtTick(tick: number): void {
    const [lo] = this.clipTickRange(), se = this.scaledEnd(), hf = this.holdFrom(), dur = this.rigs.duration();
    const af = se > lo ? Math.min(1, (Math.min(tick, hf) - lo) / (se - lo)) : 0;
    this.restoreBase(); this.rigs.setTime(Math.min(af * dur, dur * (1 - 1e-6)));
    this.holdTick = tick > hf ? tick : null;
    this.captureBoneBase(); this.applyBoneOverrides();
  }
  private samplingState() { const sec = this.rigs.time(), hold = this.holdTick; return () => { this.restoreBase(); this.rigs.setTime(sec); this.holdTick = hold; this.captureBoneBase(); }; }
  seekTick(tick: number) { const [lo, hi] = this.clipTickRange(); this.seekClip(hi > lo ? (tick - lo) / (hi - lo) : 0); this.solveScene(); this.onFrame?.(this.rigs.time(), this.rigs.duration()); }
  private pausePlayback() { if (this.playing || this.finished) { this.playing = false; this.finished = false; this.onPlaying?.(false); } }
  stepFrame(dir: number) {
    const [lo, hi] = this.clipTickRange(), fc = this.clipFramesUnfiltered().length;
    const step = fc > 1 ? (this.scaledEnd() - lo) / (fc - 1) : Math.max(1, hi - lo);
    const idx = Math.round((this.snapTick(this.currentTick()) - lo) / step);
    this.pausePlayback();
    this.seekTick(Math.round(Math.max(lo, Math.min(hi, lo + (idx + (dir < 0 ? -1 : 1)) * step))));
  }
  seekClipEdge(end: boolean) { const [lo, hi] = this.clipTickRange(); this.pausePlayback(); this.seekTick(end ? hi : lo); }
  getTime() { return this.t; }
  getDuration() { return this.sceneDuration(); }
  seekFrame(frame: number) { this.seekScene(frame); }
  setLoop(on: boolean) { for (const a of this.actors) { a.clipLoop = on; a.rigs.setLoop(on); } if (on && this.finished) this.replay(); }
  replay() { this.t = 0; for (const a of this.actors) { a.finished = false; a.holdTick = null; a.rigs.restart(); } this.playing = true; this.poseAllActors(); this.solveScene(); this.onPlaying?.(true); }
  setSpeed(s: number) { this.speed = s; }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    for (const a of this.actors) {
      for (const kind of [...new Set(a.rigs.rigs.map((r) => r.kind))]) a.rigs.removeKind(kind);
      a.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); });
      this.scene.remove(a.root);
    }
    for (const l of this.pathLines.values()) { this.scene.remove(l); l.geometry.dispose(); }
    this.pathLines.clear();
    this.orbit.dispose();
    this.lensBlur?.dispose();
    this.renderer.dispose();
  }

  private white() {
    if (!this.whiteTex) {
      this.whiteTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
      this.whiteTex.needsUpdate = true;
    }
    return this.whiteTex;
  }

  private async loadSkinnedRoot(glb: Uint8Array, tex: THREE.Texture, tint: number[] | null, normalize: boolean) {
    const gltf = await glbToGltf(glb);
    const root = gltf.scene;
    const meshes: THREE.Mesh[] = [];
    root.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
    if (meshes.some((m) => (m as THREE.SkinnedMesh).isSkinnedMesh)) for (const m of meshes) if (!(m as THREE.SkinnedMesh).isSkinnedMesh) m.removeFromParent();
    if (normalize) normalizeClothingRig(root);
    const mat = makeSkinnedMaterial(tex, this.lightingObj());
    if (tint) mat.uniforms.tint.value.set(tint[0], tint[1], tint[2]);
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) { if (!m.geometry.getAttribute('normal')) m.geometry.computeVertexNormals(); m.material = mat; m.frustumCulled = false; }
    });
    return root;
  }

  setTextureSource(src: unknown) { this.textureSource = src || null; }

  private static readonly UV_RES = 32;
  private static readonly UV_COMPAT_MIN = 0.55;

  private uvSignature(meshes: THREE.SkinnedMesh[]): Set<number> {
    const res = CharacterEngine.UV_RES, cells = new Set<number>();
    for (const m of meshes) {
      const uv = m.geometry?.getAttribute('uv'); if (!uv) continue;
      for (let i = 0; i < uv.count; i++) {
        let u = uv.getX(i), v = uv.getY(i);
        u -= Math.floor(u); v -= Math.floor(v);
        const cx = Math.min(res - 1, Math.max(0, Math.floor(u * res)));
        const cy = Math.min(res - 1, Math.max(0, Math.floor(v * res)));
        cells.add(cy * res + cx);
      }
    }
    return cells;
  }

  private async vanillaUvSignature(gender: 'male' | 'female'): Promise<Set<number>> {
    const hit = this.vanillaUvSig.get(gender);
    if (hit) return hit;
    const body = await resolveBody(this.ctx, { gender });
    const gltf = await glbToGltf(body.meshGlb);
    const meshes: THREE.SkinnedMesh[] = [];
    gltf.scene.traverse((o) => { const sm = o as THREE.SkinnedMesh; if (sm.isSkinnedMesh || (o as THREE.Mesh).isMesh) meshes.push(o as THREE.SkinnedMesh); });
    const sig = this.uvSignature(meshes);
    this.vanillaUvSig.set(gender, sig);
    return sig;
  }

  uvVerdict(): { score: number; compatible: boolean } | null { return this.uvVerdictVal; }

  async loadBody(gender: 'male' | 'female' = this.gender, bodySource?: unknown) {
    if (this.active.animal) return;
    return this.withActorAsync(this.active, () => this.loadBodyInner(gender, bodySource));
  }
  async loadAnimal(id: string, body: { meshGlb: Uint8Array; texture: Uint8Array | null }) {
    const a = this.actorById(id); if (!a?.animal) return;
    return this.withActorAsync(a, async () => {
      const tex = body.texture ? await bytesToTexture(body.texture, false) : this.white();
      const root = await this.loadSkinnedRoot(body.meshGlb, tex, null, false);
      this.bodyRest = boneRestMap(root);
      this.bodySkel = captureSkeletonBind(root);
      this.propRest.clear(); this.propClipRel.clear(); this.bodyBones.clear();
      this.rigs.removeKind('body');
      this.rigs.add('body', root);
      root.updateMatrixWorld(true);
      this.bodyMeshes = [];
      root.traverse((o) => { const sm = o as THREE.SkinnedMesh; if (sm.isSkinnedMesh) this.bodyMeshes.push(sm); });
      this.groundToClip();
      const box = this.measureBodyBounds();
      if (box) this.fitFootprint(a, box);
      this.emitActors();
    });
  }
  private fitFootprint(a: Actor, box: THREE.Box3) {
    const s = box.getSize(new THREE.Vector3());
    const k = Math.max(0.25, Math.max(s.x, s.z) / a.charScale / 0.8);
    for (const m of [a.shadow, a.ring]) {
      if (!m) continue;
      const prev = (m.userData.footprint as number | undefined) ?? 1;
      m.geometry.scale(k / prev, k / prev, k / prev);
      m.userData.footprint = k;
    }
  }
  async playActorClip(id: string, clip: Clip) {
    const a = this.actorById(id); if (!a) return;
    await this.withActorAsync(a, () => this.playClipInner(clip));
    this.emitActors();
  }
  async setAnimalTexture(id: string, texture: string | null, bytes: Uint8Array | null) {
    const a = this.actorById(id); if (!a?.animal) return;
    const tex = bytes ? await bytesToTexture(bytes, false) : this.white();
    a.animal.texture = texture;
    this.withActor(a, () => this.setBodyTexture(tex));
    this.emitActors();
  }
  setActorScale(id: string, scale: number) {
    const a = this.actorById(id); if (!a) return;
    this.withActor(a, () => this.setCharScale(scale));
    this.emitActors();
  }
  private async loadBodyInner(gender: 'male' | 'female', bodySource?: unknown) {
    const a = this.active, seq = ++a.bodySeq;
    this.gender = gender;
    const opts = { gender, bodySource, textureSource: this.textureSource } as unknown as { gender?: string };
    const body = await resolveBody(this.ctx, opts);
    if (a.bodySeq !== seq) return;
    const tex = await bytesToTexture(body.skinTexture, false);
    const root = await this.loadSkinnedRoot(body.meshGlb, tex, null, false);
    if (a.bodySeq !== seq) return;
    this.gender = gender;
    this.currentBody = { skinTexture: body.skinTexture };
    this.bodyRest = boneRestMap(root);
    this.propRest.clear(); this.propClipRel.clear();
    for (const p of CharacterEngine.PROP_BONES) { const b = root.getObjectByName(p.bone); if (b) this.propRest.set(p.bone, { quat: b.quaternion.clone(), pos: b.position.clone() }); }
    this.bodySkel = captureSkeletonBind(root);
    this.active.bodyRestTree = restTreeOf(root);
    const hadBody = !!this.rigs.bodyRig();
    this.clearBodyAttachments();
    this.rigs.removeKind('body');
    this.rigs.add('body', root);
    root.updateMatrixWorld(true);
    this.bodyMeshes = [];
    root.traverse((o) => { const sm = o as THREE.SkinnedMesh; if (sm.isSkinnedMesh) this.bodyMeshes.push(sm); });
    this.detectDressMeshes();
    for (const r of this.rigs.rigs) if (r.kind !== 'body') this.bindToBody(r.root);
    this.groundToClip();
    root.updateMatrixWorld(true);
    const box = this.measureBodyBounds()!;
    const c = box.getCenter(new THREE.Vector3());
    if (!hadBody && this.actors.length === 1) {
      const s = box.getSize(new THREE.Vector3());
      this.orbit.setTarget(new THREE.Vector3(c.x, c.y, c.z));
      this.orbit.state.radius = this.fitDistance(s.y);
      this.orbit.apply();
    }
    if (this.rigs.clip) this.groundToClip();
    await this.recompositeBody();
    this.uvVerdictVal = null;
    if ((bodySource as { isMod?: boolean } | undefined)?.isMod) {
      try {
        const van = await this.vanillaUvSignature(gender);
        const mod = this.uvSignature(this.bodyMeshes);
        let inter = 0; for (const c of mod) if (van.has(c)) inter++;
        const union = van.size + mod.size - inter;
        const score = union ? inter / union : 1;
        this.uvVerdictVal = { score, compatible: score >= CharacterEngine.UV_COMPAT_MIN };
      } catch { this.uvVerdictVal = null; }
    }
  }

  private skinnedMinY(): number {
    let m = Infinity;
    const v = new THREE.Vector3();
    for (const sm of this.bodyMeshes) {
      const pos = sm.geometry.getAttribute('position');
      if (!pos) continue;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos as THREE.BufferAttribute, i);
        sm.applyBoneTransform(i, v);
        v.applyMatrix4(sm.matrixWorld);
        if (v.y < m) m = v.y;
      }
    }
    return m;
  }

  private groundToClip() {
    const body = this.rigs.bodyRig();
    if (!body || !this.bodyMeshes.length) return;
    const hasClip = !!this.rigs.clip;
    const saved = this.rigs.time();
    const dur = this.rigs.duration() || 1;
    const K = hasClip ? 10 : 0;
    let minY = Infinity;
    for (let i = 0; i <= K; i++) {
      if (hasClip) this.rigs.setTime((i / Math.max(K, 1)) * dur);
      body.root.updateMatrixWorld(true);
      const y = this.skinnedMinY();
      if (y < minY) minY = y;
    }
    if (hasClip) { this.rigs.setTime(saved); body.root.updateMatrixWorld(true); }
    if (!Number.isFinite(minY)) return;
    this.rigs.setGroundOffset(this.rigs.groundOffset - (minY - this.active.root.position.y));
  }

  private measureBodyBounds(): THREE.Box3 | null {
    const root = this.rigs.bodyRig()?.root;
    if (!root) { this.bodyBounds = null; return null; }
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    const c = box.getCenter(new THREE.Vector3());
    this.bodyBounds = { minY: box.min.y, maxY: box.max.y, cx: c.x, cz: c.z };
    return box;
  }

  charScaleValue() { return this.charScale; }
  heldWorldSizeOn() { return this.heldWorldSize; }

  setCharScale(scale: number) {
    const s = Math.min(CharacterEngine.SCALE_MAX, Math.max(CharacterEngine.SCALE_MIN, scale));
    const prev = this.charScale;
    if (Math.abs(s - prev) < 1e-6) return;
    this.charScale = s;
    this.rigs.setScale(s);
    this.shadow?.scale.setScalar(s);
    this.active.ring?.scale.setScalar(s);
    this.applyHeldScales();
    this.rigs.setGroundOffset(this.rigs.groundOffset * (s / prev));
    this.measureBodyBounds();
  }

  setHeldWorldSize(on: boolean) { if (this.heldWorldSize === on) return; this.heldWorldSize = on; this.applyHeldScales(); }

  private applyHeldGrip(h: HeldEntry) {
    const k = this.heldWorldSize ? 1 / this.charScale : 1;
    h.holder.matrix.makeScale(k, k, k).multiply(h.gripMatrix);
    h.holder.updateMatrixWorld(true);
  }
  private applyHeldScales() { for (const h of this.held.values()) this.applyHeldGrip(h); }

  async setSkin(tone: string) {
    if (!this.currentBody) return;
    const tex = await resolveSkinTexture(this.ctx, tone, this.textureSource);
    if (!tex) return;
    this.currentBody.skinTexture = tex.bytes;
    await this.recompositeBody();
  }

  async playClipBytes(glb: Uint8Array, format: string, name: string, src: Uint8Array | null = null) {
    return this.withActorAsync(this.active, () => this.playClipInner({ id: name, name, format, rel: name }, { glb, src }));
  }

  async playClip(clip: Clip) {
    return this.withActorAsync(this.active, () => this.playClipInner(clip));
  }
  private async playClipInner(clip: Clip, bytes?: { glb: Uint8Array; src?: Uint8Array | null }) {
    const a = this.active;
    a.loadingClip = true;
    try { await this.loadClip(clip, bytes); } finally { a.loadingClip = false; }
  }
  private async loadClip(clip: Clip, bytes?: { glb: Uint8Array; src?: Uint8Array | null }) {
    this.active.spanSecCache = null; this.active.seqLayout = null;
    const baked = this.bakedLimbs();
    this.syncCurrentToProject();
    const out = this.editClipKey ? this.project.get(this.editClipKey) : undefined; if (out && baked.size) out.baked = baked;
    if (this.editMode) this.exitEditMode();
    this.editClipKey = null; this.currentClip = null;
    if (this.boneBase.size) this.restoreBase();
    this.boneBase.clear(); this.propClipRel.clear(); this.poleTargets.clear();
    this.boneKeys.clear(); this.liveEdits.clear(); this.grips.clear();
    const r = bytes ?? await resolveClip(this.ctx, clip);
    if ('error' in r && r.error) throw new Error(r.error);
    const conv = bytes ? null : await this.convertedX(clip);
    this.editText = conv ? conv.text : clip.format === 'x' && r.src ? new TextDecoder().decode(r.src) : null;
    this.framesCache = null; this.active.spanSecCache = null;
    this.editClipName = clip.name;
    this.editClipKey = clip.rel || clip.name; this.currentClip = clip;
    const saved = this.project.get(this.editClipKey);
    this.lengthScale = saved?.lengthScale ?? 1; this.clipEnd = saved?.clipEnd ?? null; this.freezeAt = saved?.freezeAt ?? null;
    if (saved) for (const [n, k] of saved.keys) this.boneKeys.set(n, this.cloneKeys(k));
    if (saved?.grips) this.grips = this.cloneGrips(saved.grips);
    const gltf = await glbToGltf(conv ? conv.glb : r.glb);
    if (!gltf.animations?.length) throw new Error('no animation in ' + clip.name);
    const norm = normaliseClip(gltf.animations[0], conv ? 'x' : clip.format, { clipScene: gltf.scene, bodySkel: this.bodySkel ?? undefined, clipRest: boneRestMap(gltf.scene), bodyRest: this.bodyRest });
    this.rigs.setClip(norm);
    this.framesCache = null; this.active.spanSecCache = null;
    const bodyRoot = this.rigs.bodyRig()?.root;
    if (norm.propMeta && bodyRoot) {
      const propTracks = retargetAttachments(norm.propMeta, bodyRoot, (t) => this.rigs.setTime(t));
      if (propTracks.length) { norm.clip.tracks.push(...propTracks); this.rigs.setClip(norm); }
    }
    this.groundToClip();
    this.rigs.restart();
    this.playing = true;
    this.finished = false;
    if (this.clipHasBoneEdits()) { this.buildBoneMap(); this.captureBoneBase(); }
    const tag = conv ? ` (${clip.format} as .x)` : norm.best ? '' : (clip.format === 'fbx' ? ' (fbx, best-effort)' : ` (${clip.format}, retargeted)`);
    this.onClipName?.(clip.name + tag);
  }

  private xTemplate: Promise<{ header: string; nodes: XTemplateNode[] } | null> | null = null;
  private xConverted = new WeakMap<THREE.Object3D, Map<string, Promise<XConversion | null>>>();
  private loadXTemplate() {
    if (!this.xTemplate) this.xTemplate = (async () => {
      const r = await resolveClipSource(this.ctx, { id: X_TEMPLATE_REL, name: 'Bob_Idle', format: 'x', rel: X_TEMPLATE_REL });
      if (!r?.src) return null;
      const text = new TextDecoder().decode(r.src);
      return { header: xTemplateHeader(text), nodes: xTemplateNodes(text) };
    })().catch(() => null).then((t) => { if (!t) this.xTemplate = null; return t; });
    return this.xTemplate;
  }
  private convertedX(clip: Clip): Promise<XConversion | null> {
    const a = this.active, tree = a.bodyRestTree, skel = a.bodySkel;
    if (!tree || !skel || a.animal || !CONVERTIBLE_CLIP_FORMATS.has(String(clip.format).toLowerCase())) return Promise.resolve(null);
    let byRel = this.xConverted.get(tree);
    if (!byRel) { byRel = new Map(); this.xConverted.set(tree, byRel); }
    const key = clip.rel || clip.name;
    let p = byRel.get(key);
    if (!p) {
      p = this.convertClipToX(clip, tree, skel, a.bodyRest).catch((e) => { console.warn(`${clip.name}: .x conversion failed`, e); return null; });
      byRel.set(key, p);
    }
    return p;
  }
  private async convertClipToX(clip: Clip, tree: THREE.Object3D, bodySkel: SkeletonBind, bodyRest: Map<string, THREE.Quaternion>): Promise<XConversion | null> {
    const tpl = await this.loadXTemplate();
    if (!tpl) return null;
    const r = await resolveClip(this.ctx, clip);
    if (r.error || !r.glb) return null;
    const gltf = await glbToGltf(r.glb);
    const src = gltf.animations?.[0];
    if (!src) return null;
    const norm = normaliseClip(src, clip.format, { clipScene: gltf.scene, bodySkel, clipRest: boneRestMap(gltf.scene), bodyRest });
    const body = tree.clone();
    type Bind = { node: THREE.Object3D; prop: string; interp: THREE.Interpolant };
    const bindTracks = (tracks: THREE.KeyframeTrack[]): Bind[] => tracks.flatMap((t) => {
      const dot = t.name.lastIndexOf('.'), node = body.getObjectByName(t.name.slice(0, dot)), prop = t.name.slice(dot + 1);
      return node && (prop === 'quaternion' || prop === 'position' || prop === 'scale') ? [{ node, prop, interp: t.createInterpolant() }] : [];
    });
    let binds = bindTracks(norm.clip.tracks);
    const poseAt = (time: number) => {
      for (const b of binds) {
        const v = b.interp.evaluate(time) as unknown as ArrayLike<number>;
        if (b.prop === 'quaternion') b.node.quaternion.set(v[0], v[1], v[2], v[3]);
        else (b.prop === 'position' ? b.node.position : b.node.scale).set(v[0], v[1], v[2]);
      }
      body.updateMatrixWorld(true);
    };
    const tracks = [...norm.clip.tracks];
    if (norm.propMeta) { const pt = retargetAttachments(norm.propMeta, body, poseAt); tracks.push(...pt); binds = binds.concat(bindTracks(pt)); }
    const keyed = new Set(binds.map((b) => b.node));
    const nodes = tpl.nodes.map((tn) => ({ tn, node: body.getObjectByName(tn.name) ?? null }));
    if (!nodes.some((n) => n.node && keyed.has(n.node))) return null;
    const tps = 4800, step = tps / 30, end = Math.max(step, Math.round(Math.max(0, ...tracks.map((t) => t.times[t.times.length - 1] ?? 0), norm.clip.duration) * tps));
    const ticks: number[] = [];
    for (let t = 0; t < end; t += step) ticks.push(t);
    ticks.push(end);
    const at = ticks.map((t) => t / tps);
    const written = new Set(nodes.map((n) => n.node).filter((o): o is THREE.Object3D => !!o));
    const turn = norm.rootRotationX ? new THREE.Matrix4().makeRotationAxis(X_AXIS, norm.rootRotationX) : null;
    const isTop = (o: THREE.Object3D) => { for (let a = o.parent; a; a = a.parent) if (written.has(a)) return false; return true; };
    const out = nodes.map(({ tn, node }) => ({ tn, node, live: !!node && keyed.has(node), fold: !!turn && !!node && isTop(node), keys: { name: tn.name, ticks: [], r: [], s: [], t: [] } as XNodeKeys }));
    const m = new THREE.Matrix4(), f = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    for (let i = 0; i < at.length; i++) {
      poseAt(at[i]);
      const edge = i === 0 || i === at.length - 1;
      for (const o of out) {
        if (!o.live && !edge) continue;
        const k = o.keys;
        k.ticks.push(ticks[i]);
        if (!o.node) { k.r.push([...o.tn.r] as Quat); k.s.push([...o.tn.s] as XVec3); k.t.push([...o.tn.t] as XVec3); continue; }
        m.compose(o.node.position, o.node.quaternion, o.node.scale);
        if (o.fold && turn && o.node.parent) { const pw = o.node.parent.matrixWorld; m.premultiply(f.copy(pw).invert().multiply(turn).multiply(pw)); }
        m.decompose(p, q, s);
        k.r.push(appQuatToX(q.x, q.y, q.z, q.w)); k.s.push([s.x, s.y, s.z]); k.t.push(appVecToX(p.x, p.y, p.z));
      }
    }
    const setName = clip.name.replace(/[^A-Za-z0-9_]/g, '_') || 'Converted';
    const text = writeXClip(tpl.header, setName, out.map((o) => o.keys), tps);
    const conv = this.ctx.converter as { convertToGlb(bytes: Uint8Array, format: string): Promise<Uint8Array> };
    return { text, glb: await conv.convertToGlb(new TextEncoder().encode(text), 'x') };
  }
  private async sequenceText(it: SeqItem): Promise<string> {
    if (it.edit) return (await this.bakeClipEdit(it.clip, it.edit)).text;
    const rel = it.clip.rel || it.clip.name, e = this.project.get(rel);
    if (e && (e.keys.size || e.lengthScale !== 1 || e.clipEnd != null || e.freezeAt != null)) {
      const r = await this.bakeAll(undefined, { only: [rel] });
      const f = r.files.find((x) => x.rel === rel); if (f) return f.text;
      if (r.errors.length) throw new Error(r.errors[0]);
    }
    const t = await this.sourceXText(it.clip);
    if (!t) throw new Error(`${it.label}: could not read it as an .x clip`);
    return t;
  }
  private async sequenceClip(it: SeqItem): Promise<THREE.AnimationClip> {
    const conv = this.ctx.converter as { convertToGlb(bytes: Uint8Array, format: string): Promise<Uint8Array> };
    const gltf = await glbToGltf(await conv.convertToGlb(new TextEncoder().encode(await this.sequenceText(it)), 'x'));
    const src = gltf.animations?.[0];
    if (!src) throw new Error(`${it.label}: no animation`);
    return normaliseClip(src, 'x').clip;
  }
  private stitchSequence(clips: THREE.AnimationClip[], items: SeqItem[]): { clip: THREE.AnimationClip; segments: SeqSegment[] } {
    const rest = this.active.bodyRestTree;
    const segments: SeqSegment[] = [];
    let total = 0;
    items.forEach((it, i) => {
      const dur = Math.max(1e-3, clips[i].duration) * Math.max(1, Math.round(it.loops || 1));
      segments.push({ label: it.label, start: total, dur, blend: i ? Math.max(0, Math.min(it.blend || 0, dur)) : 0 });
      total += dur;
    });
    const interps = clips.map((c) => new Map(c.tracks.map((t) => [t.name, t.createInterpolant()])));
    const restOf = (name: string): number[] | null => {
      const dot = name.lastIndexOf('.'), node = rest?.getObjectByName(name.slice(0, dot)), p = name.slice(dot + 1);
      if (!node) return null;
      return p === 'quaternion' ? node.quaternion.toArray() : p === 'position' ? node.position.toArray() : p === 'scale' ? node.scale.toArray() : null;
    };
    const localTime = (i: number, T: number) => {
      const s = segments[i], len = clips[i].duration, u = T - s.start;
      return u >= s.dur ? len : len > 0 ? Math.max(0, u) % len : 0;
    };
    const valueOf = (i: number, name: string, T: number) => { const ip = interps[i].get(name); return ip ? Array.from(ip.evaluate(localTime(i, T)) as ArrayLike<number>) : restOf(name); };
    const times = new Set<number>([total]);
    for (let k = 0; k / 30 < total; k++) times.add(k / 30);
    for (const s of segments) { times.add(s.start); times.add(s.start + s.blend); }
    const sorted = [...times].filter((t) => t >= 0 && t <= total).sort((a, b) => a - b);
    const names = [...new Set(clips.flatMap((c) => c.tracks.map((t) => t.name)))];
    const tracks: THREE.KeyframeTrack[] = [];
    const q = [0, 0, 0, 1];
    for (const name of names) {
      const quat = name.endsWith('.quaternion'), vals: number[] = [];
      let ok = true;
      for (const T of sorted) {
        let i = segments.length - 1; while (i > 0 && T < segments[i].start) i--;
        const cur = valueOf(i, name, T); if (!cur) { ok = false; break; }
        const s = segments[i];
        if (i > 0 && s.blend > 0 && T < s.start + s.blend) {
          const prev = valueOf(i - 1, name, s.start), w = (T - s.start) / s.blend;
          if (prev) {
            if (quat) { THREE.Quaternion.slerpFlat(q, 0, prev, 0, cur, 0, w); vals.push(...q); continue; }
            vals.push(...prev.map((v, k) => v + (cur[k] - v) * w)); continue;
          }
        }
        vals.push(...cur);
      }
      if (!ok) continue;
      tracks.push(quat ? new THREE.QuaternionKeyframeTrack(name, sorted, vals) : new THREE.VectorKeyframeTrack(name, sorted, vals));
    }
    return { clip: new THREE.AnimationClip('Sequence', total, tracks), segments };
  }
  async playSequence(items: SeqItem[]): Promise<SeqSegment[]> {
    return this.withActorAsync(this.active, async () => {
      const a = this.active;
      if (!items.length) throw new Error('add animations to the sequence first');
      if (a.animal || !a.bodyRestTree) throw new Error('sequences play on a survivor');
      this.syncCurrentToProject();
      const clips: THREE.AnimationClip[] = [];
      for (const it of items) clips.push(await this.sequenceClip(it));
      const { clip, segments } = this.stitchSequence(clips, items);
      a.loadingClip = true;
      try {
        const baked = this.bakedLimbs();
        this.syncCurrentToProject();
        const out = this.editClipKey ? this.project.get(this.editClipKey) : undefined; if (out && baked.size) out.baked = baked;
        if (this.editMode) this.exitEditMode();
        this.editClipKey = null; this.currentClip = null;
        if (this.boneBase.size) this.restoreBase();
        this.boneBase.clear(); this.propClipRel.clear(); this.poleTargets.clear();
        this.boneKeys.clear(); this.liveEdits.clear(); this.grips.clear();
        this.editText = null; this.editClipName = 'Sequence'; this.lengthScale = 1; this.clipEnd = null; this.freezeAt = null; this.holdTick = null;
        this.rigs.setClip({ clip, rootRotationX: 0, best: true });
        this.framesCache = null; a.spanSecCache = null;
        this.groundToClip();
        this.rigs.restart();
        this.playing = true; this.finished = false;
        a.seqLayout = segments;
        this.onClipName?.(`Sequence: ${items.map((i) => i.label).join(' > ')}`);
      } finally { a.loadingClip = false; }
      return segments;
    });
  }
  sequenceLayout(): SeqSegment[] | null { return this.active.seqLayout; }
  sequenceTime(): number { return this.active.seqLayout ? this.rigs.time() : 0; }
  private async sourceXText(clip: Clip): Promise<string | null> {
    if (String(clip.format).toLowerCase() === 'x') { const r = await resolveClipSource(this.ctx, clip); return r?.src ? new TextDecoder().decode(r.src) : null; }
    return (await this.convertedX(clip))?.text ?? null;
  }

  togglePlay() { if (this.finished) { this.replay(); return true; } this.playing = !this.playing; return this.playing; }
  isPlaying() { return this.playing; }

  canEditClip(): boolean { return !!this.editText && !this.active.animal; }
  isEditing(): boolean { return this.editMode; }
  enterEditMode() {
    if (!this.canEditClip() || this.editMode) return;
    this.editMode = true;
    this.playing = false; this.finished = false; this.onPlaying?.(false);
    this.gizmo?.detach();
    this.buildBoneMap();
    if (this.boneBase.size) this.restoreBase();
    this.rigs.repose(this.rigs.time());
    this.propClipRel.clear();
    this.captureBoneBase();
    this.applyBoneOverrides();
    this.setupOverlay(true);
    this.editActor = this.active;
    this.updateBoneHighlight();
    this.onEditState?.({ active: true, clip: this.editClipName, editable: true, bones: this.handleList().map((h) => h.bone) });
  }
  private retargetEditTo(a: Actor) {
    this.setupOverlay(false);
    this.hoverBone = null; this.drag = null; this.dragBefore = null;
    if (!a.editText || a.animal) { this.editMode = false; this.editActor = null; return; }
    this.buildBoneMap();
    if (this.boneBase.size) this.restoreBase();
    this.rigs.setTime(this.rigs.time());
    this.propClipRel.clear();
    this.captureBoneBase();
    this.applyBoneOverrides();
    this.setupOverlay(true);
    this.editActor = a;
    this.updateBoneHighlight();
  }
  exitEditMode() {
    if (!this.editMode) return;
    if (this.boneModal) { this.boneModal = null; this.orbit.enabled = true; this.dragBefore = null; this.onModalChange?.(null); }
    this.editMode = false;
    this.editActor = null;
    this.setupOverlay(false);
    this.hoverBone = null; this.drag = null; this.renderer.domElement.style.cursor = '';
    if (this.marquee?.bones) { this.marquee = null; this.onMarquee?.(null); this.orbit.enabled = true; }
    this.editDownEmpty = null; this.editToggleOff = null;
    this.selectedBones = []; this.onBoneSelect?.([]);
    this.restoreBase(); this.rigs.repose(this.rigs.time());
    if (this.clipHasBoneEdits()) { this.captureBoneBase(); this.applyBoneOverrides(); this.playing = true; this.finished = false; this.onPlaying?.(true); }
    else this.rigs.bodyRig()?.root.updateMatrixWorld(true);
    this.onEditState?.({ active: false, clip: this.editClipName, editable: this.canEditClip(), bones: [] });
  }
  private previewActive(): boolean { return !this.editMode && this.clipHasBoneEdits(); }
  private clipHasBoneEdits(): boolean {
    if (this.boneKeys.size > 0 || this.grips.size > 0) return true;
    const name = this.editClipName ?? '';
    for (const s of this.setDeltas) if ((s.match === '*' || name.startsWith(s.match)) && s.keys.size) return true;
    return false;
  }
  private buildBoneMap() {
    this.bodyBones.clear();
    const root = this.rigs.bodyRig()?.root; if (!root) return;
    root.updateMatrixWorld(true);
    root.traverse((o) => { const b = o as THREE.Bone; if (b.isBone && b.name) this.bodyBones.set(b.name, b); });
    for (const p of CharacterEngine.PROP_BONES) if (!this.bodyBones.has(p.bone)) { const o = root.getObjectByName(p.bone); if (o) this.bodyBones.set(p.bone, o as THREE.Bone); }
    for (const n of CharacterEngine.ROOT_NODES) if (!this.bodyBones.has(n)) { const o = root.getObjectByName(n); if (o) this.bodyBones.set(n, o as THREE.Bone); }
  }
  private captureBoneBase() {
    this.boneBase.clear();
    this.poleTargets.clear();
    for (const [name, bone] of this.bodyBones) {
      const rest = this.propRest.get(name);
      if (rest && !this.propFollowOf(name)) this.boneBase.set(name, { quat: rest.quat.clone(), pos: rest.pos.clone() });
      else this.boneBase.set(name, { quat: bone.quaternion.clone(), pos: bone.position.clone() });
    }
    const root = this.rigs.bodyRig()?.root;
    if (root) {
      root.updateMatrixWorld(true);
      const rel = new THREE.Matrix4();
      for (const [prop, hand] of CharacterEngine.PROP_HAND) {
        if (!this.propFollowOf(prop)) continue;
        const pb = this.bodyBones.get(prop), hb = this.bodyBones.get(hand);
        if (!pb || !hb) continue;
        rel.copy(hb.matrixWorld).invert().multiply(pb.matrixWorld);
        if (!this.clipAnimatesProp(prop)) rel.setPosition(0, 0, 0);
        this.propClipRel.set(prop, rel.clone());
      }
    }
  }
  private restoreBase() {
    for (const [name, bone] of this.bodyBones) { const b = this.boneBase.get(name); if (b) { bone.quaternion.copy(b.quat); bone.position.copy(b.pos); } }
  }
  private origTickRange(): [number, number] {
    if (!this.editText) return [0, Math.round(this.rigs.duration() * 4800)];
    try { return clipTickSpan(this.editText, this.editSetName()); } catch { return [0, 0]; }
  }
  private scaledEnd(): number { const [lo, hi] = this.origTickRange(); return Math.round(lo + (hi - lo) * this.lengthScale); }
  private clipTickRange(): [number, number] { const [lo] = this.origTickRange(); return [lo, this.clipEnd ?? this.scaledEnd()]; }
  currentTick(): number {
    const [lo, hi] = this.clipTickRange(), se = this.scaledEnd(), dur = this.rigs.duration();
    if (this.holdTick != null) return Math.round(Math.max(lo, Math.min(this.holdTick, hi)));
    const af = dur > 1e-6 ? Math.max(0, Math.min(1, this.rigs.time() / dur)) : 0;
    return Math.round(Math.min(lo + af * (se - lo), hi));
  }
  playheadFrac(): number {
    const [lo, hi] = this.clipTickRange(); if (hi <= lo) return 0;
    const t = Math.max(lo, Math.min(hi, this.snapTick(this.currentTick())));
    return Math.max(0, Math.min(1, (t - lo) / (hi - lo)));
  }
  private sampleList(keys: BoneKey[], tick: number): { rot: THREE.Quaternion; pos: THREE.Vector3 } {
    if (keys.length === 1 || tick <= keys[0].tick) return keys[0];
    const last = keys[keys.length - 1]; if (tick >= last.tick) return last;
    return sampleBone(keys, tick);
  }
  private sampleBoneDelta(name: string, tick: number): { rot: THREE.Quaternion; pos: THREE.Vector3 } | null {
    const pend = this.liveEdits.get(name); if (pend) return pend;
    const keys = this.boneKeys.get(name) ?? this.matchingSetKeys(this.editClipName ?? '', name);
    return keys && keys.length ? this.sampleList(keys, tick) : null;
  }
  private matchingSetKeys(clipName: string, bone: string): BoneKey[] | null {
    for (let i = this.setDeltas.length - 1; i >= 0; i--) { const s = this.setDeltas[i]; if ((s.match === '*' || clipName.startsWith(s.match)) && s.keys.has(bone)) return s.keys.get(bone)!; }
    return null;
  }
  private mergedKeysForClip(clipName: string, perClip: Map<string, BoneKey[]>): Map<string, BoneKey[]> {
    const merged = new Map<string, BoneKey[]>();
    for (const s of this.setDeltas) if (s.match === '*' || clipName.startsWith(s.match)) for (const [bone, keys] of s.keys) merged.set(bone, keys);
    for (const [bone, keys] of perClip) merged.set(bone, keys);
    return merged;
  }
  private keyIsIdentity(rot: THREE.Quaternion, pos: THREE.Vector3): boolean { return Math.abs(rot.w) > 0.9999995 && pos.lengthSq() < 1e-12; }
  private editFrames(): number[] {
    const own = this.clipFramesUnfiltered(), [lo, hi] = this.clipTickRange();
    const out = own.filter((t) => t <= hi);
    if (own.length < 2) return out;
    const last = own[own.length - 1], step = (last - lo) / (own.length - 1);
    for (let j = own.length; step > 0; j++) { const t = Math.round(lo + j * step); if (t > hi) break; if (t > last) out.push(t); }
    return out;
  }
  private editFramesCached(): number[] { if (this.framesCache == null) this.framesCache = this.editFrames(); return this.framesCache; }
  snapTick(tick: number): number {
    const [lo, hi] = this.clipTickRange(), cands = this.editFramesCached().concat([lo, hi]);
    return cands.length ? cands.reduce((b, x) => Math.abs(x - tick) < Math.abs(b - tick) ? x : b, cands[0]) : Math.round(tick);
  }
  private setKey(name: string, tick: number, rot: THREE.Quaternion, pos: THREE.Vector3, keepIdentity = false, auto = false, knee?: number) {
    tick = this.snapTick(tick);
    const list = this.boneKeys.get(name) ?? [];
    const i = list.findIndex((x) => x.tick === tick);
    const isAuto = auto ? (i >= 0 ? list[i].auto === true : true) : false;
    const k: BoneKey = { ...(i >= 0 ? copyCurve(list[i]) : {}), tick, rot: rot.clone(), pos: pos.clone(), auto: isAuto, pole: knee !== undefined || (auto && i >= 0 && list[i].pole === true), knee: knee ?? (auto && i >= 0 ? list[i].knee : undefined) };
    if (i >= 0) list[i] = k; else { list.push(k); list.sort((a, b) => a.tick - b.tick); }
    if (!keepIdentity && list.length === 1 && this.keyIsIdentity(k.rot, k.pos)) this.boneKeys.delete(name); else this.boneKeys.set(name, list);
  }
  private writeEdit(name: string, rot: THREE.Quaternion, pos: THREE.Vector3, auto = false, knee?: number) {
    if (!auto && knee === undefined) for (const c of [CharacterEngine.R_LEG, CharacterEngine.L_LEG, CharacterEngine.R_ARM, CharacterEngine.L_ARM]) if (c.includes(name)) this.plantAnchors.delete(c[2]);
    if (this.autoKey) {
      const first = !this.boneKeys.has(name);
      this.liveEdits.delete(name); this.setKey(name, this.currentTick(), rot, pos, false, auto, knee);
      if (first && this.boneKeys.has(name)) this.addEndpointAnchors(name, auto);
    }
    else if (this.keyIsIdentity(rot, pos)) this.liveEdits.delete(name);
    else this.liveEdits.set(name, { rot: rot.clone(), pos: pos.clone() });
  }
  private addEndpointAnchors(name: string, auto = false) {
    if (!this.autoEndpoints) return;
    const [lo, hi] = this.clipTickRange(); if (hi <= lo) return;
    const has = (t: number) => (this.boneKeys.get(name) ?? []).some((k) => k.tick === t);
    if (!has(lo)) this.setKey(name, lo, new THREE.Quaternion(), new THREE.Vector3(), true, auto);
    if (!has(hi)) this.setKey(name, hi, new THREE.Quaternion(), new THREE.Vector3(), true, auto);
  }
  autoEndpointsOn(): boolean { return this.autoEndpoints; }
  setAutoEndpoints(on: boolean) { this.autoEndpoints = on; }
  private effectiveKeyList(name: string, tick: number): BoneKey[] {
    const base = this.boneKeys.get(name) ?? [], pend = this.liveEdits.get(name);
    if (!pend) return base;
    return base.filter((k) => k.tick !== tick).concat([{ tick, rot: pend.rot.clone(), pos: pend.pos.clone() }]).sort((a, b) => a.tick - b.tick);
  }
  private applyBoneOverrides() {
    const tick = this.playing ? this.currentTick() : this.snapTick(this.currentTick());
    if (!this.limbSampling) this.refreshLimbTargets();
    for (const [name, bone] of this.bodyBones) {
      const base = this.boneBase.get(name); if (!base) continue;
      const d = this.sampleBoneDelta(name, tick);
      if (d) { bone.quaternion.copy(base.quat).multiply(d.rot); bone.position.copy(base.pos).add(d.pos); }
      else { bone.quaternion.copy(base.quat); bone.position.copy(base.pos); }
    }
    this.applyPlantLocks(tick);
    this.posePropFollow();
    if (this.applyGrips(tick)) this.posePropFollow();
    this.syncEditRigsToBody();
    if (!this.editActor || this.editActor === this.active) this.updateBoneHighlight();
  }
  private lockedChains(): string[][] {
    return [CharacterEngine.R_LEG, CharacterEngine.L_LEG, CharacterEngine.R_ARM, CharacterEngine.L_ARM].filter((chain) =>
      chain.every((n) => this.bodyBones.has(n) && !this.liveEdits.has(n) && (this.boneKeys.get(n)?.length ?? 0) > 0 && this.boneKeys.get(n)!.every((k) => k.auto || k.pole)));
  }
  private baseWorldOf(name: string): THREE.Matrix4 {
    const path: THREE.Object3D[] = [];
    let o: THREE.Object3D | null = this.bodyBones.get(name) ?? null;
    while (o && this.bodyBones.get(o.name) === o) { path.push(o); o = o.parent; }
    const m = o ? o.matrixWorld.clone() : new THREE.Matrix4(), local = new THREE.Matrix4();
    for (let i = path.length - 1; i >= 0; i--) { const b = path[i], base = this.boneBase.get(b.name); m.multiply(local.compose(base?.pos ?? b.position, base?.quat ?? b.quaternion, b.scale)); }
    return m;
  }
  private basePoleAround(chain: string[], R: THREE.Vector3, T: THREE.Vector3): THREE.Vector3 {
    const at = (n: string) => new THREE.Vector3().setFromMatrixPosition(this.baseWorldOf(n));
    const d = this.computePoleDir(chain, at(chain[0]), T, at(chain[1])), axis = T.clone().sub(R).normalize();
    d.addScaledVector(axis, -d.dot(axis));
    return d.lengthSq() < 1e-9 ? this.characterForward() : d.normalize();
  }
  private kneeAngleOf(chain: string[]): number {
    const [R, M, E] = chain.map((n) => this.bodyBones.get(n)!.getWorldPosition(new THREE.Vector3()));
    const axis = E.clone().sub(R).normalize(), base = this.basePoleAround(chain, R, E), off = M.sub(R);
    off.addScaledVector(axis, -off.dot(axis));
    return off.lengthSq() < 1e-9 ? 0 : Math.atan2(new THREE.Vector3().crossVectors(base, off).dot(axis), base.dot(off));
  }
  private kneeAngleAt(chain: string[], tick: number): number {
    const pts = (this.boneKeys.get(chain[1]) ?? []).filter((k) => k.pole && k.knee != null).map((k) => [k.tick, k.knee!]);
    if (!pts.length) return 0;
    const [lo, hi] = this.clipTickRange();
    if (pts[0][0] > lo) pts.unshift([lo, 0]);
    if (pts[pts.length - 1][0] < hi) pts.push([hi, 0]);
    if (tick <= pts[0][0]) return pts[0][1];
    for (let i = 0; i < pts.length - 1; i++) {
      const [ta, va] = pts[i], [tb, vb] = pts[i + 1];
      if (tick <= tb) { const u = tb > ta ? (tick - ta) / (tb - ta) : 1; return va + (vb - va) * u * u * (3 - 2 * u); }
    }
    return pts[pts.length - 1][1];
  }
  private keyedChains(): string[][] {
    return [CharacterEngine.R_LEG, CharacterEngine.L_LEG, CharacterEngine.R_ARM, CharacterEngine.L_ARM].filter((chain) =>
      chain.every((n) => this.bodyBones.has(n) && !this.liveEdits.has(n)) && chain.some((n) => this.boneKeys.get(n)?.some((k) => !k.auto && !k.pole)));
  }
  private limbSampling = false;
  private limbCache = new WeakMap<object, { sig: number; targets: Map<string, LimbTrack> }>();
  private skelParentOf(name: string): THREE.Object3D | null {
    let o: THREE.Object3D | null = this.bodyBones.get(name) ?? null;
    while (o && this.bodyBones.get(o.name) === o) o = o.parent;
    return o;
  }
  private editSig(): number {
    let h = 0x811c9dc5;
    const mix = (v: number) => { h = Math.imul(h ^ (Math.round(v * 1e5) | 0), 16777619); };
    const str = (t: string) => { for (let i = 0; i < t.length; i++) mix(t.charCodeAt(i)); };
    const keys = (m: Map<string, BoneKey[]>) => { for (const [n, ks] of m) { str(n); for (const k of ks) { mix(k.tick); mix(k.rot.x); mix(k.rot.y); mix(k.rot.z); mix(k.rot.w); mix(k.pos.x); mix(k.pos.y); mix(k.pos.z); mix(k.auto ? 1 : 0); mix(k.pole ? 1 : 0); str(k.interp ?? ''); for (const c of Object.values(k.h ?? {})) { str(c.hl); str(c.hr); } } } };
    keys(this.boneKeys); for (const d of this.setDeltas) { str(d.match); keys(d.keys); }
    str(this.editClipKey ?? ''); mix(this.clipEnd ?? -1); mix(this.freezeAt ?? -1); mix(this.lengthScale);
    return h;
  }
  private refreshLimbTargets() {
    const chains = this.keyedChains();
    if (!chains.length || !this.rigs.clip) { this.limbCache.delete(this.active); return; }
    const sig = this.editSig(), cached = this.limbCache.get(this.active);
    if (cached && cached.sig === sig) return;
    const [lo, hi] = this.clipTickRange(), tracks = new Map<string, LimbTrack>();
    const ticksOf = (chain: string[]) => [...new Set(chain.flatMap((n) => (this.boneKeys.get(n) ?? []).map((k) => k.tick)))].filter((t) => t >= lo && t <= hi).sort((a, b) => a - b);
    for (const chain of chains) tracks.set(chain[2], { chain, ticks: ticksOf(chain), ease: [], smooth: [], d: [], q: [] });
    const back = this.samplingState(), wasPlaying = this.playing;
    this.playing = false; this.limbSampling = true;
    try {
      const all = [...new Set([...tracks.values()].flatMap((t) => t.ticks))].sort((a, b) => a - b);
      const P = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), bP = new THREE.Vector3(), bQ = new THREE.Quaternion();
      for (const t of all) {
        this.poseAtTick(t);
        for (const tr of tracks.values()) {
          const i = tr.ticks.indexOf(t); if (i < 0) continue;
          const o = this.skelParentOf(tr.chain[2]), inv = o ? o.matrixWorld.clone().invert() : new THREE.Matrix4();
          inv.clone().multiply(this.bodyBones.get(tr.chain[2])!.matrixWorld).decompose(P, Q, S);
          inv.clone().multiply(this.baseWorldOf(tr.chain[2])).decompose(bP, bQ, S);
          tr.d[i] = P.clone().sub(bP); tr.q[i] = Q.clone().multiply(bQ.clone().invert());
          const k = tr.chain.map((n) => this.boneKeys.get(n)?.find((x) => x.tick === t)).find((x) => !!x);
          tr.ease[i] = k?.interp;
          tr.smooth[i] = !!k?.h && Object.values(k.h).some((c) => c.hl === 'auto' || c.hr === 'auto');
        }
      }
    } finally { this.limbSampling = false; this.playing = wasPlaying; back(); }
    this.limbCache.set(this.active, { sig, targets: tracks });
  }
  private limbOffsetAt(tr: LimbTrack, tick: number): { d: THREE.Vector3; q: THREE.Quaternion } {
    const n = tr.ticks.length;
    if (tick <= tr.ticks[0] || n === 1) return { d: tr.d[0].clone(), q: tr.q[0].clone() };
    if (tick >= tr.ticks[n - 1]) return { d: tr.d[n - 1].clone(), q: tr.q[n - 1].clone() };
    let i = 0; while (i < n - 2 && tick > tr.ticks[i + 1]) i++;
    const h = Math.max(1e-6, tr.ticks[i + 1] - tr.ticks[i]), u = (tick - tr.ticks[i]) / h, e = tr.ease[i];
    if (e === 'constant') return { d: tr.d[i].clone(), q: tr.q[i].clone() };
    if (e === 'linear') return { d: tr.d[i].clone().lerp(tr.d[i + 1], u), q: tr.q[i].clone().slerp(tr.q[i + 1], u) };
    const slope = (j: number, v: (k: number) => number) => tr.smooth[j] && j > 0 && j < n - 1 ? (v(j + 1) - v(j - 1)) / Math.max(1e-6, tr.ticks[j + 1] - tr.ticks[j - 1]) : 0;
    const u2 = u * u, u3 = u2 * u, h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
    const herm = (v: (k: number) => number) => h00 * v(i) + h10 * h * slope(i, v) + h01 * v(i + 1) + h11 * h * slope(i + 1, v);
    const qs = tr.q.map((q) => q.clone()); for (let j = 1; j < n; j++) if (qs[j].dot(qs[j - 1]) < 0) qs[j].set(-qs[j].x, -qs[j].y, -qs[j].z, -qs[j].w);
    const d = new THREE.Vector3(herm((k) => tr.d[k].x), herm((k) => tr.d[k].y), herm((k) => tr.d[k].z));
    const q = new THREE.Quaternion(herm((k) => qs[k].x), herm((k) => qs[k].y), herm((k) => qs[k].z), herm((k) => qs[k].w)).normalize();
    return { d, q };
  }
  private applyPlantLocks(tick: number) {
    const chains = this.lockedChains(), keyed = this.limbSampling ? undefined : this.limbCache.get(this.active)?.targets;
    if (!chains.length && !keyed?.size) return;
    this.rigs.bodyRig()?.root.updateMatrixWorld(true);
    const T = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3();
    for (const tr of keyed?.values() ?? []) {
      const [up, mid, end] = tr.chain.map((n) => this.bodyBones.get(n)!); if (!up || !mid || !end || !tr.ticks.length) continue;
      const o = this.skelParentOf(tr.chain[2]), om = o ? o.matrixWorld : new THREE.Matrix4(), off = this.limbOffsetAt(tr, tick);
      new THREE.Matrix4().copy(om).invert().multiply(this.baseWorldOf(tr.chain[2])).decompose(T, Q, S);
      const target = new THREE.Matrix4().compose(T.add(off.d), off.q.multiply(Q), S);
      new THREE.Matrix4().multiplyMatrices(om, target).decompose(T, Q, S);
      const R = up.getWorldPosition(new THREE.Vector3()), M = mid.getWorldPosition(new THREE.Vector3()), E = end.getWorldPosition(new THREE.Vector3());
      this.solveIk(tr.chain, T.clone(), this.computePoleDir(tr.chain, R, T, M), R.distanceTo(M), M.distanceTo(E));
      if (end.parent) { end.quaternion.copy(end.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(Q)); end.updateMatrixWorld(true); }
    }
    for (const chain of chains) {
      const [up, mid, end] = chain.map((n) => this.bodyBones.get(n)!);
      this.baseWorldOf(chain[2]).decompose(T, Q, S);
      const R = up.getWorldPosition(new THREE.Vector3()), M = mid.getWorldPosition(new THREE.Vector3()), E = end.getWorldPosition(new THREE.Vector3());
      const pole = this.basePoleAround(chain, R, T).applyAxisAngle(T.clone().sub(R).normalize(), this.kneeAngleAt(chain, tick));
      this.solveIk(chain, T.clone(), pole, R.distanceTo(M), M.distanceTo(E));
      if (end.parent) { end.quaternion.copy(end.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(Q)); end.updateMatrixWorld(true); }
    }
  }
  private bakedLimbs(wantProp: (prop: string) => boolean = () => true): Map<string, BoneKey[]> {
    const chains = [...this.lockedChains(), ...this.keyedChains(), ...this.gripChains()], acc = new Map<string, BoneKey[]>();
    if (!this.rigs.clip) return acc;
    const props = CharacterEngine.PROP_HAND.map(([p]) => p).filter((p) => wantProp(p) && this.bodyBones.has(p) && this.propFollowOf(p) && this.clipAnimatesProp(p));
    if (!chains.length && !(props.length && this.boneKeys.size)) return acc;
    const bones = [...new Set([...chains.flat(), ...props])];
    const [lo, hi] = this.clipTickRange(), back = this.samplingState(), wasPlaying = this.playing;
    const ticks = [...new Set([lo, ...this.editFramesCached().filter((t) => t > lo && t < hi), hi])];
    this.playing = false;
    for (const t of ticks) {
      this.poseAtTick(t);
      for (const n of bones) {
        const b = this.bodyBones.get(n)!, base = this.boneBase.get(n); if (!base) continue;
        let arr = acc.get(n); if (!arr) { arr = []; acc.set(n, arr); }
        arr.push({ tick: t, rot: base.quat.clone().invert().multiply(b.quaternion), pos: b.position.clone().sub(base.pos), auto: true, interp: 'linear' });
      }
    }
    for (const p of props) { const arr = acc.get(p); if (arr && arr.every((k) => Math.abs(k.rot.w) > 0.999999 &&k.pos.lengthSq() < 1e-10)) acc.delete(p); }
    this.playing = wasPlaying;
    back();
    this.applyBoneOverrides();
    return acc;
  }
  solveLimbs(entries: Array<{ bone: string; keys: BoneKey[] }>, holds?: SerGrip[]): Map<string, BoneKey[]> | null {
    if (!this.rigs.clip || !this.editText) return null;
    if (!this.bodyBones.size) this.buildBoneMap();
    const keys = this.boneKeys, live = this.liveEdits, grips = this.grips;
    this.boneKeys = new Map(entries.filter((e) => e.keys.length).map((e) => [e.bone, this.cloneKeys(e.keys)]));
    this.liveEdits = new Map();
    if (holds) this.grips = this.desGrips(holds);
    try { return this.bakedLimbs((p) => p === CharacterEngine.RIGHT_PROP); } finally { this.boneKeys = keys; this.liveEdits = live; this.grips = grips; this.applyBoneOverrides(); }
  }
  private syncEditRigsToBody() {
    if (!this.editMode && !this.previewActive()) return;
    const body = this.rigs.bodyRig()?.root; if (!body) return;
    const pinv = new THREE.Matrix4(), tmp = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    for (const rig of this.rigs.rigs) {
      if (rig.kind === 'body') continue;
      rig.root.updateMatrixWorld(true);
      rig.root.traverse((o) => {
        const b = o as THREE.Bone; if (!b.isBone || !b.name || !b.parent) return;
        const src = this.bodyBones.get(b.name);
        if (src) { pinv.copy(b.parent.matrixWorld).invert(); tmp.multiplyMatrices(pinv, src.matrixWorld).decompose(p, q, s); b.quaternion.copy(q); b.position.copy(p); }
        b.updateMatrix(); b.matrixWorld.multiplyMatrices(b.parent.matrixWorld, b.matrix);
      });
    }
  }
  private clipAnimatesProp(prop: string): boolean {
    const tracks = this.rigs.clip?.clip.tracks; if (!tracks) return false;
    return tracks.some((t) => { const n = t.name.replace(/\.[^.]+$/, ''); return n === prop || n.endsWith('/' + prop); });
  }
  private followPoseOf(prop: string): { quat: THREE.Quaternion; pos: THREE.Vector3 } | null {
    const hand = CharacterEngine.PROP_HAND.find(([p]) => p === prop)?.[1];
    if (!hand || !this.propFollowOf(prop)) return null;
    const pb = this.bodyBones.get(prop), hb = this.bodyBones.get(hand), off = this.propClipRel.get(prop);
    if (!pb || !hb || !off || !pb.parent) return null;
    const target = new THREE.Matrix4().multiplyMatrices(hb.matrixWorld, off);
    const local = new THREE.Matrix4().copy(pb.parent.matrixWorld).invert().multiply(target);
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    local.decompose(p, q, s);
    return { quat: q, pos: p };
  }
  private posePropFollow() {
    const root = this.rigs.bodyRig()?.root; if (!root) return;
    root.updateMatrixWorld(true);
    const tick = this.playing ? this.currentTick() : this.snapTick(this.currentTick());
    for (const [prop] of CharacterEngine.PROP_HAND) {
      if (this.drag?.grab === prop) continue;
      if (this.boneModal?.bones.includes(prop)) continue;
      const pose = this.followPoseOf(prop); if (!pose) continue;
      const pb = this.bodyBones.get(prop)!;
      pb.quaternion.copy(pose.quat); pb.position.copy(pose.pos);
      const d = this.sampleBoneDelta(prop, tick);
      if (d) { pb.quaternion.multiply(d.rot); pb.position.add(d.pos); }
    }
    root.updateMatrixWorld(true);
  }
  setBoneEdit(name: string, euler: [number, number, number], pos: [number, number, number]) {
    const rot = new THREE.Quaternion().setFromEuler(new THREE.Euler(euler[0] * Math.PI / 180, euler[1] * Math.PI / 180, euler[2] * Math.PI / 180, 'XYZ'));
    this.writeEdit(name, rot, new THREE.Vector3(pos[0], pos[1], pos[2]));
    if (this.editMode) this.applyBoneOverrides();
  }
  boneEditOf(name: string): { euler: [number, number, number]; pos: [number, number, number] } {
    const e = this.sampleBoneDelta(name, this.currentTick());
    if (!e) return { euler: [0, 0, 0], pos: [0, 0, 0] };
    const eu = new THREE.Euler().setFromQuaternion(e.rot, 'XYZ');
    return { euler: [eu.x * 180 / Math.PI, eu.y * 180 / Math.PI, eu.z * 180 / Math.PI], pos: [e.pos.x, e.pos.y, e.pos.z] };
  }
  private cloneKeys(keys: BoneKey[]): BoneKey[] { return keys.map((k) => ({ ...copyCurve(k), tick: k.tick, rot: k.rot.clone(), pos: k.pos.clone(), auto: k.auto, pole: k.pole, knee: k.knee })); }
  private snapshotEdits(names: string[]): Map<string, EditSnap> {
    const m = new Map<string, EditSnap>();
    for (const n of names) {
      const keys = this.boneKeys.get(n), pend = this.liveEdits.get(n);
      m.set(n, { keys: keys ? this.cloneKeys(keys) : null, pending: pend ? { rot: pend.rot.clone(), pos: pend.pos.clone() } : null });
    }
    return m;
  }
  private restoreEdits(snap: Map<string, EditSnap>) {
    for (const [n, s] of snap) {
      if (s.keys) this.boneKeys.set(n, this.cloneKeys(s.keys)); else this.boneKeys.delete(n);
      if (s.pending) this.liveEdits.set(n, { rot: s.pending.rot.clone(), pos: s.pending.pos.clone() }); else this.liveEdits.delete(n);
    }
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
  }
  private keysEqual(a: BoneKey[] | null, b: BoneKey[] | null): boolean {
    if (!a || !b) return !a === !b;
    if (a.length !== b.length) return false;
    return a.every((k, i) => k.tick === b[i].tick && k.rot.equals(b[i].rot) && k.pos.equals(b[i].pos) && curvesEqual(k, b[i]));
  }
  private pushBoneHistory(before: Map<string, EditSnap>, after: Map<string, EditSnap>) {
    let changed = false;
    for (const [n, b] of before) { const a = after.get(n); if (!a || !this.keysEqual(a.keys, b.keys) || !!a.pending !== !!b.pending) { changed = true; break; } }
    if (changed) this.pushProp(() => { this.plantAnchors.clear(); this.restoreEdits(before); }, () => { this.plantAnchors.clear(); this.restoreEdits(after); });
  }
  resetBones(names: string[]) {
    const before = this.snapshotEdits(names);
    for (const n of names) { this.boneKeys.delete(n); this.liveEdits.delete(n); }
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits(names));
  }
  private pinChainsOf(h: { bone: string; role: 'ik' | 'pole' | 'aim' | 'move' | 'free' }): string[][] {
    if (h.role === 'move') return [CharacterEngine.R_LEG, CharacterEngine.L_LEG, CharacterEngine.R_ARM, CharacterEngine.L_ARM];
    if (h.bone === 'Bip01_Spine') return [CharacterEngine.R_ARM, CharacterEngine.L_ARM, CharacterEngine.R_LEG, CharacterEngine.L_LEG];
    if (h.bone === 'Bip01_Spine1') return [CharacterEngine.R_ARM, CharacterEngine.L_ARM];
    return [];
  }
  private legChainsBelow(bones: string[]): string[][] {
    const rotated = new Set(bones);
    return [CharacterEngine.R_LEG, CharacterEngine.L_LEG].filter((chain) => {
      if (chain.some((n) => rotated.has(n))) return false;
      for (let o = this.bodyBones.get(chain[0])?.parent ?? null; o; o = o.parent) if (rotated.has(o.name)) return true;
      return false;
    });
  }
  private spineChainOf(bone: string): string[] {
    const k = CharacterEngine.SPINE_COLUMN.indexOf(bone);
    return k >= 0 ? CharacterEngine.SPINE_COLUMN.slice(k).filter((n) => this.bodyBones.has(n)) : [bone];
  }
  private affectedForHandle(h: { bone: string; role: 'ik' | 'pole' | 'aim' | 'move' | 'free'; chain?: string[] }): string[] {
    if (h.role === 'free') return [h.bone];
    if ((h.role === 'ik' || h.role === 'pole') && h.chain) return [...h.chain];
    const pinBones = this.pinChainsOf(h).flat();
    const driven = h.role === 'move' ? ['Bip01_Pelvis', ...pinBones] : [...this.spineChainOf(h.bone), ...pinBones];
    return [...new Set(driven)].filter((n) => this.bodyBones.has(n));
  }
  clearBoneEdits() {
    const names = this.editedBoneNames(); if (!names.length) return;
    const before = this.snapshotEdits(names);
    this.boneKeys.clear(); this.liveEdits.clear();
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits(names));
  }
  boneKeysOut(): Array<{ bone: string; keys: BoneKey[] }> {
    return [...this.boneKeys].map(([bone, keys]) => ({ bone, keys: this.cloneKeys(keys) }));
  }

  boneKeysIn(entries: Array<{ bone: string; keys: BoneKey[] }>, rebase = false): void {
    this.boneKeys.clear();
    this.liveEdits.clear();
    if (rebase) {
      this.restoreBase();
      this.rigs.repose(this.rigs.time());
      this.captureBoneBase();
    }
    for (const e of entries) if (e.keys.length) this.boneKeys.set(e.bone, this.cloneKeys(e.keys));
    if (this.editMode || this.boneKeys.size) this.applyBoneOverrides();
  }

  editedBoneNames(): string[] { return [...new Set([...this.boneKeys.keys(), ...this.liveEdits.keys()])]; }
  hasLiveEdits(): boolean { return this.liveEdits.size > 0; }
  hasCurrentEdits(): boolean { return this.boneKeys.size > 0 || this.grips.size > 0 || this.liveEdits.size > 0 || this.lengthScale !== 1 || this.clipEnd != null || this.freezeAt != null; }
  forgetClipEdits(clip: { rel?: string; name: string }) {
    const key = clip.rel || clip.name;
    if (this.currentClip && (this.currentClip.rel || this.currentClip.name) === key) {
      this.boneKeys.clear(); this.liveEdits.clear(); this.grips.clear(); this.lengthScale = 1; this.clipEnd = null; this.freezeAt = null;
      this.framesCache = null; this.active.spanSecCache = null; this.holdTick = null;
      if (this.editMode) this.applyBoneOverrides();
      else if (this.boneBase.size) { this.restoreBase(); this.rigs.setTime(this.rigs.time()); }
      this.onBoneEdit?.();
    }
    this.project.delete(key);
  }
  forgetCurrentClipEdits() { if (this.currentClip) this.forgetClipEdits(this.currentClip); }
  private syncCurrentToProject() {
    if (!this.editClipKey || !this.currentClip) return;
    if (this.boneKeys.size || this.grips.size || this.lengthScale !== 1 || this.clipEnd != null || this.freezeAt != null) {
      const keys = new Map<string, BoneKey[]>(); for (const [n, k] of this.boneKeys) keys.set(n, this.cloneKeys(k));
      const grips = this.cloneGrips(this.grips);
      const prev = this.project.get(this.editClipKey);
      const same = !!prev && prev.lengthScale === this.lengthScale && prev.clipEnd === this.clipEnd && (prev.freezeAt ?? null) === this.freezeAt && this.sameKeys(prev.keys, keys) && this.sameGrips(prev.grips, grips);
      this.project.set(this.editClipKey, { clip: this.currentClip, keys, lengthScale: this.lengthScale, clipEnd: this.clipEnd, ...(this.freezeAt != null ? { freezeAt: this.freezeAt } : {}), editedAt: same ? prev.editedAt : Date.now(), ...(grips.size ? { grips } : {}) });
    }
    else this.project.delete(this.editClipKey);
  }
  private sameKeys(a: Map<string, BoneKey[]>, b: Map<string, BoneKey[]>): boolean {
    if (a.size !== b.size) return false;
    for (const [n, ka] of a) {
      const kb = b.get(n); if (!kb || kb.length !== ka.length) return false;
      for (let i = 0; i < ka.length; i++) { const p = ka[i], q = kb[i]; if (p.tick !== q.tick || !p.rot.equals(q.rot) || !p.pos.equals(q.pos)) return false; }
    }
    return true;
  }
  editedClips(): { rel: string; name: string; bones: number; editedAt: number }[] {
    this.syncCurrentToProject();
    return [...this.project.entries()].filter(([, v]) => v.keys.size > 0 || !!v.grips?.size || v.lengthScale !== 1 || v.clipEnd != null || v.freezeAt != null).map(([rel, v]) => ({ rel, name: v.clip.name, bones: v.keys.size, editedAt: v.editedAt })).sort((a, b) => a.name.localeCompare(b.name));
  }

  private ownedByHandle(h: Handle): string[] {
    if (h.role === 'free' || h.role === 'move') return [h.bone];
    if ((h.role === 'ik' || h.role === 'pole') && h.chain) return [...h.chain];
    return this.spineChainOf(h.bone);
  }
  private transferableKeys(bone: string, tick: number): BoneKey[] | null {
    const list = this.effectiveKeyList(bone, tick);
    const keys = list.length ? list : (this.matchingSetKeys(this.editClipName ?? '', bone) ?? []);
    if (!keys.length || keys.every((k) => k.auto || this.keyIsIdentity(k.rot, k.pos))) return null;
    return keys;
  }
  private nodeGroups(bones: Set<string>): { bone: string; label: string; bones: string[] }[] {
    const out: { bone: string; label: string; bones: string[] }[] = [], claimed = new Set<string>();
    const handles = [...this.activeHandles()].sort((a, b) => this.boneDepth(b.bone) - this.boneDepth(a.bone));
    for (const h of handles) {
      const own = this.ownedByHandle(h).filter((n) => bones.has(n) && !claimed.has(n));
      if (!own.length) continue;
      for (const n of own) claimed.add(n);
      out.push({ bone: h.bone, label: h.label, bones: own });
    }
    for (const n of bones) if (!claimed.has(n)) out.push({ bone: n, label: n.replace(/^Bip01_?/, ''), bones: [n] });
    return out;
  }
  copyNodeEdits(nodes?: string[]): number {
    const g = this.xferGroups(nodes);
    if (!g.nodes.length) return 0;
    this.nodeXfer = { clip: this.editClipName ?? '', tick: this.currentTick(), span: this.clipTickRange(), nodes: g.nodes, keys: g.keys };
    return g.nodes.length;
  }
  private xferGroups(nodes?: string[]): { nodes: NodeXfer['nodes']; keys: NodeXfer['keys'] } {
    const tick = this.currentTick();
    const sel = nodes?.length ? nodes : this.selectedBoneNames();
    let groups: { bone: string; label: string; bones: string[] }[];
    if (sel.length) {
      groups = [];
      for (const n of sel) {
        const h = this.activeHandles().find((x) => x.bone === n);
        groups.push({ bone: n, label: h?.label ?? n.replace(/^Bip01_?/, ''), bones: h ? this.ownedByHandle(h) : [n] });
      }
    } else {
      groups = this.nodeGroups(new Set(this.editedBoneNames().filter((b) => this.transferableKeys(b, tick))));
    }
    const keys: NodeXfer['keys'] = new Map();
    const out: NodeXfer['nodes'] = [];
    for (const g of groups) {
      let animated = false; const bones: string[] = [];
      for (const b of g.bones) {
        const kl = this.transferableKeys(b, tick); if (!kl) continue;
        const varies = kl.filter((k) => !k.auto && !this.keyIsIdentity(k.rot, k.pos)).length > 1;
        const d = this.sampleList(kl, tick);
        if (!varies && this.keyIsIdentity(d.rot, d.pos)) continue;
        if (varies) animated = true;
        bones.push(b);
        keys.set(b, { rot: d.rot.clone(), pos: d.pos.clone(), keys: this.cloneKeys(kl) });
      }
      if (bones.length) out.push({ ...g, bones, animated });
    }
    return { nodes: out, keys };
  }
  nodeXferInfo(): { clip: string; nodes: { bone: string; label: string; bones: number; animated: boolean }[]; animated: boolean } | null {
    const x = this.nodeXfer; if (!x) return null;
    return { clip: x.clip, nodes: x.nodes.map((n) => ({ bone: n.bone, label: n.label, bones: n.bones.length, animated: n.animated })), animated: x.nodes.some((n) => n.animated) };
  }
  clearNodeXfer() { this.nodeXfer = null; }
  copyableNodeCount(): number { return this.editMode ? this.xferGroups().nodes.length : 0; }
  private cloneEntry(e: ProjEntry | null): ProjEntry | null {
    if (!e) return null;
    const keys = new Map<string, BoneKey[]>(); for (const [n, k] of e.keys) keys.set(n, this.cloneKeys(k));
    return { clip: e.clip, keys, lengthScale: e.lengthScale, clipEnd: e.clipEnd, freezeAt: e.freezeAt, editedAt: e.editedAt, ...(e.grips?.size ? { grips: this.cloneGrips(e.grips) } : {}), ...(e.baked ? { baked: e.baked } : {}) };
  }
  private async tickSpanOf(c: Clip): Promise<[number, number] | null> {
    const rel = c.rel || c.name;
    const hit = this.spanCache.get(rel); if (hit !== undefined) return hit;
    let span: [number, number] | null = null;
    if (isEditableClipFormat(c.format)) {
      try {
        const t = await this.sourceXText(c);
        if (t) { const m = /AnimationSet\s+(\S+)\s*\{/.exec(t); span = clipTickSpan(t, m ? m[1] : null); }
      } catch {  }
    }
    this.spanCache.set(rel, span);
    return span;
  }
  private remapKeys(keys: BoneKey[], from: [number, number], to: [number, number]): BoneKey[] {
    const fs = from[1] - from[0], ts = to[1] - to[0];
    if (fs <= 0 || ts <= 0) return this.cloneKeys(keys);
    return keys.map((k) => { const c = copyCurve(k); scaleHandleTime(c, ts / fs); return { ...c, tick: Math.round(to[0] + ((k.tick - from[0]) / fs) * ts), rot: k.rot.clone(), pos: k.pos.clone(), auto: k.auto, pole: k.pole, knee: k.knee }; })
      .sort((a, b) => a.tick - b.tick);
  }
  private nodeXferSourceRel(): string | null { return this.nodeXfer && this.editClipName === this.nodeXfer.clip ? this.editClipKey : null; }
  async applyNodeEdits(targets: Clip[], nodes: string[], opts: { mode: 'offset' | 'timeline'; skipEdited?: boolean }): Promise<{ clips: number; bones: number; skipped: number; errors: string[] }> {
    const x = this.nodeXfer, errors: string[] = [];
    if (!x) return { clips: 0, bones: 0, skipped: 0, errors: ['nothing copied'] };
    const pick = new Set(nodes.length ? nodes : x.nodes.map((n) => n.bone));
    const boneList = [...new Set(x.nodes.filter((n) => pick.has(n.bone)).flatMap((n) => n.bones))];
    if (!boneList.length) return { clips: 0, bones: 0, skipped: 0, errors: ['no nodes selected'] };
    this.syncCurrentToProject();
    const srcRel = this.nodeXferSourceRel();
    const before = new Map<string, ProjEntry | null>();
    let clips = 0, bones = 0, skipped = 0;
    for (const c of targets) {
      const rel = c.rel || c.name;
      if (rel === srcRel) { errors.push(`${c.name}: these edits came from it`); continue; }
      if (!isEditableClipFormat(c.format)) { errors.push(`${c.name}: not an .x, fbx or glb clip`); continue; }
      if (!before.has(rel)) before.set(rel, this.cloneEntry(this.project.get(rel) ?? null));
      let entry = this.project.get(rel);
      if (!entry) { entry = { clip: c, keys: new Map(), lengthScale: 1, clipEnd: null, editedAt: Date.now() }; this.project.set(rel, entry); }
      let wrote = 0;
      for (const b of boneList) {
        const src = x.keys.get(b); if (!src) continue;
        if (opts.skipEdited && entry.keys.has(b)) { skipped++; continue; }
        if (opts.mode === 'timeline' && src.keys.length > 1) {
          const span = await this.tickSpanOf(c);
          entry.keys.set(b, span ? this.remapKeys(src.keys, x.span, span) : this.cloneKeys(src.keys));
        } else {
          if (this.keyIsIdentity(src.rot, src.pos)) continue;
          entry.keys.set(b, [{ tick: 0, rot: src.rot.clone(), pos: src.pos.clone() }]);
        }
        wrote++;
      }
      if (wrote) { clips++; bones += wrote; entry.editedAt = Date.now(); }
      else if (!entry.keys.size && entry.lengthScale === 1 && entry.clipEnd == null && entry.freezeAt == null) this.project.delete(rel);
    }
    if (!clips) { for (const [rel, e] of before) { if (e) this.project.set(rel, e); else this.project.delete(rel); } return { clips: 0, bones: 0, skipped, errors }; }
    if (this.editClipKey && before.has(this.editClipKey)) this.rebindCurrentFromProject(boneList);
    this.lastBulk = { label: `pasted onto ${clips} animation${clips === 1 ? '' : 's'}`, before };
    this.onBoneEdit?.();
    return { clips, bones, skipped, errors };
  }
  private rebindCurrentFromProject(bones?: string[]) {
    if (!this.editClipKey) return;
    const e = this.project.get(this.editClipKey);
    const names = bones ?? [...new Set([...this.boneKeys.keys(), ...(e?.keys.keys() ?? [])])];
    for (const b of names) {
      this.liveEdits.delete(b);
      const k = e?.keys.get(b);
      if (k) this.boneKeys.set(b, this.cloneKeys(k)); else this.boneKeys.delete(b);
    }
    this.lengthScale = e?.lengthScale ?? 1; this.clipEnd = e?.clipEnd ?? null; this.freezeAt = e?.freezeAt ?? null;
    if (!bones) this.grips = e?.grips ? this.cloneGrips(e.grips) : new Map();
    this.refreshCurrentPose();
  }
  private refreshCurrentPose() {
    this.framesCache = null; this.active.spanSecCache = null; this.holdTick = null;
    if (this.editMode) { this.applyBoneOverrides(); return; }
    if (this.clipHasBoneEdits()) {
      if (!this.bodyBones.size) this.buildBoneMap();
      if (this.boneBase.size) this.restoreBase();
      this.rigs.setTime(this.rigs.time());
      this.captureBoneBase();
      this.applyBoneOverrides();
    } else if (this.boneBase.size) { this.restoreBase(); this.rigs.setTime(this.rigs.time()); }
  }
  clearClipEdits(targets: Clip[]): number {
    this.syncCurrentToProject();
    const before = new Map<string, ProjEntry | null>();
    for (const c of targets) { const rel = c.rel || c.name; if (this.project.has(rel)) { before.set(rel, this.cloneEntry(this.project.get(rel)!)); this.project.delete(rel); } }
    if (!before.size) return 0;
    if (this.editClipKey && before.has(this.editClipKey)) { this.boneKeys.clear(); this.liveEdits.clear(); this.grips.clear(); this.lengthScale = 1; this.clipEnd = null; this.freezeAt = null; this.refreshCurrentPose(); }
    this.lastBulk = { label: `cleared edits on ${before.size} animation${before.size === 1 ? '' : 's'}`, before };
    this.onBoneEdit?.();
    return before.size;
  }
  lastBulkLabel(): string | null { return this.lastBulk?.label ?? null; }
  undoLastBulk(): boolean {
    const b = this.lastBulk; if (!b) return false;
    for (const [rel, e] of b.before) { if (e) this.project.set(rel, e); else this.project.delete(rel); }
    if (b.setDeltas) this.setDeltas = b.setDeltas;
    if (b.worklist !== undefined) { this.worklistDoc = b.worklist; this.reindexWorklist(); }
    if (this.editClipKey && b.before.has(this.editClipKey)) this.rebindCurrentFromProject();
    this.lastBulk = null;
    this.onBoneEdit?.();
    return true;
  }
  clipEditMap(): Map<string, string[]> {
    this.syncCurrentToProject();
    const m = new Map<string, string[]>();
    for (const [rel, v] of this.project) if (v.keys.size) m.set(rel, [...v.keys.keys()]);
    if (this.editClipKey) {
      const live = this.editedBoneNames();
      if (live.length) m.set(this.editClipKey, [...new Set([...(m.get(this.editClipKey) ?? []), ...live])]);
    }
    return m;
  }
  editedClipRels(): Set<string> {
    const s = new Set(this.clipEditMap().keys());
    for (const c of this.editedClips()) s.add(c.rel);
    return s;
  }
  nodeLabelsFor(bones: string[]): string[] { return this.nodeGroups(new Set(bones)).map((g) => g.label); }

  autoKeyOn(): boolean { return this.autoKey; }
  setAutoKey(on: boolean) { this.autoKey = on; }
  addKeyAtCurrent() {
    const tick = this.currentTick();
    const sel = this.affectedForSelection().filter((n) => this.bodyBones.has(n));
    const names = sel.length ? sel : this.editedBoneNames().filter((n) => this.bodyBones.has(n));
    if (!names.length) return;
    const before = this.snapshotEdits(names);
    for (const name of names) {
      const d = this.sampleBoneDelta(name, tick) ?? { rot: new THREE.Quaternion(), pos: new THREE.Vector3() };
      this.liveEdits.delete(name); this.setKey(name, tick, d.rot, d.pos, true);
    }
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits(names));
  }
  private gripKeyOp(sel: { bone: string; tick: number }[], op: { del: true } | { delta: number }): { rest: { bone: string; tick: number }[]; out: { bone: string; tick: number }[] } {
    const rest = sel.filter((s) => !this.isGripLane(s.bone)), mine = sel.filter((s) => this.isGripLane(s.bone)), out: { bone: string; tick: number }[] = [];
    if (!mine.length) return { rest, out };
    const before = this.cloneGrips(this.grips), [lo, hi] = this.clipTickRange();
    for (const d of CharacterEngine.GRIP_DEFS) {
      const g = this.grips.get(d.hand), ticks = new Set(mine.filter((s) => s.bone === d.lane).map((s) => s.tick)); if (!g || !ticks.size) continue;
      const picked = g.keys.filter((k) => ticks.has(k.tick)); let keep = g.keys.filter((k) => !ticks.has(k.tick));
      if ('delta' in op) {
        const dt = Math.max(lo - Math.min(...picked.map((k) => k.tick)), Math.min(hi - Math.max(...picked.map((k) => k.tick)), op.delta));
        for (const k of picked) { const to = this.snapTick(k.tick + dt); keep = keep.filter((x) => x.tick !== to); keep.push({ ...k, tick: to }); out.push({ bone: d.lane, tick: to }); }
      }
      keep.sort((a, b) => a.tick - b.tick);
      if (keep.length) g.keys = keep; else this.grips.delete(d.hand);
    }
    this.afterGripEdit(before);
    return { rest, out };
  }
  deleteKey(bone: string, tick: number) {
    if (this.isGripLane(bone)) { this.gripKeyOp([{ bone, tick }], { del: true }); return; }
    const list = this.boneKeys.get(bone); if (!list?.some((k) => k.tick === tick)) return;
    const before = this.snapshotEdits([bone]);
    const nl = list.filter((k) => k.tick !== tick);
    if (nl.length) this.boneKeys.set(bone, nl); else this.boneKeys.delete(bone);
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits([bone]));
  }
  moveKey(bone: string, fromTick: number, toTick: number) {
    const list = this.boneKeys.get(bone); const k = list?.find((x) => x.tick === fromTick); if (!list || !k) return;
    const [lo, hi] = this.clipTickRange(); const to = Math.round(Math.max(lo, Math.min(hi, toTick))); if (to === fromTick) return;
    const before = this.snapshotEdits([bone]);
    const nl = list.filter((x) => x.tick !== fromTick && x.tick !== to); nl.push({ ...copyCurve(k), tick: to, rot: k.rot.clone(), pos: k.pos.clone(), auto: k.auto, pole: k.pole, knee: k.knee }); nl.sort((a, b) => a.tick - b.tick);
    this.boneKeys.set(bone, nl);
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits([bone]));
  }
  clipFrames(): number[] { return this.editFramesCached().slice(); }
  lengthScaleOf(): number { return this.lengthScale; }
  clipEndOf(): number | null { return this.clipEnd; }
  freezeAtOf(): number | null { return this.freezeAt; }
  setFreezeAt(tick: number | null) {
    const [lo] = this.clipTickRange(), se = this.scaledEnd();
    const next = tick == null ? null : Math.max(lo, Math.min(se, this.snapTick(Math.round(tick))));
    if (next === this.freezeAt) return;
    const cur = this.currentTick(), prev = this.freezeAt, names = [...this.boneKeys.keys()];
    const cut = Math.min(prev ?? se, next ?? se);
    const neutral = (k: BoneKey) => Math.abs(k.rot.w) >= 0.9999995 && k.pos.lengthSq() <= 1e-12;
    const chainTicks = (c: string[]) => [...new Set(c.flatMap((n) => (this.boneKeys.get(n) ?? []).map((k) => k.tick)))];
    const chains = next != null ? this.keyedChains().filter((c) => chainTicks(c).some((t) => t > next)) : [];
    const limbBones = chains.flat();
    const bones = [...new Set([...names, ...limbBones])].filter((n) => !this.isPropBone(n) && this.bodyBones.has(n));
    const touched = [...new Set([...names, ...limbBones])], before = this.snapshotEdits(touched);
    const held = new Map<string, { rot: THREE.Quaternion; pos: THREE.Vector3 }>();
    if (next != null) {
      for (const n of names) if (bones.includes(n)) { const d = this.sampleBoneDelta(n, next); if (d) held.set(n, { rot: d.rot.clone(), pos: d.pos.clone() }); }
      if (limbBones.length) {
        this.seekTick(next);
        for (const n of limbBones) { const b = this.bodyBones.get(n)!, base = this.boneBase.get(n); if (base) held.set(n, { rot: base.quat.clone().invert().multiply(b.quaternion), pos: b.position.clone().sub(base.pos) }); }
      }
    }
    const posed = new Map<string, BoneKey[]>();
    for (const n of bones) { const m = (this.boneKeys.get(n) ?? []).filter((k) => k.tick > cut && !neutral(k)); if (m.length) posed.set(n, m); }
    const ticks = [...new Set([...[...posed.values()].flat().map((k) => k.tick), ...(next != null ? [next] : [])])];
    const bases = () => {
      const out = new Map<number, Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3 }>>();
      this.atClipFrames(ticks, (t) => { const m = new Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3 }>(); for (const n of bones) { const b = this.boneBase.get(n); if (b) m.set(n, { quat: b.quat.clone(), pos: b.pos.clone() }); } out.set(t, m); });
      return out;
    };
    const from = bases();
    this.freezeAt = next; this.holdTick = null;
    const to = bases();
    const rebase = (n: string, t: number, d: { rot: THREE.Quaternion; pos: THREE.Vector3 }) => {
      const a = from.get(t)?.get(n), b = to.get(t)?.get(n); if (!a || !b) return;
      d.rot.premultiply(a.quat).premultiply(b.quat.clone().invert());
      d.pos.add(a.pos).sub(b.pos);
    };
    for (const [n, ks] of posed) for (const k of ks) rebase(n, k.tick, k);
    if (next != null) {
      for (const c of chains) {
        const ticks = chainTicks(c);
        for (const n of c) if (!this.boneKeys.has(n)) for (const t of ticks) if (t !== next) this.setKey(n, t, new THREE.Quaternion(), new THREE.Vector3(), true);
      }
      for (const [n, d] of held) {
        rebase(n, next, d);
        const ks = this.boneKeys.get(n) ?? [];
        if (!ks.some((k) => k.tick > next)) continue;
        for (const k of ks) if (k.tick > next && neutral(k)) { k.rot.copy(d.rot); k.pos.copy(d.pos); }
        if (!ks.some((k) => k.tick === next)) this.setKey(n, next, d.rot, d.pos, true, ks.every((k) => k.auto));
      }
    }
    const after = this.snapshotEdits(touched);
    const land = (f: number | null, snap: Map<string, EditSnap>) => {
      this.plantAnchors.clear(); this.restoreEdits(snap);
      this.freezeAt = f; this.holdTick = null; this.framesCache = null; this.active.spanSecCache = null;
      this.seekTick(cur); this.onBoneEdit?.();
    };
    land(next, after);
    this.pushProp(() => land(prev, before), () => land(next, after));
  }
  setClipEnd(tick: number | null) {
    if (tick == null) this.clipEnd = null;
    else { const [lo] = this.origTickRange(), frames = this.clipFramesUnfiltered(); const minEnd = frames.length > 1 ? frames[1] : lo + 1; this.clipEnd = Math.max(minEnd, Math.round(tick)); }
    this.holdTick = null; this.framesCache = null; this.active.spanSecCache = null;
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
  }
  private clipFramesUnfiltered(): number[] { if (!this.editText) return []; const [lo] = this.origTickRange(); try { return clipFrameTicks(this.editText, this.editSetName()).map((f) => Math.round(lo + (f - lo) * this.lengthScale)); } catch { return []; } }
  setLengthScale(s: number) {
    const ns = Math.max(0.1, Math.min(8, +s.toFixed(3))), ratio = ns / this.lengthScale, [lo] = this.origTickRange();
    this.lengthScale = ns;
    this.holdTick = null; this.framesCache = null; this.active.spanSecCache = null;
    if (ratio !== 1) for (const g of this.grips.values()) { for (const k of g.keys) k.tick = this.snapTick(Math.round(lo + (k.tick - lo) * ratio)); const seen = new Set<number>(); g.keys = g.keys.filter((k) => !seen.has(k.tick) && seen.add(k.tick)).sort((a, b) => a.tick - b.tick); }
    if (ratio !== 1) { for (const list of this.boneKeys.values()) { for (const k of list) { k.tick = this.snapTick(Math.round(lo + (k.tick - lo) * ratio)); scaleHandleTime(k, ratio); } const seen = new Set<number>(); const dedup = list.filter((k) => !seen.has(k.tick) && seen.add(k.tick)); list.length = 0; list.push(...dedup.sort((a, b) => a.tick - b.tick)); } }
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
  }
  keyframeTimeline(): { range: [number, number]; frames: number[]; frameCount: number; tick: number; tps: number; autoKey: boolean; lengthScale: number; clipEnd: number | null; freezeAt: number | null; scaledEnd: number; tracks: { bone: string; keys: number[]; autoKeys: number[]; grip?: { hand: string; label: string; on: number[] } }[] } {
    const tps = this.editText ? ticksPerSecond(this.editText) : 0;
    const tracks: { bone: string; keys: number[]; autoKeys: number[]; grip?: { hand: string; label: string; on: number[] } }[] = [...this.boneKeys.entries()].map(([bone, keys]) => ({ bone, keys: keys.filter((k) => !k.auto).map((k) => k.tick), autoKeys: keys.filter((k) => k.auto).map((k) => k.tick) })).filter((t) => t.keys.length || t.autoKeys.length).sort((a, b) => a.bone.localeCompare(b.bone));
    for (const d of CharacterEngine.GRIP_DEFS) { const g = this.grips.get(d.hand); if (g?.keys.length) tracks.unshift({ bone: d.lane, keys: g.keys.map((k) => k.tick), autoKeys: [], grip: { hand: d.hand, label: d.label, on: g.keys.filter((k) => k.w >= 0.5).map((k) => k.tick) } }); }
    return { range: this.clipTickRange(), frames: this.clipFrames(), frameCount: this.clipFramesUnfiltered().length, tick: this.currentTick(), tps, autoKey: this.autoKey, lengthScale: this.lengthScale, clipEnd: this.clipEnd, freezeAt: this.freezeAt, scaledEnd: this.scaledEnd(), tracks };
  }
  nudgeClipEnd(dir: number) {
    const frames = this.clipFramesUnfiltered(); if (frames.length < 2) return;
    const cur = this.clipEnd ?? frames[frames.length - 1], step = Math.round((frames[frames.length - 1] - frames[0]) / (frames.length - 1));
    if (dir < 0) { const below = frames.filter((f) => f < cur - 1); this.setClipEnd(below.length ? below[below.length - 1] : frames[1]); }
    else { const above = frames.filter((f) => f > cur + 1); this.setClipEnd(above.length ? above[0] : cur + step); }
  }

  private mirrorName(name: string): string { return name.includes('_L_') ? name.replace('_L_', '_R_') : name.includes('_R_') ? name.replace('_R_', '_L_') : name; }
  private mirrorQuat(q: THREE.Quaternion, n: THREE.Vector3): THREE.Quaternion { const d = 2 * (q.x * n.x + q.y * n.y + q.z * n.z); return new THREE.Quaternion(d * n.x - q.x, d * n.y - q.y, d * n.z - q.z, q.w); }
  private mirrorPoint(p: THREE.Vector3, n: THREE.Vector3, plane: THREE.Vector3): THREE.Vector3 { return p.clone().addScaledVector(n, -2 * p.clone().sub(plane).dot(n)); }
  private mirrorDeltasAtFrame(sources?: string[]): Map<string, { rot: THREE.Quaternion; pos: THREE.Vector3 }> | null {
    const lb = this.bodyBones.get('Bip01_L_Thigh'), rb = this.bodyBones.get('Bip01_R_Thigh'); if (!lb || !rb) return null;
    this.rigs.bodyRig()?.root.updateMatrixWorld(true);
    const lp = lb.getWorldPosition(new THREE.Vector3()), rp = rb.getWorldPosition(new THREE.Vector3());
    const n = rp.clone().sub(lp); if (n.lengthSq() < 1e-9) return null; n.normalize();
    const plane = lp.add(rp).multiplyScalar(0.5);
    let pairs: [string, string][];
    if (sources) pairs = sources.filter((s) => this.bodyBones.has(s) && this.bodyBones.has(this.mirrorName(s))).map((s) => [this.mirrorName(s), s]);
    else { const set = new Set<string>(); for (const name of this.editedBoneNames()) { set.add(name); set.add(this.mirrorName(name)); } pairs = [...set].filter((x) => this.bodyBones.has(x)).map((name) => [name, this.mirrorName(name)]); }
    if (!pairs.length) return null;
    const srcOf = new Map(pairs.map(([t, s]) => [t, s])), targets = new Set(pairs.map(([t]) => t));
    const world = new Map<string, { quat: THREE.Quaternion; pos: THREE.Vector3 }>();
    for (const [, s] of pairs) if (!world.has(s)) { const b = this.bodyBones.get(s)!; world.set(s, { quat: b.getWorldQuaternion(new THREE.Quaternion()), pos: b.getWorldPosition(new THREE.Vector3()) }); }
    for (const name of this.bodySkel?.order ?? [...targets]) {
      if (!targets.has(name)) continue;
      const b = this.bodyBones.get(name)!, src = world.get(srcOf.get(name)!) ?? world.get(name)!;
      const parentQ = b.parent ? b.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
      b.quaternion.copy(parentQ.invert().multiply(this.mirrorQuat(src.quat, n)));
      if (name === 'Bip01_Pelvis' && b.parent) b.position.copy(b.parent.worldToLocal(this.mirrorPoint(src.pos, n, plane)));
      b.updateMatrixWorld(true);
    }
    const out = new Map<string, { rot: THREE.Quaternion; pos: THREE.Vector3 }>();
    for (const name of targets) { const b = this.bodyBones.get(name)!, base = this.boneBase.get(name); if (!base) continue; out.set(name, { rot: base.quat.clone().invert().multiply(b.quaternion), pos: b.position.clone().sub(base.pos) }); }
    return out;
  }
  pasteMirror(): number {
    if (!this.boneClipboard.size) return 0;
    const order = this.bodySkel?.order ?? [...this.boneClipboard.keys()];
    const sources = order.filter((s) => this.boneClipboard.has(s) && this.bodyBones.has(this.mirrorName(s)));
    if (!sources.length) return 0;
    const targets = sources.map((s) => this.mirrorName(s));
    const tickSet = new Set<number>(); for (const s of sources) for (const k of this.boneClipboard.get(s)!) tickSet.add(k.tick);
    const ticks = [...tickSet].sort((a, b) => a - b); if (!ticks.length) return 0;
    const before = this.snapshotEdits(targets), back = this.samplingState();
    const acc = new Map<string, BoneKey[]>();
    for (const t of ticks) {
      this.poseAtTick(t);
      for (const s of sources) { const b = this.bodyBones.get(s)!, base = this.boneBase.get(s); if (!base) continue; const d = this.sampleList(this.boneClipboard.get(s)!, t); b.quaternion.copy(base.quat).multiply(d.rot); b.position.copy(base.pos).add(d.pos); b.updateMatrixWorld(true); }
      const deltas = this.mirrorDeltasAtFrame(sources); if (!deltas) continue;
      for (const [name, d] of deltas) { let arr = acc.get(name); if (!arr) { arr = []; acc.set(name, arr); } arr.push({ tick: t, rot: d.rot.clone(), pos: d.pos.clone() }); }
    }
    back();
    this.carryInterp(acc, (n) => this.boneClipboard.get(this.mirrorName(n)));
    for (const [name, keys] of acc) { keys.sort((a, b) => a.tick - b.tick); this.liveEdits.delete(name); this.boneKeys.set(name, keys); }
    this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits(targets));
    return targets.length;
  }
  private carryInterp(acc: Map<string, BoneKey[]>, sourceOf: (name: string) => BoneKey[] | undefined) {
    for (const [name, keys] of acc) {
      const src = sourceOf(name) ?? [];
      for (const k of keys) { const s = src.find((x) => x.tick === k.tick); if (s?.interp) k.interp = s.interp; if (s?.easing) k.easing = s.easing; }
    }
  }
  mirrorPose() {
    const deltas = this.mirrorDeltasAtFrame(); if (!deltas) return;
    const bones = [...deltas.keys()], before = this.snapshotEdits(bones), tick = this.currentTick();
    for (const [name, d] of deltas) { this.liveEdits.delete(name); this.setKey(name, tick, d.rot, d.pos); }
    this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits(bones));
  }
  mirrorAnimation() {
    const involvedSet = new Set<string>();
    for (const name of this.editedBoneNames()) { involvedSet.add(name); involvedSet.add(this.mirrorName(name)); }
    const involved = [...involvedSet].filter((x) => this.bodyBones.has(x)); if (!involved.length) return;
    const tickSet = new Set<number>();
    for (const b of involved) for (const k of this.boneKeys.get(b) ?? []) tickSet.add(k.tick);
    const ticks = [...tickSet].sort((a, b) => a - b);
    if (!ticks.length) { this.mirrorPose(); return; }
    const before = this.snapshotEdits(involved), back = this.samplingState();
    const acc = new Map<string, BoneKey[]>();
    for (const t of ticks) {
      this.poseAtTick(t);
      const deltas = this.mirrorDeltasAtFrame(); if (!deltas) continue;
      for (const [name, d] of deltas) { let arr = acc.get(name); if (!arr) { arr = []; acc.set(name, arr); } arr.push({ tick: t, rot: d.rot.clone(), pos: d.pos.clone() }); }
    }
    back();
    this.carryInterp(acc, (n) => this.boneKeys.get(this.mirrorName(n)) ?? this.boneKeys.get(n));
    for (const [name, keys] of acc) { keys.sort((a, b) => a.tick - b.tick); this.liveEdits.delete(name); this.boneKeys.set(name, keys); }
    this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits(involved));
  }
  affectedForSelection(): string[] {
    const out = new Set<string>();
    for (const name of this.selectedBones) { const h = this.activeHandles().find((x) => x.bone === name); if (h) for (const b of this.affectedForHandle(h)) out.add(b); else out.add(name); }
    return [...out];
  }
  selectedBoneNames(): string[] { return [...this.selectedBones]; }
  private keyClipboard: ({ bone: string; tick: number; rot: THREE.Quaternion; pos: THREE.Vector3; auto?: boolean; pole?: boolean; knee?: number; localQuat: THREE.Quaternion; localPos: THREE.Vector3; inHand?: THREE.Matrix4 } & KeyCurve)[] = [];
  private keyClipStep = 0;
  private withLimbs(sel: { bone: string; tick: number }[]): { bone: string; tick: number }[] {
    const out = [...sel], seen = new Set(sel.map((s) => s.bone + '@' + s.tick));
    for (const { bone, tick } of sel) for (const chain of [CharacterEngine.R_ARM, CharacterEngine.L_ARM, CharacterEngine.R_LEG, CharacterEngine.L_LEG]) {
      if (!chain.includes(bone)) continue;
      for (const n of chain) if (!seen.has(n + '@' + tick) && this.boneKeys.get(n)?.some((k) => k.tick === tick)) { seen.add(n + '@' + tick); out.push({ bone: n, tick }); }
    }
    return out;
  }
  private frameStepTicks(): number { const [lo] = this.clipTickRange(), n = this.clipFramesUnfiltered().length; return n > 1 ? (this.scaledEnd() - lo) / (n - 1) : 0; }
  private atClipFrames(ticks: number[], fn: (tick: number) => void) {
    if (!this.rigs.clip) { for (const t of ticks) fn(t); return; }
    const back = this.samplingState(), wasPlaying = this.playing, wasSampling = this.limbSampling;
    this.playing = false; this.limbSampling = true;
    try { for (const t of ticks) { this.poseAtTick(t); fn(t); } } finally { this.playing = wasPlaying; this.limbSampling = wasSampling; back(); }
  }
  copyKeys(sel: { bone: string; tick: number }[]): number {
    const keyAt = (bone: string, tick: number) => this.boneKeys.get(bone)?.find((x) => x.tick === tick);
    const want = new Map<number, Map<string, BoneKey>>();
    for (const { bone, tick } of this.withLimbs(sel)) {
      const k = keyAt(bone, tick); if (!k) continue;
      let m = want.get(tick); if (!m) { m = new Map(); want.set(tick, m); }
      if (!m.has(bone)) m.set(bone, k);
      const chain = [CharacterEngine.R_ARM, CharacterEngine.L_ARM, CharacterEngine.R_LEG, CharacterEngine.L_LEG].find((c) => c.includes(bone));
      for (const n of chain ?? []) if (!m.has(n) && this.bodyBones.has(n)) m.set(n, keyAt(n, tick) ?? k);
    }
    const plain = (k: BoneKey, tick: number): BoneKey => ({ ...copyCurve(k), tick, rot: new THREE.Quaternion(), pos: new THREE.Vector3() });
    for (const [tick, m] of want) {
      const hips = m.get('Bip01_Pelvis');
      if (hips && !m.has('Bip01') && this.bodyBones.has('Bip01')) m.set('Bip01', keyAt('Bip01', tick) ?? plain(hips, tick));
      for (const [bone, k] of [...m]) {
        const gap: string[] = [];
        for (let o = this.bodyBones.get(bone)?.parent ?? null; o && this.bodyBones.has(o.name); o = o.parent) {
          if (m.has(o.name)) { for (const g of gap) if (!m.has(g)) m.set(g, keyAt(g, tick) ?? plain(k, tick)); break; }
          gap.push(o.name);
        }
      }
    }
    const clip: typeof this.keyClipboard = [];
    this.atClipFrames([...want.keys()], (t) => {
      for (const [bone, k] of want.get(t)!) {
        const b = this.bodyBones.get(bone), base = this.boneBase.get(bone); if (!b || !base) continue;
        const hand = this.followPoseOf(bone) ? this.bodyBones.get(CharacterEngine.PROP_HAND.find(([p]) => p === bone)![1]) : undefined;
        clip.push({ ...copyCurve(k), bone, tick: t, rot: base.quat.clone().invert().multiply(b.quaternion), pos: b.position.clone().sub(base.pos), auto: k.auto, pole: k.pole, knee: k.knee, localQuat: b.quaternion.clone(), localPos: b.position.clone(), inHand: hand ? hand.matrixWorld.clone().invert().multiply(b.matrixWorld) : undefined });
      }
    });
    if (want.size) this.applyBoneOverrides();
    this.keyClipboard = clip; this.keyClipStep = this.frameStepTicks();
    return clip.length;
  }
  keyClipboardSize(): number { return this.keyClipboard.length; }
  pasteKeysAt(atTick: number): { bone: string; tick: number }[] {
    const src = this.keyClipboard.filter((k) => this.bodyBones.has(k.bone));
    if (!src.length) return [];
    const minTick = Math.min(...src.map((k) => k.tick)), [lo, hi] = this.clipTickRange(), step = this.frameStepTicks();
    const scale = this.keyClipStep > 0 && step > 0 ? step / this.keyClipStep : 1;
    const dest = src.map((k) => ({ k, t: this.snapTick(Math.max(lo, Math.min(hi, atTick + (k.tick - minTick) * scale))) }));
    const bones = [...new Set(src.map((k) => k.bone))], before = this.snapshotEdits(bones), fresh = new Set(bones.filter((b) => !this.boneKeys.has(b)));
    const out: { bone: string; tick: number }[] = [];
    const put = (k: (typeof src)[number], t: number, rot: THREE.Quaternion, pos: THREE.Vector3) => {
      this.setKey(k.bone, t, rot, pos, true, !!k.auto, k.pole ? k.knee ?? 0 : undefined);
      const pk = this.boneKeys.get(k.bone)?.find((x) => x.tick === t); if (pk) { delete pk.interp; delete pk.easing; delete pk.h; Object.assign(pk, copyCurve(k)); }
      out.push({ bone: k.bone, tick: t });
    };
    const held = (k: (typeof src)[number]) => !!k.inHand && this.propFollowOf(k.bone);
    this.atClipFrames([...new Set(dest.filter((d) => !held(d.k)).map((d) => d.t))], (t) => {
      for (const { k, t: at } of dest) {
        if (at !== t || held(k)) continue;
        const base = this.boneBase.get(k.bone) ?? { quat: new THREE.Quaternion(), pos: new THREE.Vector3() };
        put(k, t, base.quat.clone().invert().multiply(k.localQuat), k.localPos.clone().sub(base.pos));
      }
    });
    this.atClipFrames([...new Set(dest.filter((d) => held(d.k)).map((d) => d.t))], (t) => {
      for (const { k, t: at } of dest) {
        if (at !== t || !held(k)) continue;
        const pb = this.bodyBones.get(k.bone)!, hand = this.bodyBones.get(CharacterEngine.PROP_HAND.find(([p]) => p === k.bone)![1]), follow = this.followPoseOf(k.bone);
        if (!hand || !follow || !pb.parent) continue;
        const q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3();
        pb.parent.matrixWorld.clone().invert().multiply(hand.matrixWorld).multiply(k.inHand!).decompose(p, q, sc);
        put(k, t, follow.quat.clone().invert().multiply(q), p.sub(follow.pos));
      }
    });
    for (const b of fresh) if (this.boneKeys.has(b)) this.addEndpointAnchors(b, this.boneKeys.get(b)!.every((k) => k.auto));
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits(bones));
    return out;
  }
  deleteKeys(sel: { bone: string; tick: number }[]): number {
    const g0 = sel.length; sel = this.gripKeyOp(sel, { del: true }).rest;
    if (!sel.length) return g0;
    sel = this.withLimbs(sel);
    const bones = [...new Set(sel.map((s) => s.bone))], before = this.snapshotEdits(bones); let n = 0;
    const byBone = new Map<string, Set<number>>(); for (const s of sel) { let set = byBone.get(s.bone); if (!set) { set = new Set(); byBone.set(s.bone, set); } set.add(s.tick); }
    for (const [bone, ticks] of byBone) { const list = this.boneKeys.get(bone); if (!list) continue; const nl = list.filter((k) => !ticks.has(k.tick)); n += list.length - nl.length; if (nl.length) this.boneKeys.set(bone, nl); else this.boneKeys.delete(bone); }
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits(bones));
    return n;
  }
  moveKeys(sel: { bone: string; tick: number }[], deltaTick: number): { bone: string; tick: number }[] {
    const gm = this.gripKeyOp(sel, { delta: deltaTick });
    if (!gm.rest.length) return gm.out;
    sel = this.withLimbs(gm.rest);
    const [lo, hi] = this.clipTickRange(), bones = [...new Set(sel.map((s) => s.bone))], before = this.snapshotEdits(bones);
    const byBone = new Map<string, Set<number>>(); for (const s of sel) { let set = byBone.get(s.bone); if (!set) { set = new Set(); byBone.set(s.bone, set); } set.add(s.tick); }
    let minT = Infinity, maxT = -Infinity;
    for (const [bone, ticks] of byBone) for (const k of this.boneKeys.get(bone) ?? []) if (ticks.has(k.tick)) { minT = Math.min(minT, k.tick); maxT = Math.max(maxT, k.tick); }
    if (minT <= maxT) deltaTick = Math.max(lo - minT, Math.min(hi - maxT, deltaTick));
    const out: { bone: string; tick: number }[] = [];
    for (const [bone, ticks] of byBone) {
      const list = this.boneKeys.get(bone); if (!list) continue;
      const picked = list.filter((k) => ticks.has(k.tick));
      let rest = list.filter((k) => !ticks.has(k.tick));
      for (const k of picked) { const to = this.snapTick(Math.max(lo, Math.min(hi, k.tick + deltaTick))); rest = rest.filter((x) => x.tick !== to); rest.push({ ...copyCurve(k), tick: to, rot: k.rot.clone(), pos: k.pos.clone(), auto: k.auto, pole: k.pole, knee: k.knee }); out.push({ bone, tick: to }); }
      rest.sort((a, b) => a.tick - b.tick); this.boneKeys.set(bone, rest);
    }
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits(bones));
    return [...gm.out, ...out];
  }
  copyBones(names?: string[]): number {
    const src = (names?.length ? names : this.selectedBones).filter((n) => this.boneKeys.has(n));
    this.boneClipboard.clear();
    for (const n of src) this.boneClipboard.set(n, this.cloneKeys(this.boneKeys.get(n)!));
    return this.boneClipboard.size;
  }
  clipboardSize(): number { return this.boneClipboard.size; }
  pasteBones(targets?: string[]): number {
    if (!this.boneClipboard.size) return 0;
    const tgts = (targets?.length ? targets : this.selectedBones);
    const pairs: [string, BoneKey[]][] = this.boneClipboard.size === 1
      ? (tgts.length ? tgts : [...this.boneClipboard.keys()]).filter((n) => this.bodyBones.has(n)).map((d) => [d, this.cloneKeys([...this.boneClipboard.values()][0])])
      : [...this.boneClipboard.entries()].filter(([n]) => this.bodyBones.has(n)).map(([n, k]) => [n, this.cloneKeys(k)]);
    if (!pairs.length) return 0;
    const names = pairs.map(([n]) => n), before = this.snapshotEdits(names);
    for (const [n, k] of pairs) { this.liveEdits.delete(n); this.boneKeys.set(n, k); }
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    this.pushBoneHistory(before, this.snapshotEdits(names));
    return pairs.length;
  }
  private editSetName(): string | null { const m = this.editText ? /AnimationSet\s+(\S+)\s*\{/.exec(this.editText) : null; return m ? m[1] : null; }
  private applyEditsToText(text: string, keysByBone: Map<string, BoneKey[]>, setName: string | null): { text: string; bones: number } {
    let bones = 0;
    for (const [bone, keys] of keysByBone) {
      if (!keys.length) continue;
      const ticks = this.bakeTicks(keys, ticksPerSecond(text));
      let touched = false;
      if (keys.some((k) => Math.abs(k.rot.w) <= 0.9999995)) {
        try {
          if (keys.length === 1) text = applyDelta(text, bone, appDeltaToX([keys[0].rot.w, keys[0].rot.x, keys[0].rot.y, keys[0].rot.z]), setName, 'post').text;
          else text = applyRotTimeline(text, bone, (tk) => { const r = this.sampleList(keys, tk).rot; return appDeltaToX([r.w, r.x, r.y, r.z]); }, ticks, setName, 'post').text;
          touched = true;
        } catch {  }
      }
      if (keys.some((k) => k.pos.lengthSq() > 1e-12)) {
        try {
          if (keys.length === 1) text = applyTranslationDelta(text, bone, appPosToX([keys[0].pos.x, keys[0].pos.y, keys[0].pos.z]), setName).text;
          else text = applyPosTimeline(text, bone, (tk) => { const p = this.sampleList(keys, tk).pos; return appPosToX([p.x, p.y, p.z]); }, ticks, setName).text;
          touched = true;
        } catch {  }
      }
      if (touched) bones++;
    }
    return { text, bones };
  }
  private bakeTicks(keys: BoneKey[], tps: number): number[] {
    const out = keys.map((k) => k.tick), step = Math.max(1, Math.round(tps / 30));
    for (let i = 0; i < keys.length - 1; i++) {
      const a = keys[i], b = keys[i + 1];
      if (a.interp === 'linear') continue;
      if (a.interp === 'constant') { if (b.tick - 1 > a.tick) out.push(b.tick - 1); continue; }
      for (let t = a.tick + step; t < b.tick; t += step) out.push(t);
    }
    return out;
  }
  bakeEdits(saveAs?: string): { name: string; text: string; bones: number } | null {
    if (!this.editText) return null;
    const setName = this.editSetName(), tick = this.currentTick();
    const perClip = new Map<string, BoneKey[]>();
    for (const bone of this.editedBoneNames()) { const kl = this.effectiveKeyList(bone, tick); if (kl.length) perClip.set(bone, kl); }
    for (const [n, ks] of this.bakedLimbs()) perClip.set(n, ks);
    const merged = this.mergedKeysForClip(this.editClipName ?? '', perClip);
    if (!merged.size && this.lengthScale === 1 && this.clipEnd == null && this.freezeAt == null) return null;
    let baseText = this.lengthScale !== 1 ? scaleSetTicks(this.editText, this.lengthScale, setName).text : this.editText;
    if (this.freezeAt != null) baseText = holdSetFrom(baseText, this.freezeAt, setName).text;
    if (this.clipEnd != null) baseText = trimSetEnd(baseText, this.clipEnd, setName).text;
    const r = this.applyEditsToText(baseText, merged, setName);
    let text = r.text;
    let name = this.editClipName || setName || 'edited';
    const target = saveAs?.trim().replace(/[^A-Za-z0-9_]/g, '_');
    if (target && setName && target !== setName) { text = renameSet(text, setName, target).text; name = target; }
    else if (target) name = target;
    return { name, text, bones: r.bones };
  }
  async bakeClipEdit(clip: Clip, data: { lengthScale?: number; clipEnd?: number | null; freezeAt?: number | null; bones: Record<string, { tick: number; rot: number[]; pos: number[] }[]>; baked?: Record<string, SerKey[]> }, saveAs?: string): Promise<{ name: string; text: string; bones: number }> {
    if (!isEditableClipFormat(clip.format)) throw new Error(`${clip.name}: not an .x, fbx or glb clip`);
    let text0 = await this.sourceXText(clip);
    if (!text0) throw new Error(`${clip.name}: could not read it as an .x clip`);
    const m = /AnimationSet\s+(\S+)\s*\{/.exec(text0), setName = m ? m[1] : null;
    const lengthScale = data.lengthScale ?? 1;
    if (lengthScale !== 1) text0 = scaleSetTicks(text0, lengthScale, setName).text;
    if (data.freezeAt != null) text0 = holdSetFrom(text0, data.freezeAt, setName).text;
    if (data.clipEnd != null) text0 = trimSetEnd(text0, data.clipEnd, setName).text;
    const keys = this.desBones(data.bones as Record<string, SerKey[]>);
    if (data.baked) for (const [n, ks] of this.desBones(data.baked)) keys.set(n, ks);
    const r = this.applyEditsToText(text0, keys, setName);
    let text = r.text;
    let name = setName || clip.name;
    const target = saveAs?.trim().replace(/[^A-Za-z0-9_]/g, '_');
    if (target && setName && target !== setName) { text = renameSet(text, setName, target).text; name = target; }
    else if (target) name = target;
    return { name, text, bones: r.bones };
  }
  async bakeAll(available?: Clip[], opts: { prefix?: string; suffix?: string; only?: Iterable<string> } = {}): Promise<{ files: { rel: string; name: string; text: string; bones: number }[]; errors: string[] }> {
    const live = this.bakedLimbs();
    this.syncCurrentToProject();
    const { prefix = '', suffix = '' } = opts;
    const only = opts.only ? new Set(opts.only) : null;
    const toBake = new Map<string, { clip: Clip; keys: Map<string, BoneKey[]>; lengthScale: number; clipEnd: number | null; freezeAt?: number | null }>();
    for (const [rel, entry] of this.project) if (entry.keys.size || entry.lengthScale !== 1 || entry.clipEnd != null || entry.freezeAt != null) toBake.set(rel, entry);
    if (available && this.setDeltas.length) for (const c of available) { const rel = c.rel || c.name; if (!toBake.has(rel) && this.mergedKeysForClip(c.name, new Map()).size) toBake.set(rel, { clip: c, keys: new Map(), lengthScale: 1, clipEnd: null }); }
    if (only) for (const rel of [...toBake.keys()]) if (!only.has(rel)) toBake.delete(rel);
    const files: { rel: string; name: string; text: string; bones: number }[] = [], errors: string[] = [];
    for (const [rel, entry] of toBake) {
      if (!isEditableClipFormat(entry.clip.format)) { errors.push(`${entry.clip.name}: not an .x, fbx or glb clip`); continue; }
      try {
        let text0 = await this.sourceXText(entry.clip);
        if (!text0) { errors.push(`${entry.clip.name}: could not read it as an .x clip`); continue; }
        const m = /AnimationSet\s+(\S+)\s*\{/.exec(text0), setName = m ? m[1] : null;
        if (entry.lengthScale !== 1) text0 = scaleSetTicks(text0, entry.lengthScale, setName).text;
        if (entry.freezeAt != null) text0 = holdSetFrom(text0, entry.freezeAt, setName).text;
        if (entry.clipEnd != null) text0 = trimSetEnd(text0, entry.clipEnd, setName).text;
        const baked = rel === this.editClipKey ? live : (entry as ProjEntry).baked, keys = new Map(entry.keys);
        if (baked) for (const [n, ks] of baked) keys.set(n, ks);
        const merged = this.mergedKeysForClip(entry.clip.name, keys);
        const r = this.applyEditsToText(text0, merged, setName);
        let text = r.text;
        let name = setName || entry.clip.name;
        const target = setName ? (prefix + setName + suffix).replace(/[^A-Za-z0-9_]/g, '_') : null;
        if (target && setName && target !== setName) { text = renameSet(text, setName, target).text; name = target; }
        files.push({ rel, name, text, bones: r.bones });
      } catch (e) { errors.push(`${entry.clip.name}: ${String((e as Error)?.message ?? e)}`); }
    }
    return { files, errors };
  }
  promoteToSetWide(match: string): number {
    const tick = this.currentTick(), keys = new Map<string, BoneKey[]>();
    for (const n of this.editedBoneNames()) { const kl = this.effectiveKeyList(n, tick); if (kl.length) keys.set(n, this.cloneKeys(kl)); }
    if (!keys.size) return 0;
    this.setDeltas.push({ match: match.trim() || '*', keys });
    this.boneKeys.clear(); this.liveEdits.clear(); this.syncCurrentToProject();
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    return keys.size;
  }
  setWideLayers(): { match: string; bones: number }[] { return this.setDeltas.map((s) => ({ match: s.match, bones: s.keys.size })); }
  removeSetWide(index: number) { if (index < 0 || index >= this.setDeltas.length) return; this.setDeltas.splice(index, 1); if (this.editMode) this.applyBoneOverrides(); this.onBoneEdit?.(); }
  private serBones(keys: Map<string, BoneKey[]>): Record<string, SerKey[]> { const o: Record<string, SerKey[]> = {}; for (const [b, ks] of keys) o[b] = ks.map((k) => ({ tick: k.tick, rot: [k.rot.w, k.rot.x, k.rot.y, k.rot.z], pos: [k.pos.x, k.pos.y, k.pos.z], c: this.serCurve(k), ...(k.auto ? { a: 1 as const } : {}), ...(k.pole ? { p: 1 as const } : {}), ...(k.knee != null ? { n: k.knee } : {}) })); return o; }
  private desBones(o: Record<string, SerKey[]>): Map<string, BoneKey[]> { const m = new Map<string, BoneKey[]>(); for (const b of Object.keys(o)) m.set(b, o[b].map((k) => ({ ...(k.c ? this.desCurve(k.c) : { interp: 'linear' as Interp }), tick: k.tick, rot: new THREE.Quaternion(k.rot[1], k.rot[2], k.rot[3], k.rot[0]), pos: new THREE.Vector3(k.pos[0], k.pos[1], k.pos[2]), auto: k.a === 1, pole: k.p === 1, knee: k.n }))); return m; }
  private serCurve(k: KeyCurve): SerCurve { const c = copyCurve(k), o: SerCurve = {}; if (c.interp) o.i = c.interp; if (c.easing) o.ea = c.easing; if (c.h) o.h = c.h; return o; }
  private desCurve(c: SerCurve): KeyCurve { return copyCurve({ interp: c.i, easing: c.ea, h: c.h }); }
  worklist(): Worklist | null { return this.worklistDoc; }
  loadWorklist(w: Worklist | null) {
    this.worklistDoc = w && Array.isArray(w.items)
      ? { name: w.name || 'Worklist', items: w.items.filter((i) => i && i.name).map((i) => ({ name: i.name, group: i.group || 'Ungrouped', status: i.status === 'done' || i.status === 'wip' ? i.status : 'todo', ...(i.optional ? { optional: true as const } : {}) })) }
      : null;
    this.reindexWorklist();
    this.onProjectChange?.();
  }
  private reindexWorklist() { this.worklistIdx.clear(); for (const i of this.worklistDoc?.items ?? []) this.worklistIdx.set(i.name.toLowerCase(), i); }
  worklistItem(clipName: string): WorklistItem | undefined { return this.worklistIdx.get(clipName.toLowerCase()); }
  setClipStatus(clipNames: string | string[], status: WorklistStatus): number {
    let n = 0;
    for (const c of typeof clipNames === 'string' ? [clipNames] : clipNames) {
      const it = this.worklistIdx.get(c.toLowerCase());
      if (it && it.status !== status) { it.status = status; n++; }
    }
    if (n) this.onProjectChange?.();
    return n;
  }
  exportProject(): AnimProject {
    this.syncCurrentToProject();
    return {
      version: 1,
      clips: [...this.project.entries()].map(([rel, v]) => ({ rel, name: v.clip.name, format: v.clip.format, id: v.clip.id, lengthScale: v.lengthScale, clipEnd: v.clipEnd, ...(v.freezeAt != null ? { freezeAt: v.freezeAt } : {}), editedAt: v.editedAt, bones: this.serBones(v.keys), ...(v.baked ? { baked: this.serBones(v.baked) } : {}), ...(v.grips?.size ? { grips: this.serGrips(v.grips) } : {}) })),
      setDeltas: this.setDeltas.map((s) => ({ match: s.match, bones: this.serBones(s.keys) })),
      worklist: this.worklistDoc,
    };
  }
  exportClipEdit(evenUnedited = false): { clip: string; rel?: string; format?: string; id?: string; lo: number; hi: number; lengthScale: number; clipEnd: number | null; freezeAt?: number | null; bones: Record<string, SerKey[]>; baked?: Record<string, SerKey[]>; grips?: SerGrip[] } | null {
    const names = this.editedBoneNames();
    if (!evenUnedited && !names.length && !this.grips.size && this.lengthScale === 1 && this.clipEnd == null && this.freezeAt == null) return null;
    const tick = this.currentTick(), keys = new Map<string, BoneKey[]>();
    for (const n of names) { const kl = this.effectiveKeyList(n, tick); if (kl.length) keys.set(n, kl); }
    const [lo, hi] = this.origTickRange();
    const baked = this.bakedLimbs();
    return { clip: this.editClipName ?? '', rel: this.currentClip?.rel, format: this.currentClip?.format, id: this.currentClip?.id, lo, hi, lengthScale: this.lengthScale, clipEnd: this.clipEnd, ...(this.freezeAt != null ? { freezeAt: this.freezeAt } : {}), bones: this.serBones(keys), ...(baked.size ? { baked: this.serBones(baked) } : {}), ...(this.grips.size ? { grips: this.serGrips(this.grips) } : {}) };
  }
  applyClipEdit(data: { lengthScale?: number; clipEnd?: number | null; freezeAt?: number | null; bones: Record<string, { tick: number; rot: number[]; pos: number[] }[]>; grips?: SerGrip[] }) {
    this.boneKeys.clear(); this.liveEdits.clear();
    for (const [n, k] of this.desBones(data.bones as Record<string, SerKey[]>)) this.boneKeys.set(n, k);
    this.grips = this.desGrips(data.grips);
    this.lengthScale = data.lengthScale ?? 1; this.clipEnd = data.clipEnd ?? null; this.freezeAt = data.freezeAt ?? null;
    this.refreshCurrentPose();
    this.onBoneEdit?.();
  }
  importProject(data: AnimProject): { clips: number; bones: number; worklist: number } {
    if (!data || typeof data !== 'object' || !Array.isArray(data.clips)) throw new Error('not an animation project');
    const before = new Map<string, ProjEntry | null>();
    for (const rel of this.project.keys()) before.set(rel, this.cloneEntry(this.project.get(rel)!));
    for (const c of data.clips) if (!before.has(c.rel)) before.set(c.rel, null);
    const prevSet = this.setDeltas, prevWork = this.worklistDoc;
    this.project.clear();
    for (const c of data.clips) this.project.set(c.rel, { clip: { id: c.id ?? c.rel, name: c.name, format: c.format, rel: c.rel }, keys: this.desBones(c.bones), lengthScale: c.lengthScale ?? 1, clipEnd: c.clipEnd ?? null, ...(c.freezeAt != null ? { freezeAt: c.freezeAt } : {}), editedAt: c.editedAt ?? Date.now(), ...(c.baked ? { baked: this.desBones(c.baked) } : {}), ...(c.grips?.length ? { grips: this.desGrips(c.grips) } : {}) });
    this.setDeltas = (data.setDeltas ?? []).map((s) => ({ match: s.match || '*', keys: this.desBones(s.bones) }));
    this.loadWorklist(data.worklist ?? null);
    this.boneKeys.clear(); this.liveEdits.clear(); this.grips.clear();
    this.lengthScale = 1; this.clipEnd = null; this.freezeAt = null;
    if (this.editClipKey) { const saved = this.project.get(this.editClipKey); if (saved) { this.lengthScale = saved.lengthScale; this.clipEnd = saved.clipEnd; this.freezeAt = saved.freezeAt ?? null; for (const [n, k] of saved.keys) this.boneKeys.set(n, this.cloneKeys(k)); if (saved.grips) this.grips = this.cloneGrips(saved.grips); } }
    this.refreshCurrentPose();
    this.lastBulk = { label: `loaded a project over ${before.size} animation${before.size === 1 ? '' : 's'}`, before, setDeltas: prevSet, worklist: prevWork };
    this.onBoneEdit?.();
    return this.projectStats();
  }
  projectStats(): { clips: number; bones: number; worklist: number } {
    this.syncCurrentToProject();
    let bones = 0;
    for (const v of this.project.values()) bones += v.keys.size;
    return { clips: this.project.size, bones, worklist: this.worklistDoc?.items.length ?? 0 };
  }
  clearProject(): number {
    this.syncCurrentToProject();
    const n = this.clearClipEdits([...this.project.values()].map((v) => v.clip));
    if (this.setDeltas.length) { this.setDeltas = []; this.refreshCurrentPose(); this.onBoneEdit?.(); }
    return n;
  }

  private static readonly R_ARM = ['Bip01_R_UpperArm', 'Bip01_R_Forearm', 'Bip01_R_Hand'];
  private static readonly L_ARM = ['Bip01_L_UpperArm', 'Bip01_L_Forearm', 'Bip01_L_Hand'];
  private static readonly R_LEG = ['Bip01_R_Thigh', 'Bip01_R_Calf', 'Bip01_R_Foot'];
  private static readonly L_LEG = ['Bip01_L_Thigh', 'Bip01_L_Calf', 'Bip01_L_Foot'];
  private static readonly SPINE_COLUMN = ['Bip01_Spine', 'Bip01_Spine1', 'Bip01_Neck', 'Bip01_Head'];
  private static readonly HANDLES: { bone: string; label: string; role: 'ik' | 'pole' | 'aim' | 'move' | 'free'; chain?: string[] }[] = [
    { bone: 'Bip01_R_Hand', label: 'R hand', role: 'ik', chain: CharacterEngine.R_ARM },
    { bone: 'Bip01_R_Forearm', label: 'R elbow', role: 'pole', chain: CharacterEngine.R_ARM },
    { bone: 'Bip01_L_Hand', label: 'L hand', role: 'ik', chain: CharacterEngine.L_ARM },
    { bone: 'Bip01_L_Forearm', label: 'L elbow', role: 'pole', chain: CharacterEngine.L_ARM },
    { bone: 'Bip01_R_Foot', label: 'R foot', role: 'ik', chain: CharacterEngine.R_LEG },
    { bone: 'Bip01_R_Calf', label: 'R knee', role: 'pole', chain: CharacterEngine.R_LEG },
    { bone: 'Bip01_L_Foot', label: 'L foot', role: 'ik', chain: CharacterEngine.L_LEG },
    { bone: 'Bip01_L_Calf', label: 'L knee', role: 'pole', chain: CharacterEngine.L_LEG },
    { bone: 'Bip01_Head', label: 'head', role: 'aim' },
    { bone: 'Bip01_Spine1', label: 'chest', role: 'aim' },
    { bone: 'Bip01_Spine', label: 'spine', role: 'aim' },
    { bone: 'Bip01_Pelvis', label: 'hips', role: 'move' },
    { bone: 'Translation_Data', label: 'root motion', role: 'free' },
  ];
  private static readonly ROOT_NODES = ['Bip01', 'Translation_Data'];
  private static readonly LIST_ONLY_BONES: { bone: string; label: string }[] = [{ bone: 'Bip01', label: 'body root' }];
  private static readonly DRESS_BONES = ['Bip01_DressFront', 'Bip01_DressFront02', 'Bip01_DressBack', 'Bip01_DressBack02'];
  private static readonly DRESS_HANDLES: { bone: string; label: string; role: 'ik' | 'pole' | 'aim' | 'move' | 'free' }[] = [
    { bone: 'Bip01_DressFront', label: 'skirt front', role: 'aim' },
    { bone: 'Bip01_DressFront02', label: 'skirt front lo', role: 'aim' },
    { bone: 'Bip01_DressBack', label: 'skirt back', role: 'aim' },
    { bone: 'Bip01_DressBack02', label: 'skirt back lo', role: 'aim' },
  ];
  private static readonly PROP_BONES: { bone: string; label: string; role: 'free' }[] = [
    { bone: 'Bip01_Prop1', label: 'R prop', role: 'free' },
    { bone: 'Bip01_Prop2', label: 'L prop', role: 'free' },
  ];
  private showPropNodes = false;
  private static readonly FINGER_HANDLES: { bone: string; label: string; role: 'aim' }[] = [
    { bone: 'Bip01_R_Finger0', label: 'R thumb', role: 'aim' },
    { bone: 'Bip01_R_Finger1', label: 'R fingers', role: 'aim' },
    { bone: 'Bip01_L_Finger0', label: 'L thumb', role: 'aim' },
    { bone: 'Bip01_L_Finger1', label: 'L fingers', role: 'aim' },
  ];
  private showFingerNodes = false;
  private activeHandles(): { bone: string; label: string; role: 'ik' | 'pole' | 'aim' | 'move' | 'free'; chain?: string[] }[] {
    const h = [...CharacterEngine.HANDLES, ...(this.dressVisible() ? CharacterEngine.DRESS_HANDLES : [])];
    if (this.showPropNodes) h.push(...CharacterEngine.PROP_BONES);
    if (this.showFingerNodes) h.push(...CharacterEngine.FINGER_HANDLES);
    return h;
  }
  handleList(): { bone: string; label: string }[] {
    const seen = new Set<string>(), list: { bone: string; label: string }[] = [];
    for (const h of this.activeHandles()) if (this.bodyBones.has(h.bone) && !seen.has(h.bone)) { seen.add(h.bone); list.push({ bone: h.bone, label: h.label }); }
    for (const p of [...CharacterEngine.LIST_ONLY_BONES, ...CharacterEngine.PROP_BONES, ...CharacterEngine.FINGER_HANDLES]) if (this.bodyBones.has(p.bone) && !seen.has(p.bone)) { seen.add(p.bone); list.push({ bone: p.bone, label: p.label }); }
    return list;
  }
  followBoneOptions(targetId: string): { bone: string; label: string }[] {
    const a = this.actorById(targetId); if (!a || !a.rigs.bodyRig()) return [];
    if (a.animal) return this.animalBoneOptions(a);
    return this.withActor(a, () => { if (!a.bodyBones.size) this.buildBoneMap(); return this.handleList(); });
  }
  private static readonly ANIMAL_BONES: [string, string][] = [
    ['Bip01_Head', 'head'], ['Bip01_Neck', 'neck'], ['Bip01_Spine1', 'shoulders'], ['Bip01_Spine', 'back'], ['Bip01_Pelvis', 'hips'],
    ['Bip01_L_Hand', 'front L foot'], ['Bip01_R_Hand', 'front R foot'], ['Bip01_L_Foot', 'rear L foot'], ['Bip01_R_Foot', 'rear R foot'],
    ['Bip01_Jaw', 'mouth'], ['Bip01_Tail', 'tail'],
  ];
  private animalBoneOptions(a: Actor): { bone: string; label: string }[] {
    const names: string[] = [];
    a.rigs.bodyRig()!.root.traverse((o) => { if ((o as THREE.Bone).isBone && !names.includes(o.name)) names.push(o.name); });
    const known = CharacterEngine.ANIMAL_BONES.filter(([b]) => names.includes(b)).map(([bone, label]) => ({ bone, label }));
    if (known.length) return known;
    return names.map((bone) => ({ bone, label: bone.replace(/^(DEF|Bip01)_/, '').replace(/_/g, ' ') }));
  }
  isPropBone(name: string): boolean { return CharacterEngine.PROP_BONES.some((p) => p.bone === name); }
  propNodesOn(): boolean { return this.showPropNodes; }
  setPropNodes(on: boolean) { this.showPropNodes = on; if (this.editMode && this.boneOverlay) { this.setupOverlay(false); this.setupOverlay(true); } this.onBoneEdit?.(); }
  fingerNodesOn(): boolean { return this.showFingerNodes; }
  setFingerNodes(on: boolean) { this.showFingerNodes = on; if (this.editMode && this.boneOverlay) { this.setupOverlay(false); this.setupOverlay(true); } this.onBoneEdit?.(); }
  propFollowOf(name: string): boolean { return this.propFollow.get(name) ?? true; }
  setPropFollow(name: string, on: boolean) {
    if (!on && this.editMode) { this.rigs.bodyRig()?.root.updateMatrixWorld(true); const fb = this.followPoseOf(name); if (fb) this.propRest.set(name, { quat: fb.quat.clone(), pos: fb.pos.clone() }); }
    this.propFollow.set(name, on);
    if (this.editMode) { this.restoreBase(); this.rigs.repose(this.rigs.time()); this.captureBoneBase(); this.applyBoneOverrides(); }
  }

  private static readonly GRIP_DEFS: { hand: string; prop: string; other: string; chain: string[]; lane: string; label: string }[] = [
    { hand: 'Bip01_L_Hand', prop: 'Bip01_Prop1', other: 'Bip01_R_Hand', chain: CharacterEngine.L_ARM, lane: 'Grip_L_Hand', label: 'L hand grip' },
    { hand: 'Bip01_R_Hand', prop: 'Bip01_Prop2', other: 'Bip01_L_Hand', chain: CharacterEngine.R_ARM, lane: 'Grip_R_Hand', label: 'R hand grip' },
  ];
  private static readonly GRIP_SKIN = 0.018;
  private gripBlend = 3;
  private gripHere = false;
  private gripDef(name: string) { return CharacterEngine.GRIP_DEFS.find((d) => d.hand === name || d.lane === name) ?? null; }
  isGripLane(name: string): boolean { return CharacterEngine.GRIP_DEFS.some((d) => d.lane === name); }
  private cloneGrips(m: Map<string, GripTrack>): Map<string, GripTrack> {
    const out = new Map<string, GripTrack>();
    for (const [h, g] of m) out.set(h, { follow: { ...g.follow }, keys: g.keys.map((k) => ({ tick: k.tick, w: k.w, pos: k.pos.clone(), rot: k.rot.clone() })) });
    return out;
  }
  private sameGrips(a: Map<string, GripTrack> | undefined, b: Map<string, GripTrack> | undefined): boolean {
    const x = a ?? new Map<string, GripTrack>(), y = b ?? new Map<string, GripTrack>();
    if (x.size !== y.size) return false;
    for (const [h, g] of x) {
      const o = y.get(h); if (!o || o.keys.length !== g.keys.length) return false;
      if (o.follow.x !== g.follow.x || o.follow.y !== g.follow.y || o.follow.z !== g.follow.z || o.follow.rot !== g.follow.rot) return false;
      for (let i = 0; i < g.keys.length; i++) { const p = g.keys[i], q = o.keys[i]; if (p.tick !== q.tick || p.w !== q.w || !p.pos.equals(q.pos) || !p.rot.equals(q.rot)) return false; }
    }
    return true;
  }
  private serGrips(m: Map<string, GripTrack>): SerGrip[] {
    return [...m].map(([hand, g]) => ({ hand, f: [+g.follow.x, +g.follow.y, +g.follow.z, +g.follow.rot], keys: g.keys.map((k) => ({ t: k.tick, w: k.w, p: [k.pos.x, k.pos.y, k.pos.z], q: [k.rot.w, k.rot.x, k.rot.y, k.rot.z] })) }));
  }
  private desGrips(s?: SerGrip[]): Map<string, GripTrack> {
    const m = new Map<string, GripTrack>();
    for (const g of s ?? []) {
      if (!this.gripDef(g.hand) || !g.keys?.length) continue;
      const f = g.f ?? [1, 1, 1, 1];
      m.set(g.hand, { follow: { x: !!f[0], y: !!f[1], z: !!f[2], rot: !!f[3] }, keys: g.keys.map((k) => ({ tick: k.t, w: k.w, pos: new THREE.Vector3(k.p[0], k.p[1], k.p[2]), rot: new THREE.Quaternion(k.q[1], k.q[2], k.q[3], k.q[0]) })).sort((a, b) => a.tick - b.tick) });
    }
    return m;
  }
  holdsOut(): SerGrip[] { return this.serGrips(this.grips); }
  holdsIn(s: SerGrip[] | undefined) { this.grips = this.desGrips(s); if (this.editMode || this.grips.size) this.applyBoneOverrides(); }
  holdBatching(): boolean { return this.gripBatchBefore != null; }
  private gripChains(): string[][] {
    return CharacterEngine.GRIP_DEFS.filter((d) => this.grips.get(d.hand)?.keys.some((k) => k.w > 1e-4) && this.bodyBones.has(d.prop) && d.chain.every((n) => this.bodyBones.has(n))).map((d) => d.chain);
  }
  private sampleGrip(g: GripTrack, tick: number): { w: number; pos: THREE.Vector3; rot: THREE.Quaternion } | null {
    const ks = g.keys; if (!ks.length) return null;
    const at = (k: GripKey) => ({ w: k.w, pos: k.pos.clone(), rot: k.rot.clone() });
    if (tick <= ks[0].tick) return at(ks[0]);
    if (tick >= ks[ks.length - 1].tick) return at(ks[ks.length - 1]);
    let i = 0; while (i < ks.length - 2 && tick >= ks[i + 1].tick) i++;
    const a = ks[i], b = ks[i + 1], u = (tick - a.tick) / Math.max(1e-6, b.tick - a.tick), s = u * u * (3 - 2 * u);
    const w = a.w + (b.w - a.w) * s;
    if ((a.w >= 0.5) !== (b.w >= 0.5)) { const on = a.w >= 0.5 ? a : b; return { w, pos: on.pos.clone(), rot: on.rot.clone() }; }
    return { w, pos: a.pos.clone().lerp(b.pos, s), rot: a.rot.clone().slerp(b.rot, s) };
  }
  private putGripKey(g: GripTrack, tick: number, w: number, pos: THREE.Vector3, rot: THREE.Quaternion) {
    const k: GripKey = { tick, w, pos: pos.clone(), rot: rot.clone() }, i = g.keys.findIndex((x) => x.tick === tick);
    if (i >= 0) g.keys[i] = k; else { g.keys.push(k); g.keys.sort((a, b) => a.tick - b.tick); }
  }
  private gripHold(g: GripTrack, tick: number): GripKey[] {
    const ks = g.keys; let i = -1;
    for (let j = 0; j < ks.length; j++) if (ks[j].tick <= tick) i = j;
    const seed = i >= 0 && ks[i].w >= 0.5 ? i : i + 1 < ks.length && ks[i + 1].w >= 0.5 ? i + 1 : -1;
    if (seed < 0) return [];
    let a = seed, b = seed;
    while (a > 0 && ks[a - 1].w >= 0.5) a--;
    while (b < ks.length - 1 && ks[b + 1].w >= 0.5) b++;
    return ks.slice(a, b + 1);
  }
  private gripWorld(def: { prop: string }, pos: THREE.Vector3, rot: THREE.Quaternion): { T: THREE.Vector3; Q: THREE.Quaternion } | null {
    const pb = this.bodyBones.get(def.prop); if (!pb) return null;
    const T = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3();
    pb.matrixWorld.clone().multiply(new THREE.Matrix4().compose(pos, rot, new THREE.Vector3(1, 1, 1))).decompose(T, Q, S);
    return { T, Q };
  }
  private gripRelOf(def: { hand: string; prop: string }): { pos: THREE.Vector3; rot: THREE.Quaternion } | null {
    const pb = this.bodyBones.get(def.prop), hb = this.bodyBones.get(def.hand); if (!pb || !hb) return null;
    const pos = new THREE.Vector3(), rot = new THREE.Quaternion(), s = new THREE.Vector3();
    pb.matrixWorld.clone().invert().multiply(hb.matrixWorld).decompose(pos, rot, s);
    return { pos, rot };
  }
  private solveGripArm(def: { chain: string[] }, follow: GripFollow, T: THREE.Vector3, Q: THREE.Quaternion, w: number) {
    const [up, mid, end] = def.chain.map((n) => this.bodyBones.get(n)!);
    const R = up.getWorldPosition(new THREE.Vector3()), M = mid.getWorldPosition(new THREE.Vector3()), E = end.getWorldPosition(new THREE.Vector3());
    const Ef = end.getWorldQuaternion(new THREE.Quaternion());
    const frame = this.active.root.matrixWorld, inv = frame.clone().invert();
    const tl = T.clone().applyMatrix4(inv), el = E.clone().applyMatrix4(inv);
    if (!follow.x) tl.x = el.x;
    if (!follow.y) tl.y = el.y;
    if (!follow.z) tl.z = el.z;
    const target = E.clone().lerp(tl.applyMatrix4(frame), w), q = Ef.clone().slerp(follow.rot ? Q : Ef, w);
    this.solveIk(def.chain, target, this.computePoleDir(def.chain, R, E, M), R.distanceTo(M), M.distanceTo(E));
    if (end.parent) { end.quaternion.copy(end.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(q)); end.updateMatrixWorld(true); }
  }
  private gripsHeldByUser(): Set<string> {
    const s = new Set<string>(), d = this.drag;
    if (d?.mode === 'grip' && d.grip) s.add(d.grip);
    if (d && (d.mode === 'ik' || d.mode === 'pole') && d.chain) s.add(d.chain[2]);
    for (const sec of d?.secs ?? []) if ((sec.role === 'ik' || sec.role === 'pole') && sec.chain) s.add(sec.chain[2]);
    if (this.boneModal?.mode === 'rotate') for (const def of CharacterEngine.GRIP_DEFS) if (this.boneModal.bones.some((b) => def.chain.includes(b))) s.add(def.hand);
    return s;
  }
  private liveGripFollow() {
    if (this.applyGrips(this.playing ? this.currentTick() : this.snapTick(this.currentTick()))) this.posePropFollow();
  }
  private applyGrips(tick: number): boolean {
    if (this.limbSampling || !this.grips.size) return false;
    let any = false;
    const user = this.gripsHeldByUser();
    for (const def of CharacterEngine.GRIP_DEFS) {
      const g = this.grips.get(def.hand); if (!g || user.has(def.hand) || !def.chain.every((n) => this.bodyBones.has(n))) continue;
      const s = this.sampleGrip(g, tick); if (!s || s.w < 1e-4) continue;
      const t = this.gripWorld(def, s.pos, s.rot); if (!t) continue;
      this.solveGripArm(def, g.follow, t.T, t.Q, Math.min(1, s.w));
      any = true;
    }
    return any;
  }
  private gripItem(def: { prop: string }): HeldEntry | null {
    let hidden: HeldEntry | null = null;
    for (const h of this.held.values()) if (h.prop === def.prop) { if (h.holder.visible) return h; hidden = h; }
    return hidden;
  }
  private gripAxisWorld(def: { prop: string }): { c: THREE.Vector3; a: THREE.Vector3; len: number } | null {
    const pb = this.bodyBones.get(def.prop); if (!pb) return null;
    const h = this.gripItem(def);
    if (!h) return { c: pb.getWorldPosition(new THREE.Vector3()), a: new THREE.Vector3(0, 1, 0).transformDirection(pb.matrixWorld), len: 0.3 };
    h.gunObj.updateWorldMatrix(true, true);
    const box = new THREE.Box3(), tmp = new THREE.Box3(), toGun = h.gunObj.matrixWorld.clone().invert();
    h.holder.traverse((o) => {
      const m = o as THREE.Mesh; if (!m.isMesh) return;
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      tmp.copy(m.geometry.boundingBox!).applyMatrix4(toGun.clone().multiply(m.matrixWorld)); box.union(tmp);
    });
    if (box.isEmpty()) return { c: pb.getWorldPosition(new THREE.Vector3()), a: new THREE.Vector3(0, 1, 0).transformDirection(pb.matrixWorld), len: 0.3 };
    const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
    const a = size.x >= size.y && size.x >= size.z ? new THREE.Vector3(1, 0, 0) : size.y >= size.z ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
    const w = h.gunObj.matrixWorld, end = c.clone().addScaledVector(a, Math.max(size.x, size.y, size.z) / 2).applyMatrix4(w);
    const cw = c.applyMatrix4(w);
    return { c: cw, a: a.transformDirection(w), len: end.distanceTo(cw) * 2 };
  }
  private axisRadial(ax: { c: THREE.Vector3; a: THREE.Vector3 }, p: THREE.Vector3): THREE.Vector3 {
    const d = p.clone().sub(ax.c); d.addScaledVector(ax.a, -d.dot(ax.a));
    return d.lengthSq() < 1e-10 ? new THREE.Vector3().crossVectors(ax.a, new THREE.Vector3(0, 1, 0)).normalize() : d.normalize();
  }
  private palmWorld(hand: string): THREE.Vector3 {
    const hb = this.bodyBones.get(hand)!, fb = this.bodyBones.get(hand.replace('_Hand', '_Finger1'));
    const w = hb.getWorldPosition(new THREE.Vector3());
    return fb ? w.add(fb.getWorldPosition(new THREE.Vector3())).multiplyScalar(0.5) : w;
  }
  private gripSurfaceAt(def: { prop: string }, e: { clientX: number; clientY: number }): THREE.Intersection | null {
    const h = this.gripItem(def); if (!h || !h.holder.visible) return null;
    this.setRayClient(e.clientX, e.clientY);
    return this.raycaster.intersectObject(h.holder, true)[0] ?? null;
  }
  private editGrip(hand: string, fn: (spot: { pos: THREE.Vector3; rot: THREE.Quaternion }) => void, here = this.gripHere): boolean {
    const g = this.grips.get(hand); if (!g) return false;
    const tick = this.snapTick(this.currentTick()), s = this.sampleGrip(g, tick); if (!s || s.w < 0.5) return false;
    const before = this.cloneGrips(this.grips);
    if (here) { const spot = { pos: s.pos, rot: s.rot }; fn(spot); this.putGripKey(g, tick, g.keys.find((k) => k.tick === tick)?.w ?? Math.max(0.5, s.w), spot.pos, spot.rot); }
    else for (const k of this.gripHold(g, tick)) fn(k);
    this.afterGripEdit(before);
    return true;
  }
  private gripBatchBefore: Map<string, GripTrack> | null = null;
  private afterGripEdit(before: Map<string, GripTrack>) {
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
    if (!this.gripBatchBefore) this.pushGripHistory(before);
  }
  private pushGripHistory(before: Map<string, GripTrack>) {
    const after = this.cloneGrips(this.grips);
    if (!this.sameGrips(before, after)) this.pushProp(() => this.restoreGrips(before), () => this.restoreGrips(after));
  }
  gripBatch(on: boolean) {
    if (on) { if (!this.gripBatchBefore) this.gripBatchBefore = this.cloneGrips(this.grips); return; }
    const b = this.gripBatchBefore; this.gripBatchBefore = null;
    if (b) this.pushGripHistory(b);
  }
  private restoreGrips(m: Map<string, GripTrack>) {
    this.grips = this.cloneGrips(m);
    if (this.editMode) this.applyBoneOverrides();
    this.onBoneEdit?.();
  }
  private editGripWorld(hand: string, delta: THREE.Matrix4, here = this.gripHere): boolean {
    const def = this.gripDef(hand), pb = def && this.bodyBones.get(def.prop); if (!def || !pb) return false;
    const P = pb.matrixWorld.clone(), d = P.clone().invert().multiply(delta).multiply(P), one = new THREE.Vector3(1, 1, 1);
    return this.editGrip(hand, (spot) => { const s = new THREE.Vector3(); new THREE.Matrix4().multiplyMatrices(d, new THREE.Matrix4().compose(spot.pos, spot.rot, one)).decompose(spot.pos, spot.rot, s); }, here);
  }

  gripBlendFrames(): number { return this.gripBlend; }
  setGripBlendFrames(n: number) { this.gripBlend = Math.max(0, Math.min(30, Math.round(n))); }
  gripHereOnly(): boolean { return this.gripHere; }
  setGripHereOnly(on: boolean) { this.gripHere = on; }
  gripHandFor(bone: string | null): string | null { return bone ? CharacterEngine.GRIP_DEFS.find((d) => d.chain.includes(bone))?.hand ?? null : null; }
  gripState(hand: string): { label: string; item: string | null; otherLabel: string; blocked: string | null; has: boolean; w: number; holding: boolean; onKey: boolean; keys: number; short: number; follow: GripFollow } | null {
    const def = this.gripDef(hand); if (!def || !this.bodyBones.has(def.prop)) return null;
    const g = this.grips.get(def.hand), tick = this.snapTick(this.currentTick()), s = g ? this.sampleGrip(g, tick) : null;
    const otherGrip = this.grips.get(def.other);
    const blocked = otherGrip?.keys.some((k) => k.w > 1e-4) ? `The ${def.other.includes('_R_') ? 'right' : 'left'} hand already grips this hand's item: two hands gripping each other would chase each other.` : null;
    const item = this.gripItem(def)?.item.name ?? null;
    let short = 0;
    if (g && s && s.w >= 0.999 && g.follow.x && g.follow.y && g.follow.z && this.bodyBones.has(def.hand)) {
      this.rigs.bodyRig()?.root.updateMatrixWorld(true);
      const t = this.gripWorld(def, s.pos, s.rot); if (t) short = this.bodyBones.get(def.hand)!.getWorldPosition(new THREE.Vector3()).distanceTo(t.T);
    }
    return { label: def.label, item, otherLabel: def.other.includes('_R_') ? 'right hand' : 'left hand', blocked, has: !!g, w: s?.w ?? 0, holding: (s?.w ?? 0) >= 0.5, onKey: !!g?.keys.some((k) => k.tick === tick), keys: g?.keys.length ?? 0, short, follow: g ? { ...g.follow } : { x: true, y: true, z: true, rot: true } };
  }
  gripOn(hand: string, here = false): boolean {
    const def = this.gripDef(hand), st = this.gripState(hand); if (!def || !st || st.blocked || st.holding) return false;
    this.rigs.bodyRig()?.root.updateMatrixWorld(true);
    const cur = this.gripRelOf(def); if (!cur) return false;
    const before = this.cloneGrips(this.grips), tick = this.snapTick(this.currentTick());
    let g = this.grips.get(def.hand);
    if (!g) { g = { follow: { x: true, y: true, z: true, rot: true }, keys: [] }; this.grips.set(def.hand, g); this.putGripKey(g, tick, 1, cur.pos, cur.rot); }
    else {
      const prev = [...g.keys].reverse().find((k) => k.w >= 0.5 && k.tick <= tick) ?? g.keys.find((k) => k.w >= 0.5);
      const spot = here || !prev ? cur : prev;
      const lead = this.snapTick(tick - this.gripBlend * this.frameStepTicks());
      if (lead < tick && !g.keys.some((k) => k.tick > lead && k.tick < tick)) this.putGripKey(g, lead, 0, spot.pos, spot.rot);
      this.putGripKey(g, tick, 1, spot.pos, spot.rot);
    }
    this.afterGripEdit(before);
    return true;
  }
  gripOff(hand: string): boolean {
    const def = this.gripDef(hand), g = def && this.grips.get(def.hand); if (!def || !g) return false;
    const tick = this.snapTick(this.currentTick()), s = this.sampleGrip(g, tick); if (!s || s.w < 0.5) return false;
    const before = this.cloneGrips(this.grips);
    const lag = this.snapTick(tick - this.gripBlend * this.frameStepTicks());
    if (lag < tick && !g.keys.some((k) => k.tick > lag && k.tick < tick)) { const h = this.sampleGrip(g, lag)!; this.putGripKey(g, lag, Math.max(0.5, h.w), s.pos, s.rot); }
    this.putGripKey(g, tick, 0, s.pos, s.rot);
    this.afterGripEdit(before);
    return true;
  }
  removeGrip(hand: string) {
    const def = this.gripDef(hand); if (!def || !this.grips.has(def.hand)) return;
    const before = this.cloneGrips(this.grips);
    this.grips.delete(def.hand);
    this.afterGripEdit(before);
  }
  setGripFollow(hand: string, f: Partial<GripFollow>) {
    const def = this.gripDef(hand), g = def && this.grips.get(def.hand); if (!g) return;
    const before = this.cloneGrips(this.grips);
    Object.assign(g.follow, f);
    this.afterGripEdit(before);
  }
  adjustGrip(hand: string, op: 'slide' | 'orbit' | 'offset' | 'roll', v: number): boolean {
    const def = this.gripDef(hand); if (!def) return false;
    this.rigs.bodyRig()?.root.updateMatrixWorld(true);
    const ax = this.gripAxisWorld(def), hb = this.bodyBones.get(def.hand); if (!ax || !hb) return false;
    const H = hb.getWorldPosition(new THREE.Vector3()), m = new THREE.Matrix4();
    const about = (pivot: THREE.Vector3, q: THREE.Quaternion) => new THREE.Matrix4().makeTranslation(pivot.x, pivot.y, pivot.z).multiply(new THREE.Matrix4().makeRotationFromQuaternion(q)).multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
    if (op === 'slide') m.makeTranslation(ax.a.x * v, ax.a.y * v, ax.a.z * v);
    else if (op === 'orbit') m.copy(about(ax.c, new THREE.Quaternion().setFromAxisAngle(ax.a, v)));
    else if (op === 'roll') m.copy(about(H, new THREE.Quaternion().setFromAxisAngle(ax.a, v)));
    else { const r = this.axisRadial(ax, H).multiplyScalar(v); m.makeTranslation(r.x, r.y, r.z); }
    return this.editGripWorld(def.hand, m);
  }
  private closestOnItem(def: { prop: string }, p: THREE.Vector3): { point: THREE.Vector3; normal: THREE.Vector3 } | null {
    const h = this.gripItem(def); if (!h) return null;
    h.holder.updateWorldMatrix(true, true);
    const tri = new THREE.Triangle(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), q = new THREE.Vector3();
    let best: { point: THREE.Vector3; normal: THREE.Vector3 } | null = null, bestD = Infinity;
    h.holder.traverse((o) => {
      const m = o as THREE.Mesh; if (!m.isMesh) return;
      const pos = m.geometry.getAttribute('position') as THREE.BufferAttribute, idx = m.geometry.index; if (!pos) return;
      const n = idx ? idx.count : pos.count;
      for (let i = 0; i + 2 < n; i += 3) {
        const i0 = idx ? idx.getX(i) : i, i1 = idx ? idx.getX(i + 1) : i + 1, i2 = idx ? idx.getX(i + 2) : i + 2;
        tri.set(a.fromBufferAttribute(pos, i0).applyMatrix4(m.matrixWorld), b.fromBufferAttribute(pos, i1).applyMatrix4(m.matrixWorld), c.fromBufferAttribute(pos, i2).applyMatrix4(m.matrixWorld));
        tri.closestPointToPoint(p, q);
        const d = q.distanceToSquared(p);
        if (d < bestD) { bestD = d; const nm = tri.getNormal(new THREE.Vector3()); if (nm.dot(p.clone().sub(q)) < 0) nm.negate(); best = { point: q.clone(), normal: nm }; }
      }
    });
    return best;
  }
  snapGrip(hand: string): boolean {
    const def = this.gripDef(hand); if (!def) return false;
    this.rigs.bodyRig()?.root.updateMatrixWorld(true);
    const P = this.palmWorld(def.hand), hit = this.closestOnItem(def, P); if (!hit) return false;
    const want = hit.point.clone().addScaledVector(hit.normal, CharacterEngine.GRIP_SKIN).sub(P);
    return this.editGripWorld(def.hand, new THREE.Matrix4().makeTranslation(want.x, want.y, want.z));
  }
  private regripFromHand(hand: string): boolean {
    const def = this.gripDef(hand), g = def && this.grips.get(def.hand); if (!def || !g) return false;
    const now = this.gripRelOf(def), s = this.sampleGrip(g, this.snapTick(this.currentTick())), pb = this.bodyBones.get(def.prop); if (!now || !s || !pb) return false;
    const one = new THREE.Vector3(1, 1, 1), P = pb.matrixWorld;
    const delta = P.clone().multiply(new THREE.Matrix4().compose(now.pos, now.rot, one)).multiply(new THREE.Matrix4().compose(s.pos, s.rot, one).invert()).multiply(P.clone().invert());
    return this.editGripWorld(def.hand, delta);
  }
  private gripHolding(hand: string): boolean {
    const def = this.gripDef(hand), g = def && def.hand === hand ? this.grips.get(hand) : undefined;
    return !!g && (this.sampleGrip(g, this.snapTick(this.currentTick()))?.w ?? 0) >= 0.5;
  }
  private gripDragMove(e: { clientX: number; clientY: number }) {
    const d = this.drag!, def = this.gripDef(d.grip!)!, end = this.bodyBones.get(def.hand)!;
    let q = end.getWorldQuaternion(new THREE.Quaternion());
    const H = end.getWorldPosition(new THREE.Vector3());
    let target: THREE.Vector3 | null = null;
    const hit = d.axisLock ? null : this.gripSurfaceAt(def, e);
    if (hit) {
      const ax = this.gripAxisWorld(def)!, P = this.palmWorld(def.hand);
      const r0 = this.axisRadial(ax, P), r1 = this.axisRadial(ax, hit.point);
      const spin = new THREE.Quaternion().setFromAxisAngle(ax.a, Math.atan2(new THREE.Vector3().crossVectors(r0, r1).dot(ax.a), r0.dot(r1)));
      q = spin.clone().multiply(q);
      const palmOff = P.sub(H).applyQuaternion(spin);
      target = hit.point.clone().addScaledVector(r1, CharacterEngine.GRIP_SKIN).sub(palmOff);
    } else {
      const C = this.cursorOnPlane(e, d.planePt!); if (!C) return;
      target = C.add(d.offset!);
      if (d.axisLock && d.planePt) { const t = d.axisLock.dot(target.clone().sub(d.planePt)); target.copy(d.planePt).addScaledVector(d.axisLock, t); }
    }
    const [up, mid] = def.chain.map((n) => this.bodyBones.get(n)!);
    const R = up.getWorldPosition(new THREE.Vector3()), M = mid.getWorldPosition(new THREE.Vector3());
    this.solveIk(def.chain, target, this.computePoleDir(def.chain, R, H, M), d.l1, d.l2);
    if (end.parent) { end.quaternion.copy(end.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(q)); end.updateMatrixWorld(true); }
    this.posePropFollow(); this.syncEditRigsToBody(); this.updateBoneHighlight();
    if (d.twisted) this.emitTwist(end);
  }
  private commitGripDrag() {
    const d = this.drag!;
    this.rigs.bodyRig()?.root.updateMatrixWorld(true);
    const hand = d.grip!;
    this.drag = null;
    if (!this.regripFromHand(hand)) this.applyBoneOverrides();
    this.dragBefore = null;
  }

  private dressBoneIndices(skel: THREE.Skeleton): Set<number> {
    const s = new Set<number>();
    skel.bones.forEach((b, i) => { if (CharacterEngine.DRESS_BONES.includes(b.name)) s.add(i); });
    return s;
  }
  private dressWeightFraction(sm: THREE.SkinnedMesh, dress: Set<number>): number {
    const si = sm.geometry.getAttribute('skinIndex'), sw = sm.geometry.getAttribute('skinWeight');
    if (!si || !sw || !si.count || !dress.size) return 0;
    let hits = 0;
    for (let v = 0; v < si.count; v++) {
      let best = -1, bestW = 0;
      for (let k = 0; k < 4; k++) { const w = sw.getComponent(v, k); if (w > bestW) { bestW = w; best = si.getComponent(v, k); } }
      if (bestW > 0.01 && dress.has(best)) hits++;
    }
    return hits / si.count;
  }
  private isDressFace(mesh: THREE.SkinnedMesh, face: { a: number; b: number; c: number }): boolean {
    const geo = mesh?.geometry, skel = mesh?.skeleton;
    const si = geo?.getAttribute('skinIndex'), sw = geo?.getAttribute('skinWeight');
    if (!si || !sw || !skel) return false;
    const di = this.dressBoneIndices(skel); if (!di.size) return false;
    let dress = 0;
    for (const v of [face.a, face.b, face.c]) {
      let best = -1, bestW = 0;
      for (let k = 0; k < 4; k++) { const w = sw.getComponent(v, k); if (w > bestW) { bestW = w; best = si.getComponent(v, k); } }
      if (bestW > 0.01 && di.has(best)) dress++;
    }
    return dress >= 1;
  }
  private detectDressMeshes() {
    this.dressMeshes = [];
    const skel = this.bodyMeshes[0]?.skeleton; if (!skel) return;
    const di = this.dressBoneIndices(skel);
    for (const sm of this.bodyMeshes) if (this.dressWeightFraction(sm, di) > 0.5) this.dressMeshes.push(sm);
  }
  private applyDressVisibility() {
    const shown = this.dressVisible();
    for (const dm of this.dressMeshes) dm.visible = shown;
    if (this.editMode && this.boneOverlay) { this.setupOverlay(false); this.setupOverlay(true); }
    this.onDressState?.({ worn: this.dressWorn, shown });
  }
  refreshDressContext() {
    const skel = this.bodyMeshes[0]?.skeleton;
    let worn = false;
    if (skel) {
      const di = this.dressBoneIndices(skel);
      for (const name of this.equipped.keys()) {
        if (this.hidden.has(name)) continue;
        const rig = this.rigs.get('cloth:' + name); if (!rig) continue;
        rig.root.traverse((o) => { const sm = o as THREE.SkinnedMesh; if (sm.isSkinnedMesh && this.dressWeightFraction(sm, di) > 0.2) worn = true; });
        if (worn) break;
      }
    }
    this.dressWorn = worn;
    this.applyDressVisibility();
  }
  setDressVisible(on: boolean) { this.showDressUser = on; this.applyDressVisibility(); }
  dressVisible(): boolean { return this.showDressUser || this.dressWorn; }
  dressWornNow(): boolean { return this.dressWorn; }
  selectBones(names: string[]) { this.selectedBones = names; this.updateBoneHighlight(); this.onBoneSelect?.(names); }
  selectBone(name: string | null) { this.selectBones(name ? [name] : []); }
  toggleBone(name: string) { this.selectBones(this.selectedBones.includes(name) ? this.selectedBones.filter((n) => n !== name) : [...this.selectedBones, name]); }
  private firstBoneChild(bone: THREE.Object3D): THREE.Bone | null { return (bone.children.find((c) => (c as THREE.Bone).isBone) as THREE.Bone) ?? null; }

  setCameraControls(c: { orbit?: 'left' | 'right' | 'middle'; pan?: 'left' | 'right' | 'middle'; rotateSpeed?: number; zoomSpeed?: number; invertZoom?: boolean }) {
    (this.orbit as { setControls?: (c: unknown) => void }).setControls?.(c);
  }
  setNodeStyle(s: { scale?: number; opacity?: number; selectedOpacity?: number; colors?: Record<string, number> }) {
    if (s.scale != null) this.nodeStyle.scale = s.scale;
    if (s.opacity != null) this.nodeStyle.opacity = s.opacity;
    if (s.selectedOpacity != null) this.nodeStyle.selectedOpacity = s.selectedOpacity;
    if (s.colors) Object.assign(this.nodeStyle.colors, s.colors);
    if (this.editMode && this.boneOverlay) { this.setupOverlay(false); this.setupOverlay(true); }
  }
  private gripGuide: THREE.Line | null = null;
  private setupOverlay(on: boolean) {
    if (!on) {
      if (this.gripGuide) { this.scene.remove(this.gripGuide); this.gripGuide.geometry.dispose(); (this.gripGuide.material as THREE.Material).dispose(); this.gripGuide = null; }
      if (this.boneOverlay) { this.scene.remove(this.boneOverlay); this.boneOverlay.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } }); this.boneOverlay = null; }
      return;
    }
    if (!this.gripGuide) {
      const gl = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineDashedMaterial({ color: 0x2ee6c8, dashSize: 0.02, gapSize: 0.012, depthTest: false, transparent: true, opacity: 0.85 }));
      gl.renderOrder = 999; gl.frustumCulled = false; gl.visible = false;
      this.scene.add(gl); this.gripGuide = gl;
    }
    if (this.boneOverlay) return;
    const g = new THREE.Group();
    const geo = new THREE.SphereGeometry(0.019, 14, 12);
    for (const h of this.activeHandles()) {
      if (!this.bodyBones.has(h.bone)) continue;
      const flat = h.bone === 'Translation_Data';
      const base = flat ? ROOT_MOTION_COLOR : this.nodeStyle.colors[h.role] ?? 0x5b8cff;
      const m = new THREE.Mesh(flat ? rootMotionGeometry() : geo, new THREE.MeshBasicMaterial({ color: base, depthTest: false, transparent: true, opacity: 0.8, side: THREE.DoubleSide }));
      m.renderOrder = 1000; m.frustumCulled = false; m.userData = { bone: h.bone, role: h.role, chain: h.chain, base, flat, baseScale: /Finger/.test(h.bone) ? 0.4 : h.role === 'pole' ? 0.66 : 1 };
      g.add(m);
    }
    this.scene.add(g); this.boneOverlay = g;
    this.updateBoneHighlight();
  }
  private updateBoneHighlight() {
    const g = this.boneOverlay; if (!g) return;
    const wp = new THREE.Vector3(), sel = new Set(this.selectedBones), primary = this.selectedBones[this.selectedBones.length - 1];
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(this.rigs.bodyRig()?.root.getWorldQuaternion(new THREE.Quaternion()) ?? new THREE.Quaternion());
    for (const m of g.children as THREE.Mesh[]) {
      const name = m.userData.bone as string, bone = this.bodyBones.get(name); if (!bone) continue;
      if (m.userData.role === 'aim') wp.copy(this.aimHandlePos(bone)); else bone.getWorldPosition(wp);
      m.position.copy(wp);
      if (m.userData.flat) m.quaternion.setFromAxisAngle(UP_AXIS, Math.atan2(fwd.x, fwd.z));
      const isPrimary = name === primary, isSel = sel.has(name), isHover = name === this.hoverBone, bs = m.userData.baseScale as number, mat = m.material as THREE.MeshBasicMaterial;
      mat.color.setHex(isSel ? 0xffcc33 : isHover ? 0x66d9ff : this.grips.has(name) && this.gripHolding(name) ? 0x2ee6c8 : (m.userData.base as number));
      mat.opacity = isSel || isHover ? this.nodeStyle.selectedOpacity : this.nodeStyle.opacity;
      m.scale.setScalar(bs * this.charScale * this.nodeStyle.scale * (isPrimary ? 1.5 : isSel ? 1.3 : isHover ? 1.3 : 1));
    }
    const gl = this.gripGuide; if (!gl) return;
    const hand = this.gripHandFor(primary ?? null), def = hand ? this.gripDef(hand) : null, ax = def && this.grips.has(def.hand) ? this.gripAxisWorld(def) : null;
    gl.visible = !!ax;
    if (ax) {
      const h = ax.len * 0.5 + 0.03, pos = gl.geometry.getAttribute('position') as THREE.BufferAttribute;
      pos.setXYZ(0, ax.c.x - ax.a.x * h, ax.c.y - ax.a.y * h, ax.c.z - ax.a.z * h); pos.setXYZ(1, ax.c.x + ax.a.x * h, ax.c.y + ax.a.y * h, ax.c.z + ax.a.z * h);
      pos.needsUpdate = true; gl.computeLineDistances();
    }
  }
  private handleFromHit(e: { clientX: number; clientY: number }): { bone: string; role: 'ik' | 'pole' | 'aim' | 'move' | 'free'; chain?: string[] } | null {
    const g = this.boneOverlay; if (!g) return null;
    this.setRayClient(e.clientX, e.clientY);
    const hit = this.raycaster.intersectObjects(g.children, false)[0];
    return hit ? { bone: hit.object.userData.bone as string, role: hit.object.userData.role, chain: hit.object.userData.chain as string[] | undefined } : null;
  }
  private handlesInRect(x0: number, y0: number, x1: number, y1: number): string[] {
    const g = this.boneOverlay; if (!g) return [];
    const minX = Math.min(x0, x1), maxX = Math.max(x0, x1), minY = Math.min(y0, y1), maxY = Math.max(y0, y1), out: string[] = [];
    const r = this.renderer.domElement.getBoundingClientRect(), vr = this.viewRectCss(), p = new THREE.Vector3();
    for (const m of g.children as THREE.Mesh[]) {
      p.copy(m.position).project(this.camera); if (p.z >= 1) continue;
      const sx = r.left + vr.x + (p.x * 0.5 + 0.5) * vr.w, sy = r.top + vr.y + (-p.y * 0.5 + 0.5) * vr.h;
      if (sx >= minX && sx <= maxX && sy >= minY && sy <= maxY) out.push(m.userData.bone as string);
    }
    return out;
  }
  setHoverFromPointer(e: { clientX: number; clientY: number } | null) {
    const n = e ? this.handleFromHit(e)?.bone ?? null : null;
    if (n !== this.hoverBone) { this.hoverBone = n; this.updateBoneHighlight(); this.renderer.domElement.style.cursor = this.editMode && n ? 'grab' : ''; }
  }

  private aimTip(bone: THREE.Bone): THREE.Vector3 {
    bone.updateWorldMatrix(true, false);
    const J = bone.getWorldPosition(new THREE.Vector3());
    const child = this.firstBoneChild(bone);
    const raw = child ? child.getWorldPosition(new THREE.Vector3()).sub(J)
      : bone.parent ? J.clone().sub(bone.parent.getWorldPosition(new THREE.Vector3())) : new THREE.Vector3(0, 1, 0);
    if (raw.lengthSq() < 1e-9) raw.set(0, 1, 0);
    const len = Math.max(raw.length(), 0.2);
    return J.add(raw.normalize().multiplyScalar(len));
  }
  private aimHandlePos(bone: THREE.Bone): THREE.Vector3 {
    bone.updateWorldMatrix(true, false);
    const J = bone.getWorldPosition(new THREE.Vector3());
    const child = this.firstBoneChild(bone);
    return child ? J.add(child.getWorldPosition(new THREE.Vector3())).multiplyScalar(0.5) : J;
  }
  private aimBoneChildAt(bone: THREE.Bone, target: THREE.Vector3) {
    bone.updateWorldMatrix(true, false);
    const J = bone.getWorldPosition(new THREE.Vector3());
    const child = this.firstBoneChild(bone);
    const tip = child ? child.getWorldPosition(new THREE.Vector3())
      : J.clone().add(bone.parent ? J.clone().sub(bone.parent.getWorldPosition(new THREE.Vector3())).normalize().multiplyScalar(0.12) : new THREE.Vector3(0, 0.12, 0));
    const aim0 = tip.sub(J).normalize(), aim1 = target.clone().sub(J).normalize();
    if (aim0.lengthSq() < 1e-9 || aim1.lengthSq() < 1e-9) return;
    const wDelta = new THREE.Quaternion().setFromUnitVectors(aim0, aim1);
    const pWorld = bone.parent ? bone.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
    const bWorld = bone.getWorldQuaternion(new THREE.Quaternion());
    bone.quaternion.copy(pWorld.invert().multiply(wDelta.multiply(bWorld)));
    bone.updateMatrixWorld(true);
  }
  private cursorOnPlane(e: { clientX: number; clientY: number }, through: THREE.Vector3): THREE.Vector3 | null {
    this.setRayClient(e.clientX, e.clientY);
    const n = this.camera.getWorldDirection(new THREE.Vector3());
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, through);
    const hit = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(plane, hit) ? hit : null;
  }
  private startDrag(clicked: Handle, e: { clientX: number; clientY: number }) {
    this.orbit.enabled = false;
    const handle = (this.selectedBones.includes(clicked.bone)
      ? this.selectedBones.map((n) => this.activeHandles().find((h) => h.bone === n))
        .filter((h): h is Handle & { label: string } => !!h && h.bone !== clicked.bone && h.role !== 'pole' && this.drivesBone(h, clicked.bone))
        .sort((a, b) => this.boneDepth(a.bone) - this.boneDepth(b.bone))[0]
      : undefined) ?? clicked;
    const chain = handle.chain, bone = this.bodyBones.get(handle.bone);
    let P0: THREE.Vector3;
    if (handle === clicked && handle.role === 'ik' && chain && bone && this.gripHolding(handle.bone) && !this.selectedBones.some((n) => n !== handle.bone)) {
      const [up, mid] = chain.map((n) => this.bodyBones.get(n)!);
      const R = up.getWorldPosition(new THREE.Vector3()), M = mid.getWorldPosition(new THREE.Vector3());
      P0 = bone.getWorldPosition(new THREE.Vector3());
      const C0 = this.cursorOnPlane(e, P0);
      this.drag = { mode: 'grip', grip: handle.bone, grab: handle.bone, affected: [], chain, l1: R.distanceTo(M), l2: M.distanceTo(P0), planePt: P0.clone(), offset: C0 ? P0.clone().sub(C0) : new THREE.Vector3() };
    } else if ((handle.role === 'ik' || handle.role === 'pole') && chain && chain.every((n) => this.bodyBones.has(n))) {
      const [up, mid, end] = chain.map((n) => this.bodyBones.get(n)!);
      const R = up.getWorldPosition(new THREE.Vector3()), M = mid.getWorldPosition(new THREE.Vector3()), E = end.getWorldPosition(new THREE.Vector3());
      P0 = handle.role === 'pole' ? M : E;
      const C0 = this.cursorOnPlane(e, P0);
      this.drag = { mode: handle.role, grab: handle.bone, affected: [...chain], chain, l1: R.distanceTo(M), l2: M.distanceTo(E), handTarget: handle.role === 'pole' ? E.clone() : undefined, endQuat: handle.role === 'pole' ? end.getWorldQuaternion(new THREE.Quaternion()) : undefined, planePt: P0.clone(), offset: C0 ? P0.clone().sub(C0) : new THREE.Vector3() };
      if (handle.role === 'ik') { this.poleTargets.set(chain[2], this.computePoleDir(chain, R, E, M)); this.drag.ikAxis0 = E.clone().sub(R).normalize(); }
    } else if (handle.role === 'move' && bone) {
      P0 = bone.getWorldPosition(new THREE.Vector3());
      const C0 = this.cursorOnPlane(e, P0);
      const pins = this.buildPins(this.pinChainsOf(handle));
      this.drag = { mode: 'move', grab: handle.bone, affected: this.affectedForHandle(handle), l1: 0, l2: 0, planePt: P0.clone(), offset: C0 ? P0.clone().sub(C0) : new THREE.Vector3(), pins };
    } else if (handle.role === 'free' && bone) {
      P0 = bone.getWorldPosition(new THREE.Vector3());
      const C0 = this.cursorOnPlane(e, P0);
      this.drag = { mode: 'free', grab: handle.bone, affected: [handle.bone], l1: 0, l2: 0, planePt: P0.clone(), offset: C0 ? P0.clone().sub(C0) : new THREE.Vector3() };
    } else if (bone) {
      P0 = handle.role === 'aim' ? this.aimHandlePos(bone) : bone.getWorldPosition(new THREE.Vector3());
      const C0 = this.cursorOnPlane(e, P0);
      const pinChains = this.pinChainsOf(handle);
      const pins = pinChains.length ? this.buildPins(pinChains) : undefined;
      this.drag = { mode: 'aim', grab: handle.bone, chain: this.spineChainOf(handle.bone), affected: this.affectedForHandle(handle), l1: 0, l2: 0, planePt: P0.clone(), offset: C0 ? P0.clone().sub(C0) : new THREE.Vector3(), pins, lastX: e.clientX, lastY: e.clientY };
    }
    if (this.drag) {
      const grab = this.drag.grab;
      this.drag.p0 = this.nodeWorldPos(handle);
      this.drag.twist = clicked.bone;
      if (handle !== clicked && this.drag.planePt) {
        const P = this.nodeWorldPos(clicked), C0 = this.cursorOnPlane(e, P);
        this.drag.anchor = this.drag.planePt;
        if (C0) this.drag.offset = this.drag.planePt.clone().sub(C0);
        this.drag.planePt = P;
      }
      if (this.drag.pins && this.selectedBones.includes(grab)) {
        const sel = new Set(this.selectedBones);
        const freed = this.drag.pins.filter((p) => sel.has(p.chain[1]) || sel.has(p.chain[2]));
        if (freed.length) {
          const freedBones = new Set(freed.flatMap((p) => p.chain));
          this.drag.pins = this.drag.pins.filter((p) => !freed.includes(p));
          this.drag.affected = this.drag.affected.filter((n) => !freedBones.has(n));
        }
      }
      if (this.selectedBones.includes(grab)) {
        const secs = this.selectedBones
          .filter((n) => n !== grab && this.bodyBones.has(n) && !this.drag!.affected.includes(n))
          .map((n) => this.activeHandles().find((x) => x.bone === n))
          .filter((h) => !!h && !this.drivesBone(h, grab))
          .map((h) => this.buildSecDrag(h!))
          .filter((s): s is SecDrag => !!s);
        const ikEnds = new Set(secs.filter((s) => s.role === 'ik').map((s) => s.chain![2]));
        const keep = secs.filter((s) => !(s.role === 'pole' && s.chain && ikEnds.has(s.chain[2])))
          .sort((a, b) => this.boneDepth(a.bone) - this.boneDepth(b.bone));
        if (keep.length) {
          this.drag.secs = keep;
          this.drag.affected = [...new Set([...this.drag.affected, ...keep.flatMap((s) => s.affected)])];
        }
      }
      this.drag.downX = e.clientX; this.drag.downY = e.clientY; this.drag.moved = false;
      this.drag.twistDir = this.computeTwistDir(this.bodyBones.get(clicked.bone)); this.dragBefore = this.snapshotEdits(this.drag.affected);
    }
  }
  private buildPins(chains: string[][]) {
    const at = this.plantKey();
    return chains.filter((c) => c.every((n) => this.bodyBones.has(n))).map((chain) => {
      const [up, mid, end] = chain.map((n) => this.bodyBones.get(n)!);
      const R = up.getWorldPosition(new THREE.Vector3()), M = mid.getWorldPosition(new THREE.Vector3()), E = end.getWorldPosition(new THREE.Vector3());
      const l1 = R.distanceTo(M), l2 = M.distanceTo(E), anchor = this.plantAnchors.get(chain[2]);
      if (anchor?.at === at) return { chain, target: anchor.target.clone(), pole: this.computePoleDir(chain, R, E, M), l1, l2, footQuat: anchor.footQuat.clone() };
      return { chain, target: E, pole: this.computePoleDir(chain, R, E, M), l1, l2, footQuat: end.getWorldQuaternion(new THREE.Quaternion()) };
    });
  }
  private plantKey() { return `${this.editClipKey}@${this.currentTick()}`; }
  private recordPlantAnchors(pins: ReturnType<CharacterEngine['buildPins']> | undefined) {
    const at = this.plantKey();
    for (const p of pins ?? []) {
      const end = this.bodyBones.get(p.chain[2]); if (!end) continue;
      if (end.getWorldPosition(new THREE.Vector3()).distanceTo(p.target) > 1e-3) this.plantAnchors.set(p.chain[2], { at, target: p.target.clone(), footQuat: p.footQuat.clone() });
      else this.plantAnchors.delete(p.chain[2]);
    }
  }
  private applyPin(p: { chain: string[]; target: THREE.Vector3; pole: THREE.Vector3; l1: number; l2: number; footQuat: THREE.Quaternion }) {
    this.solveIk(p.chain, p.target, p.pole, p.l1, p.l2);
    const end = this.bodyBones.get(p.chain[2]);
    if (end?.parent) { end.quaternion.copy(end.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(p.footQuat)); end.updateMatrixWorld(true); }
  }
  private characterForward(): THREE.Vector3 {
    const f = new THREE.Vector3();
    for (const [foot, toe] of [['Bip01_L_Foot', 'Bip01_L_Toe0'], ['Bip01_R_Foot', 'Bip01_R_Toe0']]) {
      const fb = this.bodyBones.get(foot), tb = this.bodyBones.get(toe);
      if (fb && tb) f.add(tb.getWorldPosition(new THREE.Vector3()).sub(fb.getWorldPosition(new THREE.Vector3())));
    }
    const rt = this.bodyBones.get('Bip01_R_Thigh'), lt = this.bodyBones.get('Bip01_L_Thigh');
    if (f.lengthSq() < 1e-9 && rt && lt) f.crossVectors(new THREE.Vector3(0, 1, 0), rt.getWorldPosition(new THREE.Vector3()).sub(lt.getWorldPosition(new THREE.Vector3())));
    f.y = 0;
    return f.lengthSq() < 1e-9 ? new THREE.Vector3(0, 0, 1) : f.normalize();
  }
  private computePoleDir(chain: string[], hip: THREE.Vector3, foot: THREE.Vector3, mid: THREE.Vector3): THREE.Vector3 {
    const axis = foot.clone().sub(hip); if (axis.lengthSq() < 1e-9) axis.set(0, -1, 0); axis.normalize();
    let d = mid.clone().sub(hip); d.addScaledVector(axis, -d.dot(axis));
    if (d.lengthSq() < 1e-4) { d = this.characterForward().multiplyScalar(chain[0].includes('Thigh') ? 1 : -1); d.addScaledVector(axis, -d.dot(axis)); }
    return d.lengthSq() < 1e-9 ? new THREE.Vector3(0, 0, 1) : d.normalize();
  }
  private solveIk(chain: string[], T: THREE.Vector3, poleDir: THREE.Vector3, l1: number, l2: number) {
    const [up, mid] = chain.map((n) => this.bodyBones.get(n)!);
    const R = up.getWorldPosition(new THREE.Vector3());
    const reach = (l1 + l2) * 0.999, near = Math.abs(l1 - l2) + 1e-3;
    let toT = T.clone().sub(R); let dist = toT.length(); const axis = (dist > 1e-6 ? toT.clone().normalize() : new THREE.Vector3(0, -1, 0));
    if (dist > reach) { T = R.clone().addScaledVector(axis, reach); dist = reach; } else if (dist < near) { T = R.clone().addScaledVector(axis, near); dist = near; }
    let pole = poleDir.clone(); pole.addScaledVector(axis, -pole.dot(axis));
    if (pole.lengthSq() < 1e-7) { pole = this.characterForward().multiplyScalar(chain[0].includes('Thigh') ? 1 : -1); pole.addScaledVector(axis, -pole.dot(axis)); if (pole.lengthSq() < 1e-7) pole.crossVectors(axis, new THREE.Vector3(0, 1, 0)); }
    pole.normalize();
    const a = Math.acos(Math.min(1, Math.max(-1, (l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist))));
    const Mnew = R.clone().addScaledVector(axis, Math.cos(a) * l1).addScaledVector(pole, Math.sin(a) * l1);
    this.aimBoneChildAt(up, Mnew);
    this.aimBoneChildAt(mid, T);
  }
  private computeTwistDir(bone: THREE.Bone | undefined): number {
    if (!bone) return 1;
    bone.updateWorldMatrix(true, false);
    const pivot = bone.getWorldPosition(new THREE.Vector3());
    const axis = pivot.clone().sub(this.camera.getWorldPosition(new THREE.Vector3())).normalize();
    const child = this.firstBoneChild(bone);
    const r = (child ? child.getWorldPosition(new THREE.Vector3()) : bone.localToWorld(new THREE.Vector3(0, 1, 0))).sub(pivot);
    const camUp = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
    return new THREE.Vector3().crossVectors(axis, r).dot(camUp) >= 0 ? 1 : -1;
  }
  private applyTwist(bone: THREE.Bone | undefined, angle: number) {
    if (!bone || !angle) return;
    bone.updateWorldMatrix(true, false);
    if (this.twistAxis === 'view') {
      const axis = bone.getWorldPosition(new THREE.Vector3()).sub(this.camera.getWorldPosition(new THREE.Vector3())).normalize();
      if (axis.lengthSq() < 1e-9) return;
      const q = new THREE.Quaternion().setFromAxisAngle(axis, angle);
      const pWorld = bone.parent ? bone.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
      const bWorld = bone.getWorldQuaternion(new THREE.Quaternion());
      bone.quaternion.copy(pWorld.invert().multiply(q).multiply(bWorld));
    } else {
      const a = this.twistAxis === 'x' ? new THREE.Vector3(1, 0, 0) : this.twistAxis === 'y' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
      bone.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(a, angle));
    }
    bone.updateMatrixWorld(true);
    this.emitTwist(bone);
  }
  private emitTwist(bone: THREE.Bone | undefined) {
    if (!this.onTwist || !bone) return;
    bone.updateWorldMatrix(true, false);
    const world = bone.getWorldPosition(new THREE.Vector3());
    const ndc = world.clone().project(this.camera);
    const vr = this.viewRectCss();
    const modal = this.boneModal?.mode === 'rotate' ? this.boneModal : null;
    const axisId = modal ? modal.axis : this.twistAxis;
    const axle = this.twistAxle(bone, world, axisId, !!modal);
    const tip = world.clone().add(axle.clone().multiplyScalar(0.1)).project(this.camera);
    const dx = (tip.x - ndc.x) * vr.w, dy = -(tip.y - ndc.y) * vr.h;
    const len = Math.hypot(dx, dy);
    const dir = len > 1e-4 ? { x: dx / len, y: dy / len } : { x: 0, y: 0 };
    const tilt = Math.abs(axle.dot(this.camera.getWorldDirection(new THREE.Vector3())));
    this.onTwist({ x: vr.x + (ndc.x * 0.5 + 0.5) * vr.w, y: vr.y + (-ndc.y * 0.5 + 0.5) * vr.h, axis: axisId, dir, tilt });
  }
  private twistAxle(bone: THREE.Bone, world: THREE.Vector3, axis: 'view' | 'x' | 'y' | 'z' = this.twistAxis, worldAxes = false): THREE.Vector3 {
    if (axis === 'view') return world.clone().sub(this.camera.getWorldPosition(new THREE.Vector3())).normalize();
    const local = CharacterEngine.MODAL_AXIS[axis].clone();
    return worldAxes ? local : local.applyQuaternion(bone.getWorldQuaternion(new THREE.Quaternion())).normalize();
  }
  isDraggingBone(): boolean { return !!this.drag; }
  cycleTwistAxis() {
    if (!this.drag) return;
    const order: ('view' | 'x' | 'y' | 'z')[] = ['view', 'x', 'y', 'z'];
    this.twistAxis = order[(order.indexOf(this.twistAxis) + 1) % order.length];
    this.drag.twisted = true;
    this.emitTwist(this.bodyBones.get(this.drag.twist ?? this.drag.grab));
  }
  private updateAim(e: { clientX: number; clientY: number }) {
    const d = this.drag!, bone = this.bodyBones.get(d.grab), chain = (d.chain ?? [d.grab]).map((n) => this.bodyBones.get(n)!).filter(Boolean);
    const dx = e.clientX - (d.lastX ?? e.clientX), dy = e.clientY - (d.lastY ?? e.clientY);
    d.lastX = e.clientX; d.lastY = e.clientY;
    if (bone && chain.length && (dx || dy)) {
      const J = bone.getWorldPosition(new THREE.Vector3());
      const tip = this.aimTip(bone).sub(J);
      const camRight = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
      const camUp = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
      const wantMove = camRight.multiplyScalar(dx).add(camUp.multiplyScalar(-dy));
      const axis = new THREE.Vector3().crossVectors(tip, wantMove);
      if (tip.lengthSq() > 1e-9 && axis.lengthSq() > 1e-12) {
        axis.normalize();
        const q = new THREE.Quaternion().setFromAxisAngle(axis, Math.hypot(dx, dy) * 0.006 / chain.length);
        for (const b of chain) {
          const pWorld = b.parent ? b.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
          b.quaternion.copy(pWorld.invert().multiply(q).multiply(b.getWorldQuaternion(new THREE.Quaternion())));
          b.updateMatrixWorld(true);
        }
      }
    }
    if (d.pins) for (const p of d.pins) this.applyPin(p);
    this.applyMultiDelta(d);
    this.posePropFollow();
    this.liveGripFollow();
    this.syncEditRigsToBody();
    this.updateBoneHighlight();
    if (d.twisted) this.emitTwist(this.bodyBones.get(d.twist ?? d.grab));
  }
  private updateDrag(e: { clientX: number; clientY: number }) {
    const d = this.drag; if (!d) return;
    if (d.mode === 'aim') { this.updateAim(e); return; }
    if (d.mode === 'grip') { this.gripDragMove(e); return; }
    const C = this.cursorOnPlane(e, d.planePt!); if (!C) return;
    const target = C.add(d.offset!);
    const a0 = d.anchor ?? d.planePt;
    if (d.axisLock && a0) { const t = d.axisLock.dot(target.clone().sub(a0)); target.copy(a0).addScaledVector(d.axisLock, t); }
    if (d.mode === 'move' || d.mode === 'free') {
      const bone = this.bodyBones.get(d.grab); if (!bone?.parent) return;
      bone.position.copy(bone.parent.worldToLocal(target.clone())); bone.updateMatrixWorld(true);
      for (const p of d.pins ?? []) this.applyPin(p);
    } else if (d.mode === 'ik') {
      const pole0 = this.poleTargets.get(d.chain![2]) ?? this.characterForward();
      const R = this.bodyBones.get(d.chain![0])!.getWorldPosition(new THREE.Vector3());
      const axis1 = target.clone().sub(R); const pole = pole0.clone();
      if (d.ikAxis0 && axis1.lengthSq() > 1e-9) pole.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(d.ikAxis0, axis1.normalize()));
      this.solveIk(d.chain!, target, pole, d.l1, d.l2);
    } else {
      const R = this.bodyBones.get(d.chain![0])!.getWorldPosition(new THREE.Vector3());
      const poleDir = this.computePoleDir(d.chain!, R, d.handTarget!, target);
      this.poleTargets.set(d.chain![2], poleDir);
      this.solveIk(d.chain!, d.handTarget!, poleDir, d.l1, d.l2);
      const end = this.bodyBones.get(d.chain![2]); if (end?.parent && d.endQuat) { end.quaternion.copy(end.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(d.endQuat)); end.updateMatrixWorld(true); }
    }
    this.applyMultiDelta(d);
    this.posePropFollow();
    this.liveGripFollow();
    this.syncEditRigsToBody();
    this.updateBoneHighlight();
    if (d.twisted) this.emitTwist(this.bodyBones.get(d.twist ?? d.grab));
  }
  private nodeWorldPos(h: { bone: string; role: HandleRole }): THREE.Vector3 {
    const bone = this.bodyBones.get(h.bone); if (!bone) return new THREE.Vector3();
    return h.role === 'aim' ? this.aimHandlePos(bone) : bone.getWorldPosition(new THREE.Vector3());
  }
  private boneDepth(name: string): number {
    let d = 0; for (let o = this.bodyBones.get(name)?.parent ?? null; o; o = o.parent) d++;
    return d;
  }
  private drivesBone(h: Handle, bone: string): boolean {
    const target = this.bodyBones.get(bone); if (!target) return false;
    const driven = new Set(this.affectedForHandle(h));
    for (let o: THREE.Object3D | null = target; o; o = o.parent) if (driven.has(o.name)) return true;
    return false;
  }
  private buildSecDrag(h: Handle): SecDrag | null {
    const bone = this.bodyBones.get(h.bone); if (!bone) return null;
    const affected = this.affectedForHandle(h), base = { bone: h.bone, role: h.role, affected, l1: 0, l2: 0 };
    if ((h.role === 'ik' || h.role === 'pole') && h.chain?.every((n) => this.bodyBones.has(n))) {
      const [up, mid, end] = h.chain.map((n) => this.bodyBones.get(n)!);
      const R = up.getWorldPosition(new THREE.Vector3()), M = mid.getWorldPosition(new THREE.Vector3()), E = end.getWorldPosition(new THREE.Vector3());
      const pole0 = this.computePoleDir(h.chain, R, E, M);
      if (h.role === 'ik') this.poleTargets.set(h.chain[2], pole0);
      return { ...base, chain: h.chain, p0: (h.role === 'pole' ? M : E).clone(), l1: R.distanceTo(M), l2: M.distanceTo(E), pole0, axis0: E.clone().sub(R).normalize(),
        handTarget: h.role === 'pole' ? E.clone() : undefined, endQuat: h.role === 'pole' ? end.getWorldQuaternion(new THREE.Quaternion()) : undefined };
    }
    if (h.role === 'aim') return { ...base, p0: this.aimHandlePos(bone), tip0: this.aimTip(bone) };
    return { ...base, p0: bone.getWorldPosition(new THREE.Vector3()) };
  }
  private applyMultiDelta(d: { grab: string; p0?: THREE.Vector3; secs?: SecDrag[] }) {
    if (!d.secs?.length) return;
    const grab = this.activeHandles().find((h) => h.bone === d.grab);
    const dv = grab && d.p0 ? this.nodeWorldPos(grab).sub(d.p0) : null;
    if (!dv) return;
    for (const s of d.secs) {
      const target = s.p0.clone().add(dv);
      if (s.role === 'ik' && s.chain) {
        const R = this.bodyBones.get(s.chain[0])!.getWorldPosition(new THREE.Vector3());
        const axis1 = target.clone().sub(R), pole = s.pole0!.clone();
        if (s.axis0 && axis1.lengthSq() > 1e-9) pole.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(s.axis0, axis1.normalize()));
        this.solveIk(s.chain, target, pole, s.l1, s.l2);
      } else if (s.role === 'pole' && s.chain) {
        const R = this.bodyBones.get(s.chain[0])!.getWorldPosition(new THREE.Vector3());
        const poleDir = this.computePoleDir(s.chain, R, s.handTarget!, target);
        this.poleTargets.set(s.chain[2], poleDir);
        this.solveIk(s.chain, s.handTarget!, poleDir, s.l1, s.l2);
        const end = this.bodyBones.get(s.chain[2]); if (end?.parent && s.endQuat) { end.quaternion.copy(end.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(s.endQuat)); end.updateMatrixWorld(true); }
      } else if (s.role === 'aim') {
        const b = this.bodyBones.get(s.bone); if (b && s.tip0) this.aimBoneChildAt(b, s.tip0.clone().add(dv));
      } else {
        const b = this.bodyBones.get(s.bone); if (b?.parent) { b.position.copy(b.parent.worldToLocal(target)); b.updateMatrixWorld(true); }
      }
    }
  }
  private commitDrag() {
    const d = this.drag; if (!d) return;
    if (d.mode === 'grip') { this.commitGripDrag(); return; }
    this.rigs.bodyRig()?.root.updateMatrixWorld(true);
    const pinBones = new Set(d.pins?.flatMap((p) => p.chain) ?? []);
    const knee = d.mode === 'pole' && d.chain ? this.kneeAngleOf(d.chain) : undefined;
    this.recordPlantAnchors(d.pins);
    for (const name of d.affected) {
      const bone = this.bodyBones.get(name), base = this.followPoseOf(name) ?? this.boneBase.get(name); if (!bone || !base) continue;
      const rot = base.quat.clone().invert().multiply(bone.quaternion), pos = bone.position.clone().sub(base.pos);
      this.writeEdit(name, rot, pos, pinBones.has(name), knee !== undefined && d.chain!.includes(name) ? knee : undefined);
    }
    this.drag = null;
    this.applyBoneOverrides();
    this.onBoneEdit?.();
    if (this.dragBefore) { this.pushBoneHistory(this.dragBefore, this.snapshotEdits(d.affected)); this.dragBefore = null; }
  }

  private setBodyTexture(tex: THREE.Texture) {
    const body = this.rigs.bodyRig();
    body?.root.traverse((o) => {
      const sm = o as THREE.SkinnedMesh & { material: THREE.ShaderMaterial };
      if (sm.isSkinnedMesh && sm.material?.uniforms?.map) sm.material.uniforms.map.value = tex;
    });
  }

  private dressHolds = 0;
  private dressDirty = new Set<Actor>();
  beginDressHold() { this.dressHolds++; }
  async endDressHold() {
    this.dressHolds = Math.max(0, this.dressHolds - 1);
    if (this.dressHolds) return;
    const dirty = [...this.dressDirty]; this.dressDirty.clear();
    for (const a of dirty) if (this.actors.includes(a)) await this.withActorAsync(a, () => this.recompositeBody());
  }

  private async recompositeBody() {
    if (this.dressHolds > 0) { this.dressDirty.add(this.active); return; }
    if (!this.currentBody) return;
    const layers: { bytes: Uint8Array; tint: number[] | null; masks: Uint8Array[] }[] = [];
    const masks: Uint8Array[] = [];
    const ordered = [...this.equipped.entries()].filter(([name]) => !this.hidden.has(name)).sort((a, b) => a[1].layer - b[1].layer);
    for (let i = ordered.length - 1; i >= 0; i--) {
      const e = ordered[i][1];
      for (const b of [...e.baseTextures].reverse()) layers.unshift({ bytes: b, tint: e.tint, masks: [...masks] });
      for (const m of e.maskTextures) masks.push(m);
    }
    const canvas = await composeBody(this.currentBody.skinTexture, layers, masks);
    this.setBodyTexture(sourceToTexture(canvas, false));
    this.refreshDressContext();
  }

  equippedList(): { name: string; type: 'clothing' | 'held'; hidden: boolean; hand?: 'right' | 'left' }[] {
    const out: { name: string; type: 'clothing' | 'held'; hidden: boolean; hand?: 'right' | 'left' }[] = [];
    for (const name of this.equipped.keys()) out.push({ name, type: 'clothing', hidden: this.hidden.has(name) });
    for (const name of this.held.keys()) out.push({ name, type: 'held', hidden: this.hidden.has(name), hand: this.heldHand(name)! });
    return out;
  }

  clothingState(): ({ name: string; tint: number[] | null; hidden: boolean } & ClothVariant)[] {
    return [...this.equipped.entries()].map(([name, e]) => ({ name, tint: e.tint, hidden: this.hidden.has(name), ...e.variant }));
  }
  clothingTint(name: string): number[] | null { return this.equipped.get(name)?.tint ?? null; }
  async setClothingTint(name: string, tint: number[] | null) {
    const e = this.equipped.get(name); if (!e) return;
    e.tint = tint;
    const apply = (obj: THREE.Object3D | undefined) => obj?.traverse((o) => {
      const m = o as THREE.Mesh & { material: THREE.ShaderMaterial };
      if ((o as THREE.Mesh).isMesh && m.material?.uniforms?.tint) m.material.uniforms.tint.value.set(tint ? tint[0] : 1, tint ? tint[1] : 1, tint ? tint[2] : 1);
    });
    apply(this.rigs.get('cloth:' + name)?.root);
    apply(this.statics.get(name));
    if (e.kind === 'composite') await this.recompositeBody();
  }
  heldState(): { name: string; hand: 'right' | 'left'; hidden: boolean; attachments: { slot: string; option: AttachOption }[]; tint: number[] | null }[] {
    return [...this.held.entries()].map(([name, h]) => ({
      name, hand: this.heldHand(name)!, hidden: this.hidden.has(name),
      attachments: [...h.attachSel.entries()].map(([slot, option]) => ({ slot, option })),
      tint: this.itemTint.get(name) ?? null,
    }));
  }
  async clearAllHeld() { for (const name of [...this.held.keys()]) this.unequipHeld(name); }
  clearItemTints() { this.itemTint.clear(); }

  async setItemHidden(name: string, hidden: boolean) {
    if (hidden) this.hidden.add(name); else this.hidden.delete(name);
    const rig = this.rigs.get('cloth:' + name); if (rig) rig.root.visible = !hidden;
    const st = this.statics.get(name); if (st) st.visible = !hidden;
    const h = this.held.get(name); if (h) h.holder.visible = !hidden;
    const e = this.equipped.get(name);
    if (e) await this.recompositeBody();
    if (e?.hatCategory || e?.headMasked) await this.refreshHeadHair();
  }

  async removeEquipped(name: string, type: 'clothing' | 'held') {
    if (type === 'held') this.unequipHeld(name);
    else await this.unequipClothing(name);
  }

  isEquipped(name: string) { return this.equipped.has(name); }
  equippedNames() { return [...this.equipped.keys()]; }

  async toggleClothing(item: { name: string; layer?: number; hatCategory?: string | null; masks?: number[] }, tint: number[] | null = null, variant: ClothVariant = {}) {
    if (this.equipped.has(item.name)) { await this.unequipClothing(item.name); return false; }
    const r = await resolveClothing(this.ctx, item, this.gender, variant);
    if (r.error) throw new Error(r.error);
    const layer = typeof item.layer === 'number' ? item.layer : -1;
    const entry: Equip = { kind: r.kind, maskTextures: r.maskTextures || [], baseTextures: r.baseTextures || [], tint, hatCategory: item.hatCategory || r.hatCategory || null, headMasked: !!item.masks?.includes(0), layer, variant };
    if (r.kind === 'mesh' || r.kind === 'static') {
      const skinned = this.glbHasSkin(r.meshGlb);
      entry.kind = skinned || (r.kind === 'mesh' && !r.attachBone) ? 'mesh' : 'static';
    }
    if (entry.kind === 'static') {
      await this.attachStatic(item.name, r, tint);
    } else if (entry.kind === 'mesh') {
      const tex = r.texture ? await bytesToTexture(r.texture, false) : this.white();
      const root = await this.loadSkinnedRoot(r.meshGlb, tex, tint, true);
      root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.renderOrder = 1 + Math.max(layer, 0); });
      this.rigs.add('cloth:' + item.name, root);
      this.bindToBody(root);
    }
    this.equipped.set(item.name, entry);
    await this.recompositeBody();
    if (entry.hatCategory || entry.headMasked) await this.refreshHeadHair();
    return true;
  }

  async clearAllClothing() {
    for (const name of [...this.equipped.keys()]) await this.unequipClothing(name);
  }

  async unequipClothing(name: string) {
    const e = this.equipped.get(name);
    if (!e) return;
    if (e.kind === 'mesh') this.rigs.removeKind('cloth:' + name);
    else if (e.kind === 'static') this.detachStatic(name);
    this.equipped.delete(name);
    this.hidden.delete(name);
    await this.recompositeBody();
    if (e.hatCategory || e.headMasked) await this.refreshHeadHair();
  }

  private async attachStatic(name: string, r: { meshGlb: Uint8Array; texture: Uint8Array | null; attachBone?: string | null; subMesh?: string | null }, tint: number[] | null = null) {
    const body = this.rigs.bodyRig();
    if (!body) return;
    let skeleton: THREE.Skeleton | null = null;
    body.root.traverse((o) => { const sm = o as THREE.SkinnedMesh; if (sm.isSkinnedMesh && !skeleton) skeleton = sm.skeleton; });
    if (!skeleton) throw new Error('no body skeleton to attach to');
    const bone = r.attachBone ? (skeleton as THREE.Skeleton).bones.find((b) => b.name === r.attachBone) : null;
    const parent: THREE.Object3D = bone || body.root;
    const gltf = await glbToGltf(r.meshGlb);
    const obj = gltf.scene;
    isolateSubMesh(obj, r.subMesh);
    const tex = r.texture ? await bytesToTexture(r.texture, false) : this.white();
    const mat = makeMaterial(tex, this.lightingObj(), true);
    if (tint) mat.uniforms.tint.value.set(tint[0], tint[1], tint[2]);
    obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { if (!m.geometry.getAttribute('normal')) m.geometry.computeVertexNormals(); m.material = mat; m.frustumCulled = false; } });
    parent.add(obj);
    this.statics.set(name, obj);
  }

  private detachStatic(name: string) {
    const obj = this.statics.get(name);
    if (obj?.parent) obj.parent.remove(obj);
    this.statics.delete(name);
  }

  async attachToBody(item: BodyAttachItem, slotType: string, attachmentName: string, transform: BodyTransform): Promise<boolean> {
    const body = this.rigs.bodyRig();
    if (!body) return false;
    const bone = body.root.getObjectByName(transform.bone);
    if (!bone) throw new Error(`body attach bone not found: ${transform.bone}`);
    const r = await resolveHeldItem(this.ctx, item);
    if (r.error) throw new Error(r.error);
    const gltf = await glbToGltf(r.meshGlb);
    const obj = gltf.scene;
    isolateSubMesh(obj, r.subMesh);
    const tex = r.texture ? await bytesToTexture(r.texture, false) : this.white();
    const mat = makeMaterial(tex, this.lightingObj(), true);
    this.paintItem(mat, item.name);
    obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { if (!m.geometry.getAttribute('normal')) m.geometry.computeVertexNormals(); m.material = mat; m.frustumCulled = false; } });
    if (r.scale && r.scale !== 1) obj.scale.setScalar(r.scale);
    const selfAtt = (item.allAttachments && item.allAttachments[attachmentName]) || null;
    const holder = new THREE.Object3D();
    holder.matrixAutoUpdate = false;
    holder.matrix.copy(partMatrix(transform, selfAtt));
    holder.add(obj);
    this.detachFromBody(slotType);
    bone.add(holder);
    this.bodyAttached.set(slotType, { obj: holder, itemName: item.name, attachmentName, transform });
    return true;
  }

  detachFromBody(slotType: string) {
    const cur = this.bodyAttached.get(slotType);
    if (cur?.obj.parent) cur.obj.parent.remove(cur.obj);
    this.bodyAttached.delete(slotType);
  }

  bodyAttachState(): { slotType: string; itemName: string; attachmentName: string; transform: BodyTransform; tint: number[] | null }[] {
    return [...this.bodyAttached.entries()].map(([slotType, v]) => ({ slotType, itemName: v.itemName, attachmentName: v.attachmentName, transform: v.transform, tint: this.itemTint.get(v.itemName) ?? null }));
  }

  private paintItem(mat: THREE.ShaderMaterial, name: string) {
    const t = this.itemTint.get(name);
    mat.uniforms.tint.value.set(t?.[0] ?? 1, t?.[1] ?? 1, t?.[2] ?? 1);
  }
  setItemTint(name: string, tint: number[] | null) {
    if (tint && !(tint[0] === 1 && tint[1] === 1 && tint[2] === 1)) this.itemTint.set(name, [...tint]); else this.itemTint.delete(name);
    const objs = [this.held.get(name)?.gunObj, ...[...this.bodyAttached.values()].filter((b) => b.itemName === name).map((b) => b.obj)];
    for (const o of objs) o?.traverse((x) => { const m = x as THREE.Mesh; if (m.isMesh && !this.isPartOf(x, o)) this.paintItem(m.material as THREE.ShaderMaterial, name); });
  }
  itemTintOf(name: string): number[] | null { return this.itemTint.get(name) ?? null; }
  private isPartOf(x: THREE.Object3D, root: THREE.Object3D) { for (let p: THREE.Object3D | null = x; p && p !== root; p = p.parent) if (p.userData.weaponPart) return true; return false; }
  clearBodyAttachments() { for (const s of [...this.bodyAttached.keys()]) this.detachFromBody(s); }

  isHeld(name: string) { return this.held.has(name); }

  async toggleHeld(item: { name: string }, hand: 'right' | 'left' = 'right') {
    if (this.held.has(item.name)) { this.unequipHeld(item.name); return false; }
    return await this.attachHeld(item, hand);
  }

  heldHand(name: string): 'right' | 'left' | null {
    const h = this.held.get(name);
    return h ? (h.prop === CharacterEngine.LEFT_PROP ? 'left' : 'right') : null;
  }

  async setHeldHand(name: string, hand: 'right' | 'left') {
    const h = this.held.get(name);
    if (!h || this.heldHand(name) === hand) return;
    const item = h.item;
    const keep = h.attachSel;
    if (h.holder.parent) h.holder.parent.remove(h.holder);
    this.held.delete(name);
    await this.attachHeld(item, hand, keep);
  }

  private async attachHeld(item: { name: string }, hand: 'right' | 'left', keepAttach?: Map<string, AttachOption>): Promise<boolean> {
    const body = this.rigs.bodyRig();
    if (!body) return false;
    const prop = hand === 'left' ? CharacterEngine.LEFT_PROP : CharacterEngine.RIGHT_PROP;
    const r = await resolveHeldItem(this.ctx, item);
    if (r.error) throw new Error(r.error);
    const bone = body.root.getObjectByName(prop) || body.root.getObjectByName(CharacterEngine.RIGHT_PROP);
    if (!bone) throw new Error(`hand bone not found: ${prop}`);
    const att = (r.attachments && (r.attachments[prop] || r.attachments[CharacterEngine.RIGHT_PROP])) || null;
    const gltf = await glbToGltf(r.meshGlb);
    const obj = gltf.scene;
    isolateSubMesh(obj, r.subMesh);
    const tex = r.texture ? await bytesToTexture(r.texture, false) : this.white();
    const mat = makeMaterial(tex, this.lightingObj(), true);
    this.paintItem(mat, item.name);
    obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { if (!m.geometry.getAttribute('normal')) m.geometry.computeVertexNormals(); m.material = mat; m.frustumCulled = false; } });
    if (r.scale && r.scale !== 1) obj.scale.setScalar(r.scale);
    const holder = new THREE.Object3D();
    holder.matrixAutoUpdate = false;
    const gripMatrix = partMatrix(null, att);
    holder.add(obj);
    holder.visible = !this.hidden.has(item.name);
    bone.add(holder);
    this.held.set(item.name, { holder, prop, item, gunObj: obj, gripMatrix, parts: new Map(), attachSel: new Map() });
    this.applyHeldGrip(this.held.get(item.name)!);
    if (keepAttach) for (const [slot, opt] of keepAttach) await this.setHeldAttachment(item.name, slot, opt);
    return true;
  }

  heldAttachment(name: string, slot: string): string | null {
    return this.held.get(name)?.attachSel.get(slot)?.partName ?? null;
  }

  async setHeldAttachment(name: string, slot: string, option: AttachOption | null) {
    const h = this.held.get(name);
    if (!h) return;
    const prev = h.parts.get(slot);
    if (prev) { if (prev.parent) prev.parent.remove(prev); h.parts.delete(slot); h.attachSel.delete(slot); }
    if (!option) return;
    const r = await resolveAttachmentPart(this.ctx, option);
    if (r.error) throw new Error(r.error);
    if (!this.held.has(name)) return;
    const gltf = await glbToGltf(r.meshGlb);
    const obj = gltf.scene;
    isolateSubMesh(obj, r.subMesh);
    const tex = r.texture ? await bytesToTexture(r.texture, false) : this.white();
    const mat = makeMaterial(tex, this.lightingObj(), true);
    obj.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { if (!m.geometry.getAttribute('normal')) m.geometry.computeVertexNormals(); m.material = mat; m.frustumCulled = false; } });
    const partHolder = new THREE.Object3D();
    partHolder.matrixAutoUpdate = false;
    partHolder.userData.weaponPart = true;
    partHolder.matrix.copy(partMatrix(r.parentAttachment, r.selfAttachment));
    partHolder.add(obj);
    h.gunObj.add(partHolder);
    h.parts.set(slot, partHolder);
    h.attachSel.set(slot, option);
  }

  unequipHeld(name: string) {
    const h = this.held.get(name);
    if (h?.holder.parent) h.holder.parent.remove(h.holder);
    this.held.delete(name);
    this.hidden.delete(name);
  }

  private hairCatalog: { male: PartStyle[]; female: PartStyle[] } | null = null;
  setHairCatalog(c: { male: PartStyle[]; female: PartStyle[] }) { this.hairCatalog = c; }

  async applyPart(kind: 'hair' | 'beard', style: PartStyle | null, color: number[] | null) {
    const a = this.active;
    const pick = style && style.name !== 'None' ? { style, color } : null;
    if (kind === 'hair') a.hairBase = pick; else a.beardBase = pick;
    await this.withActorAsync(a, () => this.refreshHeadHair());
  }

  private headWear(): { hat: string | null; mask: string | null; headHidden: boolean } {
    const worn = [...this.equipped].filter(([name]) => !this.hidden.has(name)).sort((x, y) => x[1].layer - y[1].layer).map(([, e]) => e);
    const cat = (e: Equip) => (e.hatCategory ?? '').trim().toLowerCase();
    const hat = worn.find((e) => cat(e) && cat(e) !== 'nobeard');
    const mask = worn.find((e) => cat(e) && (cat(e) === 'nohairnobeard' || !cat(e).includes('hair')));
    return { hat: hat ? cat(hat) : null, mask: mask ? cat(mask) : null, headHidden: worn.some((e) => e.headMasked) };
  }

  private async refreshHeadHair() {
    const a = this.active, { hat, mask, headHidden } = this.headWear();
    let hair = headHidden ? null : a.hairBase;
    if (hair && hat) {
      const list = this.hairCatalog?.[this.gender] ?? [];
      const full = list.find((s) => s.name.toLowerCase() === hair!.style.name.toLowerCase()) ?? hair.style;
      const alt = hat === 'nohair' || hat === 'nohairnobeard' ? undefined : full.alternates?.[hat];
      const altStyle = alt ? list.find((s) => s.name.toLowerCase() === alt.toLowerCase()) : undefined;
      hair = altStyle ? { style: altStyle, color: hair.color } : null;
    }
    const beard = headHidden || (mask && mask.includes('nobeard')) ? null : a.beardBase;
    await this.loadPart('hair', hair);
    await this.loadPart('beard', beard);
  }

  private async loadPart(kind: 'hair' | 'beard', want: PartPick | null) {
    const a = this.active;
    const key = want ? `${want.style.name}|${want.color?.join(',') ?? ''}` : '';
    if (a.partKey[kind] === key && (key === '' || this.rigs.get(kind))) return;
    a.partKey[kind] = key;
    const seq = a.partSeq[kind] = (a.partSeq[kind] ?? 0) + 1;
    this.rigs.removeKind(kind);
    if (!want) return;
    const r = await resolveHairStyle(this.ctx, want.style);
    if (!r.hasMesh || a.partSeq[kind] !== seq) return;
    const tex = await bytesToTexture(r.texture, false);
    const root = await this.loadSkinnedRoot(r.meshGlb, tex, want.color, true);
    if (a.partSeq[kind] !== seq) return;
    this.rigs.add(kind, root);
    this.bindToBody(root);
  }

  private glbHasSkin(glb: Uint8Array): boolean {
    const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
    if (glb.byteLength < 20 || dv.getUint32(16, true) !== 0x4e4f534a) return true;
    const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + dv.getUint32(12, true)))) as { skins?: unknown[] };
    return !!json.skins?.length;
  }

  private bindToBody(root: THREE.Object3D) {
    const byName = new Map<string, THREE.Bone>();
    for (const m of this.bodyMeshes) for (const b of m.skeleton.bones) if (!byName.has(b.name)) byName.set(b.name, b);
    if (!byName.size) return;
    const bodyRoot = this.rigs.bodyRig()?.root;
    const onBody = (b: THREE.Bone) => {
      let hit = byName.get(b.name);
      if (!hit) {
        const node = bodyRoot?.getObjectByName(b.name);
        if (node && !(node as THREE.Mesh).isMesh) { hit = node as THREE.Bone; byName.set(b.name, hit); }
      }
      return hit ?? b;
    };
    root.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isSkinnedMesh) return;
      const own = (m.userData.ownBones as THREE.Bone[] | undefined) ?? (m.userData.ownBones = m.skeleton.bones.slice());
      const bones = own.map(onBody);
      m.bind(new THREE.Skeleton(bones, m.skeleton.boneInverses), m.bindMatrix);
    });
  }

  setPartTint(kind: 'hair' | 'beard', color: number[]) {
    const base = kind === 'hair' ? this.active.hairBase : this.active.beardBase;
    if (base) base.color = color;
    const shown = this.active.partKey[kind];
    if (shown) this.active.partKey[kind] = `${shown.split('|')[0]}|${color.join(',')}`;
    const rig = this.rigs.get(kind);
    if (!rig) return false;
    rig.root.traverse((o) => {
      const m = o as THREE.Mesh & { material: THREE.ShaderMaterial };
      if (m.isMesh && m.material?.uniforms?.tint) m.material.uniforms.tint.value.set(color[0], color[1], color[2]);
    });
    return true;
  }
}
