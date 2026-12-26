import type { BuiltSkeleton } from '../rigging';

/**
 * Godot 4.x Standard Skeleton Naming & Hierarchy Profile (SkeletonProfileHumanoid compatible)
 *
 * Canonical Humanoid Hierarchy:
 *   Root
 *   └── Hips
 *       ├── Spine
 *       │   └── Chest
 *       │       ├── Neck
 *       │       │   └── Head
 *       │       │       └── Antenna_01 -> Antenna_02 (optional secondary spring)
 *       │       ├── Cape_01 -> Cape_02 -> Cape_03 (optional secondary spring)
 *       │       ├── LeftShoulder -> LeftUpperArm -> LeftLowerArm -> LeftHand
 *       │       └── RightShoulder -> RightUpperArm -> RightLowerArm -> RightHand
 *       ├── LeftUpperLeg -> LeftLowerLeg -> LeftFoot -> LeftToes
 *       └── RightUpperLeg -> RightLowerLeg -> RightFoot -> RightToes
 *
 * Canonical Quadruped Hierarchy:
 *   Root
 *   └── Hips
 *       ├── Spine
 *       │   └── Chest
 *       │       ├── Neck -> Head
 *       │       ├── LeftFrontUpperLeg -> LeftFrontLowerLeg -> LeftFrontFoot
 *       │       └── RightFrontUpperLeg -> RightFrontLowerLeg -> RightFrontFoot
 *       ├── LeftRearUpperLeg -> LeftRearLowerLeg -> LeftRearFoot
 *       ├── RightRearUpperLeg -> RightRearLowerLeg -> RightRearFoot
 *       └── Tail_01 -> Tail_02 -> Tail_03 (secondary spring chain)
 */

export const GODOT_HUMANOID_BONES = {
  root: 'Root',
  hips: 'Hips',
  spine: 'Spine',
  chest: 'Chest',
  neck: 'Neck',
  head: 'Head',
  leftShoulder: 'LeftShoulder',
  leftUpperArm: 'LeftUpperArm',
  leftLowerArm: 'LeftLowerArm',
  leftHand: 'LeftHand',
  rightShoulder: 'RightShoulder',
  rightUpperArm: 'RightUpperArm',
  rightLowerArm: 'RightLowerArm',
  rightHand: 'RightHand',
  leftUpperLeg: 'LeftUpperLeg',
  leftLowerLeg: 'LeftLowerLeg',
  leftFoot: 'LeftFoot',
  leftToes: 'LeftToes',
  rightUpperLeg: 'RightUpperLeg',
  rightLowerLeg: 'RightLowerLeg',
  rightFoot: 'RightFoot',
  rightToes: 'RightToes',
} as const;

export const GODOT_QUADRUPED_BONES = {
  root: 'Root',
  hips: 'Hips',
  spine: 'Spine',
  chest: 'Chest',
  neck: 'Neck',
  head: 'Head',
  leftFrontUpperLeg: 'LeftFrontUpperLeg',
  leftFrontLowerLeg: 'LeftFrontLowerLeg',
  leftFrontFoot: 'LeftFrontFoot',
  rightFrontUpperLeg: 'RightFrontUpperLeg',
  rightFrontLowerLeg: 'RightFrontLowerLeg',
  rightFrontFoot: 'RightFrontFoot',
  leftRearUpperLeg: 'LeftRearUpperLeg',
  leftRearLowerLeg: 'LeftRearLowerLeg',
  leftRearFoot: 'LeftRearFoot',
  rightRearUpperLeg: 'RightRearUpperLeg',
  rightRearLowerLeg: 'RightRearLowerLeg',
  rightRearFoot: 'RightRearFoot',
} as const;

export const GODOT_SECONDARY_CHAINS = {
  tail: ['Tail_01', 'Tail_02', 'Tail_03'] as const,
  antenna: ['Antenna_01', 'Antenna_02'] as const,
  cape: ['Cape_01', 'Cape_02', 'Cape_03'] as const,
  canopy: ['Canopy_01'] as const,
} as const;

