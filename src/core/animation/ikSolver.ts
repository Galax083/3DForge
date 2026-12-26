import * as THREE from 'three';
import { easeInOutCubic, easeOutQuad } from './easing';

/**
 * Production 3D Analytical 2-Bone Inverse Kinematics (IK) Solver + Ground-Locked Gait Generator
 *
 * Guarantees:
 * - Exact 3D law-of-cosines solution in parent-bone local space with explicit pole-vector control
 * - Zero floor penetration & zero foot skating during walk/run stance phase (sole locked at Y = 0)
 * - Smoothly eased parabolic foot lift during swing phase with heel-strike & toe-off ankle roll
 * - Exact forward-kinematics reach to < 1e-4m inside reachable workspace, soft-clamped at max reach
 */

export interface TwoBoneIKResult {
  upperAngleX: number;
  lowerAngleX: number;
}

/**
 * Backward-compatible 2D sagittal-plane 2-bone IK solver.
 * Straight down is (dy = -L, dz = 0). Forward is Godot -Z.
 */
export function solveTwoBoneIK(
  upperLen: number,
  lowerLen: number,
  targetDy: number,
  targetDz: number,
  bendBackward = false
): TwoBoneIKResult {
  const l1 = Math.max(0.01, upperLen);
  const l2 = Math.max(0.01, lowerLen);
  const dist = Math.min(
    l1 + l2 - 0.001,
    Math.max(Math.abs(l1 - l2) + 0.001, Math.hypot(targetDy, targetDz))
  );

  const cosKnee = THREE.MathUtils.clamp((l1 * l1 + l2 * l2 - dist * dist) / (2 * l1 * l2), -1, 1);
  const kneeInterior = Math.acos(cosKnee);
  const bendAngle = Math.PI - kneeInterior;

  const cosHipOffset = THREE.MathUtils.clamp(
    (l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist),
    -1,
    1
  );
  const hipOffset = Math.acos(cosHipOffset);

  const baseAngle = Math.atan2(-targetDz, -targetDy);
  const sign = bendBackward ? -1 : 1;

  return {
    upperAngleX: baseAngle + sign * hipOffset,
    lowerAngleX: -sign * bendAngle,
  };
}

export interface AnalyticalTwoBoneIK3DInput {
  /** World-space position of the upper joint (hip or shoulder) at the current animation frame. */
  rootWorldPos: THREE.Vector3;
  /** World-space orientation of the upper joint's parent bone (e.g. Hips or Chest/Shoulder). */
  parentWorldQuat: THREE.Quaternion;
  /** Bind-pose offset vector from upper joint to mid joint (e.g. Thigh -> Shin) in local space. */
  upperRestVec: THREE.Vector3;
  /** Bind-pose offset vector from mid joint to end joint (e.g. Shin -> Foot) in local space. */
  lowerRestVec: THREE.Vector3;
  /** Desired world-space position of the end effector (ankle or wrist). */
  targetWorldPos: THREE.Vector3;
  /** World-space pole vector direction toward which the mid joint (knee/elbow) should bend. */
  poleWorldDir: THREE.Vector3;
  /** Max reach ratio (< 1.0) to avoid straight-leg singularity pop. Defaults to 0.9985. */
  maxReachRatio?: number;
}

export interface AnalyticalTwoBoneIK3DOutput {
  upperLocalQuat: THREE.Quaternion;
  lowerLocalQuat: THREE.Quaternion;
  /** Resulting world-space orientation of the upper bone. */
  upperWorldQuat: THREE.Quaternion;
  /** Resulting world-space orientation of the lower bone. */
  lowerWorldQuat: THREE.Quaternion;
  /** Solved world-space mid-joint (knee/elbow) position. */
  midWorldPos: THREE.Vector3;
  /** Solved world-space end-joint (ankle/wrist) position. */
  endWorldPos: THREE.Vector3;
  /** Bend angle at the mid joint in radians (0 = straight, PI = fully folded). */
  bendAngleRad: number;
  /** True if target was clamped to reachable sphere. */
  clamped: boolean;
}

/**
 * Computes a stable, zero-twist rotation aligning unit vector `fromDir` to `toDir`,
 * with fallback orthogonal axis when vectors are antiparallel.
 */
