import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  applyEasing,
  evaluateActionCurve,
  evaluateFootGaitTarget,
  GODOT_HUMANOID_BONES,
  simulateSpringChain,
  simulateSpringDamper1D,
  solveAnalyticalTwoBoneIK3D,
  validateGodotSkeletonHierarchy,
} from './index';
import { compileBlueprint } from '../compiler';
import { exportCompiledAssetToGLB } from '../exporter';
import { cloneBlueprint, PRESET_BLUEPRINTS } from '../presets';

function parseGlbJson(glbBytes: Uint8Array): Record<string, unknown> {
  const view = new DataView(glbBytes.buffer, glbBytes.byteOffset, glbBytes.byteLength);
  assert.equal(view.getUint32(0, true), 0x46546c67, 'GLB magic must be glTF');
  assert.equal(view.getUint32(4, true), 2, 'GLB version must be 2');
  const jsonLen = view.getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(glbBytes.subarray(20, 20 + jsonLen)));
}

test('3D analytical 2-Bone IK hits reachable targets within < 1e-4m and bends toward pole vector', () => {
  const rootWorldPos = new THREE.Vector3(0.15, 0.9, 0);
  const upperRestVec = new THREE.Vector3(0, -0.44, 0);
  const lowerRestVec = new THREE.Vector3(0, -0.42, 0);
  const parentWorldQuat = new THREE.Quaternion();
  const poleWorldDir = new THREE.Vector3(0, 0, -1); // Godot -Z forward knee pole

  const targets = [
    new THREE.Vector3(0.15, 0.12, -0.22),
    new THREE.Vector3(0.15, 0.14, 0.18),
    new THREE.Vector3(0.18, 0.25, -0.1),
  ];

  for (const targetWorldPos of targets) {
    const sol = solveAnalyticalTwoBoneIK3D({
      rootWorldPos,
      parentWorldQuat,
      upperRestVec,
      lowerRestVec,
      targetWorldPos,
      poleWorldDir,
    });

    assert.equal(sol.clamped, false, 'Target within reach must not be clamped');
    assert.ok(Math.abs(sol.upperLocalQuat.length() - 1) < 1e-5);
    assert.ok(Math.abs(sol.lowerLocalQuat.length() - 1) < 1e-5);

    // Independently verify Forward Kinematics using returned local quaternions
    const upperWorldQ = parentWorldQuat.clone().multiply(sol.upperLocalQuat);
    const midPos = rootWorldPos.clone().add(upperRestVec.clone().applyQuaternion(upperWorldQ));
    const lowerWorldQ = upperWorldQ.clone().multiply(sol.lowerLocalQuat);
    const endPos = midPos.clone().add(lowerRestVec.clone().applyQuaternion(lowerWorldQ));

    assert.ok(
      endPos.distanceTo(targetWorldPos) < 1e-4,
      `FK end position error ${endPos.distanceTo(targetWorldPos)} exceeded 1e-4m`
    );
    assert.ok(sol.endWorldPos.distanceTo(endPos) < 1e-5);
    assert.ok(sol.midWorldPos.distanceTo(midPos) < 1e-5);

    // Knee must bend toward the -Z forward pole relative to hip-ankle chord midpoint
    const chordMid = rootWorldPos.clone().add(targetWorldPos).multiplyScalar(0.5);
    const bendOffset = midPos.clone().sub(chordMid);
    assert.ok(bendOffset.dot(poleWorldDir) > 0.01, 'Knee must bend forward toward -Z pole');
  }

  // Hyperextension beyond total limb reach must clamp safely without NaN
  const farTarget = new THREE.Vector3(0.15, -2.5, -1.5);
  const clampedSol = solveAnalyticalTwoBoneIK3D({
    rootWorldPos,
    parentWorldQuat,
    upperRestVec,
    lowerRestVec,
    targetWorldPos: farTarget,
    poleWorldDir,
  });
  assert.equal(clampedSol.clamped, true);
  assert.ok(Number.isFinite(clampedSol.upperLocalQuat.x));
  assert.ok(Number.isFinite(clampedSol.lowerLocalQuat.w));
});

