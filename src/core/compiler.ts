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
  const materials = buildMaterialLibrary(
    bp.palette,
    bp.primaryMaterialPattern,
    bp.textureResolution,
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

  // 5. Create Meshes or SkinnedMeshes bound to skeleton
  const usedMaterials = new Set<string>();
  const finalBounds = new THREE.Box3();
  let triangleCount = 0;
  let vertexCount = 0;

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
      const skinnedMesh = new THREE.SkinnedMesh(skinnedGeo, matBundle.material);
      skinnedMesh.name = part.name;
      skinnedMesh.castShadow = true;
      skinnedMesh.receiveShadow = true;
      skinnedMesh.bind(builtSkeleton.skeleton);
      rootGroup.add(skinnedMesh);
    } else {
      const mesh = new THREE.Mesh(part.geometry, matBundle.material);
      mesh.name = part.name;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      rootGroup.add(mesh);
    }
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
