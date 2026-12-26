import * as THREE from 'three';
import type { GodotOptions, SocketSpec } from './blueprint';
import { ensureCleanGeometry } from './primitives';

/**
 * Auto-Rigging (Skeleton3D compatible Bone hierarchy + Rigid/Smooth Skinning),
 * Godot 4.8 Socket Nodes (Node3D), and Godot Import Suffix Colliders (-col / -convcol / -colonly / -noimp).
 */

export interface BoneDefinition {
  name: string;
  parent?: string;
  worldPosition: [number, number, number];
}

export interface BuiltSkeleton {
  rootBone: THREE.Bone;
  bones: THREE.Bone[];
  boneMap: Map<string, THREE.Bone>;
  worldPositions: Map<string, THREE.Vector3>;
  skeleton: THREE.Skeleton;
}

export function buildSkeletonFromDefs(defs: readonly BoneDefinition[]): BuiltSkeleton {
  const bones: THREE.Bone[] = [];
  const boneMap = new Map<string, THREE.Bone>();
  const worldPositions = new Map<string, THREE.Vector3>();

  for (const def of defs) {
    const bone = new THREE.Bone();
    bone.name = def.name;
    bones.push(bone);
    boneMap.set(def.name, bone);
    worldPositions.set(def.name, new THREE.Vector3(...def.worldPosition));
  }

  let rootBone = bones[0];
  for (const def of defs) {
    const bone = boneMap.get(def.name)!;
    const wp = worldPositions.get(def.name)!;
    if (def.parent && boneMap.has(def.parent)) {
      const parentBone = boneMap.get(def.parent)!;
      const parentWp = worldPositions.get(def.parent)!;
      bone.position.copy(wp).sub(parentWp);
      parentBone.add(bone);
    } else {
      bone.position.copy(wp);
      if (!rootBone) rootBone = bone;
    }
  }

  rootBone.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  return { rootBone, bones, boneMap, worldPositions, skeleton };
}

/**
 * Computes skinIndex and skinWeight attributes on a BufferGeometry in either:
 * - 'rigid': 100% weight bound to preferredBoneName (or nearest bone) — crisp mechanical/armor deformation
 * - 'smooth': smooth inverse-distance Gaussian blend across up to 4 nearest bones — organic deformation
 */
export function applySkinWeights(
  geometry: THREE.BufferGeometry,
  builtSkeleton: BuiltSkeleton,
  mode: 'rigid' | 'smooth',
  preferredBoneName?: string
): THREE.BufferGeometry {
  const geo = ensureCleanGeometry(geometry);
  const pos = geo.getAttribute('position');
  const count = pos.count;
  const skinIndices = new Uint16Array(count * 4);
  const skinWeights = new Float32Array(count * 4);

  const boneIndexByName = new Map<string, number>();
  builtSkeleton.bones.forEach((b, i) => boneIndexByName.set(b.name, i));

  const bonePosList = builtSkeleton.bones.map((b) => builtSkeleton.worldPositions.get(b.name)!);
  const preferredIdx =
    preferredBoneName && boneIndexByName.has(preferredBoneName)
      ? boneIndexByName.get(preferredBoneName)!
      : -1;

  // Compute characteristic bone spacing for smooth Gaussian falloff sigma
  let avgDist = 0.25;
  if (bonePosList.length > 1) {
    let total = 0;
    let pairs = 0;
    for (let i = 1; i < builtSkeleton.bones.length; i++) {
      const b = builtSkeleton.bones[i];
      if (b.parent && b.parent instanceof THREE.Bone) {
        total += b.position.length();
        pairs++;
      }
    }
    if (pairs > 0) avgDist = Math.max(0.08, total / pairs);
  }
  const sigmaSq = Math.pow(avgDist * 0.85, 2);

  const v = new THREE.Vector3();
  const candidates: Array<{ idx: number; distSq: number }> = [];

  for (let i = 0; i < count; i++) {
    const i4 = i * 4;
    if (mode === 'rigid' && preferredIdx >= 0) {
      skinIndices[i4] = preferredIdx;
      skinWeights[i4] = 1.0;
      continue;
    }

    v.set(pos.getX(i), pos.getY(i), pos.getZ(i));
    candidates.length = 0;

    for (let b = 0; b < bonePosList.length; b++) {
      // Skip the ground 'Root'/'root' bone for body mesh weighting if other bones exist
      const bName = builtSkeleton.bones[b].name;
      if (b === 0 && bonePosList.length > 1 && (bName === 'Root' || bName === 'root')) {
        continue;
      }
      const distSq = v.distanceToSquared(bonePosList[b]);
      candidates.push({ idx: b, distSq });
    }

    if (candidates.length === 0) {
      skinIndices[i4] = 0;
      skinWeights[i4] = 1.0;
      continue;
    }

    candidates.sort((a, b) => a.distSq - b.distSq);

    if (mode === 'rigid') {
      skinIndices[i4] = candidates[0].idx;
      skinWeights[i4] = 1.0;
      continue;
    }

    // Smooth mode: blend top 4 closest bones (bias slightly toward preferredBoneName if provided)
    const topK = Math.min(4, candidates.length);
    let weightSum = 0;
    const rawWeights = [0, 0, 0, 0];
    const pickedIdx = [0, 0, 0, 0];

    for (let k = 0; k < topK; k++) {
      const c = candidates[k];
      pickedIdx[k] = c.idx;
      let w = Math.exp(-c.distSq / (2 * sigmaSq)) + 1e-4 / (c.distSq + 1e-4);
      if (c.idx === preferredIdx) {
        w *= 2.2;
      }
      rawWeights[k] = w;
      weightSum += w;
    }

    if (weightSum <= 0) {
      skinIndices[i4] = pickedIdx[0];
      skinWeights[i4] = 1.0;
    } else {
      let running = 0;
      for (let k = 0; k < topK; k++) {
        skinIndices[i4 + k] = pickedIdx[k];
        const nw = k === topK - 1 ? Math.max(0, 1 - running) : rawWeights[k] / weightSum;
        skinWeights[i4 + k] = nw;
        running += nw;
      }
    }
  }

  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
  return geo;
}