test('Godot 4.x standard skeleton hierarchy validates humanoid, quadruped, knight cape, and tree rigs', () => {
  // 1. Robot Guardian (Humanoid)
  const robot = compileBlueprint(PRESET_BLUEPRINTS[0].blueprint);
  assert.ok(robot.builtSkeleton, 'Robot must have a built skeleton');
  const robotAudit = validateGodotSkeletonHierarchy(robot.builtSkeleton!);
  assert.equal(robotAudit.valid, true, `Robot skeleton issues: ${robotAudit.issues.join('; ')}`);
  assert.equal(robotAudit.isGodotHumanoidStandard, true);
  assert.equal(robotAudit.hasCleanSpineChain, true);
  assert.equal(robotAudit.hasSymmetricLimbs, true);

  // Verify exact canonical Godot 4.x chain Root -> Hips -> Spine -> Chest -> Neck -> Head
  const root = robot.builtSkeleton!.boneMap.get(GODOT_HUMANOID_BONES.root);
  const hips = robot.builtSkeleton!.boneMap.get(GODOT_HUMANOID_BONES.hips);
  const spine = robot.builtSkeleton!.boneMap.get(GODOT_HUMANOID_BONES.spine);
  const chest = robot.builtSkeleton!.boneMap.get(GODOT_HUMANOID_BONES.chest);
  const neck = robot.builtSkeleton!.boneMap.get(GODOT_HUMANOID_BONES.neck);
  const head = robot.builtSkeleton!.boneMap.get(GODOT_HUMANOID_BONES.head);
  assert.ok(root && hips && spine && chest && neck && head);
  assert.equal(hips.parent, root);
  assert.equal(spine.parent, hips);
  assert.equal(chest.parent, spine);
  assert.equal(neck.parent, chest);
  assert.equal(head.parent, neck);
  assert.ok(robot.builtSkeleton!.boneMap.has('LeftUpperLeg'));
  assert.ok(robot.builtSkeleton!.boneMap.has('RightUpperLeg'));
  assert.ok(robot.builtSkeleton!.boneMap.has('LeftUpperArm'));
  assert.ok(robot.builtSkeleton!.boneMap.has('RightUpperArm'));
  assert.ok(robot.builtSkeleton!.boneMap.has('Antenna_01'));
  assert.ok(robot.builtSkeleton!.boneMap.has('Antenna_02'));
  robot.dispose();

  // 2. Knight variant with multi-segment Cape_01..03 secondary spring chain
  const knightBp = cloneBlueprint(PRESET_BLUEPRINTS[0].blueprint);
  knightBp.archetypeParams.variant = 'knight';
  knightBp.archetypeParams.hasBackpackOrWings = true;
  const knight = compileBlueprint(knightBp);
  assert.ok(knight.builtSkeleton!.boneMap.has('Cape_01'));
  assert.ok(knight.builtSkeleton!.boneMap.has('Cape_02'));
  assert.ok(knight.builtSkeleton!.boneMap.has('Cape_03'));
  assert.equal(validateGodotSkeletonHierarchy(knight.builtSkeleton!).valid, true);
  knight.dispose();

  // 3. Quadruped Stalker (4 symmetric legs + Tail_01..03)
  const quad = compileBlueprint(PRESET_BLUEPRINTS[1].blueprint);
  const quadAudit = validateGodotSkeletonHierarchy(quad.builtSkeleton!);
  assert.equal(quadAudit.valid, true, `Quadruped skeleton issues: ${quadAudit.issues.join('; ')}`);
  assert.equal(quadAudit.hasCleanSpineChain, true);
  assert.equal(quadAudit.hasSymmetricLimbs, true);
  assert.ok(quad.builtSkeleton!.boneMap.has('Tail_01'));
  assert.ok(quad.builtSkeleton!.boneMap.has('Tail_02'));
  assert.ok(quad.builtSkeleton!.boneMap.has('Tail_03'));
  quad.dispose();

  // 4. Stylized Tree
  const tree = compileBlueprint(PRESET_BLUEPRINTS[2].blueprint);
  const treeAudit = validateGodotSkeletonHierarchy(tree.builtSkeleton!);
  assert.equal(treeAudit.valid, true);
  assert.ok(tree.builtSkeleton!.boneMap.has('Root'));
  assert.ok(tree.builtSkeleton!.boneMap.has('Trunk_01'));
  assert.ok(tree.builtSkeleton!.boneMap.has('Canopy_01'));
  tree.dispose();
});

