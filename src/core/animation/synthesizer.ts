import * as THREE from 'three';
import type { AnimationSpec } from '../blueprint';
import type { BuiltSkeleton } from '../rigging';
import {
  applyEasing,
  evaluateActionCurve,
  type ActionKeyframe,
} from './easing';
import {
  computeWorldAlignedLocalQuat,
  evaluateFootGaitTarget,
  solveAnalyticalTwoBoneIK3D,
} from './ikSolver';
import { resolveBoneName } from './skeletonProfile';
import {
  simulateSpringChain,
  type SpringChainSegmentConfig,
} from './springDamper';

/**
 * Procedural Skeletal & Node Animation Synthesizer for Godot 4.8
 * - Full 3D Analytical 2-Bone IK for both legs (humanoid & quadruped) and arms
 * - Floor-clamped (Y = 0), constant-velocity stance phase in walk & run (zero skating / floor penetration)
 * - Multi-phase easing curves (anticipation, explosive strike/launch, follow-through, settle)
 *   for attack_melee, jump, and hit_react
 * - Coupled multi-segment Spring-Damper secondary physics for Tail, Antenna, Cape, and Canopy chains
 * - Strictly normalized, hemisphere-continuous quaternions with exact loop closure
 */

function makeQuat(rx: number, ry: number, rz: number): THREE.Quaternion {
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ')).normalize();
}

/** Pushes a unit quaternion with hemisphere continuity relative to the previous keyframe. */
function pushQuatContinuous(arr: number[], q: THREE.Quaternion): void {
  const n = q.clone().normalize();
  if (arr.length >= 4) {
    const px = arr[arr.length - 4];
    const py = arr[arr.length - 3];
    const pz = arr[arr.length - 2];
    const pw = arr[arr.length - 1];
    if (px * n.x + py * n.y + pz * n.z + pw * n.w < 0) {
      n.set(-n.x, -n.y, -n.z, -n.w);
    }
  }
  arr.push(n.x, n.y, n.z, n.w);
}

/** Guarantees exact loop closure on the final quaternion keyframe (q_last === ±q_first with continuity). */
function closeLoopQuatBuffer(arr: number[]): void {
  if (arr.length < 8) return;
  const last = arr.length - 4;
  const prev = last - 4;
  let qx = arr[0];
  let qy = arr[1];
  let qz = arr[2];
  let qw = arr[3];
  if (arr[prev] * qx + arr[prev + 1] * qy + arr[prev + 2] * qz + arr[prev + 3] * qw < 0) {
    qx = -qx;
    qy = -qy;
    qz = -qz;
    qw = -qw;
  }
  arr[last] = qx;
  arr[last + 1] = qy;
  arr[last + 2] = qz;
  arr[last + 3] = qw;
}

/** Guarantees exact loop closure on a position buffer. */
function closeLoopPosBuffer(arr: number[]): void {
  if (arr.length < 6) return;
  const last = arr.length - 3;
  arr[last] = arr[0];
  arr[last + 1] = arr[1];
  arr[last + 2] = arr[2];
}

// ============================================================================
// Multi-Phase Eased Action Curves (Anticipation -> Action -> Follow-Through -> Settle)
// ============================================================================

const ATTACK_MELEE_TORSO_YAW: readonly ActionKeyframe[] = [
  { t: 0.0, value: 0.0 },
  { t: 0.28, value: -0.62, easing: 'easeInOutBack' }, // Anticipation coil right (+X back)
  { t: 0.46, value: 0.78, easing: 'easeInExpo' }, // Explosive torso whip across
  { t: 0.64, value: 0.92, easing: 'easeOutBack' }, // Follow-through overshoot
  { t: 1.0, value: 0.0, easing: 'easeInOutCubic' }, // Recovery settle
];

const ATTACK_MELEE_LUNGE: readonly ActionKeyframe[] = [
  { t: 0.0, value: 0.0 },
  { t: 0.26, value: -0.25, easing: 'easeInOutQuad' }, // Pull weight back
  { t: 0.46, value: 1.0, easing: 'easeOutQuint' }, // Forward strike lunge
  { t: 0.66, value: 0.85, easing: 'easeOutQuad' }, // Follow-through hold
  { t: 1.0, value: 0.0, easing: 'easeInOutCubic' },
];

const ATTACK_MELEE_ARM_HEIGHT: readonly ActionKeyframe[] = [
  { t: 0.0, value: 0.0 },
  { t: 0.28, value: 1.0, easing: 'easeOutBack' }, // High overhead wind-up
  { t: 0.47, value: -0.65, easing: 'easeInExpo' }, // Fast downward diagonal cleave
  { t: 0.65, value: -0.78, easing: 'easeOutBack' }, // Follow-through dip
  { t: 1.0, value: 0.0, easing: 'easeInOutCubic' },
];

const ATTACK_MELEE_ARM_SWEEP: readonly ActionKeyframe[] = [
  { t: 0.0, value: 0.0 },
  { t: 0.28, value: 0.65, easing: 'easeInOutCubic' }, // Pull right/back
  { t: 0.48, value: -1.0, easing: 'easeOutQuint' }, // Sweep across front toward left
  { t: 0.66, value: -1.12, easing: 'easeOutBack' }, // Follow-through carry
  { t: 1.0, value: 0.0, easing: 'easeInOutCubic' },
];

const JUMP_HIP_HEIGHT: readonly ActionKeyframe[] = [
  { t: 0.0, value: 0.0 },
  { t: 0.2, value: -0.34, easing: 'easeInOutCubic' }, // Deep anticipation crouch (feet locked Y=0)
  { t: 0.3, value: 0.05, easing: 'easeInQuad' }, // Explosive push-off extension
  { t: 0.52, value: 1.0, easing: 'easeOutQuad' }, // Ballistic gravity apex
  { t: 0.72, value: 0.02, easing: 'easeInQuad' }, // Touchdown contact
  { t: 0.84, value: -0.26, easing: 'easeOutCubic' }, // Damped landing absorption
  { t: 1.0, value: 0.0, easing: 'easeOutBack' }, // Follow-through rise to neutral
];

const JUMP_FOOT_LIFT: readonly ActionKeyframe[] = [
  { t: 0.0, value: 0.0 },
  { t: 0.28, value: 0.0, easing: 'linear' }, // Strictly planted during crouch & push-off
  { t: 0.52, value: 1.0, easing: 'easeOutQuad' }, // Airborne knee tuck at apex
  { t: 0.72, value: 0.0, easing: 'easeInQuad' }, // Touchdown at Y = 0
  { t: 1.0, value: 0.0, easing: 'linear' }, // Strictly planted during landing & recovery
];

const JUMP_TORSO_PITCH: readonly ActionKeyframe[] = [
  { t: 0.0, value: 0.0 },
  { t: 0.2, value: 0.34, easing: 'easeInOutCubic' }, // Forward lean during crouch anticipation
  { t: 0.34, value: -0.14, easing: 'easeOutQuad' }, // Arch upward at launch
  { t: 0.54, value: 0.1, easing: 'easeInOutSine' }, // Tuck slightly at apex
  { t: 0.84, value: 0.28, easing: 'easeOutCubic' }, // Absorb impact forward
  { t: 1.0, value: 0.0, easing: 'easeOutBack' },
];

