import * as THREE from 'three';
import { synthesizeAnimationClip } from './animation';
import { buildArchetypeGeometry } from './archetypes';
import { type AssetBlueprint, BlueprintSchema } from './blueprint';
import { auditAssetForGodot, type AssetMetrics, type GodotAuditReport } from './godotValidator';
import { buildMaterialLibrary, type GeneratedMaterialBundle } from './materials';
import { SeededRandom } from './prng';
import {
  applySkinWeights,
  attachGodotCollidersAndGuides,
  attachGodotSockets,
  buildSkeletonFromDefs,
  type BuiltSkeleton,
} from './rigging';

/**
 * Main Deterministic Procedural Asset Compiler
 * Transforms an AssetBlueprint JSON + numeric seed into a complete Godot 4.8-ready Three.js scene graph:
 *  - Bottom-center origin (minY === 0, centerX === 0, centerZ === 0)
 *  - Calibrated metric scale (targetHeightMeters)
 *  - Procedural PBR DataTextures & MeshStandardMaterials
 *  - Optional Skeleton3D + Rigid/Smooth SkinnedMeshes
 *  - Godot Sockets (Node3D) & Import-Suffix Colliders (-col/-convcol/-colonly) & Guides (-noimp)
 *  - Procedural AnimationClips (snake_case, normalized quaternions, seamless loops)
 *  - Full AssetMetrics & GodotAuditReport
 */

export interface CompiledAsset {
  blueprint: AssetBlueprint;
  rootGroup: THREE.Group;
  builtSkeleton: BuiltSkeleton | null;
  materials: Map<string, GeneratedMaterialBundle>;
  animations: THREE.AnimationClip[];
  socketNodes: THREE.Object3D[];
  colliderMeshes: THREE.Mesh[];
  guideMeshes: THREE.Mesh[];
  metrics: AssetMetrics;
  godotAudit: GodotAuditReport;
  dispose: () => void;
}

