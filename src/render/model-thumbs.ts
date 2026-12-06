import { THREE, makeMaterial, CHAR_LIGHTING } from './three-core';
import { glbToGltf, isolateSubMesh, bytesToTexture } from './loaders';
import { fitToSilhouette } from '../viewport/icon-render';
import { displayRotationFor } from '../viewport/socket-math';
import { resolveIconAssets } from '@core/icons/icon-core.js';
import { idbCache } from '../platform/idb';
import type { ModelEntry } from '@core/browse/model-catalogue';

const SIZE = 256;
const SUPERSAMPLE = 2;

const VERSION = 1;

export interface ThumbCtx { resolver: unknown; converter: unknown }

interface ResolvedModel {
  meshGlb: Uint8Array | null;
  texture: Uint8Array | null;
  subMesh: string | null;
  issues: string[];
}

export class ModelThumbnails {
  private ctx: ThumbCtx;
  private renderer: THREE.WebGLRenderer | null = null;
  private canvas: HTMLCanvasElement;
  private urls = new Map<string, string>();
  private inflight = new Map<string, Promise<string>>();
  private queue: Promise<unknown> = Promise.resolve();
  private disposed = false;

  constructor(ctx: ThumbCtx) {
    this.ctx = ctx;
    this.canvas = document.createElement('canvas');
    this.canvas.width = SIZE * SUPERSAMPLE;
    this.canvas.height = SIZE * SUPERSAMPLE;
  }

  url(entry: ModelEntry): Promise<string> {
    return this.cached(cacheKey(entry), () => this.render(entry));
  }

  urlOfBytes(key: string, load: () => Promise<{ mesh: Uint8Array; ext: string; texture?: Uint8Array | null }>): Promise<string> {
    return this.cached(`thumb:file:v${VERSION}:${key}`, async () => {
      const src = await load();
      const glb = await (this.ctx.converter as { convertToGlb(b: Uint8Array, ext: string): Promise<Uint8Array> })
        .convertToGlb(src.mesh, src.ext.replace(/^\./, ''));
      return this.draw({ meshGlb: glb, texture: src.texture ?? null, subMesh: null, scale: 1 });
    });
  }

  private cached(key: string, render: () => Promise<Blob>): Promise<string> {
    const hit = this.urls.get(key);
    if (hit) return Promise.resolve(hit);
    const pending = this.inflight.get(key);
    if (pending) return pending;

    const p = (async () => {
      let blob = (await idbCache.get(key).catch(() => null)) as Blob | null;
      if (!(blob instanceof Blob)) {
        blob = await this.enqueue(render);
        void idbCache.put(key, blob).catch(() => undefined);
      }
      const url = URL.createObjectURL(blob);
      this.urls.set(key, url);
      this.inflight.delete(key);
      return url;
    })();

    p.catch(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  private enqueue<T>(run: () => Promise<T>): Promise<T> {
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p as Promise<T>;
  }

  private gl(): THREE.WebGLRenderer {
    if (!this.renderer) {
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas, antialias: true, alpha: true, preserveDrawingBuffer: true,
      });
      this.renderer.setClearColor(0x000000, 0);
      this.renderer.setSize(SIZE * SUPERSAMPLE, SIZE * SUPERSAMPLE, false);
    }
    return this.renderer;
  }

  private async render(entry: ModelEntry): Promise<Blob> {
    const a = await resolveIconAssets(this.ctx, {
      item: entry.fullType,
      icon: entry.name,
      modelName: entry.name,
      mesh: entry.subMesh ? `${entry.mesh}|${entry.subMesh}` : entry.mesh,
      textureName: entry.texture ?? null,
      scale: entry.scale,
      hasModelBlock: true,
    }) as ResolvedModel;
    if (!a.meshGlb) throw new Error(a.issues[0] ?? 'no mesh');
    return this.draw({ meshGlb: a.meshGlb, texture: a.texture, subMesh: a.subMesh, scale: entry.scale });
  }

  private async draw(a: { meshGlb: Uint8Array; texture: Uint8Array | null; subMesh: string | null; scale: number }): Promise<Blob> {
    if (this.disposed) throw new Error('the browser was closed');

    const obj = (await glbToGltf(a.meshGlb)).scene;
    isolateSubMesh(obj, a.subMesh);
    const tex = a.texture ? await bytesToTexture(a.texture, false) : whitePixel();
    const mat = makeMaterial(tex, CHAR_LIGHTING, true);
    obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      if (!m.geometry.getAttribute('normal')) m.geometry.computeVertexNormals();
      m.material = mat;
      m.frustumCulled = false;
    });
    if (a.scale && a.scale !== 1) obj.scale.setScalar(a.scale);

    const holder = new THREE.Group();
    holder.rotation.set(...displayRotationFor(new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3())));
    holder.add(obj);
    holder.updateMatrixWorld(true);

    const scene = new THREE.Scene();
    scene.add(holder);
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -100, 100);
    const dir = new THREE.Vector3(1, Math.tan(THREE.MathUtils.degToRad(30)), 1).normalize();
    camera.position.copy(dir.multiplyScalar(10));
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    fitToSilhouette(holder, camera, 0.1);

    this.gl().render(scene, camera);
    const blob = await downscaleToBlob(this.canvas, SIZE);
    disposeTree(scene);
    mat.dispose();
    if (a.texture) tex.dispose();
    return blob;
  }

  dispose(): void {
    this.disposed = true;
    for (const u of this.urls.values()) URL.revokeObjectURL(u);
    this.urls.clear();
    this.inflight.clear();
    this.renderer?.dispose();
    this.renderer = null;
  }
}

const cacheKey = (e: ModelEntry): string =>
  `thumb:model:v${VERSION}:${e.source}:${e.fullType}:${e.mesh}${e.subMesh ? `|${e.subMesh}` : ''}`;

function downscaleToBlob(src: HTMLCanvasElement, size: number): Promise<Blob> {
  const out = document.createElement('canvas');
  out.width = size;
  out.height = size;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('no 2D context for the thumbnail');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, size, size);
  return new Promise((resolve, reject) => {
    out.toBlob((b) => (b ? resolve(b) : reject(new Error('the thumbnail could not be encoded'))), 'image/png');
  });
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
    if (m.isMesh) m.geometry?.dispose();
  });
}