const HIT_REACT_RECOIL: readonly ActionKeyframe[] = [
  { t: 0.0, value: 0.0 },
  { t: 0.14, value: 1.0, easing: 'easeOutExpo' }, // Instant violent impact whip
  { t: 0.36, value: 0.86, easing: 'easeInOutSine' }, // Stagger hang
  { t: 0.64, value: -0.18, easing: 'easeInOutBack' }, // Follow-through forward rebound
  { t: 0.84, value: 0.05, easing: 'easeOutQuad' }, // Micro-settle oscillation
  { t: 1.0, value: 0.0, easing: 'easeInOutCubic' },
];

const HIT_REACT_HEAD_WHIP: readonly ActionKeyframe[] = [
  { t: 0.0, value: 0.0 },
  { t: 0.18, value: 1.0, easing: 'easeOutExpo' }, // Slightly delayed whiplash behind chest
  { t: 0.44, value: 0.72, easing: 'easeInOutQuad' },
  { t: 0.7, value: -0.24, easing: 'easeInOutBack' }, // Forward chin nod follow-through
  { t: 1.0, value: 0.0, easing: 'easeInOutCubic' },
];

interface LegChainMeta {
  side: 'left' | 'right';
  isRear?: boolean;
  upperName: string;
  lowerName: string;
  footName: string | null;
  parentName: string;
  upperLocalOffsetFromParent: THREE.Vector3;
  upperRestVec: THREE.Vector3;
  lowerRestVec: THREE.Vector3;
  footRestWorld: THREE.Vector3;
  poleWorldDir: THREE.Vector3;
  phaseOffset: number;
}

interface ArmChainMeta {
  side: 'left' | 'right';
  shoulderName: string | null;
  upperName: string;
  lowerName: string;
  handName: string | null;
  shoulderLocalOffsetFromChest: THREE.Vector3;
  upperLocalOffsetFromParent: THREE.Vector3;
  upperRestVec: THREE.Vector3;
  lowerRestVec: THREE.Vector3;
  handRestWorld: THREE.Vector3;
}

/**
 * Synthesizes a Godot 4.8-ready THREE.AnimationClip for either a Skeletal rig or a rigid root node.
 */