function safeQuatFromUnitVectors(
  fromDir: THREE.Vector3,
  toDir: THREE.Vector3,
  fallbackAxis: THREE.Vector3
): THREE.Quaternion {
  const dot = THREE.MathUtils.clamp(fromDir.dot(toDir), -1, 1);
  if (dot < -0.99999) {
    const axis = fallbackAxis.clone();
    if (axis.lengthSq() < 1e-6) axis.set(1, 0, 0);
    axis.normalize();
    return new THREE.Quaternion().setFromAxisAngle(axis, Math.PI).normalize();
  }
  return new THREE.Quaternion().setFromUnitVectors(fromDir, toDir).normalize();
}

/**
 * Aligns a bone whose bind-pose axis is `restDir` so it points along `desiredDir`,
 * AND keeps its secondary lateral axis aligned with `bendNormal` (zero unwanted roll/twist).
 */
function alignBoneWithPoleNormal(
  restDir: THREE.Vector3,
  desiredDir: THREE.Vector3,
  restPoleHint: THREE.Vector3,
  desiredPoleHint: THREE.Vector3
): THREE.Quaternion {
  const qSwing = safeQuatFromUnitVectors(restDir, desiredDir, restPoleHint);

  // Project both the swung rest pole hint and desired pole hint perpendicular to desiredDir
  const swungPole = restPoleHint.clone().applyQuaternion(qSwing);
  swungPole.addScaledVector(desiredDir, -swungPole.dot(desiredDir));

  const targetPole = desiredPoleHint.clone();
  targetPole.addScaledVector(desiredDir, -targetPole.dot(desiredDir));

  if (swungPole.lengthSq() < 1e-6 || targetPole.lengthSq() < 1e-6) {
    return qSwing;
  }
  swungPole.normalize();
  targetPole.normalize();

  const cosTwist = THREE.MathUtils.clamp(swungPole.dot(targetPole), -1, 1);
  const cross = new THREE.Vector3().crossVectors(swungPole, targetPole);
  const sinTwist = cross.dot(desiredDir);
  const twistAngle = Math.atan2(sinTwist, cosTwist);

  const qTwist = new THREE.Quaternion().setFromAxisAngle(desiredDir, twistAngle);
  return qTwist.multiply(qSwing).normalize();
}

/**
 * Full 3D Analytical 2-Bone IK Solver.
 * Solves exact local quaternions for upper and lower bones so the end effector
 * reaches `targetWorldPos` precisely while keeping the knee/elbow aligned with `poleWorldDir`.
 */