test('2-Bone IK walk & run cycles keep planted feet grounded at Y=0 with zero floor penetration and zero stance skating', () => {
  const verifyGroundedGait = (presetIndex: number, clipName: string, footBoneNames: string[]) => {
    const compiled = compileBlueprint(PRESET_BLUEPRINTS[presetIndex].blueprint);
    const skel = compiled.builtSkeleton!;
    const clip = compiled.animations.find((c) => c.name === clipName);
    assert.ok(clip, `Preset ${presetIndex} must contain clip "${clipName}"`);

    // Measure rest ankle height above floor (mesh minY === 0 at rest pose => restAnkleY === boot sole thickness)
    compiled.rootGroup.updateMatrixWorld(true);
    const restAnkleY = new Map<string, number>();
    for (const fn of footBoneNames) {
      const bone = skel.boneMap.get(fn)!;
      assert.ok(bone, `Foot bone ${fn} must exist`);
      const p = new THREE.Vector3();
      bone.getWorldPosition(p);
      restAnkleY.set(fn, p.y);
    }

    const mixer = new THREE.AnimationMixer(compiled.rootGroup);
    const action = mixer.clipAction(clip);
    action.play();

    const samples = 48;
    for (const fn of footBoneNames) {
      const bone = skel.boneMap.get(fn)!;
      const soleOffset = restAnkleY.get(fn)!;
      const soleYs: number[] = [];
      const soleZs: number[] = [];

      for (let i = 0; i <= samples; i++) {
        const t = (i / samples) * clip.duration;
        mixer.setTime(t);
        compiled.rootGroup.updateMatrixWorld(true);
        const p = new THREE.Vector3();
        bone.getWorldPosition(p);
        soleYs.push(p.y - soleOffset);
        soleZs.push(p.z);
      }

      const minSoleY = Math.min(...soleYs);
      const maxSoleY = Math.max(...soleYs);
      const groundedSamples = soleYs.filter((y) => Math.abs(y) <= 0.012);

      // 1. Zero floor penetration
      assert.ok(
        minSoleY >= -0.015,
        `${PRESET_BLUEPRINTS[presetIndex].id}/${clipName}/${fn}: foot penetrated floor (minSoleY=${minSoleY.toFixed(4)}m)`
      );
      // 2. Substantial grounded stance phase at Y = 0
      assert.ok(
        groundedSamples.length >= Math.floor(samples * 0.35),
        `${PRESET_BLUEPRINTS[presetIndex].id}/${clipName}/${fn}: insufficient grounded stance samples (${groundedSamples.length}/${samples})`
      );
      // 3. Clear swing lift off the floor
      assert.ok(
        maxSoleY >= 0.045,
        `${PRESET_BLUEPRINTS[presetIndex].id}/${clipName}/${fn}: swing lift too low (maxSoleY=${maxSoleY.toFixed(4)}m)`
      );

      // 4. Constant linear stance velocity along +Z (zero skating/jitter while foot is planted)
      const stanceVelocities: number[] = [];
      for (let i = 1; i < samples; i++) {
        if (Math.abs(soleYs[i - 1]) <= 0.008 && Math.abs(soleYs[i]) <= 0.008) {
          stanceVelocities.push(soleZs[i] - soleZs[i - 1]);
        }
      }
      assert.ok(stanceVelocities.length >= 6, `${clipName}/${fn} must have contiguous flat stance frames`);
      const meanVel = stanceVelocities.reduce((a, b) => a + b, 0) / stanceVelocities.length;
      assert.ok(meanVel > 0.002, `${clipName}/${fn} planted foot must sweep backward (+Z) steadily relative to moving hips`);
      const maxVelDeviation = Math.max(...stanceVelocities.map((v) => Math.abs(v - meanVel)));
      assert.ok(
        maxVelDeviation <= meanVel * 0.45 + 0.004,
        `${clipName}/${fn} stance Z velocity jitter too high (maxDev=${maxVelDeviation.toFixed(4)}, mean=${meanVel.toFixed(4)})`
      );
    }

    compiled.dispose();
  };

  // Humanoid robot walk + run
  verifyGroundedGait(0, 'walk', ['LeftFoot', 'RightFoot']);
  verifyGroundedGait(0, 'run', ['LeftFoot', 'RightFoot']);
  // Quadruped stalker walk + run (all 4 paws)
  verifyGroundedGait(1, 'walk', ['LeftFrontFoot', 'RightFrontFoot', 'LeftRearFoot', 'RightRearFoot']);
  verifyGroundedGait(1, 'run', ['LeftFrontFoot', 'RightFrontFoot', 'LeftRearFoot', 'RightRearFoot']);
});

