import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import type { CompiledAsset } from './compiler';
import { encodeRGBAtoPNG } from './pngEncoder';
import type { RawTextureBuffer } from './materials';

/**
 * Godot 4.8 Binary glTF 2.0 (.glb) Exporter
 * Uses Three.js GLTFExporter in both Browser and Node.js.
 * Automatically embeds procedural PBR DataTextures as PNG images inside the GLB buffer,
 * supports animationsOnly=true (AnimationLibrary export), and produces the sidecar .blueprint.json.
 */

export type GlbExportMode = 'full' | 'animation_library';

export interface GlbExportOptions {
  /**
   * Explicit export mode:
   * - 'full': Mesh + Skeleton + embedded PBR textures + sockets + colliders + all animations
   * - 'animation_library': Meshless .glb containing ONLY the clean bone hierarchy + all AnimationClips
   *   so Godot 4.8 can import it as a reusable AnimationLibrary across character variants.
   */
  exportMode?: GlbExportMode;
  /** Legacy shorthand for exportMode: 'animation_library'. */
  animationsOnly?: boolean;
  includeTextures?: boolean;
}

export interface GlbExportResult {
  glbBytes: Uint8Array;
  sidecarBlueprintJson: string;
  byteLength: number;
  filename: string;
  exportMode: GlbExportMode;
  hasMeshes: boolean;
  animationCount: number;
  boneCount: number;
}

/**
 * Recursively clones ONLY THREE.Bone nodes from a skeleton hierarchy, stripping out
 * sockets, debug gizmos (isSocketViz), meshes, and helpers so AnimationLibrary .glb
 * files are guaranteed to contain 0 meshes, 0 materials, and 0 images while matching
 * every bone path referenced by AnimationClip tracks in Godot 4.8.
 */
function clonePureBoneHierarchy(sourceBone: THREE.Bone): THREE.Bone {
  const clone = new THREE.Bone();
  clone.name = sourceBone.name;
  clone.position.copy(sourceBone.position);
  clone.quaternion.copy(sourceBone.quaternion);
  clone.scale.copy(sourceBone.scale);
  for (const child of sourceBone.children) {
    if (child instanceof THREE.Bone) {
      clone.add(clonePureBoneHierarchy(child));
    }
  }
  return clone;
}

/**
 * Minimal Node.js FileReader polyfill so Three.js GLTFExporter binary mode works cleanly in headless Node.js.
 */
function ensureNodeFileReaderPolyfill(): void {
  if (typeof globalThis.FileReader !== 'undefined') return;
  class NodeFileReader {
    result: ArrayBuffer | string | null = null;
    onloadend: (() => void) | null = null;
    onerror: ((err: unknown) => void) | null = null;

    readAsArrayBuffer(blob: Blob): void {
      blob
        .arrayBuffer()
        .then((buf) => {
          this.result = buf;
          this.onloadend?.();
        })
        .catch((err) => {
          this.onerror?.(err);
        });
    }

    readAsDataURL(blob: Blob): void {
      blob
        .arrayBuffer()
        .then((buf) => {
          const b64 = Buffer.from(buf).toString('base64');
          this.result = `data:${blob.type || 'application/octet-stream'};base64,${b64}`;
          this.onloadend?.();
        })
        .catch((err) => {
          this.onerror?.(err);
        });
    }
  }
  (globalThis as unknown as Record<string, unknown>).FileReader = NodeFileReader;
}

/**
 * Converts DataTextures into Canvas/Image-backed textures in Browser so GLTFExporter embeds them,
 * OR temporarily detaches them during Node GLTFExporter pass and injects encoded PNGs directly into the GLB JSON/BIN chunks!
 */