export function compileBlueprint(rawBlueprint: AssetBlueprint): CompiledAsset {
  const bp = BlueprintSchema.parse(rawBlueprint);
  const rng = new SeededRandom(bp.seed);

  const assetSlug = bp.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '') || 'slagforge_asset';

  // 1. Build procedural geometry parts, bone definitions, and socket positions
  const built = buildArchetypeGeometry(bp, rng);

  // 2. Compute raw bounds across all parts to enforce Godot 4.8 scale (targetHeightMeters) & origin (minY = 0, centered XZ)
  const rawBounds = new THREE.Box3();
  for (const part of built.parts) {
    part.geometry.computeBoundingBox();
    if (part.geometry.boundingBox) {
      rawBounds.union(part.geometry.boundingBox);
    }
  }

  const rawSize = new THREE.Vector3();
  const rawCenter = new THREE.Vector3();
  if (!rawBounds.isEmpty()) {
    rawBounds.getSize(rawSize);
    rawBounds.getCenter(rawCenter);
  } else {
    rawSize.set(1, 1, 1);
    rawCenter.set(0, 0.5, 0);
  }

  const rawHeight = Math.max(0.05, rawSize.y);
  const scaleFactor = bp.targetHeightMeters / rawHeight;
  const offsetX = -rawCenter.x;
  const offsetY = -rawBounds.min.y;
  const offsetZ = -rawCenter.z;

  const transformPoint = (pt: [number, number, number]): [number, number, number] => [
    (pt[0] + offsetX) * scaleFactor,
    (pt[1] + offsetY) * scaleFactor,
    (pt[2] + offsetZ) * scaleFactor,
  ];

  // Normalize all part geometries directly in vertex space so scale is strictly (1,1,1) in Godot!
  for (const part of built.parts) {
    part.geometry.translate(offsetX, offsetY, offsetZ);
    part.geometry.scale(scaleFactor, scaleFactor, scaleFactor);
    part.geometry.computeBoundingBox();
    part.geometry.computeBoundingSphere();
  }

  const scaledBones = built.bones.map((b) => ({
    ...b,
    worldPosition:
      b.name === 'Root' || b.name === 'root'
        ? ([0, 0, 0] as [number, number, number])
        : transformPoint(b.worldPosition),
  }));

  const scaledSockets = built.sockets.map((s) => ({
    ...s,
    position: transformPoint(s.position),
  }));

  // 3. Build procedural PBR material library only for referenced material slots
  const neededMaterialKeys = new Set<string>(built.parts.map((part) => part.materialKey));
  const resolvedTexSize = bp.textureSize ?? bp.textureResolution;
  const materials = buildMaterialLibrary(
    bp.palette,
    bp.primaryMaterialPattern,
    resolvedTexSize,
    bp.materials,
    bp.seed,
    neededMaterialKeys
  );

  // 4. Assemble root group + optional Skeleton3D
  const rootGroup = new THREE.Group();
  rootGroup.name = assetSlug;

  let builtSkeleton: BuiltSkeleton | null = null;
  if (bp.rig.enabled && scaledBones.length > 0) {
    builtSkeleton = buildSkeletonFromDefs(scaledBones);
    rootGroup.add(builtSkeleton.rootBone);
  }

  // Helper to merge multiple BufferGeometries into a single multi-group BufferGeometry
  const mergeGeometriesWithGroups = (
    items: Array<{ geo: THREE.BufferGeometry; matIndex: number }>,
    includeSkinning: boolean
  ): THREE.BufferGeometry => {
    let totalVerts = 0;
    let totalIndices = 0;
    for (const item of items) {
      const p = item.geo.getAttribute('position');
      totalVerts += p.count;
      totalIndices += item.geo.index ? item.geo.index.count : p.count;
    }

    const posArr = new Float32Array(totalVerts * 3);
    const normArr = new Float32Array(totalVerts * 3);
    const uvArr = new Float32Array(totalVerts * 2);
    const skinIdxArr = includeSkinning ? new Uint16Array(totalVerts * 4) : null;
    const skinWgtArr = includeSkinning ? new Float32Array(totalVerts * 4) : null;
    const idxArr = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);

    const merged = new THREE.BufferGeometry();
    let vOff = 0;
    let iOff = 0;

    // Group sequentially by material index for cleaner draw-call groups
    const sorted = [...items].sort((a, b) => a.matIndex - b.matIndex);
    let curMat = -1;
    let curStart = 0;
    let curCount = 0;

    for (const item of sorted) {
      const g = item.geo;
      const p = g.getAttribute('position');
      const n = g.getAttribute('normal');
      const u = g.getAttribute('uv');
      const si = includeSkinning ? g.getAttribute('skinIndex') : null;
      const sw = includeSkinning ? g.getAttribute('skinWeight') : null;
      const vCount = p.count;

      for (let i = 0; i < vCount; i++) {
        const dst3 = (vOff + i) * 3;
        const dst2 = (vOff + i) * 2;
        posArr[dst3] = p.getX(i);
        posArr[dst3 + 1] = p.getY(i);
        posArr[dst3 + 2] = p.getZ(i);
        if (n) {
          normArr[dst3] = n.getX(i);
          normArr[dst3 + 1] = n.getY(i);
          normArr[dst3 + 2] = n.getZ(i);
        } else {
          normArr[dst3 + 1] = 1;
        }
        if (u) {
          uvArr[dst2] = u.getX(i);
          uvArr[dst2 + 1] = u.getY(i);
        }
        if (skinIdxArr && skinWgtArr && si && sw) {
          const dst4 = (vOff + i) * 4;
          skinIdxArr[dst4] = si.getX(i);
          skinIdxArr[dst4 + 1] = si.getY(i);
          skinIdxArr[dst4 + 2] = si.getZ(i);
          skinIdxArr[dst4 + 3] = si.getW(i);
          skinWgtArr[dst4] = sw.getX(i);
          skinWgtArr[dst4 + 1] = sw.getY(i);
          skinWgtArr[dst4 + 2] = sw.getZ(i);
          skinWgtArr[dst4 + 3] = sw.getW(i);
        }
      }

      const gi = g.index;
      const gIdxCount = gi ? gi.count : vCount;
      if (item.matIndex !== curMat) {
        if (curMat >= 0 && curCount > 0) {
          merged.addGroup(curStart, curCount, curMat);
        }
        curMat = item.matIndex;
        curStart = iOff;
        curCount = 0;
      }

      if (gi) {
        for (let k = 0; k < gi.count; k++) {
          idxArr[iOff + k] = gi.getX(k) + vOff;
        }
      } else {
        for (let k = 0; k < vCount; k++) {
          idxArr[iOff + k] = k + vOff;
        }
      }
      curCount += gIdxCount;
      vOff += vCount;
      iOff += gIdxCount;
      g.dispose();
    }
    if (curMat >= 0 && curCount > 0) {
      merged.addGroup(curStart, curCount, curMat);
    }

    merged.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
    merged.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
    merged.setAttribute('uv2', new THREE.BufferAttribute(uvArr.slice(), 2));
    if (skinIdxArr && skinWgtArr) {
      merged.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIdxArr, 4));
      merged.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWgtArr, 4));
    }
    merged.setIndex(new THREE.BufferAttribute(idxArr, 1));
    merged.computeBoundingBox();
    merged.computeBoundingSphere();
    return merged;
  };

  // 5. Create Single-Skin multi-group SkinnedMesh (characters/creatures) or merged-by-material Meshes (props/env)
  const usedMaterials = new Set<string>();
  const finalBounds = new THREE.Box3();
  let triangleCount = 0;
  let vertexCount = 0;

  const riggedItems: Array<{ geo: THREE.BufferGeometry; matIndex: number }> = [];
  const riggedMatList: THREE.MeshStandardMaterial[] = [];
  const riggedMatMap = new Map<string, number>();

  const staticByMat = new Map<string, { matBundle: GeneratedMaterialBundle; geos: THREE.BufferGeometry[] }>();

  for (const part of built.parts) {
    const matBundle = materials.get(part.materialKey) ?? materials.get('primary')!;
    usedMaterials.add(matBundle.name);

    const posAttr = part.geometry.getAttribute('position');
    vertexCount += posAttr.count;
    triangleCount += part.geometry.index ? part.geometry.index.count / 3 : posAttr.count / 3;

    if (part.geometry.boundingBox) {
      finalBounds.union(part.geometry.boundingBox);
    }

    if (builtSkeleton && !part.godotSuffix) {
      const skinnedGeo = applySkinWeights(
        part.geometry,
        builtSkeleton,
        bp.rig.skinningMode,
        part.boneName
      );
      if (!riggedMatMap.has(matBundle.name)) {
        riggedMatMap.set(matBundle.name, riggedMatList.length);
        riggedMatList.push(matBundle.material);
      }
      riggedItems.push({ geo: skinnedGeo, matIndex: riggedMatMap.get(matBundle.name)! });
    } else if (part.godotSuffix) {
      const mesh = new THREE.Mesh(part.geometry, matBundle.material);
      mesh.name = part.name;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      rootGroup.add(mesh);
    } else {
      let bucket = staticByMat.get(matBundle.name);
      if (!bucket) {
        bucket = { matBundle, geos: [] };
        staticByMat.set(matBundle.name, bucket);
      }
      bucket.geos.push(part.geometry);
    }
  }

  if (riggedItems.length > 0 && builtSkeleton) {
    const mergedSkinnedGeo = mergeGeometriesWithGroups(riggedItems, true);
    const matOrArray: THREE.Material | THREE.Material[] =
      riggedMatList.length === 1 ? riggedMatList[0] : riggedMatList;
    const skinnedMesh = new THREE.SkinnedMesh(mergedSkinnedGeo, matOrArray);
    skinnedMesh.name = `${assetSlug}_mesh`;
    skinnedMesh.castShadow = true;
    skinnedMesh.receiveShadow = true;
    skinnedMesh.bind(builtSkeleton.skeleton);
    rootGroup.add(skinnedMesh);
  }

  for (const [matName, bucket] of staticByMat.entries()) {
    const mergedStaticGeo = mergeGeometriesWithGroups(
      bucket.geos.map((g) => ({ geo: g, matIndex: 0 })),
      false
    );
    const mesh = new THREE.Mesh(mergedStaticGeo, bucket.matBundle.material);
    mesh.name = `${assetSlug}_${matName}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    rootGroup.add(mesh);
  }

  // 6. Attach Godot Sockets & Import-Suffix Colliders / Guides
  const socketNodes = attachGodotSockets(rootGroup, scaledSockets, builtSkeleton);
  const { colliderMeshes, guideMeshes } = attachGodotCollidersAndGuides(
    rootGroup,
    assetSlug,
    finalBounds.isEmpty() ? new THREE.Box3(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5)) : finalBounds,
    bp.godot
  );

  // 7. Synthesize Procedural AnimationClips
  const animations = bp.animations.map((animSpec) =>
    synthesizeAnimationClip(animSpec, builtSkeleton, rootGroup.name)
  );

  // 8. Compute Metrics & Run Strict Godot 4.8 Health Audit
  const finalSize = new THREE.Vector3();
  finalBounds.getSize(finalSize);
  const round3 = (v: number) => Math.round(v * 1000) / 1000;

  const metrics: AssetMetrics = {
    triangleCount: Math.round(triangleCount),
    vertexCount,
    boundingBoxMeters: {
      min: [round3(finalBounds.min.x), round3(finalBounds.min.y), round3(finalBounds.min.z)],
      max: [round3(finalBounds.max.x), round3(finalBounds.max.y), round3(finalBounds.max.z)],
      size: [round3(finalSize.x), round3(finalSize.y), round3(finalSize.z)],
    },
    boneCount: builtSkeleton ? builtSkeleton.bones.length : 0,
    boneNames: builtSkeleton ? builtSkeleton.bones.map((b) => b.name) : [],
    animations: animations.map((clip, i) => ({
      name: clip.name,
      duration: clip.duration,
      trackCount: clip.tracks.length,
      loop: bp.animations[i]?.loop ?? true,
    })),
    sockets: socketNodes.map((s) => s.name),
    colliders: colliderMeshes.map((c) => c.name),
    materialCount: usedMaterials.size,
  };

  const godotAudit = auditAssetForGodot(rootGroup, animations, bp, metrics, builtSkeleton);

  const dispose = () => {
    rootGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (obj.userData.isGodotCollider || obj.userData.isGodotGuide) {
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      }
    });
    for (const bundle of materials.values()) {
      bundle.textures.albedo.dispose();
      bundle.textures.roughness.dispose();
      bundle.textures.metalness.dispose();
      bundle.textures.normal.dispose();
      bundle.textures.occlusion.dispose();
      bundle.textures.emissive?.dispose();
      bundle.material.dispose();
    }
  };

  return {
    blueprint: bp,
    rootGroup,
    builtSkeleton,
    materials,
    animations,
    socketNodes,
    colliderMeshes,
    guideMeshes,
    metrics,
    godotAudit,
    dispose,
  };
}