export function synthesizeAnimationClip(
  spec: AnimationSpec,
  builtSkeleton: BuiltSkeleton | null,
  rootNodeName: string
): THREE.AnimationClip {
  const fps = 30;
  const steps = Math.max(12, Math.round(spec.duration * fps));
  const dt = spec.duration / steps;
  const times: number[] = [];
  for (let i = 0; i <= steps; i++) {
    times.push(Number((i * dt).toFixed(4)));
  }

  const tracks: THREE.KeyframeTrack[] = [];
  const amp = spec.amplitude;
  const freq = spec.frequency;
  const wt = spec.weight;
  const sec = spec.secondaryIntensity;
  const isLoop = spec.loop;

  const cycles = isLoop ? Math.max(1, Math.round(freq)) : freq;
  const phaseAngle = (i: number): number => (i / steps) * Math.PI * 2 * cycles;

  // --------------------------------------------------------------------------
  // Non-skeletal rigid prop / environment animation
  // --------------------------------------------------------------------------
  if (!builtSkeleton || builtSkeleton.bones.length === 0) {
    const posVals: number[] = [];
    const quatVals: number[] = [];
    for (let i = 0; i <= steps; i++) {
      const idx = isLoop && i === steps ? 0 : i;
      const u = idx / steps;
      const theta = phaseAngle(idx);
      let px = 0;
      let py = 0;
      let pz = 0;
      let rx = 0;
      let ry = 0;
      let rz = 0;

      if (spec.preset === 'rotate_loop') {
        ry = isLoop && i === steps ? Math.PI * 2 : u * Math.PI * 2;
        py = Math.sin(theta) * 0.04 * amp;
      } else if (spec.preset === 'hover') {
        py = (Math.sin(theta) * 0.5 + 0.5) * 0.14 * amp;
        rx = Math.sin(theta) * 0.06 * amp;
        rz = Math.cos(theta) * 0.05 * amp;
      } else if (spec.preset === 'attack_melee') {
        const swing = evaluateActionCurve(u, ATTACK_MELEE_ARM_HEIGHT);
        const lunge = evaluateActionCurve(u, ATTACK_MELEE_LUNGE);
        rx = -swing * 0.95 * amp;
        pz = -lunge * 0.28 * amp;
      } else if (spec.preset === 'jump') {
        const jumpH = evaluateActionCurve(u, JUMP_HIP_HEIGHT);
        py = Math.max(0, jumpH) * 0.42 * amp;
        rx = evaluateActionCurve(u, JUMP_TORSO_PITCH) * 0.45 * amp;
      } else if (spec.preset === 'hit_react') {
        const rec = evaluateActionCurve(u, HIT_REACT_RECOIL);
        rx = -rec * 0.4 * amp;
        pz = rec * 0.18 * amp;
      } else {
        rz = Math.sin(theta) * 0.035 * amp;
        rx = Math.cos(theta) * 0.022 * amp;
      }

      posVals.push(px, py, pz);
      if (spec.preset === 'rotate_loop' && isLoop && i === steps) {
        pushQuatContinuous(quatVals, new THREE.Quaternion(0, 0, 0, 1));
      } else {
        pushQuatContinuous(quatVals, makeQuat(rx, ry, rz));
      }
    }
    if (isLoop) {
      closeLoopPosBuffer(posVals);
      if (spec.preset !== 'rotate_loop') closeLoopQuatBuffer(quatVals);
    }
    tracks.push(new THREE.VectorKeyframeTrack(`${rootNodeName}.position`, times, posVals));
    tracks.push(new THREE.QuaternionKeyframeTrack(`${rootNodeName}.quaternion`, times, quatVals));
    return new THREE.AnimationClip(spec.name, spec.duration, tracks);
  }

  // --------------------------------------------------------------------------
  // Skeletal Animation Synthesis (Godot 4.x Standard Skeleton + Legacy Aliases)
  // --------------------------------------------------------------------------
  const boneMap = builtSkeleton.boneMap;
  const worldPosMap = builtSkeleton.worldPositions;

  const quatBuffers = new Map<string, number[]>();
  const posBuffers = new Map<string, number[]>();

  const ensureQuatBuf = (name: string): number[] => {
    let buf = quatBuffers.get(name);
    if (!buf) {
      buf = [];
      quatBuffers.set(name, buf);
    }
    return buf;
  };
  const ensurePosBuf = (name: string): number[] => {
    let buf = posBuffers.get(name);
    if (!buf) {
      buf = [];
      posBuffers.set(name, buf);
    }
    return buf;
  };

  // Resolve canonical Godot 4.x bone names
  const rootName = resolveBoneName(boneMap, 'Root');
  const hipsName = resolveBoneName(boneMap, 'Hips') ?? resolveBoneName(boneMap, 'Trunk_01');
  const spineName = resolveBoneName(boneMap, 'Spine');
  const chestName = resolveBoneName(boneMap, 'Chest');
  const neckName = resolveBoneName(boneMap, 'Neck');
  const headName = resolveBoneName(boneMap, 'Head');

  const getRestWorld = (name: string): THREE.Vector3 =>
    (worldPosMap.get(name) ?? new THREE.Vector3()).clone();

  // Discover humanoid leg chains (2-Bone IK)
  const humanoidLegs: LegChainMeta[] = [];
  for (const side of ['left', 'right'] as const) {
    const cap = side === 'left' ? 'Left' : 'Right';
    const upperName = resolveBoneName(boneMap, `${cap}UpperLeg`);
    const lowerName = resolveBoneName(boneMap, `${cap}LowerLeg`);
    const footName = resolveBoneName(boneMap, `${cap}Foot`);
    if (upperName && lowerName && hipsName) {
      const upperRest = getRestWorld(upperName);
      const lowerRest = getRestWorld(lowerName);
      const hipsRest = getRestWorld(hipsName);
      const upperRestVec = lowerRest.clone().sub(upperRest);
      let footRestWorld: THREE.Vector3;
      let lowerRestVec: THREE.Vector3;
      if (footName) {
        footRestWorld = getRestWorld(footName);
        lowerRestVec = footRestWorld.clone().sub(lowerRest);
      } else {
        const estLen = Math.max(0.15, upperRestVec.length() * 0.95);
        lowerRestVec = new THREE.Vector3(0, -estLen, 0);
        footRestWorld = lowerRest.clone().add(lowerRestVec);
      }

      humanoidLegs.push({
        side,
        upperName,
        lowerName,
        footName,
        parentName: hipsName,
        upperLocalOffsetFromParent: upperRest.clone().sub(hipsRest),
        upperRestVec,
        lowerRestVec,
        footRestWorld,
        poleWorldDir: new THREE.Vector3(0, 0, -1), // Humanoid knees bend forward (-Z)
        phaseOffset: side === 'left' ? 0 : 0.5,
      });
    }
  }

  // Discover humanoid arm chains (2-Bone IK)
  const humanoidArms: ArmChainMeta[] = [];
  for (const side of ['left', 'right'] as const) {
    const cap = side === 'left' ? 'Left' : 'Right';
    const shoulderName = resolveBoneName(boneMap, `${cap}Shoulder`);
    const upperName = resolveBoneName(boneMap, `${cap}UpperArm`);
    const lowerName = resolveBoneName(boneMap, `${cap}LowerArm`);
    const handName = resolveBoneName(boneMap, `${cap}Hand`);
    const chestOrHips = chestName ?? hipsName;
    if (upperName && chestOrHips) {
      const chestRest = getRestWorld(chestOrHips);
      const shoulderRest = shoulderName ? getRestWorld(shoulderName) : chestRest.clone();
      const upperRest = getRestWorld(upperName);
      const lowerRest = lowerName
        ? getRestWorld(lowerName)
        : upperRest.clone().add(new THREE.Vector3(0, -0.28, 0));
      const upperRestVec = lowerRest.clone().sub(upperRest);
      const handRestWorld = handName
        ? getRestWorld(handName)
        : lowerRest.clone().add(new THREE.Vector3(0, -Math.max(0.18, upperRestVec.length() * 0.95), 0));
      const lowerRestVec = handRestWorld.clone().sub(lowerRest);

      humanoidArms.push({
        side,
        shoulderName,
        upperName,
        lowerName: lowerName ?? '',
        handName,
        shoulderLocalOffsetFromChest: shoulderRest.clone().sub(chestRest),
        upperLocalOffsetFromParent: upperRest.clone().sub(shoulderName ? shoulderRest : chestRest),
        upperRestVec,
        lowerRestVec,
        handRestWorld,
      });
    }
  }

  // Discover quadruped leg chains (4-Leg 2-Bone IK)
  const quadLegs: LegChainMeta[] = [];
  const quadDefs: Array<{
    side: 'left' | 'right';
    isRear: boolean;
    upperKey: string;
    lowerKey: string;
    footKey: string;
    walkPhase: number;
  }> = [
    { side: 'left', isRear: false, upperKey: 'LeftFrontUpperLeg', lowerKey: 'LeftFrontLowerLeg', footKey: 'LeftFrontFoot', walkPhase: 0.0 },
    { side: 'right', isRear: true, upperKey: 'RightRearUpperLeg', lowerKey: 'RightRearLowerLeg', footKey: 'RightRearFoot', walkPhase: 0.25 },
    { side: 'right', isRear: false, upperKey: 'RightFrontUpperLeg', lowerKey: 'RightFrontLowerLeg', footKey: 'RightFrontFoot', walkPhase: 0.5 },
    { side: 'left', isRear: true, upperKey: 'LeftRearUpperLeg', lowerKey: 'LeftRearLowerLeg', footKey: 'LeftRearFoot', walkPhase: 0.75 },
  ];

  for (const qd of quadDefs) {
    const upperName = resolveBoneName(boneMap, qd.upperKey);
    const lowerName = resolveBoneName(boneMap, qd.lowerKey);
    const footName = resolveBoneName(boneMap, qd.footKey);
    const parentName = qd.isRear ? hipsName : (chestName ?? hipsName);
    if (upperName && lowerName && parentName) {
      const parentRest = getRestWorld(parentName);
      const upperRest = getRestWorld(upperName);
      const lowerRest = getRestWorld(lowerName);
      const upperRestVec = lowerRest.clone().sub(upperRest);
      let footRestWorld: THREE.Vector3;
      let lowerRestVec: THREE.Vector3;
      if (footName) {
        footRestWorld = getRestWorld(footName);
        lowerRestVec = footRestWorld.clone().sub(lowerRest);
      } else {
        footRestWorld = new THREE.Vector3(upperRest.x, 0.055, upperRest.z);
        lowerRestVec = footRestWorld.clone().sub(lowerRest);
      }
      quadLegs.push({
        side: qd.side,
        isRear: qd.isRear,
        upperName,
        lowerName,
        footName,
        parentName,
        upperLocalOffsetFromParent: upperRest.clone().sub(parentRest),
        upperRestVec,
        lowerRestVec,
        footRestWorld,
        poleWorldDir: new THREE.Vector3(0, 0, qd.isRear ? 1 : -1),
        phaseOffset: qd.walkPhase,
      });
    }
  }

  // Reference leg reach for calibrated stride & bounce proportions
  const refHumanoidLegLen =
    humanoidLegs.length > 0
      ? humanoidLegs[0].upperRestVec.length() + humanoidLegs[0].lowerRestVec.length()
      : 0.84;
  const refQuadLegLen =
    quadLegs.length > 0
      ? quadLegs[0].upperRestVec.length() + quadLegs[0].lowerRestVec.length()
      : 0.72;

  // Collect driving accelerations / impulses for Spring-Damper secondary chains (Tail, Antenna, Cape, Canopy)
  const secondaryDrivePitch: number[] = new Array(steps + 1).fill(0);
  const secondaryDriveYaw: number[] = new Array(steps + 1).fill(0);
  const secondaryDriveRoll: number[] = new Array(steps + 1).fill(0);

  // Cache rest offsets along the spine for exact forward kinematics during IK solve
  const hipsRestWorld = hipsName ? getRestWorld(hipsName) : new THREE.Vector3(0, 1, 0);
  const spineLocalOffset =
    spineName && hipsName ? getRestWorld(spineName).sub(hipsRestWorld) : new THREE.Vector3();
  const chestLocalOffset =
    chestName && (spineName || hipsName)
      ? getRestWorld(chestName).sub(getRestWorld(spineName ?? hipsName!))
      : new THREE.Vector3();

  // Compute reference maximum stride safely within geometric reach
  const walkStrideHumanoid = Math.min(refHumanoidLegLen * 0.62, 0.54 * amp);
  const runStrideHumanoid = Math.min(refHumanoidLegLen * 0.86, 0.78 * amp);
  const walkStrideQuad = Math.min(refQuadLegLen * 0.56, 0.42 * amp);
  const runStrideQuad = Math.min(refQuadLegLen * 0.82, 0.62 * amp);

  for (let i = 0; i <= steps; i++) {
    const idx = isLoop && i === steps ? 0 : i;
    const u = idx / steps;
    const cycleU = (u * cycles) % 1;
    const theta = phaseAngle(idx);
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);

    // ------------------------------------------------------------------------
    // 1. Hips (Root Pelvis) Pose Evaluation
    // ------------------------------------------------------------------------
    let hipsDx = 0;
    let hipsDy = 0;
    let hipsDz = 0;
    let hipsRx = 0;
    let hipsRy = 0;
    let hipsRz = 0;

    let spineRx = 0;
    let spineRy = 0;
    let spineRz = 0;
    let chestRx = 0;
    let chestRy = 0;
    let chestRz = 0;
    let neckRx = 0;
    let neckRy = 0;
    let headRx = 0;
    let headRy = 0;
    let headRz = 0;

    switch (spec.preset) {
      case 'idle': {
        hipsDy = -0.015 * amp + Math.sin(theta) * 0.014 * amp;
        hipsRx = Math.sin(theta) * 0.02 * amp;
        hipsRy = Math.sin(theta * 0.5) * 0.03 * amp;
        spineRx = Math.sin(theta) * 0.025 * amp;
        chestRx = Math.sin(theta) * 0.035 * amp;
        headRy = Math.sin(theta * 0.5) * 0.09 * amp;
        headRx = -Math.sin(theta) * 0.03 * amp;
        break;
      }
      case 'walk': {
        // Double-frequency compass bounce: lowest at double-support stride extremes, highest at mid-stance pass
        const doubleBounce = Math.sin(theta * 2 - Math.PI * 0.35);
        hipsDy = (-0.048 + doubleBounce * 0.026) * amp * wt;
        hipsDx = Math.sin(theta) * 0.024 * amp;
        hipsRy = Math.cos(theta) * 0.1 * amp;
        hipsRz = Math.sin(theta) * 0.042 * amp;
        hipsRx = 0.055 * amp;

        spineRy = -Math.cos(theta) * 0.07 * amp;
        spineRx = 0.035 * amp;
        chestRy = -Math.cos(theta) * 0.12 * amp;
        chestRx = 0.045 * amp;
        neckRx = -0.035 * amp;
        headRy = Math.cos(theta) * 0.07 * amp;
        headRx = -0.045 * amp;
        break;
      }
      case 'run': {
        // Higher flight-phase oscillation and athletic forward lean
        const doubleBounce = Math.sin(theta * 2 - Math.PI * 0.45);
        hipsDy = (-0.075 + doubleBounce * 0.068) * amp * wt;
        hipsDx = Math.sin(theta) * 0.032 * amp;
        hipsRy = Math.cos(theta) * 0.17 * amp;
        hipsRz = Math.sin(theta) * 0.065 * amp;
        hipsRx = 0.18 * amp;

        spineRy = -Math.cos(theta) * 0.11 * amp;
        spineRx = 0.08 * amp;
        chestRy = -Math.cos(theta) * 0.19 * amp;
        chestRx = 0.12 * amp;
        neckRx = -0.1 * amp;
        headRy = Math.cos(theta) * 0.08 * amp;
        headRx = -0.12 * amp;
        break;
      }
      case 'jump': {
        // Multi-phase eased Anticipation Crouch -> Launch -> Apex -> Landing Compression -> Follow-Through
        const hCurve = evaluateActionCurve(u, JUMP_HIP_HEIGHT);
        const pitchCurve = evaluateActionCurve(u, JUMP_TORSO_PITCH);
        hipsDy = hCurve * (refHumanoidLegLen * 0.56) * amp;
        hipsRx = pitchCurve * 0.55 * amp;
        spineRx = pitchCurve * 0.42 * amp;
        chestRx = pitchCurve * 0.48 * amp;
        headRx = -pitchCurve * 0.35 * amp;
        break;
      }
      case 'attack_melee': {
        // Multi-phase eased Anticipation Wind-up -> Explosive Strike -> Follow-Through Overshoot -> Settle
        const yaw = evaluateActionCurve(u, ATTACK_MELEE_TORSO_YAW);
        const lunge = evaluateActionCurve(u, ATTACK_MELEE_LUNGE);
        hipsDy = (-0.055 - Math.abs(lunge) * 0.045) * amp;
        hipsDz = -lunge * 0.14 * amp;
        hipsRy = yaw * 0.45 * amp;
        hipsRx = Math.max(0, lunge) * 0.12 * amp;

        spineRy = yaw * 0.42 * amp;
        spineRx = lunge * 0.1 * amp;
        chestRy = yaw * 0.55 * amp;
        chestRx = lunge * 0.14 * amp;
        headRy = -yaw * 0.45 * amp; // Keep eyes locked onto target ahead (-Z)
        headRx = -lunge * 0.08 * amp;
        break;
      }
      case 'attack_ranged': {
        const aimIn = applyEasing('easeOutCubic', Math.min(1, u / 0.22));
        const recoil = u >= 0.3 ? Math.exp(-Math.pow((u - 0.36) * 9, 2)) : 0;
        const aimOut = u > 0.72 ? 1 - applyEasing('easeInOutCubic', (u - 0.72) / 0.28) : 1;
        const aim = aimIn * aimOut;
        hipsDy = -0.035 * aim * amp;
        hipsDz = recoil * 0.075 * amp;
        hipsRy = 0.2 * aim * amp;
        hipsRx = -recoil * 0.11 * amp;
        chestRy = 0.16 * aim * amp;
        chestRx = -recoil * 0.18 * amp;
        headRy = -0.3 * aim * amp;
        headRx = -recoil * 0.1 * amp;
        break;
      }
      case 'hit_react': {
        // Sharp impact whip -> Stagger -> Follow-Through Rebound -> Settle
        const rec = evaluateActionCurve(u, HIT_REACT_RECOIL);
        const headWhip = evaluateActionCurve(u, HIT_REACT_HEAD_WHIP);
        hipsDy = -Math.max(0, rec) * 0.08 * amp;
        hipsDz = rec * 0.14 * amp;
        hipsRx = -rec * 0.24 * amp;
        hipsRy = rec * 0.18 * amp;

        spineRx = -rec * 0.22 * amp;
        chestRx = -rec * 0.34 * amp;
        chestRz = rec * 0.14 * amp;
        neckRx = -headWhip * 0.22 * amp;
        headRx = -headWhip * 0.42 * amp;
        headRz = -headWhip * 0.12 * amp;
        break;
      }
      case 'death': {
        const fall = applyEasing('easeInCubic', Math.min(1, Math.max(0, (u - 0.05) / 0.78)));
        const bounce = u > 0.83 ? Math.sin(((u - 0.83) / 0.17) * Math.PI) * 0.05 : 0;
        hipsRx = -fall * 1.42 + bounce;
        hipsDy = -fall * (hipsRestWorld.y * 0.82) + bounce * 0.3;
        hipsDz = fall * 0.32;
        chestRx = -fall * 0.18;
        headRx = -fall * 0.25;
        break;
      }
      case 'hover': {
        hipsDy = Math.sin(theta) * 0.11 * amp + 0.14 * amp;
        hipsRx = Math.sin(theta) * 0.08 * amp;
        hipsRz = Math.cos(theta) * 0.055 * amp;
        chestRx = -Math.sin(theta) * 0.04 * amp;
        headRx = -Math.sin(theta) * 0.04 * amp;
        break;
      }
      case 'rotate_loop': {
        hipsRy = isLoop && i === steps ? 0 : u * Math.PI * 2;
        hipsDy = Math.sin(theta) * 0.025 * amp;
        break;
      }
    }

    // Record driving forces for Spring-Damper secondary physics chains
    secondaryDrivePitch[i] =
      (-hipsRx * 1.15 - chestRx * 1.25 - hipsDy * 3.8 + (spec.preset === 'run' ? 0.28 * amp : 0)) *
      sec;
    secondaryDriveYaw[i] =
      (-hipsRy * 1.6 - chestRy * 1.45 + (spec.preset === 'walk' || spec.preset === 'run' ? sinT * 0.22 * amp : 0)) *
      sec;
    secondaryDriveRoll[i] = (-hipsRz * 1.8 - hipsDx * 4.5 + cosT * 0.06 * amp) * sec;

    // ------------------------------------------------------------------------
    // 2. Precompute Foot Gait / Ground-Locked Targets & Clamp Hips Height for 100% Stance Reach
    // ------------------------------------------------------------------------
    const hipsQuat = makeQuat(hipsRx, hipsRy, hipsRz);
    const hipsWorldPos = new THREE.Vector3(
      hipsRestWorld.x + hipsDx,
      hipsRestWorld.y + hipsDy,
      hipsRestWorld.z + hipsDz
    );

    const humanoidFootTargets = humanoidLegs.map((leg) => {
      const totalReach = leg.upperRestVec.length() + leg.lowerRestVec.length();
      if (spec.preset === 'walk') {
        return evaluateFootGaitTarget({
          cyclePhase: cycleU + leg.phaseOffset,
          stanceDuty: 0.62, // True double-support phase: always at least 1 foot locked on Y=0
          restX: leg.footRestWorld.x,
          restAnkleY: leg.footRestWorld.y,
          restZ: leg.footRestWorld.z,
          strideLength: walkStrideHumanoid,
          stepHeight: Math.min(totalReach * 0.16, 0.135 * amp),
          lateralClearance: (leg.side === 'right' ? 1 : -1) * 0.014 * amp,
        });
      }
      if (spec.preset === 'run') {
        return evaluateFootGaitTarget({
          cyclePhase: cycleU + leg.phaseOffset,
          stanceDuty: 0.4, // Athletic running duty factor with crisp flight & planted stance
          restX: leg.footRestWorld.x,
          restAnkleY: leg.footRestWorld.y,
          restZ: leg.footRestWorld.z,
          strideLength: runStrideHumanoid,
          stepHeight: Math.min(totalReach * 0.3, 0.26 * amp),
          lateralClearance: (leg.side === 'right' ? 1 : -1) * 0.02 * amp,
        });
      }
      if (spec.preset === 'jump') {
        const footLift = evaluateActionCurve(u, JUMP_FOOT_LIFT);
        const tuckHeight = footLift * (totalReach * 0.34) * amp;
        const airbornePitch = footLift > 0.02 ? -footLift * 0.32 * amp : 0;
        return {
          ankleWorldPos: new THREE.Vector3(
            leg.footRestWorld.x,
            leg.footRestWorld.y + tuckHeight,
            leg.footRestWorld.z + footLift * 0.14 * amp
          ),
          footPitchRad: airbornePitch,
          isStance: footLift < 0.01,
          phaseProgress: u,
        };
      }
      if (spec.preset === 'hover') {
        const hoverPhase = theta + (leg.side === 'right' ? Math.PI : 0);
        return {
          ankleWorldPos: new THREE.Vector3(
            leg.footRestWorld.x,
            leg.footRestWorld.y + hipsDy + 0.04 + Math.sin(hoverPhase) * 0.04 * amp,
            leg.footRestWorld.z + 0.12 + Math.cos(hoverPhase) * 0.05 * amp
          ),
          footPitchRad: -0.22,
          isStance: false,
          phaseProgress: u,
        };
      }
      if (spec.preset === 'death') {
        const fall = applyEasing('easeInCubic', Math.min(1, Math.max(0, (u - 0.05) / 0.78)));
        return {
          ankleWorldPos: new THREE.Vector3(
            leg.footRestWorld.x,
            leg.footRestWorld.y,
            leg.footRestWorld.z - fall * 0.18
          ),
          footPitchRad: -fall * 0.45,
          isStance: false,
          phaseProgress: u,
        };
      }
      // idle, attack_melee, attack_ranged, hit_react, rotate_loop: feet planted strictly at Y = 0!
      const stanceSplit =
        spec.preset === 'attack_melee'
          ? (leg.side === 'left' ? -0.1 : 0.1) * amp
          : spec.preset === 'hit_react'
            ? (leg.side === 'left' ? -0.06 : 0.06) * amp
            : 0;
      return {
        ankleWorldPos: new THREE.Vector3(
          leg.footRestWorld.x,
          leg.footRestWorld.y,
          leg.footRestWorld.z + stanceSplit
        ),
        footPitchRad: 0,
        isStance: true,
        phaseProgress: u,
      };
    });

    // Enforce exact geometric reach ceiling for planted humanoid stance feet so ankles ALWAYS lock to Y=0!
    if (spec.preset !== 'death' && spec.preset !== 'hover' && spec.preset !== 'rotate_loop') {
      let maxAllowedHipsY = Infinity;
      for (let li = 0; li < humanoidLegs.length; li++) {
        const leg = humanoidLegs[li];
        const ft = humanoidFootTargets[li];
        if (!ft.isStance) continue;

        const hipOffsetRot = leg.upperLocalOffsetFromParent.clone().applyQuaternion(hipsQuat);
        const hipX = hipsWorldPos.x + hipOffsetRot.x;
        const hipZ = hipsWorldPos.z + hipOffsetRot.z;
        const horizDist = Math.hypot(ft.ankleWorldPos.x - hipX, ft.ankleWorldPos.z - hipZ);
        const maxLen = (leg.upperRestVec.length() + leg.lowerRestVec.length()) * 0.992;
        const maxVertSpan = Math.sqrt(Math.max(0.01, maxLen * maxLen - horizDist * horizDist));
        const limitHipsY = ft.ankleWorldPos.y + maxVertSpan - hipOffsetRot.y;
        maxAllowedHipsY = Math.min(maxAllowedHipsY, limitHipsY);
      }
      if (Number.isFinite(maxAllowedHipsY) && hipsWorldPos.y > maxAllowedHipsY) {
        hipsWorldPos.y = maxAllowedHipsY;
      }
    }

    // ------------------------------------------------------------------------
    // 3. Forward Kinematics for Spine -> Chest -> Neck -> Head
    // ------------------------------------------------------------------------
    const spineQuat = makeQuat(spineRx, spineRy, spineRz);
    const chestQuat = makeQuat(chestRx, chestRy, chestRz);
    const neckQuat = makeQuat(neckRx, neckRy, 0);
    const headQuat = makeQuat(headRx, headRy, headRz);

    const spineWorldPos = hipsWorldPos
      .clone()
      .add(spineLocalOffset.clone().applyQuaternion(hipsQuat));
    const spineWorldQuat = hipsQuat.clone().multiply(spineQuat).normalize();

    const chestWorldPos = spineWorldPos
      .clone()
      .add(chestLocalOffset.clone().applyQuaternion(spineWorldQuat));
    const chestWorldQuat = spineWorldQuat.clone().multiply(chestQuat).normalize();

    // Quadruped Foot Gait Targets + Reach Ceiling Clamp
    const quadFootTargets = quadLegs.map((leg) => {
      const totalReach = leg.upperRestVec.length() + leg.lowerRestVec.length();
      if (spec.preset === 'walk') {
        return evaluateFootGaitTarget({
          cyclePhase: cycleU + leg.phaseOffset,
          stanceDuty: 0.68,
          restX: leg.footRestWorld.x,
          restAnkleY: leg.footRestWorld.y,
          restZ: leg.footRestWorld.z,
          strideLength: walkStrideQuad,
          stepHeight: Math.min(totalReach * 0.16, 0.11 * amp),
        });
      }
      if (spec.preset === 'run') {
        // Rotary gallop gait phase
        const gallopPhase = (leg.isRear ? 0.52 : 0.0) + (leg.side === 'right' ? 0.16 : 0.0);
        return evaluateFootGaitTarget({
          cyclePhase: cycleU + gallopPhase,
          stanceDuty: 0.42,
          restX: leg.footRestWorld.x,
          restAnkleY: leg.footRestWorld.y,
          restZ: leg.footRestWorld.z,
          strideLength: runStrideQuad,
          stepHeight: Math.min(totalReach * 0.28, 0.19 * amp),
        });
      }
      if (spec.preset === 'jump') {
        const footLift = evaluateActionCurve(u, JUMP_FOOT_LIFT);
        return {
          ankleWorldPos: new THREE.Vector3(
            leg.footRestWorld.x,
            leg.footRestWorld.y + footLift * totalReach * 0.32 * amp,
            leg.footRestWorld.z + (leg.isRear ? 0.22 : -0.22) * footLift * amp
          ),
          footPitchRad: footLift * (leg.isRear ? -0.3 : 0.25),
          isStance: footLift < 0.01,
          phaseProgress: u,
        };
      }
      if (spec.preset === 'attack_melee' && !leg.isRear && leg.side === 'right') {
        // Right front claw swipe with anticipation -> strike -> follow-through
        const swipeH = evaluateActionCurve(u, ATTACK_MELEE_ARM_HEIGHT);
        const swipeZ = evaluateActionCurve(u, ATTACK_MELEE_LUNGE);
        const lift = Math.max(0, (swipeH + 0.25) * 0.32) * amp;
        return {
          ankleWorldPos: new THREE.Vector3(
            leg.footRestWorld.x - Math.max(0, swipeZ) * 0.14 * amp,
            leg.footRestWorld.y + lift,
            leg.footRestWorld.z - swipeZ * 0.34 * amp
          ),
          footPitchRad: -lift * 0.9,
          isStance: lift < 0.01,
          phaseProgress: u,
        };
      }
      return {
        ankleWorldPos: leg.footRestWorld.clone(),
        footPitchRad: 0,
        isStance: true,
        phaseProgress: u,
      };
    });

    if (quadLegs.length > 0 && spec.preset !== 'death' && spec.preset !== 'hover') {
      let maxAllowedQuadHipsY = Infinity;
      for (let li = 0; li < quadLegs.length; li++) {
        const leg = quadLegs[li];
        const ft = quadFootTargets[li];
        if (!ft.isStance) continue;

        const isChestParent = leg.parentName === chestName;
        const parentPos = isChestParent ? chestWorldPos : hipsWorldPos;
        const parentQ = isChestParent ? chestWorldQuat : hipsQuat;
        const jointOffset = leg.upperLocalOffsetFromParent.clone().applyQuaternion(parentQ);
        const jointX = parentPos.x + jointOffset.x;
        const jointZ = parentPos.z + jointOffset.z;
        const horizDist = Math.hypot(ft.ankleWorldPos.x - jointX, ft.ankleWorldPos.z - jointZ);
        const maxLen = (leg.upperRestVec.length() + leg.lowerRestVec.length()) * 0.992;
        const maxVertSpan = Math.sqrt(Math.max(0.01, maxLen * maxLen - horizDist * horizDist));
        const deltaHipsToParent = parentPos.y - hipsWorldPos.y;
        const limitHipsY = ft.ankleWorldPos.y + maxVertSpan - jointOffset.y - deltaHipsToParent;
        maxAllowedQuadHipsY = Math.min(maxAllowedQuadHipsY, limitHipsY);
      }
      if (Number.isFinite(maxAllowedQuadHipsY) && hipsWorldPos.y > maxAllowedQuadHipsY) {
        const shift = hipsWorldPos.y - maxAllowedQuadHipsY;
        hipsWorldPos.y = maxAllowedQuadHipsY;
        spineWorldPos.y -= shift;
        chestWorldPos.y -= shift;
      }
    }

    // Write Root / Hips / Spine / Chest / Neck / Head tracks
    if (hipsName) {
      const hipsParentRest =
        rootName && boneMap.get(hipsName)?.parent?.name === rootName
          ? getRestWorld(rootName)
          : new THREE.Vector3();
      const localHipsPos = hipsWorldPos.clone().sub(hipsParentRest);
      ensurePosBuf(hipsName).push(localHipsPos.x, localHipsPos.y, localHipsPos.z);
      pushQuatContinuous(ensureQuatBuf(hipsName), hipsQuat);
    }
    if (spineName) pushQuatContinuous(ensureQuatBuf(spineName), spineQuat);
    if (chestName) pushQuatContinuous(ensureQuatBuf(chestName), chestQuat);
    if (neckName) pushQuatContinuous(ensureQuatBuf(neckName), neckQuat);
    if (headName) pushQuatContinuous(ensureQuatBuf(headName), headQuat);

    // ------------------------------------------------------------------------
    // 4. Solve Humanoid Legs via Full 3D Analytical 2-Bone IK (Y=0 Stance Lock)
    // ------------------------------------------------------------------------
    for (let li = 0; li < humanoidLegs.length; li++) {
      const leg = humanoidLegs[li];
      const ft = humanoidFootTargets[li];
      const hipJointWorld = hipsWorldPos
        .clone()
        .add(leg.upperLocalOffsetFromParent.clone().applyQuaternion(hipsQuat));

      const ik = solveAnalyticalTwoBoneIK3D({
        rootWorldPos: hipJointWorld,
        parentWorldQuat: hipsQuat,
        upperRestVec: leg.upperRestVec,
        lowerRestVec: leg.lowerRestVec,
        targetWorldPos: ft.ankleWorldPos,
        poleWorldDir: leg.poleWorldDir,
      });

      pushQuatContinuous(ensureQuatBuf(leg.upperName), ik.upperLocalQuat);
      pushQuatContinuous(ensureQuatBuf(leg.lowerName), ik.lowerLocalQuat);

      if (leg.footName) {
        // Keep boot sole strictly flush with floor (pitch = ft.footPitchRad, zero unwanted roll/yaw)
        const desiredFootWorld = makeQuat(ft.footPitchRad, 0, 0);
        const footLocalQuat = computeWorldAlignedLocalQuat(ik.lowerWorldQuat, desiredFootWorld);
        pushQuatContinuous(ensureQuatBuf(leg.footName), footLocalQuat);
      }
    }

    // ------------------------------------------------------------------------
    // 5. Solve Humanoid Arms via Full 3D Analytical 2-Bone IK
    // ------------------------------------------------------------------------
    for (const arm of humanoidArms) {
      const sideSign = arm.side === 'right' ? 1 : -1;
      const armReach = arm.upperRestVec.length() + arm.lowerRestVec.length();

      // Subtle clavicle shrug on LeftShoulder/RightShoulder
      let shRx = 0;
      let shRy = 0;
      let shRz = 0;
      if (spec.preset === 'attack_melee' && arm.side === 'right') {
        const h = evaluateActionCurve(u, ATTACK_MELEE_ARM_HEIGHT);
        shRz = Math.max(0, h) * 0.22 * amp;
        shRy = -evaluateActionCurve(u, ATTACK_MELEE_ARM_SWEEP) * 0.16 * amp;
      } else if (spec.preset === 'jump') {
        const pitch = evaluateActionCurve(u, JUMP_TORSO_PITCH);
        shRz = -pitch * 0.15 * amp * sideSign;
      } else if (spec.preset === 'hit_react') {
        const rec = evaluateActionCurve(u, HIT_REACT_RECOIL);
        shRz = sideSign * rec * 0.22 * amp;
      }

      const shoulderLocalQuat = makeQuat(shRx, shRy, shRz);
      const shoulderWorldPos = chestWorldPos
        .clone()
        .add(arm.shoulderLocalOffsetFromChest.clone().applyQuaternion(chestWorldQuat));
      const armParentWorldQuat = arm.shoulderName
        ? chestWorldQuat.clone().multiply(shoulderLocalQuat).normalize()
        : chestWorldQuat.clone();

      if (arm.shoulderName) {
        pushQuatContinuous(ensureQuatBuf(arm.shoulderName), shoulderLocalQuat);
      }

      const upperArmWorldPos = (arm.shoulderName ? shoulderWorldPos : chestWorldPos)
        .clone()
        .add(arm.upperLocalOffsetFromParent.clone().applyQuaternion(armParentWorldQuat));

      // Handle drone nacelles (1-bone arms with no forearm)
      if (!arm.lowerName) {
        const uz = sideSign * (0.12 + sinT * 0.08 * amp);
        const ux = cosT * 0.1 * amp;
        pushQuatContinuous(ensureQuatBuf(arm.upperName), makeQuat(ux, 0, uz));
        continue;
      }

      // Compute expressive 3D target for hand relative to live upper-arm shoulder joint
      let handOffX = sideSign * 0.055;
      let handOffY = -armReach * 0.92;
      let handOffZ = -0.04;
      const poleDir = new THREE.Vector3(sideSign * 0.38, -0.25, 0.9).normalize();

      if (spec.preset === 'idle') {
        handOffX = sideSign * (0.065 + sinT * 0.015 * amp);
        handOffY = -armReach * (0.91 - sinT * 0.02 * amp);
        handOffZ = -0.055 + Math.cos(theta) * 0.018 * amp;
      } else if (spec.preset === 'walk') {
        // Arms swing in counter-phase to legs: when Left leg is forward (cycleU=0), Right arm swings forward (-Z)
        const armPhase = (cycleU + (arm.side === 'right' ? 0 : 0.5)) * Math.PI * 2;
        const swingZ = -Math.cos(armPhase) * armReach * 0.42 * amp;
        const liftY = Math.abs(Math.cos(armPhase)) * armReach * 0.12 * amp;
        handOffX = sideSign * 0.06;
        handOffY = -armReach * 0.86 + liftY;
        handOffZ = swingZ - 0.03;
      } else if (spec.preset === 'run') {
        // Athletic bent-elbow pumping arc
        const armPhase = (cycleU + (arm.side === 'right' ? 0 : 0.5)) * Math.PI * 2;
        const swing = Math.cos(armPhase);
        handOffX = sideSign * (0.04 - Math.max(0, swing) * 0.06 * amp);
        handOffY = -armReach * 0.58 + Math.max(0, swing) * armReach * 0.24 * amp;
        handOffZ = -swing * armReach * 0.52 * amp - 0.08;
      } else if (spec.preset === 'jump') {
        const hipH = evaluateActionCurve(u, JUMP_HIP_HEIGHT);
        const crouchLoad = Math.max(0, -hipH);
        const airRise = Math.max(0, hipH);
        handOffX = sideSign * (0.08 + airRise * 0.18 * amp);
        handOffY = -armReach * 0.8 + airRise * armReach * 1.15 * amp + crouchLoad * 0.08;
        handOffZ = crouchLoad * armReach * 0.52 * amp - airRise * armReach * 0.48 * amp;
      } else if (spec.preset === 'attack_melee') {
        const hCurve = evaluateActionCurve(u, ATTACK_MELEE_ARM_HEIGHT);
        const sCurve = evaluateActionCurve(u, ATTACK_MELEE_ARM_SWEEP);
        const lunge = evaluateActionCurve(u, ATTACK_MELEE_LUNGE);
        if (arm.side === 'right') {
          // Anticipation overhead wind-up -> explosive diagonal slash across -Z -> follow-through
          handOffX = (0.06 + sCurve * armReach * 0.62) * amp;
          handOffY = (-armReach * 0.25 + hCurve * armReach * 0.92) * amp;
          handOffZ = (-armReach * 0.58 - lunge * armReach * 0.34 + Math.max(0, hCurve) * 0.28) * amp;
          poleDir.set(0.55, 0.25, 0.78).normalize();
        } else {
          // Left counterbalance guard arm
          handOffX = -0.14 - Math.max(0, -sCurve) * 0.18 * amp;
          handOffY = -armReach * 0.52 + Math.max(0, hCurve) * 0.16 * amp;
          handOffZ = -0.24 + Math.max(0, lunge) * 0.26 * amp;
        }
      } else if (spec.preset === 'attack_ranged') {
        const recoil = u >= 0.3 ? Math.exp(-Math.pow((u - 0.36) * 9, 2)) : 0;
        handOffX = sideSign * (arm.side === 'right' ? 0.02 : -0.06);
        handOffY = -armReach * 0.12 + recoil * 0.12 * amp;
        handOffZ = -armReach * (0.82 - recoil * 0.16 * amp);
      } else if (spec.preset === 'hit_react') {
        const rec = evaluateActionCurve(u, HIT_REACT_RECOIL);
        handOffX = sideSign * (0.08 + Math.max(0, rec) * armReach * 0.55 * amp);
        handOffY = -armReach * 0.72 + Math.max(0, rec) * armReach * 0.45 * amp;
        handOffZ = -0.06 - rec * armReach * 0.28 * amp;
      } else if (spec.preset === 'death') {
        const fall = applyEasing('easeInCubic', Math.min(1, Math.max(0, (u - 0.1) / 0.78)));
        handOffX = sideSign * (0.08 + fall * armReach * 0.48);
        handOffY = -armReach * (0.88 - fall * 0.22);
        handOffZ = -0.05 + fall * 0.18;
      } else if (spec.preset === 'hover') {
        handOffX = sideSign * (0.14 + sinT * 0.04 * amp);
        handOffY = -armReach * 0.8 + cosT * 0.06 * amp;
        handOffZ = 0.04;
      }

      // Express hand target in chest-oriented world coordinates so arms track torso twist naturally
      const handTargetWorld = upperArmWorldPos
        .clone()
        .add(new THREE.Vector3(handOffX, handOffY, handOffZ).applyQuaternion(chestWorldQuat));
      const worldPole = poleDir.clone().applyQuaternion(chestWorldQuat).normalize();

      const armIk = solveAnalyticalTwoBoneIK3D({
        rootWorldPos: upperArmWorldPos,
        parentWorldQuat: armParentWorldQuat,
        upperRestVec: arm.upperRestVec,
        lowerRestVec: arm.lowerRestVec,
        targetWorldPos: handTargetWorld,
        poleWorldDir: worldPole,
      });

      pushQuatContinuous(ensureQuatBuf(arm.upperName), armIk.upperLocalQuat);
      pushQuatContinuous(ensureQuatBuf(arm.lowerName), armIk.lowerLocalQuat);
      if (arm.handName) {
        // Subtle wrist alignment during melee / ranged / idle
        let wristRx = 0;
        if (spec.preset === 'attack_melee' && arm.side === 'right') {
          wristRx = -evaluateActionCurve(u, ATTACK_MELEE_ARM_HEIGHT) * 0.25 * amp;
        }
        pushQuatContinuous(ensureQuatBuf(arm.handName), makeQuat(wristRx, 0, 0));
      }
    }

    // ------------------------------------------------------------------------
    // 6. Solve Quadruped 4-Leg Chains via Full 3D Analytical 2-Bone IK
    // ------------------------------------------------------------------------
    for (let li = 0; li < quadLegs.length; li++) {
      const leg = quadLegs[li];
      const ft = quadFootTargets[li];
      const isChestParent = leg.parentName === chestName;
      const parentPos = isChestParent ? chestWorldPos : hipsWorldPos;
      const parentQ = isChestParent ? chestWorldQuat : hipsQuat;

      const legRootWorld = parentPos
        .clone()
        .add(leg.upperLocalOffsetFromParent.clone().applyQuaternion(parentQ));

      const ik = solveAnalyticalTwoBoneIK3D({
        rootWorldPos: legRootWorld,
        parentWorldQuat: parentQ,
        upperRestVec: leg.upperRestVec,
        lowerRestVec: leg.lowerRestVec,
        targetWorldPos: ft.ankleWorldPos,
        poleWorldDir: leg.poleWorldDir,
      });

      pushQuatContinuous(ensureQuatBuf(leg.upperName), ik.upperLocalQuat);
      pushQuatContinuous(ensureQuatBuf(leg.lowerName), ik.lowerLocalQuat);
      if (leg.footName) {
        const desiredPawWorld = makeQuat(ft.footPitchRad, 0, 0);
        const pawLocal = computeWorldAlignedLocalQuat(ik.lowerWorldQuat, desiredPawWorld);
        pushQuatContinuous(ensureQuatBuf(leg.footName), pawLocal);
      }
    }
  }

  // --------------------------------------------------------------------------
  // 7. Coupled Procedural Spring-Damper Secondary Chains (Tail, Antenna, Cape, Canopy)
  // --------------------------------------------------------------------------
  const applySpringChainTracks = (
    canonicalNames: readonly string[],
    configs: readonly SpringChainSegmentConfig[],
    ambientWaveAmp: number
  ) => {
    const resolvedNames = canonicalNames
      .map((n) => resolveBoneName(boneMap, n))
      .filter((n): n is string => n !== null);
    if (resolvedNames.length === 0) return;

    const segConfigs = configs.slice(0, resolvedNames.length);
    const simulated = simulateSpringChain(
      secondaryDrivePitch,
      secondaryDriveYaw,
      secondaryDriveRoll,
      dt,
      segConfigs,
      isLoop
    );

    for (let segIdx = 0; segIdx < resolvedNames.length; segIdx++) {
      const bName = resolvedNames[segIdx];
      const sim = simulated[segIdx];
      const buf = ensureQuatBuf(bName);
      for (let i = 0; i <= steps; i++) {
        const idx = isLoop && i === steps ? 0 : i;
        const theta = phaseAngle(idx) - segIdx * 0.55;
        const waveYaw = Math.sin(theta) * ambientWaveAmp * (1 + segIdx * 0.35) * sec;
        const wavePitch = Math.cos(theta) * ambientWaveAmp * 0.45 * (1 + segIdx * 0.25) * sec;
        pushQuatContinuous(
          buf,
          makeQuat(sim.pitch[idx] + wavePitch, sim.yaw[idx] + waveYaw, sim.roll[idx])
        );
      }
      if (isLoop) closeLoopQuatBuffer(buf);
    }
  };

  // Tail chain (Tail_01 -> Tail_02 -> Tail_03)
  applySpringChainTracks(
    ['Tail_01', 'Tail_02', 'Tail_03'],
    [
      { stiffness: 52, damping: 6.8, inertiaGain: 0.95, maxAngleRad: 0.72 },
      { stiffness: 38, damping: 5.4, inertiaGain: 1.15, maxAngleRad: 0.85 },
      { stiffness: 28, damping: 4.2, inertiaGain: 1.3, maxAngleRad: 0.95 },
    ],
    0.16
  );

  // Antenna chain (Antenna_01 -> Antenna_02)
  applySpringChainTracks(
    ['Antenna_01', 'Antenna_02'],
    [
      { stiffness: 86, damping: 6.2, inertiaGain: 0.9, maxAngleRad: 0.65 },
      { stiffness: 62, damping: 4.8, inertiaGain: 1.25, maxAngleRad: 0.85 },
    ],
    0.05
  );

  // Cape / Cloak chain (Cape_01 -> Cape_02 -> Cape_03)
  applySpringChainTracks(
    ['Cape_01', 'Cape_02', 'Cape_03'],
    [
      { stiffness: 46, damping: 7.4, inertiaGain: 0.85, maxAngleRad: 0.75 },
      { stiffness: 32, damping: 5.8, inertiaGain: 1.1, maxAngleRad: 0.88 },
      { stiffness: 24, damping: 4.6, inertiaGain: 1.28, maxAngleRad: 0.98 },
    ],
    0.09
  );

  // Tree Canopy wind sway spring (Canopy_01)
  const canopyName = resolveBoneName(boneMap, 'Canopy_01');
  if (canopyName) {
    const windPitch = times.map((_, i) => Math.sin(phaseAngle(i)) * 0.055 * amp);
    const windRoll = times.map((_, i) => Math.cos(phaseAngle(i)) * 0.068 * amp);
    const windYaw = times.map((_, i) => Math.sin(phaseAngle(i) * 0.5) * 0.025 * amp);
    const [canopySim] = simulateSpringChain(
      windPitch,
      windYaw,
      windRoll,
      dt,
      [{ stiffness: 28, damping: 5.2, inertiaGain: 1.0, maxAngleRad: 0.45 }],
      isLoop
    );
    const buf = ensureQuatBuf(canopyName);
    for (let i = 0; i <= steps; i++) {
      const idx = isLoop && i === steps ? 0 : i;
      pushQuatContinuous(buf, makeQuat(canopySim.pitch[idx], canopySim.yaw[idx], canopySim.roll[idx]));
    }
    if (isLoop) closeLoopQuatBuffer(buf);
  }

  // Finalize loop closure & assemble KeyframeTracks
  for (const [boneName, vals] of posBuffers.entries()) {
    if (isLoop) closeLoopPosBuffer(vals);
    tracks.push(new THREE.VectorKeyframeTrack(`${boneName}.position`, times, vals));
  }
  for (const [boneName, vals] of quatBuffers.entries()) {
    if (isLoop && spec.preset !== 'rotate_loop') closeLoopQuatBuffer(vals);
    tracks.push(new THREE.QuaternionKeyframeTrack(`${boneName}.quaternion`, times, vals));
  }

  return new THREE.AnimationClip(spec.name, spec.duration, tracks);
}