/**
 * Legacy snake_case aliases mapped to canonical Godot 4.x PascalCase bone names
 * so custom user Blueprints or legacy rigs still animate seamlessly.
 */
const LEGACY_BONE_ALIASES: Record<string, readonly string[]> = {
  Root: ['Root', 'root'],
  Hips: ['Hips', 'pelvis'],
  Spine: ['Spine', 'spine', 'spine_01'],
  Chest: ['Chest', 'chest'],
  Neck: ['Neck', 'neck'],
  Head: ['Head', 'head'],
  LeftShoulder: ['LeftShoulder', 'shoulder_l'],
  LeftUpperArm: ['LeftUpperArm', 'upper_arm_l'],
  LeftLowerArm: ['LeftLowerArm', 'forearm_l'],
  LeftHand: ['LeftHand', 'hand_l'],
  RightShoulder: ['RightShoulder', 'shoulder_r'],
  RightUpperArm: ['RightUpperArm', 'upper_arm_r'],
  RightLowerArm: ['RightLowerArm', 'forearm_r'],
  RightHand: ['RightHand', 'hand_r'],
  LeftUpperLeg: ['LeftUpperLeg', 'thigh_l'],
  LeftLowerLeg: ['LeftLowerLeg', 'shin_l'],
  LeftFoot: ['LeftFoot', 'foot_l'],
  LeftToes: ['LeftToes', 'toes_l'],
  RightUpperLeg: ['RightUpperLeg', 'thigh_r'],
  RightLowerLeg: ['RightLowerLeg', 'shin_r'],
  RightFoot: ['RightFoot', 'foot_r'],
  RightToes: ['RightToes', 'toes_r'],
  LeftFrontUpperLeg: ['LeftFrontUpperLeg', 'leg_fl_upper'],
  LeftFrontLowerLeg: ['LeftFrontLowerLeg', 'leg_fl_lower'],
  LeftFrontFoot: ['LeftFrontFoot', 'leg_fl_foot'],
  RightFrontUpperLeg: ['RightFrontUpperLeg', 'leg_fr_upper'],
  RightFrontLowerLeg: ['RightFrontLowerLeg', 'leg_fr_lower'],
  RightFrontFoot: ['RightFrontFoot', 'leg_fr_foot'],
  LeftRearUpperLeg: ['LeftRearUpperLeg', 'leg_bl_upper'],
  LeftRearLowerLeg: ['LeftRearLowerLeg', 'leg_bl_lower'],
  LeftRearFoot: ['LeftRearFoot', 'leg_bl_foot'],
  RightRearUpperLeg: ['RightRearUpperLeg', 'leg_br_upper'],
  RightRearLowerLeg: ['RightRearLowerLeg', 'leg_br_lower'],
  RightRearFoot: ['RightRearFoot', 'leg_br_foot'],
  Tail_01: ['Tail_01', 'tail_01'],
  Tail_02: ['Tail_02', 'tail_02'],
  Tail_03: ['Tail_03', 'tail_03'],
  Antenna_01: ['Antenna_01', 'antenna', 'antenna_01'],
  Antenna_02: ['Antenna_02', 'antenna_02'],
  Cape_01: ['Cape_01', 'cape_01'],
  Cape_02: ['Cape_02', 'cape_02'],
  Cape_03: ['Cape_03', 'cape_03'],
  Trunk_01: ['Trunk_01', 'trunk_01'],
  Canopy_01: ['Canopy_01', 'canopy_01'],
};

/** Resolves a canonical Godot bone name against the built skeleton (supporting legacy aliases). */
export function resolveBoneName(
  boneMap: Map<string, { name: string }>,
  canonicalName: string
): string | null {
  if (boneMap.has(canonicalName)) return canonicalName;
  const aliases = LEGACY_BONE_ALIASES[canonicalName];
  if (aliases) {
    for (const candidate of aliases) {
      if (boneMap.has(candidate)) return candidate;
    }
  }
  return null;
}

export interface SkeletonHierarchyAudit {
  valid: boolean;
  isGodotHumanoidStandard: boolean;
  hasCleanSpineChain: boolean;
  hasSymmetricLimbs: boolean;
  rootBoneName: string;
  issues: string[];
}

