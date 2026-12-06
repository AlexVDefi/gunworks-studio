import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const BLANK_PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const manager = new THREE.LoadingManager();
manager.setURLModifier((url) => (/\.(png|jpe?g|tga|bmp|dds|gif)$/i.test(url) ? BLANK_PX : url));
const gltfLoader = new GLTFLoader(manager);
gltfLoader.setMeshoptDecoder(MeshoptDecoder);

export function glbToGltf(bytes: Uint8Array): Promise<GLTF> {
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new Promise((resolve, reject) => gltfLoader.parse(ab, '', resolve, reject));
}

const cleanName = (s: string) => s.replace(/_\$assimpfbx\$.*$/i, '').replace(/\s+/g, '').toLowerCase();

export function isolateSubMesh(scene: THREE.Object3D, name?: string | null): void {
  if (!name) return;
  const target = cleanName(name);
  const matches: THREE.Object3D[] = [];
  scene.traverse((o) => { if (o !== scene && cleanName(o.name) === target) matches.push(o); });
  const node = matches[0];
  if (!node) return;
  const keep = new Set<THREE.Object3D>();
  node.traverse((o) => keep.add(o));
  for (let p: THREE.Object3D | null = node; p; p = p.parent) keep.add(p);
  const drop: THREE.Object3D[] = [];
  scene.traverse((o) => { if ((o as THREE.Mesh).isMesh && !keep.has(o)) drop.push(o); });
  for (const o of drop) o.parent?.remove(o);
}

export function bytesToTexture(bytes: Uint8Array, flipY: boolean): Promise<THREE.Texture> {
  return new Promise((resolve, reject) => {
    const blob = new Blob([bytes as unknown as BlobPart], { type: 'image/png' });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const tex = new THREE.Texture(img);
      tex.flipY = flipY;
      tex.colorSpace = THREE.NoColorSpace;
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.needsUpdate = true;
      URL.revokeObjectURL(url);
      resolve(tex);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('texture decode failed')); };
    img.src = url;
  });
}

export function sourceToTexture(source: TexImageSource, flipY: boolean): THREE.Texture {
  const tex = new THREE.Texture(source as HTMLImageElement);
  tex.flipY = flipY;
  tex.colorSpace = THREE.NoColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}