test('gait evaluator produces strictly flat Y stance with exact linear Z velocity', () => {
  const restAnkleY = 0.095;
  const stanceZs: number[] = [];
  for (let i = 0; i <= 10; i++) {
    const cyclePhase = (i / 10) * 0.58; // strictly inside stanceDuty=0.60
    const target = evaluateFootGaitTarget({
      cyclePhase,
      stanceDuty: 0.6,
      restX: 0.16,
      restAnkleY,
      restZ: 0,
      strideLength: 0.6,
      stepHeight: 0.14,
    });
    assert.equal(target.isStance, true);
    assert.equal(
      target.ankleWorldPos.y,
      restAnkleY,
      'Stance ankle height must remain strictly locked at restAnkleY (sole Y=0)'
    );
    stanceZs.push(target.ankleWorldPos.z);
  }
  const step0 = stanceZs[1] - stanceZs[0];
  for (let i = 2; i < stanceZs.length; i++) {
    assert.ok(
      Math.abs(stanceZs[i] - stanceZs[i - 1] - step0) < 1e-6,
      'Stance Z velocity must be mathematically constant'
    );
  }
});

test('easing curves (anticipation & overshoot) and spring-damper secondary physics chains work cleanly', () => {
  // Easing curve shape checks
  assert.ok(applyEasing('easeInBack', 0.3) < 0, 'easeInBack must dip negative for anticipation');
  assert.ok(applyEasing('easeOutBack', 0.65) > 1, 'easeOutBack must overshoot > 1 for follow-through');
  assert.equal(applyEasing('easeInOutCubic', 0), 0);
  assert.equal(applyEasing('easeInOutCubic', 1), 1);

  // Multi-phase action curve (e.g. attack_melee windup -> strike -> recovery)
  const curve = [
    { t: 0.0, value: 0, easing: 'easeInOutSine' as const },
    { t: 0.25, value: -1.0, easing: 'easeInBack' as const },
    { t: 0.5, value: 1.4, easing: 'easeOutBack' as const },
    { t: 1.0, value: 0, easing: 'easeInOutCubic' as const },
  ];
  assert.ok(evaluateActionCurve(0.25, curve) < -0.95);
  assert.ok(evaluateActionCurve(0.5, curve) > 1.35);
  assert.equal(evaluateActionCurve(1.0, curve), 0);

  // Spring-damper periodic loop closure + non-trivial dynamic response
  const samples = 40;
  const dt = 1.0 / samples;
  const driver = Array.from({ length: samples + 1 }, (_, i) => Math.sin((i / samples) * Math.PI * 2));
  const zeros = Array.from({ length: samples + 1 }, () => 0);
  const springOut = simulateSpringDamper1D(driver, dt, {
    stiffness: 95,
    damping: 8,
    substeps: 4,
    loop: true,
  });
  assert.equal(springOut.length, samples + 1);
  assert.ok(Math.abs(springOut[0] - springOut[samples]) < 1e-4, 'Looping spring-damper must close seamlessly');
  assert.ok(Math.max(...springOut.map(Math.abs)) > 0.3, 'Spring-damper must respond visibly to driving force');

  // Coupled multi-segment tail/cape chain exhibits traveling wave amplitude across distal segments
  const chain = simulateSpringChain(
    driver,
    zeros,
    zeros,
    dt,
    [
      { stiffness: 130, damping: 11, inertiaGain: 0.45, maxAngleRad: 1.2 },
      { stiffness: 95, damping: 9, inertiaGain: 0.55, maxAngleRad: 1.2 },
      { stiffness: 70, damping: 7.5, inertiaGain: 0.65, maxAngleRad: 1.2 },
    ],
    true
  );
  assert.equal(chain.length, 3);
  for (const seg of chain) {
    assert.ok(Math.abs(seg.pitch[0] - seg.pitch[samples]) < 1e-4, 'Each spring chain segment must close seamlessly in loop mode');
    assert.ok(Math.max(...seg.pitch.map(Math.abs)) > 0.15, 'Each segment must animate visibly');
  }

  // Verify real clips produce distinct anticipation/apex/recoil poses on robot_guardian
  const robot = compileBlueprint(PRESET_BLUEPRINTS[0].blueprint);
  const mixer = new THREE.AnimationMixer(robot.rootGroup);

  const hips = robot.builtSkeleton!.boneMap.get('Hips')!;
  const restHipsY = hips.position.y;
  const jumpClip = robot.animations.find((c) => c.name === 'jump')!;
  const jumpAction = mixer.clipAction(jumpClip);
  jumpAction.play();
  mixer.setTime(jumpClip.duration * 0.2);
  const crouchHipsY = hips.position.y;
  mixer.setTime(jumpClip.duration * 0.55);
  const apexHipsY = hips.position.y;
  assert.ok(crouchHipsY < restHipsY - 0.03, 'Jump anticipation must crouch Hips below rest height');
  assert.ok(apexHipsY > restHipsY + 0.15, 'Jump apex must elevate Hips clearly above rest height');
  jumpAction.stop();

  const hitClip = robot.animations.find((c) => c.name === 'hit_react')!;
  assert.ok(hitClip, 'robot_guardian must include hit_react clip');
  assert.ok(hitClip.tracks.some((t) => t.name === 'Chest.quaternion'));
  assert.ok(hitClip.tracks.some((t) => t.name === 'Antenna_02.quaternion'));
  robot.dispose();
});