function embedRawTexturesIntoGlb(
  glbBytes: Uint8Array,
  textureEntries: Array<{
    materialName: string;
    slot: 'baseColorTexture' | 'metallicRoughnessTexture' | 'normalTexture' | 'emissiveTexture';
    png: Uint8Array;
    normalScale?: number;
    hasOcclusionInRed?: boolean;
  }>
): Uint8Array {
  if (textureEntries.length === 0) return glbBytes;

  const view = new DataView(glbBytes.buffer, glbBytes.byteOffset, glbBytes.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== 0x46546c67) return glbBytes; // Not a valid glTF binary

  const jsonLen = view.getUint32(12, true);
  const jsonBytes = glbBytes.subarray(20, 20 + jsonLen);
  const gltf = JSON.parse(new TextDecoder().decode(jsonBytes));

  const binHeaderOffset = 20 + jsonLen;
  const binLen = binHeaderOffset + 8 <= glbBytes.byteLength ? view.getUint32(binHeaderOffset, true) : 0;
  const existingBin =
    binLen > 0 ? glbBytes.subarray(binHeaderOffset + 8, binHeaderOffset + 8 + binLen) : new Uint8Array(0);

  gltf.bufferViews = gltf.bufferViews ?? [];
  gltf.images = gltf.images ?? [];
  gltf.textures = gltf.textures ?? [];
  gltf.samplers = gltf.samplers ?? [];
  gltf.materials = gltf.materials ?? [];

  if (gltf.samplers.length === 0) {
    gltf.samplers.push({
      magFilter: 9729, // LINEAR
      minFilter: 9987, // LINEAR_MIPMAP_LINEAR
      wrapS: 10497, // REPEAT
      wrapT: 10497, // REPEAT
    });
  }

  // Pad existing BIN to 4-byte boundary
  const pad4 = (n: number) => (4 - (n % 4)) % 4;
  const binParts: Uint8Array[] = [existingBin];
  let currentOffset = existingBin.byteLength;
  const initialPad = pad4(currentOffset);
  if (initialPad > 0) {
    binParts.push(new Uint8Array(initialPad));
    currentOffset += initialPad;
  }

  for (const entry of textureEntries) {
    const matObj = gltf.materials.find((m: { name?: string }) => m.name === entry.materialName);
    if (!matObj) continue;

    const bvIndex = gltf.bufferViews.length;
    gltf.bufferViews.push({
      buffer: 0,
      byteOffset: currentOffset,
      byteLength: entry.png.byteLength,
    });
    binParts.push(entry.png);
    currentOffset += entry.png.byteLength;
    const p = pad4(currentOffset);
    if (p > 0) {
      binParts.push(new Uint8Array(p));
      currentOffset += p;
    }

    const imgIndex = gltf.images.length;
    gltf.images.push({
      bufferView: bvIndex,
      mimeType: 'image/png',
    });

    const texIndex = gltf.textures.length;
    gltf.textures.push({
      sampler: 0,
      source: imgIndex,
    });

    if (entry.slot === 'baseColorTexture') {
      matObj.pbrMetallicRoughness = matObj.pbrMetallicRoughness ?? {};
      matObj.pbrMetallicRoughness.baseColorTexture = { index: texIndex };
    } else if (entry.slot === 'metallicRoughnessTexture') {
      matObj.pbrMetallicRoughness = matObj.pbrMetallicRoughness ?? {};
      matObj.pbrMetallicRoughness.metallicRoughnessTexture = { index: texIndex };
      matObj.pbrMetallicRoughness.roughnessFactor = 1.0;
      matObj.pbrMetallicRoughness.metallicFactor = 1.0;
      if (entry.hasOcclusionInRed) {
        // Godot 4.8 natively shares the same ORM texture image for occlusionTexture (R) + metallicRoughnessTexture (G/B)
        matObj.occlusionTexture = { index: texIndex, strength: 0.75 };
      }
    } else if (entry.slot === 'normalTexture') {
      matObj.normalTexture = { index: texIndex, scale: entry.normalScale ?? 0.85 };
    } else if (entry.slot === 'emissiveTexture') {
      matObj.emissiveTexture = { index: texIndex };
    }
  }

  // Merge BIN parts
  const newBin = new Uint8Array(currentOffset);
  let cursor = 0;
  for (const part of binParts) {
    newBin.set(part, cursor);
    cursor += part.byteLength;
  }
  if (!gltf.buffers || gltf.buffers.length === 0) {
    gltf.buffers = [{ byteLength: newBin.byteLength }];
  } else {
    gltf.buffers[0].byteLength = newBin.byteLength;
  }

  const newJsonRaw = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonPad = pad4(newJsonRaw.byteLength);
  const newJsonPadded = new Uint8Array(newJsonRaw.byteLength + jsonPad);
  newJsonPadded.set(newJsonRaw, 0);
  newJsonPadded.fill(0x20, newJsonRaw.byteLength); // Space padding per glTF 2.0 spec

  const totalLength = 12 + 8 + newJsonPadded.byteLength + 8 + newBin.byteLength;
  const out = new Uint8Array(totalLength);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, 0x46546c67, true); // 'glTF'
  outView.setUint32(4, 2, true); // version 2
  outView.setUint32(8, totalLength, true);

  outView.setUint32(12, newJsonPadded.byteLength, true);
  outView.setUint32(16, 0x4e4f534a, true); // 'JSON'
  out.set(newJsonPadded, 20);

  const newBinHeader = 20 + newJsonPadded.byteLength;
  outView.setUint32(newBinHeader, newBin.byteLength, true);
  outView.setUint32(newBinHeader + 4, 0x004e4942, true); // 'BIN\0'
  out.set(newBin, newBinHeader + 8);

  return out;
}