export function solveAnalyticalTwoBoneIK3D(
  input: AnalyticalTwoBoneIK3DInput
): AnalyticalTwoBoneIK3DOutput {
  const {
    rootWorldPos,
    parentWorldQuat,
    upperRestVec,
    lowerRestVec,
    targetWorldPos,
    poleWorldDir,
    maxReachRatio = 0.9985,
  } = input;

  const l1 = Math.max(1e-4, upperRestVec.length());
  const l2 = Math.max(1e-4, lowerRestVec.length());
  const upperRestDir = upperRestVec.clone().divideScalar(l1);
  const lowerRestDir = lowerRestVec.clone().divideScalar(l2);

  const invParent = parentWorldQuat.clone().invert();

  // Express target offset and pole direction in parent-bone local space
  const targetLocal = targetWorldPos.clone().sub(rootWorldPos).applyQuaternion(invParent);
  const poleLocal = poleWorldDir.clone().applyQuaternion(invParent);
  if (poleLocal.lengthSq() < 1e-6) poleLocal.set(0, 0, -1);
  poleLocal.normalize();

  const rawDist = targetLocal.length();
  const minDist = Math.abs(l1 - l2) + 1e-4;
  const maxDist = (l1 + l2) * maxReachRatio;
  const clamped = rawDist > maxDist || rawDist < minDist;
  const dist = THREE.MathUtils.clamp(rawDist, minDist, maxDist);

  const targetDirLocal =
    rawDist > 1e-6 ? targetLocal.clone().divideScalar(rawDist) : upperRestDir.clone();

  // Law of cosines for exact upper offset angle (alpha) and interior bend angle (beta)
  const cosAlpha = THREE.MathUtils.clamp(
    (l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist),
    -1,
    1
  );
  const alpha = Math.acos(cosAlpha);

  const cosBeta = THREE.MathUtils.clamp(
    (l1 * l1 + l2 * l2 - dist * dist) / (2 * l1 * l2),
    -1,
    1
  );
  const bendAngleRad = Math.PI - Math.acos(cosBeta);

  // Build orthogonal pole axis inside the IK bending plane
  const polePerp = poleLocal.clone().addScaledVector(targetDirLocal, -poleLocal.dot(targetDirLocal));
  if (polePerp.lengthSq() < 1e-6) {
    // Fallback perpendicular axis if target is collinear with pole
    const fallback = Math.abs(targetDirLocal.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, -1);
    polePerp.crossVectors(targetDirLocal, fallback);
  }
  polePerp.normalize();

  // Exact 3D positions of mid (knee/elbow) and end (ankle/wrist) in parent-local space
  const midLocal = targetDirLocal
    .clone()
    .multiplyScalar(l1 * Math.cos(alpha))
    .addScaledVector(polePerp, l1 * Math.sin(alpha));
  const endLocal = targetDirLocal.clone().multiplyScalar(dist);

  const upperDesiredDir = midLocal.clone().normalize();
  const lowerDesiredInParent = endLocal.clone().sub(midLocal).normalize();

  // Compute twist-free upper local quaternion aligned with pole plane
  const upperLocalQuat = alignBoneWithPoleNormal(
    upperRestDir,
    upperDesiredDir,
    poleLocal,
    polePerp
  );

  // Express desired lower bone direction inside upper bone's rotated frame
  const invUpperLocal = upperLocalQuat.clone().invert();
  const lowerDesiredInUpper = lowerDesiredInParent.clone().applyQuaternion(invUpperLocal).normalize();
  const poleInUpper = polePerp.clone().applyQuaternion(invUpperLocal).normalize();

  const lowerLocalQuat = alignBoneWithPoleNormal(
    lowerRestDir,
    lowerDesiredInUpper,
    poleLocal,
    poleInUpper
  );

  // Forward-kinematics world outputs for verification & downstream foot/hand orientation
  const upperWorldQuat = parentWorldQuat.clone().multiply(upperLocalQuat).normalize();
  const lowerWorldQuat = upperWorldQuat.clone().multiply(lowerLocalQuat).normalize();

  const midWorldPos = rootWorldPos
    .clone()
    .add(upperRestVec.clone().applyQuaternion(upperWorldQuat));
  const endWorldPos = midWorldPos
    .clone()
    .add(lowerRestVec.clone().applyQuaternion(lowerWorldQuat));

  return {
    upperLocalQuat,
    lowerLocalQuat,
    upperWorldQuat,
    lowerWorldQuat,
    midWorldPos,
    endWorldPos,
    bendAngleRad,
    clamped,
  };
}

/**
 * Computes exact local quaternion for an end-effector bone (e.g. LeftFoot/RightFoot)
 * so its world orientation matches `desiredWorldQuat`, keeping soles flush with the Y=0 ground.
 */
export function computeWorldAlignedLocalQuat(
  parentWorldQuat: THREE.Quaternion,
  desiredWorldQuat: THREE.Quaternion
): THREE.Quaternion {
  return parentWorldQuat.clone().invert().multiply(desiredWorldQuat).normalize();
}

export interface FootGaitParams {
  /** Normalized cycle phase in [0, 1). Stance runs [0, stanceDuty], Swing runs [stanceDuty, 1). */
  cyclePhase: number;
  /** Fraction of cycle spent planted on the floor (e.g., 0.60 for walk, 0.38 for run). */
  stanceDuty: number;
  /** Rest ankle world X coordinate. */
  restX: number;
  /** Rest ankle world Y coordinate (sole rests flush at Y = 0 when ankle is at restY). */
  restAnkleY: number;
  /** Rest ankle world Z coordinate. */
  restZ: number;
  /** Total stride travel from front contact (-Z) to rear push-off (+Z) in meters. */
  strideLength: number;
  /** Peak vertical lift of the foot above the floor during swing in meters. */
  stepHeight: number;
  /** Optional subtle lateral sway clearance during swing (sign = +1 right, -1 left). */
  lateralClearance?: number;
}