/** Creates Godot-ready empty Node3D sockets attached to the skeleton bone or root group. */
export function attachGodotSockets(
  rootGroup: THREE.Group,
  sockets: readonly SocketSpec[],
  builtSkeleton: BuiltSkeleton | null
): THREE.Object3D[] {
  const created: THREE.Object3D[] = [];
  for (const sock of sockets) {
    const node = new THREE.Object3D();
    node.name = sock.name;
    node.userData.isGodotSocket = true;
    const targetWorld = new THREE.Vector3(...sock.position);
    const euler = new THREE.Euler(
      THREE.MathUtils.degToRad(sock.rotationDeg[0]),
      THREE.MathUtils.degToRad(sock.rotationDeg[1]),
      THREE.MathUtils.degToRad(sock.rotationDeg[2])
    );

    if (builtSkeleton && sock.boneName && builtSkeleton.boneMap.has(sock.boneName)) {
      const bone = builtSkeleton.boneMap.get(sock.boneName)!;
      const boneWorld = builtSkeleton.worldPositions.get(sock.boneName)!;
      node.position.copy(targetWorld).sub(boneWorld);
      node.rotation.copy(euler);
      bone.add(node);
    } else {
      node.position.copy(targetWorld);
      node.rotation.copy(euler);
      rootGroup.add(node);
    }
    created.push(node);
  }
  return created;
}

/**
 * Generates Godot 4.8 import-suffix collider geometry (-col, -convcol, -colonly)
 * and optional -noimp guide geometry.
 */
export function attachGodotCollidersAndGuides(
  rootGroup: THREE.Group,
  assetNameSlug: string,
  bounds: THREE.Box3,
  godotOpts: GodotOptions
): { colliderMeshes: THREE.Mesh[]; guideMeshes: THREE.Mesh[] } {
  const colliderMeshes: THREE.Mesh[] = [];
  const guideMeshes: THREE.Mesh[] = [];

  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  bounds.getSize(size);
  bounds.getCenter(center);

  if (godotOpts.colliderMode !== 'none') {
    let colGeo: THREE.BufferGeometry;
    if (godotOpts.colliderMode === 'box') {
      colGeo = new THREE.BoxGeometry(
        Math.max(0.05, size.x),
        Math.max(0.05, size.y),
        Math.max(0.05, size.z)
      );
    } else if (godotOpts.colliderMode === 'convex') {
      // Tapered chamfered octagonal hull fitting tightly around the asset silhouette
      const r = Math.max(0.05, Math.max(size.x, size.z) * 0.48);
      colGeo = new THREE.CylinderGeometry(r * 0.85, r, Math.max(0.05, size.y), 8, 1);
    } else {
      // Trimesh approximation bounding prism
      colGeo = new THREE.BoxGeometry(
        Math.max(0.05, size.x),
        Math.max(0.05, size.y),
        Math.max(0.05, size.z),
        2,
        2,
        2
      );
    }
    colGeo.translate(center.x, center.y, center.z);
    ensureCleanGeometry(colGeo);

    const colMat = new THREE.MeshBasicMaterial({
      name: 'mat_godot_collider_helper',
      color: 0x22c55e,
      wireframe: true,
      transparent: true,
      opacity: 0.45,
      visible: false, // Hidden by default in viewport; toggled by Collider button
    });
    const colMesh = new THREE.Mesh(colGeo, colMat);
    colMesh.name = `${assetNameSlug}_collider${godotOpts.colliderSuffix}`;
    colMesh.userData.isGodotCollider = true;
    colMesh.userData.godotSuffix = godotOpts.colliderSuffix;
    rootGroup.add(colMesh);
    colliderMeshes.push(colMesh);
  }

  if (godotOpts.generateGuidesNoimp) {
    // Forward direction guide arrow (-noimp so Godot ignores it at import time)
    const guideGeo = new THREE.ConeGeometry(0.08, 0.35, 6);
    guideGeo.rotateX(-Math.PI / 2); // Points toward -Z
    guideGeo.translate(0, 0.1, bounds.min.z - 0.25);
    ensureCleanGeometry(guideGeo);
    const guideMat = new THREE.MeshBasicMaterial({
      name: 'mat_godot_noimp_guide',
      color: 0x38bdf8,
      wireframe: true,
      visible: false,
    });
    const guideMesh = new THREE.Mesh(guideGeo, guideMat);
    guideMesh.name = `${assetNameSlug}_forward_guide-noimp`;
    guideMesh.userData.isGodotGuide = true;
    rootGroup.add(guideMesh);
    guideMeshes.push(guideMesh);
  }

  return { colliderMeshes, guideMeshes };
}
