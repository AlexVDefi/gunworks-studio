import { THREE, makeMaterial, partMatrix, CHAR_LIGHTING } from '../render/three-core';
import { glbToGltf, isolateSubMesh, bytesToTexture } from '../render/loaders';
import type { MeshInput, PartMount } from './weapon-engine';
import { displayRotationFor } from './socket-math';

export const ICON_SIZE = 64;
const SUPERSAMPLE = 4;
const DEG = Math.PI / 180;

export interface IconOptions {
  size?: number;
  padding?: number;
  aspect?: number;
  parts?: PartMount[];
  turn?: number;
  tilt?: number;
  roll?: number;
  sampling?: 'smooth' | 'sharp';
  detail?: number;
  flip?: boolean;
  lighting?: { ambient: number[]; keyDir: number[]; keyColour: number[] };
}

export async function renderItemIcon(mesh: MeshInput, opts: IconOptions = {}): Promise<Uint8Array> {
  const size = opts.size ?? ICON_SIZE;
  const padding = opts.padding ?? 0.08;
  const aspect = opts.aspect && opts.aspect > 0 ? opts.aspect : 1;
  const outW = Math.round(size * aspect);
  const outH = size;
  const render = size * Math.max(1, Math.round(opts.detail ?? SUPERSAMPLE));
  const renderW = Math.round(render * aspect);

  const canvas = document.createElement('canvas');
  canvas.width = renderW;
  canvas.height = render;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setClearColor(0x000000, 0);
  renderer.setSize(renderW, render, false);

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -100, 100);

  try {
    const lighting = opts.lighting ?? CHAR_LIGHTING;
    const obj = await loadForIcon(mesh, lighting);
    const holder = new THREE.Group();
    holder.rotation.set(...displayRotationFor(new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3())));
    holder.add(obj);
    for (const part of opts.parts ?? []) {
      const at = new THREE.Group();
      at.matrixAutoUpdate = false;
      at.matrix.copy(partMatrix(part.parent, part.self));
      at.add(await loadForIcon(part.mesh, lighting));
      holder.add(at);
    }
    const posed = new THREE.Group();
    posed.quaternion.setFromEuler(new THREE.Euler((opts.roll ?? 0) * DEG, (opts.turn ?? 0) * DEG, (opts.tilt ?? 0) * DEG, 'YZX'));
    posed.add(holder);
    posed.updateMatrixWorld(true);
    scene.add(posed);

    const dir = new THREE.Vector3(1, Math.tan(THREE.MathUtils.degToRad(30)), 1).normalize();
    camera.position.copy(dir.multiplyScalar(10));
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    fitToSilhouette(posed, camera, padding, aspect);
    renderer.render(scene, camera);

    const out = downscale(canvas, outW, outH, opts.sampling === 'sharp', opts.flip === true);
    disposeTree(scene);
    return out;
  } finally {
    renderer.dispose();
  }
}

async function loadForIcon(mesh: MeshInput, lighting: IconOptions['lighting'] = CHAR_LIGHTING): Promise<THREE.Object3D> {
  const gltf = await glbToGltf(mesh.glb);
  const obj = gltf.scene;
  isolateSubMesh(obj, mesh.subMesh ?? null);

  const tex = mesh.texture ? await bytesToTexture(mesh.texture, false) : whitePixel();
  const mat = makeMaterial(tex, lighting, true);
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    if (!m.geometry.getAttribute('normal')) m.geometry.computeVertexNormals();
    m.material = mat;
    m.frustumCulled = false;
  });
  if (mesh.scale && mesh.scale !== 1) obj.scale.setScalar(mesh.scale);
  return obj;
}

export function fitToSilhouette(obj: THREE.Object3D, camera: THREE.OrthographicCamera, padding: number, aspect = 1): void {
  const box = new THREE.Box3().setFromObject(obj);
  if (box.isEmpty()) return;

  const view = new THREE.Matrix4().copy(camera.matrixWorldInverse);
  const c = box.getCenter(new THREE.Vector3());
  const min = new THREE.Vector2(Infinity, Infinity);
  const max = new THREE.Vector2(-Infinity, -Infinity);
  const p = new THREE.Vector3();

  for (let i = 0; i < 8; i++) {
    p.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
    p.applyMatrix4(view);
    min.min(new THREE.Vector2(p.x, p.y));
    max.max(new THREE.Vector2(p.x, p.y));
  }

  const halfW = (max.x - min.x) / 2;
  const halfH = (max.y - min.y) / 2;
  const half = Math.max(halfW / aspect, halfH) * (1 + padding) || 0.5;
  camera.left = -half * aspect; camera.right = half * aspect;
  camera.top = half; camera.bottom = -half;
  camera.updateProjectionMatrix();

  const mid = new THREE.Vector2((min.x + max.x) / 2, (min.y + max.y) / 2);
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  camera.position.add(right.multiplyScalar(mid.x)).add(up.multiplyScalar(mid.y));
  camera.lookAt(c.clone().add(right.clone().multiplyScalar(mid.x)).add(up.clone().multiplyScalar(mid.y)));
  camera.updateMatrixWorld();
}

function downscale(src: HTMLCanvasElement, w: number, h: number, sharp = false, flip = false): Uint8Array {
  const out = document.createElement('canvas');
  out.width = w; out.height = h;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('Could not get a 2D context to size the icon');
  ctx.imageSmoothingEnabled = !sharp;
  ctx.imageSmoothingQuality = 'high';
  if (flip) { ctx.translate(w, 0); ctx.scale(-1, 1); }
  ctx.drawImage(src, 0, 0, w, h);
  return pngBytes(out);
}

function pngBytes(canvas: HTMLCanvasElement): Uint8Array {
  const url = canvas.toDataURL('image/png');
  const b64 = url.slice(url.indexOf(',') + 1);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

let white: THREE.Texture | null = null;
function whitePixel(): THREE.Texture {
  if (white) return white;
  const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
  t.needsUpdate = true;
  white = t;
  return t;
}

function disposeTree(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.geometry?.dispose();
    const mat = m.material as THREE.Material | THREE.Material[];
    for (const one of Array.isArray(mat) ? mat : [mat]) one?.dispose();
  });
}