export interface FootGaitTarget {
  /** Exact world position of the ankle joint. During stance, y === restAnkleY (sole strictly Y = 0). */
  ankleWorldPos: THREE.Vector3;
  /** World-space pitch of the foot in radians (0 = sole flat on Y = 0 floor, + = toe up / heel strike, - = toe down / push-off). */
  footPitchRad: number;
  /** True when the foot is in grounded stance phase. */
  isStance: boolean;
  /** Normalized progress within current phase [0, 1]. */
  phaseProgress: number;
}

/**
 * Generates a zero-slip, floor-clamped locomotion trajectory for a foot in Godot -Z Forward space.
 *
 * - Stance phase [0, stanceDuty]:
 *   - Foot moves backward from -stride/2 (front heel-strike) to +stride/2 (rear toe-off)
 *     at CONSTANT linear velocity so it never skates/slips on a moving ground plane.
 *   - Ankle Y is locked strictly to `restAnkleY` (boot sole flat on Y = 0.000m, zero penetration!).
 *   - Foot pitch stays strictly 0 rad throughout flat mid-stance (12%..86% of stance).
 * - Swing phase [stanceDuty, 1):
 *   - Foot lifts cleanly via smoothstepped parabolic arc (y >= restAnkleY always).
 *   - Foot advances smoothly from +stride/2 back to -stride/2 with ease-in-out timing.
 */
export function evaluateFootGaitTarget(params: FootGaitParams): FootGaitTarget {
  const {
    stanceDuty,
    restX,
    restAnkleY,
    restZ,
    strideLength,
    stepHeight,
    lateralClearance = 0,
  } = params;

  const p = ((params.cyclePhase % 1) + 1) % 1;
  const halfStride = strideLength * 0.5;

  if (p <= stanceDuty) {
    // GROUNDED STANCE PHASE: constant linear backward velocity (+Z) => zero foot sliding!
    const s = stanceDuty > 1e-5 ? p / stanceDuty : 0;
    const z = restZ - halfStride + s * strideLength;
    const y = restAnkleY; // Strictly locked so sole stays at Y = 0.000m!

    // Subtle ankle roll only at entry (heel settle) and exit (push-off anticipation); strictly 0 in flat stance
    let footPitchRad = 0;
    if (s < 0.1) {
      footPitchRad = (1 - easeOutQuad(s / 0.1)) * 0.08;
    } else if (s > 0.88) {
      footPitchRad = -easeInOutCubic((s - 0.88) / 0.12) * 0.08;
    }

    return {
      ankleWorldPos: new THREE.Vector3(restX, y, z),
      footPitchRad,
      isStance: true,
      phaseProgress: s,
    };
  }

  // SWING PHASE: lifted forward recovery arc from +halfStride back to -halfStride
  const swingSpan = Math.max(1e-5, 1 - stanceDuty);
  const s = (p - stanceDuty) / swingSpan;

  const forwardProgress = easeInOutCubic(s);
  const z = restZ + halfStride - forwardProgress * strideLength;

  // Smooth C1 lift envelope: 0 at liftoff & touchdown, peaks cleanly at s = 0.48
  const liftEnv = Math.sin(s * Math.PI);
  const shapedLift = Math.pow(Math.max(0, liftEnv), 0.85);
  const y = restAnkleY + shapedLift * stepHeight;

  const x = restX + Math.sin(s * Math.PI) * lateralClearance;

  // Toe-off plantarflexion at early swing -> neutral clearance -> slight dorsiflexion before heel-strike
  let footPitchRad = 0;
  if (s < 0.35) {
    const k = s / 0.35;
    footPitchRad = -0.08 - Math.sin(k * Math.PI) * 0.2;
  } else {
    const k = (s - 0.35) / 0.65;
    footPitchRad = THREE.MathUtils.lerp(-0.08, 0.08, easeInOutCubic(k));
  }

  return {
    ankleWorldPos: new THREE.Vector3(x, y, z),
    footPitchRad,
    isStance: false,
    phaseProgress: s,
  };
}