/** Packs Occlusion (R), Roughness (G), and Metalness (B) raw buffers into a single glTF 2.0 ORM PNG. */
function packMetallicRoughnessPNG(
  rough: RawTextureBuffer,
  metal: RawTextureBuffer,
  occlusion?: RawTextureBuffer
): Uint8Array {
  const w = rough.width;
  const h = rough.height;
  const packed = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    packed[p] = occlusion ? occlusion.data[p] : 255; // R = Ambient Occlusion / Cavity
    packed[p + 1] = rough.data[p + 1]; // G = Roughness
    packed[p + 2] = metal.data[p + 2]; // B = Metalness
    packed[p + 3] = 255;
  }
  return encodeRGBAtoPNG(w, h, packed);
}

export async function exportCompiledAssetToGLB(
  compiled: CompiledAsset,
  options: GlbExportOptions = {}
): Promise<GlbExportResult> {
  ensureNodeFileReaderPolyfill();

  const exportMode: GlbExportMode =
    options.exportMode ?? (options.animationsOnly ? 'animation_library' : 'full');
  const animationsOnly = exportMode === 'animation_library';
  const includeTextures = options.includeTextures !== false && !animationsOnly;
  const exporter = new GLTFExporter();

  const slug = compiled.blueprint.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

  const filename = animationsOnly ? `${slug}_animations.glb` : `${slug}.glb`;
  const sidecarBlueprintJson = JSON.stringify(compiled.blueprint, null, 2);

  // Build clean export scene:
  // - 'animation_library': export ONLY the pure bone hierarchy (0 meshes/materials/textures) + all AnimationClips
  //   so Godot 4.8 can import it cleanly as a reusable AnimationLibrary across character variants.
  // - 'full': export full asset rootGroup with meshes, skeleton, sockets, and Godot suffix colliders,
  //   temporarily detaching any Viewport3D debug socket markers (isSocketViz).
  const exportRoot = new THREE.Group();
  exportRoot.name = compiled.rootGroup.name;

  const detachedMaps: Array<{
    mat: THREE.MeshStandardMaterial;
    map: THREE.Texture | null;
    roughnessMap: THREE.Texture | null;
    metalnessMap: THREE.Texture | null;
    aoMap: THREE.Texture | null;
    normalMap: THREE.Texture | null;
    emissiveMap: THREE.Texture | null;
    ormRaw: unknown;
    occlusionRaw: unknown;
  }> = [];

  const detachedDebugViz: Array<{
    parent: THREE.Object3D;
    child: THREE.Object3D;
  }> = [];

  const pngEmbeds: Array<{
    materialName: string;
    slot: 'baseColorTexture' | 'metallicRoughnessTexture' | 'normalTexture' | 'emissiveTexture';
    png: Uint8Array;
    normalScale?: number;
    hasOcclusionInRed?: boolean;
  }> = [];

  if (animationsOnly) {
    if (compiled.builtSkeleton) {
      // Pure THREE.Bone hierarchy only: 0 meshes, 0 materials, 0 textures, exact bone names for Godot AnimationLibrary
      const pureBoneHierarchy = clonePureBoneHierarchy(compiled.builtSkeleton.rootBone);
      exportRoot.add(pureBoneHierarchy);
    } else {
      const dummy = new THREE.Object3D();
      dummy.name = compiled.rootGroup.name;
      exportRoot.add(dummy);
    }
  } else {
    // Detach any runtime Viewport3D debug gizmos (e.g. socket octahedrons) so they never leak into .glb
    compiled.rootGroup.traverse((obj) => {
      if (obj.userData?.isSocketViz && obj.parent) {
        detachedDebugViz.push({ parent: obj.parent, child: obj });
      }
    });
    for (const item of detachedDebugViz) {
      item.parent.remove(item.child);
    }

    // Prepare materials for deterministic GLTFExporter pass
    const seenMats = new Set<THREE.MeshStandardMaterial>();
    compiled.rootGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        // Ensure collider meshes are visible=true in glTF hierarchy (Godot parses by -col/-convcol/-colonly suffix)
        if (obj.userData.isGodotCollider) {
          obj.visible = true;
        }
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m instanceof THREE.MeshStandardMaterial && !seenMats.has(m)) {
            seenMats.add(m);
            detachedMaps.push({
              mat: m,
              map: m.map,
              roughnessMap: m.roughnessMap,
              metalnessMap: m.metalnessMap,
              aoMap: m.aoMap,
              normalMap: m.normalMap,
              emissiveMap: m.emissiveMap,
              ormRaw: m.userData.ormRaw,
              occlusionRaw: m.userData.occlusionRaw,
            });
            if (includeTextures) {
              const albRaw = m.map?.userData?.rawImage as RawTextureBuffer | undefined;
              const ormRawBuf = (m.userData?.ormRaw ?? m.roughnessMap?.userData?.rawImage) as
                | RawTextureBuffer
                | undefined;
              const roughRaw = m.roughnessMap?.userData?.rawImage as RawTextureBuffer | undefined;
              const metalRaw = m.metalnessMap?.userData?.rawImage as RawTextureBuffer | undefined;
              const normRaw = m.normalMap?.userData?.rawImage as RawTextureBuffer | undefined;
              const emRaw = m.emissiveMap?.userData?.rawImage as RawTextureBuffer | undefined;
              const occRaw = m.userData?.occlusionRaw as RawTextureBuffer | undefined;

              if (albRaw) {
                pngEmbeds.push({
                  materialName: m.name,
                  slot: 'baseColorTexture',
                  png: encodeRGBAtoPNG(albRaw.width, albRaw.height, albRaw.data),
                });
              }
              if (ormRawBuf && m.userData?.ormRaw) {
                pngEmbeds.push({
                  materialName: m.name,
                  slot: 'metallicRoughnessTexture',
                  png: encodeRGBAtoPNG(ormRawBuf.width, ormRawBuf.height, ormRawBuf.data),
                  hasOcclusionInRed: true,
                });
              } else if (roughRaw && metalRaw) {
                pngEmbeds.push({
                  materialName: m.name,
                  slot: 'metallicRoughnessTexture',
                  png: packMetallicRoughnessPNG(roughRaw, metalRaw, occRaw),
                  hasOcclusionInRed: Boolean(occRaw),
                });
              }
              if (normRaw) {
                pngEmbeds.push({
                  materialName: m.name,
                  slot: 'normalTexture',
                  png: encodeRGBAtoPNG(normRaw.width, normRaw.height, normRaw.data),
                  normalScale: m.normalScale?.x ?? 0.85,
                });
              }
              if (emRaw) {
                pngEmbeds.push({
                  materialName: m.name,
                  slot: 'emissiveTexture',
                  png: encodeRGBAtoPNG(emRaw.width, emRaw.height, emRaw.data),
                });
              }
            }
            // Prevent GLTFExporter from serializing raw Uint8Array buffers into gltf.materials[].extras
            delete m.userData.ormRaw;
            delete m.userData.occlusionRaw;
            m.map = null;
            m.roughnessMap = null;
            m.metalnessMap = null;
            m.aoMap = null;
            m.normalMap = null;
            m.emissiveMap = null;
          }
        }
      }
    });
  }

  let rawGlb: ArrayBuffer;
  try {
    const targetToExport = animationsOnly ? exportRoot : compiled.rootGroup;
    rawGlb = await new Promise<ArrayBuffer>((resolve, reject) => {
      exporter.parse(
        targetToExport,
        (result) => {
          if (result instanceof ArrayBuffer) {
            resolve(result);
          } else {
            reject(new Error('GLTFExporter did not return binary ArrayBuffer'));
          }
        },
        (err) => reject(err),
        {
          binary: true,
          animations: compiled.animations,
          onlyVisible: false,
          includeCustomExtensions: false,
        }
      );
    });
  } finally {
    // Restore original DataTextures & userData on the live scene materials
    for (const saved of detachedMaps) {
      saved.mat.map = saved.map;
      saved.mat.roughnessMap = saved.roughnessMap;
      saved.mat.metalnessMap = saved.metalnessMap;
      saved.mat.aoMap = saved.aoMap;
      saved.mat.normalMap = saved.normalMap;
      saved.mat.emissiveMap = saved.emissiveMap;
      if (saved.ormRaw !== undefined) saved.mat.userData.ormRaw = saved.ormRaw;
      if (saved.occlusionRaw !== undefined) saved.mat.userData.occlusionRaw = saved.occlusionRaw;
    }
    // Restore any Viewport3D debug socket markers
    for (const item of detachedDebugViz) {
      item.parent.add(item.child);
    }
    compiled.colliderMeshes.forEach((m) => {
      m.visible = false;
    });
  }

  const finalBytes = includeTextures
    ? embedRawTexturesIntoGlb(new Uint8Array(rawGlb), pngEmbeds)
    : new Uint8Array(rawGlb);

  return {
    glbBytes: finalBytes,
    sidecarBlueprintJson,
    byteLength: finalBytes.byteLength,
    filename,
    exportMode,
    hasMeshes: !animationsOnly,
    animationCount: compiled.animations.length,
    boneCount: compiled.builtSkeleton ? compiled.builtSkeleton.bones.length : 0,
  };
}