/**
 * Validates that a BuiltSkeleton adheres to Godot 4.x Skeleton3D conventions:
 * - Single root named "Root" anchored at ground origin (0, 0, 0)
 * - Clean parent chain Root -> Hips -> Spine -> Chest -> Neck -> Head (for character rigs)
 * - Symmetric Left* / Right* chains with matching depths and mirrored X rest positions
 * - Zero duplicate bone names
 */
export function validateGodotSkeletonHierarchy(built: BuiltSkeleton): SkeletonHierarchyAudit {
  const issues: string[] = [];
  const seen = new Set<string>();

  for (const bone of built.bones) {
    if (seen.has(bone.name)) {
      issues.push(`Nome osso duplicato nello scheletro: "${bone.name}".`);
    }
    seen.add(bone.name);
  }

  const rootName = built.rootBone.name;
  const rootPos = built.worldPositions.get(rootName);
  if (rootName !== 'Root' && rootName !== 'root') {
    issues.push(`L'osso radice dovrebbe chiamarsi "Root" (trovato "${rootName}").`);
  }
  if (rootPos && rootPos.length() > 0.02) {
    issues.push(`L'osso radice "${rootName}" non è ancorato all'origine (0, 0, 0).`);
  }

  // Check canonical spine chain Root -> Hips -> Spine -> Chest -> Neck -> Head
  const spineChain = ['Root', 'Hips', 'Spine', 'Chest', 'Neck', 'Head'] as const;
  let hasCleanSpineChain = false;
  if (built.boneMap.has('Hips') && built.boneMap.has('Head')) {
    let chainOk = true;
    for (let i = 1; i < spineChain.length; i++) {
      const child = built.boneMap.get(spineChain[i]);
      const parent = built.boneMap.get(spineChain[i - 1]);
      if (!child || !parent || child.parent !== parent) {
        chainOk = false;
        break;
      }
    }
    hasCleanSpineChain = chainOk;
    if (!chainOk && built.boneMap.has('Spine')) {
      issues.push('La catena spinale non rispetta l\'ordine standard Godot Root -> Hips -> Spine -> Chest -> Neck -> Head.');
    }
  }

  // Check Left* / Right* symmetry
  let hasSymmetricLimbs = true;
  let leftCount = 0;
  for (const bone of built.bones) {
    if (bone.name.startsWith('Left')) {
      leftCount++;
      const rightName = `Right${bone.name.slice(4)}`;
      const rightBone = built.boneMap.get(rightName);
      if (!rightBone) {
        hasSymmetricLimbs = false;
        issues.push(`Osso simmetrico mancante: "${rightName}" per "${bone.name}".`);
        continue;
      }
      const lp = built.worldPositions.get(bone.name);
      const rp = built.worldPositions.get(rightName);
      if (lp && rp) {
        if (Math.abs(lp.x + rp.x) > 0.025 || Math.abs(lp.y - rp.y) > 0.025 || Math.abs(lp.z - rp.z) > 0.025) {
          hasSymmetricLimbs = false;
          issues.push(`Posizione rest non simmetrica tra "${bone.name}" e "${rightName}".`);
        }
      }
    }
  }

  const requiredHumanoid = [
    'Root',
    'Hips',
    'Spine',
    'Chest',
    'Neck',
    'Head',
    'LeftUpperArm',
    'LeftLowerArm',
    'LeftHand',
    'RightUpperArm',
    'RightLowerArm',
    'RightHand',
    'LeftUpperLeg',
    'LeftLowerLeg',
    'LeftFoot',
    'RightUpperLeg',
    'RightLowerLeg',
    'RightFoot',
  ];
  const isGodotHumanoidStandard =
    hasCleanSpineChain &&
    hasSymmetricLimbs &&
    requiredHumanoid.every((n) => built.boneMap.has(n));

  return {
    valid: issues.length === 0,
    isGodotHumanoidStandard,
    hasCleanSpineChain,
    hasSymmetricLimbs: leftCount > 0 ? hasSymmetricLimbs : true,
    rootBoneName: rootName,
    issues,
  };
}