test('dual GLB export produces (a) Full Mesh+Rig+Anim GLB and (b) pure meshless AnimationLibrary GLB even with socket gizmos attached', async () => {
  const compiled = compileBlueprint(PRESET_BLUEPRINTS[0].blueprint);

  // Simulate Viewport3D attaching debug socket visualization meshes onto socketNodes
  const fakeSocketGizmo = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.05, 0),
    new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
  );
  fakeSocketGizmo.name = 'viz_socket_debug';
  fakeSocketGizmo.userData.isSocketViz = true;
  compiled.socketNodes[0].add(fakeSocketGizmo);

  // (a) Full GLB export: meshes + skin + PBR images + animations, WITHOUT leaking fakeSocketGizmo
  const full = await exportCompiledAssetToGLB(compiled, { exportMode: 'full' });
  assert.equal(full.exportMode, 'full');
  assert.equal(full.hasMeshes, true);
  assert.equal(full.animationCount, compiled.animations.length);
  const fullJson = parseGlbJson(full.glbBytes);
  const fullMeshes = (fullJson.meshes as Array<{ name?: string }>) ?? [];
  const fullNodes = (fullJson.nodes as Array<{ name?: string }>) ?? [];
  assert.ok(fullMeshes.length >= 1, 'Full GLB must include meshes');
  assert.ok(!fullNodes.some((n) => n.name === 'viz_socket_debug'), 'Viewport debug socket gizmos must never leak into full GLB');
  assert.equal(fakeSocketGizmo.parent, compiled.socketNodes[0], 'Debug gizmo must be restored after export');

  // (b) AnimationLibrary GLB export: ZERO meshes, ZERO materials, ZERO images, exact Godot 4.x bones + all AnimationClips
  const animLib = await exportCompiledAssetToGLB(compiled, { exportMode: 'animation_library' });
  assert.equal(animLib.exportMode, 'animation_library');
  assert.equal(animLib.hasMeshes, false);
  assert.equal(animLib.animationCount, compiled.animations.length);
  assert.equal(animLib.boneCount, compiled.builtSkeleton!.bones.length);
  assert.ok(animLib.byteLength < full.byteLength * 0.5, 'Meshless AnimationLibrary GLB must be drastically smaller than full GLB');

  const libJson = parseGlbJson(animLib.glbBytes);
  assert.equal((libJson.meshes as unknown[] | undefined)?.length ?? 0, 0, 'AnimationLibrary GLB must have 0 meshes');
  assert.equal((libJson.materials as unknown[] | undefined)?.length ?? 0, 0, 'AnimationLibrary GLB must have 0 materials');
  assert.equal((libJson.images as unknown[] | undefined)?.length ?? 0, 0, 'AnimationLibrary GLB must have 0 embedded images');
  assert.equal((libJson.skins as unknown[] | undefined)?.length ?? 0, 0, 'AnimationLibrary GLB must have 0 skins');

  const libNodes = (libJson.nodes as Array<{ name?: string }>) ?? [];
  const libNodeNames = new Set(libNodes.map((n) => n.name));
  for (const boneName of ['Root', 'Hips', 'Spine', 'Chest', 'Neck', 'Head', 'LeftUpperLeg', 'RightFoot']) {
    assert.ok(libNodeNames.has(boneName), `AnimationLibrary GLB must contain Godot 4.x bone "${boneName}"`);
  }
  assert.ok(!libNodeNames.has('viz_socket_debug'), 'AnimationLibrary GLB must not contain viewport gizmos');

  const libAnims = (libJson.animations as Array<{ name?: string; channels?: Array<{ target?: { node?: number } }> }>) ?? [];
  assert.equal(libAnims.length, compiled.animations.length, 'AnimationLibrary GLB must contain every AnimationClip');
  for (const anim of libAnims) {
    assert.ok(anim.channels && anim.channels.length >= 4, `Clip "${anim.name}" must have valid node channels`);
    for (const ch of anim.channels!) {
      assert.ok(
        typeof ch.target?.node === 'number' && ch.target.node >= 0 && ch.target.node < libNodes.length,
        `Channel target node in "${anim.name}" must reference a valid bone node`
      );
    }
  }

  fakeSocketGizmo.geometry.dispose();
  (fakeSocketGizmo.material as THREE.Material).dispose();
  compiled.dispose();
});
