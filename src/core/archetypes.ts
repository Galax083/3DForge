import * as THREE from 'three';
import type { AssetBlueprint, DetailLevel, PartSpec, SocketSpec } from './blueprint';
import { carveRecess, performCSG } from './csg';
import {
  applyModifiers,
  createLinearArrayGeometry,
  createRadialArrayGeometry,
  mergeCleanGeometries,
  mirrorGeometryX,
} from './modifiers';
import { SeededRandom } from './prng';
import {
  applyCoherentBoxUVs,
  buildPrimitiveGeometry,
  createBeveledBoxGeometry,
  createExtrudedPolygonGeometry,
  createLatheProfileGeometry,
  createSplineTubeGeometry,
  detailSegments,
  ensureCleanGeometry,
} from './primitives';
import type { BoneDefinition } from './rigging';

/**
 * Production High-Level Parametric Archetype Generators + Declarative Custom Parts Compiler.
 * Uses true 3D omnidirectional bevels, watertight Lathe profiles, Bishop-frame 3D spline extrusions,
 * controlled 3D Simplex / Ridged Simplex sculpting, and watertight BSP CSG recesses/cutouts.
 * Every archetype faces -Z Forward, Y-Up, with semantic PBR slots, Skeleton3D bones, and Godot sockets.
 */

export interface ProceduralPartOutput {
  name: string;
  geometry: THREE.BufferGeometry;
  materialKey: string;
  boneName?: string;
  godotSuffix?: string;
}

export interface ArchetypeBuildOutput {
  parts: ProceduralPartOutput[];
  bones: BoneDefinition[];
  sockets: SocketSpec[];
}

function addPart(
  list: ProceduralPartOutput[],
  name: string,
  geo: THREE.BufferGeometry,
  materialKey: string,
  boneName?: string,
  pos?: [number, number, number],
  rotDeg?: [number, number, number]
): void {
  const g = geo.clone();
  if (rotDeg) {
    g.rotateX(THREE.MathUtils.degToRad(rotDeg[0]));
    g.rotateY(THREE.MathUtils.degToRad(rotDeg[1]));
    g.rotateZ(THREE.MathUtils.degToRad(rotDeg[2]));
  }
  if (pos) {
    g.translate(pos[0], pos[1], pos[2]);
  }
  list.push({ name, geometry: ensureCleanGeometry(g), materialKey, boneName });
}

function addMirroredPart(
  list: ProceduralPartOutput[],
  baseName: string,
  geo: THREE.BufferGeometry,
  materialKey: string,
  godotBoneSuffix: string | undefined,
  pos: [number, number, number],
  rotDeg?: [number, number, number]
): void {
  // Right-handed Y-Up, -Z Forward => character's RIGHT is +X, character's LEFT is -X
  const resolveSideBone = (side: 'Right' | 'Left'): string | undefined => {
    if (!godotBoneSuffix) return undefined;
    // If bone is a central non-sided bone (e.g. 'Chest', 'Head', 'Hips', 'Root'), keep exact name
    if (
      godotBoneSuffix === 'Root' ||
      godotBoneSuffix === 'Hips' ||
      godotBoneSuffix === 'Spine' ||
      godotBoneSuffix === 'Chest' ||
      godotBoneSuffix === 'Neck' ||
      godotBoneSuffix === 'Head'
    ) {
      return godotBoneSuffix;
    }
    return `${side}${godotBoneSuffix}`;
  };

  const rightGeo = geo.clone();
  if (rotDeg) {
    rightGeo.rotateX(THREE.MathUtils.degToRad(rotDeg[0]));
    rightGeo.rotateY(THREE.MathUtils.degToRad(rotDeg[1]));
    rightGeo.rotateZ(THREE.MathUtils.degToRad(rotDeg[2]));
  }
  rightGeo.translate(Math.abs(pos[0]), pos[1], pos[2]);
  list.push({
    name: `${baseName}_r`,
    geometry: ensureCleanGeometry(rightGeo),
    materialKey,
    boneName: resolveSideBone('Right'),
  });

  const leftGeo = mirrorGeometryX(rightGeo);
  list.push({
    name: `${baseName}_l`,
    geometry: leftGeo,
    materialKey,
    boneName: resolveSideBone('Left'),
  });
}

/**
 * 1. HUMANOID MODULAR (Robot Guardian / Armored Knight / Hover Drone)
 * - True 3D omnidirectional beveled armor plates
 * - Watertight CSG-recessed chest reactor socket & helmet visor bay
 * - Lathe-turned hydraulic waist turbine, neck collar, reactor bezel, and bell thruster nozzles
 * - 3D spline-extruded shoulder power conduits, forearm hydraulic hoses, and comms antenna
 */
function buildHumanoidArchetype(bp: AssetBlueprint, rng: SeededRandom): ArchetypeBuildOutput {
  const p = bp.archetypeParams;
  const dl = bp.detailLevel;
  const variant = p.variant ?? 'robot';
  const bulk = p.bulk;
  const limbLen = p.limbLength;
  const headScale = p.headScale;
  const seg = detailSegments(dl, 10, 16, 24);
  const bSeg = detailSegments(dl, 1, 2, 3);
  const tubeSeg = detailSegments(dl, 8, 12, 16);

  const parts: ProceduralPartOutput[] = [];
  const sockets: SocketSpec[] = [];

  if (variant === 'drone') {
    const coreR = 0.34 * bulk;
    let hull = createLatheProfileGeometry(
      [
        [0.005, -coreR * 0.88],
        [coreR * 0.55, -coreR * 0.82],
        [coreR * 0.96, -coreR * 0.25],
        [coreR, 0.04],
        [coreR * 0.88, coreR * 0.55],
        [coreR * 0.45, coreR * 0.88],
        [0.005, coreR * 0.94],
      ],
      seg
    );
    if (p.csgCutouts) {
      const eyeCutter = new THREE.CylinderGeometry(0.145, 0.145, 0.22, 10);
      eyeCutter.rotateX(Math.PI / 2);
      hull = carveRecess(hull, eyeCutter, [0, 0.02, -coreR * 0.86]);
      eyeCutter.dispose();
    }
    addPart(parts, 'drone_hull', hull, 'primary', 'Hips', [0, 1.15, 0]);

    const collar = createBeveledBoxGeometry(coreR * 2.1, 0.14, coreR * 1.9, 0.035, bSeg);
    addPart(parts, 'drone_chassis_ring', collar, 'secondary', 'Chest', [0, 1.12, 0]);

    // Forward Lathe optic bezel (-Z)
    const eyeHousing = createLatheProfileGeometry(
      [
        [0.08, -0.09],
        [0.165, -0.09],
        [0.165, 0.02],
        [0.14, 0.09],
        [0.11, 0.09],
        [0.11, -0.04],
      ],
      seg
    );
    eyeHousing.rotateX(Math.PI / 2);
    addPart(parts, 'drone_eye_housing', eyeHousing, 'metal', 'Head', [0, 1.17, -coreR * 0.9]);

    const eyeLens = new THREE.SphereGeometry(0.105, seg, Math.floor(seg * 0.75));
    addPart(parts, 'drone_eye_lens', eyeLens, 'emissive', 'Head', [0, 1.17, -coreR * 0.98]);

    // Twin Lathe-profiled lateral engine nacelles
    const nacelle = createLatheProfileGeometry(
      [
        [0.08, -0.22],
        [0.135, -0.18],
        [0.155, 0.0],
        [0.14, 0.16],
        [0.165, 0.22],
        [0.09, 0.22],
      ],
      seg
    );
    nacelle.rotateX(Math.PI / 2);
    addMirroredPart(parts, 'drone_nacelle', nacelle, 'accent', 'UpperArm', [coreR * 1.38, 1.14, 0.05]);

    const thrusterGlow = new THREE.CylinderGeometry(0.082, 0.082, 0.04, seg);
    thrusterGlow.rotateX(Math.PI / 2);
    addMirroredPart(parts, 'drone_thruster_glow', thrusterGlow, 'emissive', 'UpperArm', [coreR * 1.38, 1.14, 0.26]);

    // Curved spline power cable connecting hull to nacelles
    const cable = createSplineTubeGeometry(
      [
        [coreR * 0.72, 1.12, 0.14],
        [coreR * 1.05, 1.04, 0.18],
        [coreR * 1.32, 1.12, 0.12],
      ],
      [0.026, 0.022, 0.024],
      tubeSeg,
      8
    );
    addMirroredPart(parts, 'drone_power_cable', cable, 'metal', 'Chest', [0, 0, 0]);

    const fin = createExtrudedPolygonGeometry(
      [[-0.03, -0.22], [0.03, -0.22], [0.02, 0.24], [-0.02, 0.16]],
      0.26,
      0.012,
      bSeg
    );
    addMirroredPart(parts, 'drone_fin', fin, 'secondary', 'Chest', [coreR * 0.85, 1.36, 0.12], [12, 0, -18]);

    const ant1 = createSplineTubeGeometry(
      [[0, 0, 0], [0, 0.1, 0.02], [0, 0.18, 0.04]],
      [0.022, 0.017, 0.014],
      tubeSeg,
      8
    );
    addPart(parts, 'drone_antenna_01', ant1, 'metal', 'Antenna_01', [0.1, 1.44, 0.08]);

    const ant2 = createSplineTubeGeometry(
      [[0, 0, 0], [0, 0.09, 0.03], [0, 0.17, 0.07]],
      [0.014, 0.01, 0.006],
      tubeSeg,
      8
    );
    addPart(parts, 'drone_antenna_02', ant2, 'metal', 'Antenna_02', [0.1, 1.62, 0.12]);

    const bones: BoneDefinition[] = [
      { name: 'Root', worldPosition: [0, 0, 0] },
      { name: 'Hips', parent: 'Root', worldPosition: [0, 1.15, 0] },
      { name: 'Spine', parent: 'Hips', worldPosition: [0, 1.15, 0] },
      { name: 'Chest', parent: 'Spine', worldPosition: [0, 1.15, 0] },
      { name: 'Neck', parent: 'Chest', worldPosition: [0, 1.16, -coreR * 0.45] },
      { name: 'Head', parent: 'Neck', worldPosition: [0, 1.17, -coreR * 0.8] },
      { name: 'RightUpperArm', parent: 'Chest', worldPosition: [coreR * 1.2, 1.14, 0] },
      { name: 'LeftUpperArm', parent: 'Chest', worldPosition: [-coreR * 1.2, 1.14, 0] },
      { name: 'Antenna_01', parent: 'Chest', worldPosition: [0.1, 1.44, 0.08] },
      { name: 'Antenna_02', parent: 'Antenna_01', worldPosition: [0.1, 1.62, 0.12] },
    ];
    sockets.push(
      { name: 'socket_muzzle', boneName: 'Head', position: [0, 1.0, -coreR * 1.15], rotationDeg: [0, 0, 0] },
      { name: 'socket_top', boneName: 'Chest', position: [0, 1.52, 0], rotationDeg: [0, 0, 0] }
    );
    return { parts, bones, sockets };
  }

  // Standard Humanoid Proportions (calibrated around ~1.88m before targetHeightMeters normalization)
  const footH = 0.115;
  const shinH = 0.42 * limbLen;
  const thighH = 0.42 * limbLen;
  const hipY = footH + shinH + thighH;
  const torsoH = 0.48;
  const chestY = hipY + torsoH * 0.62;
  const neckY = hipY + torsoH + 0.04;
  const headY = neckY + 0.175 * headScale;
  const shoulderX = (0.28 + 0.04 * bulk) * bulk;
  const shoulderY = hipY + torsoH - 0.05;
  const hipX = 0.135 * bulk;

  // Deterministic seed-driven silhouette variation
  const crestTilt = rng.range(-12, 12);
  const chestDepthBias = rng.range(-0.02, 0.03);
  const pauldronScale = rng.range(0.94, 1.15);
  const visorHeight = rng.range(0.058, 0.082);

  // Pelvis & beveled armored waist belt
  const pelvisGeo = createBeveledBoxGeometry(0.33 * bulk, 0.17, 0.25 * bulk, 0.036, bSeg);
  addPart(parts, 'pelvis_block', pelvisGeo, 'secondary', 'Hips', [0, hipY, 0]);

  const beltBuckle = createBeveledBoxGeometry(0.115, 0.095, 0.065, 0.018, bSeg);
  addPart(parts, 'belt_buckle', beltBuckle, 'accent', 'Hips', [0, hipY + 0.02, -0.13 * bulk]);

  // Lathe-turned ribbed hydraulic waist turbine column
  const waistProfile: [number, number][] = [
    [0.125 * bulk, -0.1],
    [0.132 * bulk, -0.075],
    [0.102 * bulk, -0.055],
    [0.122 * bulk, -0.025],
    [0.098 * bulk, 0.0],
    [0.122 * bulk, 0.025],
    [0.104 * bulk, 0.055],
    [0.13 * bulk, 0.085],
    [0.118 * bulk, 0.1],
  ];
  const waistGeo = createLatheProfileGeometry(waistProfile, seg);
  addPart(parts, 'waist_turbine', waistGeo, 'metal', 'Spine', [0, hipY + 0.145, 0]);

  // Sculpted 3D-Beveled Chest Cuirass with watertight CSG reactor core recess on -Z front
  const chestDepth = (0.31 + chestDepthBias) * bulk;
  let chestGeo = applyModifiers(
    createBeveledBoxGeometry(0.47 * bulk, 0.35, chestDepth, 0.048, p.csgCutouts ? 1 : bSeg),
    [{ type: 'taper', axis: 'y', amount: 0.16 }],
    bp.seed + 3
  );
  if (p.csgCutouts) {
    // Carve an octagonal/cylindrical recessed reactor bay into the -Z front chest plate
    const coreCavity = new THREE.CylinderGeometry(0.086, 0.076, 0.14, 10);
    coreCavity.rotateX(Math.PI / 2);
    chestGeo = carveRecess(chestGeo, coreCavity, [0, 0.015, -chestDepth * 0.48]);
    coreCavity.dispose();
  }
  addPart(parts, 'chest_armor', chestGeo, 'primary', 'Chest', [0, chestY + 0.04, -0.01]);

  // Beveled front pectoral plates flanking the recessed reactor
  const pecPlate = createBeveledBoxGeometry(0.155 * bulk, 0.17, 0.075, 0.022, bSeg);
  addMirroredPart(parts, 'chest_plate', pecPlate, 'accent', 'Chest', [0.135 * bulk, chestY + 0.065, -0.155 * bulk], [8, -10, 0]);

  // Lathe-turned recessed Reactor Bezel Ring + glowing core seated inside the CSG chest pocket
  const coreRing = createLatheProfileGeometry(
    [
      [0.052, -0.032],
      [0.082, -0.032],
      [0.088, -0.008],
      [0.078, 0.024],
      [0.064, 0.032],
      [0.052, 0.026],
    ],
    seg
  );
  coreRing.rotateX(Math.PI / 2);
  addPart(parts, 'chest_core_housing', coreRing, 'metal', 'Chest', [0, chestY + 0.055, -chestDepth * 0.51]);

  const coreGem = createLatheProfileGeometry(
    [
      [0.002, -0.026],
      [0.052, -0.02],
      [0.054, 0.008],
      [0.038, 0.028],
      [0.002, 0.032],
    ],
    seg
  );
  coreGem.rotateX(Math.PI / 2);
  addPart(parts, 'chest_core_emissive', coreGem, 'emissive', 'Chest', [0, chestY + 0.055, -chestDepth * 0.525]);

  // Lathe-turned tiered armored neck collar
  const collar = createLatheProfileGeometry(
    [
      [0.175 * bulk, -0.045],
      [0.168 * bulk, -0.015],
      [0.145 * bulk, 0.005],
      [0.152 * bulk, 0.035],
      [0.128 * bulk, 0.05],
    ],
    seg
  );
  addPart(parts, 'collar_ring', collar, 'secondary', 'Neck', [0, neckY - 0.015, 0]);

  // Sculpted 3D-Beveled Helmet with watertight CSG Visor Recess facing -Z
  const helmW = 0.25 * headScale;
  const helmH = 0.26 * headScale;
  const helmD = 0.28 * headScale;
  let helmetMain = applyModifiers(
    createBeveledBoxGeometry(helmW, helmH, helmD, 0.048, p.csgCutouts ? 1 : bSeg),
    [{ type: 'taper', axis: 'y', amount: -0.09 }],
    bp.seed + 7
  );
  if (p.csgCutouts) {
    // Carve an armored visor recess across the -Z faceplate
    const visorCutter = new THREE.BoxGeometry(0.205 * headScale, (visorHeight + 0.016) * headScale, 0.11 * headScale);
    helmetMain = carveRecess(helmetMain, visorCutter, [0, 0.018 * headScale, -helmD * 0.47]);
    visorCutter.dispose();
  }
  addPart(parts, 'helmet_shell', helmetMain, 'primary', 'Head', [0, headY, -0.01]);

  // Curved beveled Visor seated inside the CSG pocket facing -Z
  const visorGeo = createBeveledBoxGeometry(0.195 * headScale, visorHeight * headScale, 0.052, 0.014, bSeg);
  addPart(parts, 'helmet_visor', visorGeo, 'emissive', 'Head', [0, headY + 0.018 * headScale, -0.128 * headScale]);

  // Sculpted Chin guard / mandible facing -Z
  const chinGeo = createBeveledBoxGeometry(0.165 * headScale, 0.08 * headScale, 0.105 * headScale, 0.022, bSeg);
  addPart(parts, 'helmet_chin', chinGeo, 'secondary', 'Head', [0, headY - 0.086 * headScale, -0.108 * headScale]);

  // Lathe-turned side ear comms pods
  const earPod = createLatheProfileGeometry(
    [
      [0.058 * headScale, -0.026],
      [0.062 * headScale, 0.0],
      [0.048 * headScale, 0.02],
      [0.032 * headScale, 0.032],
    ],
    seg
  );
  earPod.rotateZ(-Math.PI / 2);
  addMirroredPart(parts, 'helmet_comms', earPod, 'accent', 'Head', [0.136 * headScale, headY, 0]);

  // Head Crest + 2-Segment Spring-Damper 3D Spline Antenna
  const antBasePos: [number, number, number] = [0.14 * headScale, headY + 0.05 * headScale, 0.02];
  const antMidPos: [number, number, number] = [0.165 * headScale, headY + 0.175 * headScale, 0.055];
  if (p.hasTailOrAntenna) {
    const crestGeo = createExtrudedPolygonGeometry(
      [[-0.02, -0.08], [0.02, -0.08], [0.016, 0.145], [-0.016, 0.11]],
      0.21,
      0.01,
      bSeg
    );
    addPart(parts, 'helmet_crest', crestGeo, 'accent', 'Head', [0, headY + 0.145 * headScale, 0.01], [crestTilt, 0, 0]);

    const antennaLower = createSplineTubeGeometry(
      [
        antBasePos,
        [(antBasePos[0] + antMidPos[0]) * 0.5, (antBasePos[1] + antMidPos[1]) * 0.5, (antBasePos[2] + antMidPos[2]) * 0.5],
        antMidPos,
      ],
      [0.015, 0.012, 0.01],
      Math.max(6, Math.floor(tubeSeg * 0.6)),
      8
    );
    addPart(parts, 'head_antenna_01', antennaLower, 'metal', 'Antenna_01');

    const antennaUpper = createSplineTubeGeometry(
      [
        antMidPos,
        [antMidPos[0] + 0.012, antMidPos[1] + 0.075, antMidPos[2] + 0.022],
        [antMidPos[0] + 0.022, antMidPos[1] + 0.15, antMidPos[2] + 0.052],
      ],
      [0.01, 0.007, 0.0045],
      Math.max(6, Math.floor(tubeSeg * 0.6)),
      7
    );
    addPart(parts, 'head_antenna_02', antennaUpper, 'metal', 'Antenna_02');
  }

  // Optional Knight Segmented Spring-Damper Cape (+Z back)
  const hasCape = variant === 'knight';
  if (hasCape) {
    const capeTopY = chestY + 0.16;
    const capeZ = 0.21 * bulk;
    const cape1 = createBeveledBoxGeometry(0.42 * bulk, 0.26, 0.026, 0.008, 1);
    addPart(parts, 'cape_seg_01', cape1, 'accent', 'Cape_01', [0, capeTopY - 0.13, capeZ + 0.02], [8, 0, 0]);
    const cape2 = createBeveledBoxGeometry(0.47 * bulk, 0.28, 0.024, 0.008, 1);
    addPart(parts, 'cape_seg_02', cape2, 'accent', 'Cape_02', [0, capeTopY - 0.39, capeZ + 0.06], [10, 0, 0]);
    const cape3 = createBeveledBoxGeometry(0.52 * bulk, 0.28, 0.022, 0.008, 1);
    addPart(parts, 'cape_seg_03', cape3, 'accent', 'Cape_03', [0, capeTopY - 0.65, capeZ + 0.11], [12, 0, 0]);
  }

  // Optional Backpack Thruster Pack (+Z back) with Lathe Bell Nozzles & 3D Spline Power Conduits
  if (p.hasBackpackOrWings && !hasCape) {
    const packGeo = createBeveledBoxGeometry(0.31 * bulk, 0.33, 0.165, 0.034, bSeg);
    addPart(parts, 'jetpack_body', packGeo, 'secondary', 'Chest', [0, chestY + 0.045, 0.205 * bulk]);

    // Lathe bell-shaped rocket thruster nozzles
    const nozzle = createLatheProfileGeometry(
      [
        [0.072, -0.075],
        [0.062, -0.03],
        [0.044, 0.01],
        [0.052, 0.045],
        [0.046, 0.07],
      ],
      seg
    );
    addMirroredPart(parts, 'jetpack_nozzle', nozzle, 'metal', 'Chest', [0.09 * bulk, chestY - 0.14, 0.215 * bulk], [12, 0, 0]);

    const nozzleGlow = new THREE.CylinderGeometry(0.044, 0.044, 0.025, seg);
    addMirroredPart(parts, 'jetpack_glow', nozzleGlow, 'emissive', 'Chest', [0.09 * bulk, chestY - 0.205, 0.228 * bulk], [12, 0, 0]);

    // 3D Spline-extruded armored power hoses curving from backpack over clavicles into chest
    const powerHose = createSplineTubeGeometry(
      [
        [0.115 * bulk, chestY + 0.17, 0.19 * bulk],
        [0.175 * bulk, chestY + 0.245, 0.05 * bulk],
        [0.155 * bulk, chestY + 0.205, -0.08 * bulk],
        [0.11 * bulk, chestY + 0.125, -0.14 * bulk],
      ],
      [0.024, 0.02, 0.02, 0.022],
      tubeSeg,
      8,
      'cubic_bezier',
      { fluteCount: 6, fluteDepth: 0.08 }
    );
    addMirroredPart(parts, 'torso_power_hose', powerHose, 'metal', 'Chest', [0, 0, 0]);
  }

  // Shoulders & Sculpted Curved Pauldrons
  const clavicleX = shoulderX * 0.62;
  const shoulderBall = createLatheProfileGeometry(
    [
      [0.004, -0.088 * bulk],
      [0.076 * bulk, -0.06 * bulk],
      [0.09 * bulk, 0],
      [0.076 * bulk, 0.06 * bulk],
      [0.004, 0.088 * bulk],
    ],
    seg
  );
  addMirroredPart(parts, 'shoulder_joint', shoulderBall, 'metal', 'Shoulder', [shoulderX, shoulderY, 0]);

  if (p.hasPauldrons) {
    const pauldronGeo = applyModifiers(
      createBeveledBoxGeometry(0.19 * bulk * pauldronScale, 0.165 * pauldronScale, 0.25 * bulk, 0.038, bSeg),
      [
        { type: 'taper', axis: 'y', amount: -0.2 },
        { type: 'bend', axis: 'x', angleDeg: 18 },
      ],
      bp.seed + 19
    );
    addMirroredPart(parts, 'pauldron', pauldronGeo, 'accent', 'UpperArm', [shoulderX + 0.055 * bulk, shoulderY + 0.042, 0], [0, 0, -14]);
  }

  // Arms: Lathe Hydraulic Upper Arm, Elbow Joint, Beveled Forearm Gauntlet, Spline Cable, Hand
  const upperArmLen = 0.28 * limbLen;
  const foreArmLen = 0.27 * limbLen;
  const elbowY = shoulderY - upperArmLen;
  const wristY = elbowY - foreArmLen;
  const armX = shoulderX + 0.038 * bulk;

  const upperArmGeo = createLatheProfileGeometry(
    [
      [0.054 * bulk, -upperArmLen * 0.5],
      [0.064 * bulk, -upperArmLen * 0.34],
      [0.058 * bulk, 0],
      [0.07 * bulk, upperArmLen * 0.34],
      [0.062 * bulk, upperArmLen * 0.5],
    ],
    seg
  );
  addMirroredPart(parts, 'upper_arm', upperArmGeo, 'secondary', 'UpperArm', [armX, shoulderY - upperArmLen * 0.5, 0]);

  const elbowJoint = new THREE.SphereGeometry(0.06 * bulk, seg, Math.floor(seg * 0.75));
  addMirroredPart(parts, 'elbow_joint', elbowJoint, 'metal', 'LowerArm', [armX, elbowY, 0]);

  const forearmGeo = applyModifiers(
    createBeveledBoxGeometry(0.128 * bulk, foreArmLen, 0.14 * bulk, 0.028, bSeg),
    [{ type: 'taper', axis: 'y', amount: 0.15 }],
    bp.seed + 23
  );
  addMirroredPart(parts, 'forearm_gauntlet', forearmGeo, 'primary', 'LowerArm', [armX, elbowY - foreArmLen * 0.5, -0.01]);

  // 3D Spline hydraulic hose along outer forearm
  const armHose = createSplineTubeGeometry(
    [
      [armX + 0.058 * bulk, elbowY - 0.02, 0.04],
      [armX + 0.088 * bulk, elbowY - foreArmLen * 0.45, 0.055],
      [armX + 0.062 * bulk, wristY + 0.03, 0.025],
    ],
    [0.016, 0.014, 0.015],
    tubeSeg,
    7
  );
  addMirroredPart(parts, 'forearm_hydraulic_hose', armHose, 'metal', 'LowerArm', [0, 0, 0]);

  const handGeo = createBeveledBoxGeometry(0.088, 0.112, 0.105, 0.022, bSeg);
  addMirroredPart(parts, 'hand_fist', handGeo, 'metal', 'Hand', [armX, wristY - 0.045, -0.015]);

  // Legs: Hip Joint, Beveled Thigh Armor, Knee Guard, Sculpted Shin Greave, Hydraulic Calf Piston, Grounded Boot
  const kneeY = footH + shinH;
  const hipJoint = new THREE.SphereGeometry(0.082 * bulk, seg, Math.floor(seg * 0.75));
  addMirroredPart(parts, 'hip_joint', hipJoint, 'metal', 'UpperLeg', [hipX, hipY - 0.04, 0]);

  const thighGeo = applyModifiers(
    createBeveledBoxGeometry(0.165 * bulk, thighH * 0.94, 0.185 * bulk, 0.036, bSeg),
    [{ type: 'taper', axis: 'y', amount: 0.14 }],
    bp.seed + 31
  );
  addMirroredPart(parts, 'thigh_armor', thighGeo, 'primary', 'UpperLeg', [hipX, kneeY + thighH * 0.5, 0]);

  const kneeCap = createBeveledBoxGeometry(0.125 * bulk, 0.125, 0.115, 0.028, bSeg);
  addMirroredPart(parts, 'knee_guard', kneeCap, 'accent', 'LowerLeg', [hipX, kneeY + 0.01, -0.078 * bulk]);

  const shinGeo = applyModifiers(
    createBeveledBoxGeometry(0.15 * bulk, shinH * 0.96, 0.18 * bulk, 0.034, bSeg),
    [{ type: 'taper', axis: 'y', amount: -0.15 }],
    bp.seed + 37
  );
  addMirroredPart(parts, 'shin_greave', shinGeo, 'secondary', 'LowerLeg', [hipX, footH + shinH * 0.5, 0.01]);

  // Lathe rear calf hydraulic damper piston
  const calfPiston = createLatheProfileGeometry(
    [
      [0.022, -shinH * 0.36],
      [0.026, -shinH * 0.05],
      [0.036, 0.0],
      [0.038, shinH * 0.34],
      [0.03, shinH * 0.38],
    ],
    Math.max(8, Math.floor(seg * 0.75))
  );
  addMirroredPart(parts, 'calf_piston', calfPiston, 'metal', 'LowerLeg', [hipX, footH + shinH * 0.52, 0.105 * bulk], [-6, 0, 0]);

  // Armored Boot with forward toe cap (-Z) — bottom sole rests flush at Y = 0
  const bootGeo = createBeveledBoxGeometry(0.155 * bulk, footH, 0.29 * bulk, 0.026, bSeg);
  addMirroredPart(parts, 'armored_boot', bootGeo, 'metal', 'Foot', [hipX, footH * 0.5, -0.042 * bulk]);

  // Canonical Godot 4.x SkeletonProfileHumanoid hierarchy:
  // Root -> Hips -> Spine -> Chest -> Neck -> Head + Symmetric Left/Right Chains
  const bones: BoneDefinition[] = [
    { name: 'Root', worldPosition: [0, 0, 0] },
    { name: 'Hips', parent: 'Root', worldPosition: [0, hipY, 0] },
    { name: 'Spine', parent: 'Hips', worldPosition: [0, hipY + 0.18, 0] },
    { name: 'Chest', parent: 'Spine', worldPosition: [0, chestY, 0] },
    { name: 'Neck', parent: 'Chest', worldPosition: [0, neckY, 0] },
    { name: 'Head', parent: 'Neck', worldPosition: [0, headY, 0] },
    // Right Arm Chain (+X)
    { name: 'RightShoulder', parent: 'Chest', worldPosition: [clavicleX, shoulderY, 0] },
    { name: 'RightUpperArm', parent: 'RightShoulder', worldPosition: [armX, shoulderY, 0] },
    { name: 'RightLowerArm', parent: 'RightUpperArm', worldPosition: [armX, elbowY, 0] },
    { name: 'RightHand', parent: 'RightLowerArm', worldPosition: [armX, wristY, 0] },
    // Left Arm Chain (-X)
    { name: 'LeftShoulder', parent: 'Chest', worldPosition: [-clavicleX, shoulderY, 0] },
    { name: 'LeftUpperArm', parent: 'LeftShoulder', worldPosition: [-armX, shoulderY, 0] },
    { name: 'LeftLowerArm', parent: 'LeftUpperArm', worldPosition: [-armX, elbowY, 0] },
    { name: 'LeftHand', parent: 'LeftLowerArm', worldPosition: [-armX, wristY, 0] },
    // Right Leg Chain (+X)
    { name: 'RightUpperLeg', parent: 'Hips', worldPosition: [hipX, hipY - 0.04, 0] },
    { name: 'RightLowerLeg', parent: 'RightUpperLeg', worldPosition: [hipX, kneeY, 0] },
    { name: 'RightFoot', parent: 'RightLowerLeg', worldPosition: [hipX, footH, 0] },
    { name: 'RightToes', parent: 'RightFoot', worldPosition: [hipX, 0, -0.14 * bulk] },
    // Left Leg Chain (-X)
    { name: 'LeftUpperLeg', parent: 'Hips', worldPosition: [-hipX, hipY - 0.04, 0] },
    { name: 'LeftLowerLeg', parent: 'LeftUpperLeg', worldPosition: [-hipX, kneeY, 0] },
    { name: 'LeftFoot', parent: 'LeftLowerLeg', worldPosition: [-hipX, footH, 0] },
    { name: 'LeftToes', parent: 'LeftFoot', worldPosition: [-hipX, 0, -0.14 * bulk] },
  ];

  if (p.hasTailOrAntenna) {
    bones.push(
      { name: 'Antenna_01', parent: 'Head', worldPosition: antBasePos },
      { name: 'Antenna_02', parent: 'Antenna_01', worldPosition: antMidPos }
    );
  }
  if (hasCape) {
    const capeTopY = chestY + 0.16;
    const capeZ = 0.21 * bulk;
    bones.push(
      { name: 'Cape_01', parent: 'Chest', worldPosition: [0, capeTopY, capeZ] },
      { name: 'Cape_02', parent: 'Cape_01', worldPosition: [0, capeTopY - 0.26, capeZ + 0.04] },
      { name: 'Cape_03', parent: 'Cape_02', worldPosition: [0, capeTopY - 0.52, capeZ + 0.09] }
    );
  }

  sockets.push(
    { name: 'socket_hand_r', boneName: 'RightHand', position: [armX, wristY - 0.07, -0.05], rotationDeg: [0, 0, 0] },
    { name: 'socket_hand_l', boneName: 'LeftHand', position: [-armX, wristY - 0.07, -0.05], rotationDeg: [0, 0, 0] },
    { name: 'socket_head', boneName: 'Head', position: [0, headY + 0.165 * headScale, 0], rotationDeg: [0, 0, 0] },
    { name: 'socket_back', boneName: 'Chest', position: [0, chestY + 0.045, 0.295 * bulk], rotationDeg: [0, 180, 0] }
  );

  return { parts, bones, sockets };
}

/**
 * 2. CREATURE MODULAR (Quadruped Stalker / Armored Beast)
 * - Organic Simplex 3D sculpted torso & Lathe-segmented armored carapace rings
 * - CSG-carved predatory eye sockets in beveled tapered skull
 * - 3D Spline-extruded anatomical curved elliptical limbs (digitigrade rear & muscular front)
 * - Swept fluted spline horns, dorsal spines, and 2-segment spline tail with stinger
 */
function buildCreatureArchetype(bp: AssetBlueprint, rng: SeededRandom): ArchetypeBuildOutput {
  const p = bp.archetypeParams;
  const dl = bp.detailLevel;
  const bulk = p.bulk;
  const limbLen = p.limbLength;
  const headScale = p.headScale;
  const seg = detailSegments(dl, 10, 14, 22);
  const bSeg = detailSegments(dl, 1, 2, 3);
  const tubeSeg = detailSegments(dl, 8, 12, 16);
  const parts: ProceduralPartOutput[] = [];

  const legUpper = 0.38 * limbLen;
  const legLower = 0.34 * limbLen;
  const bodyY = legUpper + legLower + 0.08;
  const bodyLen = 1.06 * bulk;
  const frontZ = -bodyLen * 0.42;
  const rearZ = bodyLen * 0.42;
  const stanceX = 0.245 * bulk;

  const hornSpread = rng.range(0.13, 0.21);
  const spineSpikeCount = rng.int(4, 6);

  // Muscular barrel chest (-Z half) shaped via Lathe profile + controlled 3D Simplex Noise sculpting
  const chestProfile: [number, number][] = [
    [0.01, -0.34 * bulk],
    [0.19 * bulk, -0.26 * bulk],
    [0.275 * bulk, -0.06 * bulk],
    [0.255 * bulk, 0.15 * bulk],
    [0.205 * bulk, 0.3 * bulk],
    [0.01, 0.36 * bulk],
  ];
  const chestGeo = applyModifiers(
    createLatheProfileGeometry(chestProfile, seg),
    [
      {
        type: 'noiseDisplace',
        noiseType: 'simplex',
        frequency: 3.4,
        amplitude: 0.028 * bulk,
        octaves: 3,
        axisMask: [1, 0.9, 1],
      },
    ],
    bp.seed + 5
  );
  chestGeo.rotateX(Math.PI / 2);
  addPart(parts, 'creature_chest', chestGeo, 'primary', 'Chest', [0, bodyY + 0.045, frontZ * 0.44]);

  // Sculpted Lathe hindquarters (+Z half) with Simplex organic muscle undulation
  const abdomenProfile: [number, number][] = [
    [0.01, -0.34 * bulk],
    [0.16 * bulk, -0.26 * bulk],
    [0.215 * bulk, -0.04 * bulk],
    [0.22 * bulk, 0.18 * bulk],
    [0.185 * bulk, 0.3 * bulk],
    [0.01, 0.35 * bulk],
  ];
  const abdomenGeo = applyModifiers(
    createLatheProfileGeometry(abdomenProfile, seg),
    [
      {
        type: 'noiseDisplace',
        noiseType: 'simplex',
        frequency: 3.6,
        amplitude: 0.022 * bulk,
        octaves: 2,
      },
    ],
    bp.seed + 11
  );
  abdomenGeo.rotateX(Math.PI / 2);
  addPart(parts, 'creature_pelvis', abdomenGeo, 'secondary', 'Hips', [0, bodyY, rearZ * 0.42]);

  // Dorsal armored ridge plates sculpted along the spine
  for (let i = 0; i < spineSpikeCount; i++) {
    const t = i / (spineSpikeCount - 1);
    const z = THREE.MathUtils.lerp(frontZ * 0.65, rearZ * 0.72, t);
    const h = (0.145 + Math.sin(t * Math.PI) * 0.095) * bulk;
    const ridge = createExtrudedPolygonGeometry(
      [[-0.044, 0], [0.044, 0], [0.028, h], [0, h * 1.28], [-0.028, h]],
      0.105,
      0.014,
      bSeg
    );
    addPart(parts, `dorsal_ridge_${i}`, ridge, 'accent', t < 0.5 ? 'Chest' : 'Hips', [0, bodyY + 0.22 * bulk, z], [16, 0, 0]);
  }

  // Curved muscular 3D spline neck with elliptical cross-section
  const neckZ = frontZ - 0.16;
  const neckY = bodyY + 0.16;
  const neckGeo = createSplineTubeGeometry(
    [
      [0, bodyY + 0.05, frontZ * 0.8],
      [0, bodyY + 0.17, neckZ],
      [0, neckY + 0.12 * headScale, neckZ - 0.18 * headScale],
    ],
    [0.205 * bulk, 0.165 * bulk, 0.135 * bulk],
    tubeSeg,
    Math.max(8, Math.floor(seg * 0.85)),
    'catmull_rom',
    { aspectRatio: 0.9, fluteCount: 6, fluteDepth: 0.06 }
  );
  addPart(parts, 'creature_neck', neckGeo, 'secondary', 'Neck');

  // Sculpted Predatory Skull facing -Z with watertight CSG eye sockets
  const headZ = neckZ - 0.24 * headScale;
  const headY = neckY + 0.14 * headScale;
  let craniumGeo = applyModifiers(
    createBeveledBoxGeometry(0.27 * headScale, 0.215 * headScale, 0.35 * headScale, 0.044, p.csgCutouts ? 1 : bSeg),
    [
      { type: 'taper', axis: 'z', amount: 0.26 },
      { type: 'noiseDisplace', noiseType: 'simplex', frequency: 4.5, amplitude: 0.012 * headScale, octaves: 2 },
    ],
    bp.seed + 17
  );
  if (p.csgCutouts) {
    // Carve symmetric recessed eye sockets under armored brow ridges
    const socketR = new THREE.SphereGeometry(0.048 * headScale, 8, 6);
    craniumGeo = carveRecess(craniumGeo, socketR, [0.095 * headScale, 0.03 * headScale, -0.145 * headScale]);
    craniumGeo = carveRecess(craniumGeo, socketR, [-0.095 * headScale, 0.03 * headScale, -0.145 * headScale]);
    socketR.dispose();
  }
  addPart(parts, 'creature_skull', craniumGeo, 'primary', 'Head', [0, headY, headZ]);

  const snoutGeo = applyModifiers(
    createBeveledBoxGeometry(0.175 * headScale, 0.135 * headScale, 0.23 * headScale, 0.028, bSeg),
    [{ type: 'taper', axis: 'z', amount: 0.22 }],
    bp.seed + 29
  );
  addPart(parts, 'creature_snout', snoutGeo, 'secondary', 'Head', [0, headY - 0.028 * headScale, headZ - 0.22 * headScale]);

  const jawGeo = createBeveledBoxGeometry(0.145 * headScale, 0.064 * headScale, 0.21 * headScale, 0.018, bSeg);
  addPart(parts, 'creature_jaw', jawGeo, 'metal', 'Head', [0, headY - 0.11 * headScale, headZ - 0.18 * headScale], [8, 0, 0]);

  // Glowing predatory eyes recessed inside the CSG eye sockets
  const eyeGeo = new THREE.SphereGeometry(0.036 * headScale, 10, 8);
  addMirroredPart(parts, 'creature_eye', eyeGeo, 'emissive', 'Head', [0.094 * headScale, headY + 0.03 * headScale, headZ - 0.148 * headScale]);

  // Swept fluted 3D spline horns
  const hornGeo = createSplineTubeGeometry(
    [
      [0, 0, 0],
      [hornSpread * 0.52, 0.09 * headScale, 0.11 * headScale],
      [hornSpread * 0.92, 0.21 * headScale, 0.24 * headScale],
      [hornSpread * 1.08, 0.29 * headScale, 0.34 * headScale],
    ],
    [0.044 * headScale, 0.032 * headScale, 0.018 * headScale, 0.006 * headScale],
    tubeSeg,
    8,
    'catmull_rom',
    { fluteCount: 5, fluteDepth: 0.1 }
  );
  addMirroredPart(parts, 'creature_horn', hornGeo, 'accent', 'Head', [0.09 * headScale, headY + 0.08 * headScale, headZ + 0.04]);

  // 4 Articulated Anatomical 3D-Spline Limbs (Curved muscular thighs/forearms + grounded clawed paws)
  const pawAnkleY = 0.082;
  const makeLeg = (partPrefix: string, bonePrefix: string, xPos: number, zPos: number, isRear: boolean) => {
    const hipHeight = bodyY - 0.03;
    const kneeHeight = legLower + 0.075;
    const kneeZ = zPos + (isRear ? 0.105 : -0.065);
    const outSign = Math.sign(xPos) || 1;

    const shoulderGeo = new THREE.SphereGeometry(0.115 * bulk, seg, Math.floor(seg * 0.75));
    addPart(parts, `${partPrefix}_socket`, shoulderGeo, 'secondary', `${bonePrefix}UpperLeg`, [xPos, hipHeight, zPos]);

    // Upper limb extruded along anatomical 3D curve with muscular elliptical cross-section
    const upperGeo = createSplineTubeGeometry(
      [
        [xPos, hipHeight, zPos],
        [xPos + outSign * 0.035 * bulk, (hipHeight + kneeHeight) * 0.52, (zPos + kneeZ) * 0.5 + (isRear ? 0.03 : -0.02)],
        [xPos, kneeHeight, kneeZ],
      ],
      [0.105 * bulk, 0.095 * bulk, 0.068 * bulk],
      tubeSeg,
      Math.max(8, Math.floor(seg * 0.75)),
      'catmull_rom',
      { aspectRatio: 1.18, fluteCount: 4, fluteDepth: 0.06 }
    );
    addPart(parts, `${partPrefix}_upper`, upperGeo, 'primary', `${bonePrefix}UpperLeg`);

    // Sculpted articulated knee/hock joint cap bridging upper and lower spline tubes seamlessly
    const kneeJointGeo = new THREE.SphereGeometry(0.072 * bulk, Math.max(8, Math.floor(seg * 0.75)), 8);
    addPart(parts, `${partPrefix}_knee_joint`, kneeJointGeo, 'accent', `${bonePrefix}LowerLeg`, [xPos, kneeHeight, kneeZ]);

    // Lower limb (hock/forearm) curved back to grounded ankle
    const lowerGeo = createSplineTubeGeometry(
      [
        [xPos, kneeHeight + 0.01, kneeZ],
        [xPos + outSign * 0.015 * bulk, kneeHeight * 0.5 + 0.04, (kneeZ + zPos) * 0.5 + (isRear ? 0.035 : -0.015)],
        [xPos, pawAnkleY, zPos - 0.01],
      ],
      [0.064 * bulk, 0.052 * bulk, 0.048 * bulk],
      tubeSeg,
      Math.max(8, Math.floor(seg * 0.75)),
      'catmull_rom',
      { aspectRatio: 1.1 }
    );
    addPart(parts, `${partPrefix}_lower`, lowerGeo, 'secondary', `${bonePrefix}LowerLeg`);

    // Grounded beveled clawed paw facing -Z (sole flush at Y = 0)
    const pawGeo = createBeveledBoxGeometry(0.135 * bulk, pawAnkleY, 0.21 * bulk, 0.024, bSeg);
    addPart(parts, `${partPrefix}_paw`, pawGeo, 'metal', `${bonePrefix}Foot`, [xPos, pawAnkleY * 0.5, zPos - 0.045]);
  };

  makeLeg('leg_fr', 'RightFront', stanceX, frontZ, false);
  makeLeg('leg_fl', 'LeftFront', -stanceX, frontZ, false);
  makeLeg('leg_br', 'RightRear', stanceX * 0.96, rearZ, true);
  makeLeg('leg_bl', 'LeftRear', -stanceX * 0.96, rearZ, true);

  // Curved 3-Segment Spring-Damper 3D Spline-Tube Tail (+Z) with organic ribbing & beveled stinger
  const tailBaseZ = rearZ + 0.22 * bulk;
  if (p.hasTailOrAntenna) {
    const tail1 = createSplineTubeGeometry(
      [
        [0, bodyY + 0.02, tailBaseZ],
        [0, bodyY + 0.06, tailBaseZ + 0.18],
        [0, bodyY + 0.11, tailBaseZ + 0.36],
      ],
      [0.098 * bulk, 0.08 * bulk, 0.066 * bulk],
      tubeSeg,
      9,
      'catmull_rom',
      { aspectRatio: 1.1, fluteCount: 6, fluteDepth: 0.07 }
    );
    addPart(parts, 'tail_seg_1', tail1, 'primary', 'Tail_01');

    const tail2 = createSplineTubeGeometry(
      [
        [0, bodyY + 0.11, tailBaseZ + 0.36],
        [0, bodyY + 0.19, tailBaseZ + 0.54],
        [0, bodyY + 0.26, tailBaseZ + 0.72],
      ],
      [0.066 * bulk, 0.052 * bulk, 0.038 * bulk],
      tubeSeg,
      8
    );
    addPart(parts, 'tail_seg_2', tail2, 'secondary', 'Tail_02');

    const tail3 = createSplineTubeGeometry(
      [
        [0, bodyY + 0.26, tailBaseZ + 0.72],
        [0, bodyY + 0.32, tailBaseZ + 0.88],
        [0, bodyY + 0.37, tailBaseZ + 1.02],
      ],
      [0.038 * bulk, 0.026 * bulk, 0.015 * bulk],
      Math.max(6, Math.floor(tubeSeg * 0.7)),
      7
    );
    addPart(parts, 'tail_seg_3', tail3, 'secondary', 'Tail_03');

    const tailBlade = createExtrudedPolygonGeometry(
      [[-0.042, 0], [0.042, 0], [0.085, 0.12], [0, 0.25], [-0.085, 0.12]],
      0.045,
      0.01,
      bSeg
    );
    addPart(parts, 'tail_stinger', tailBlade, 'accent', 'Tail_03', [0, bodyY + 0.39, tailBaseZ + 1.06], [72, 0, 0]);
  }

  // Canonical Godot 4.x Quadruped Skeleton Hierarchy
  const bones: BoneDefinition[] = [
    { name: 'Root', worldPosition: [0, 0, 0] },
    { name: 'Hips', parent: 'Root', worldPosition: [0, bodyY, rearZ * 0.45] },
    { name: 'Spine', parent: 'Hips', worldPosition: [0, bodyY + 0.02, 0] },
    { name: 'Chest', parent: 'Spine', worldPosition: [0, bodyY + 0.045, frontZ * 0.44] },
    { name: 'Neck', parent: 'Chest', worldPosition: [0, neckY, neckZ] },
    { name: 'Head', parent: 'Neck', worldPosition: [0, headY, headZ] },
    // 3-Segment Spring-Damper Tail
    { name: 'Tail_01', parent: 'Hips', worldPosition: [0, bodyY + 0.02, tailBaseZ] },
    { name: 'Tail_02', parent: 'Tail_01', worldPosition: [0, bodyY + 0.11, tailBaseZ + 0.36] },
    { name: 'Tail_03', parent: 'Tail_02', worldPosition: [0, bodyY + 0.26, tailBaseZ + 0.72] },
    // Symmetric Front Legs (Chest children)
    { name: 'RightFrontUpperLeg', parent: 'Chest', worldPosition: [stanceX, bodyY - 0.03, frontZ] },
    { name: 'RightFrontLowerLeg', parent: 'RightFrontUpperLeg', worldPosition: [stanceX, legLower + 0.075, frontZ - 0.065] },
    { name: 'RightFrontFoot', parent: 'RightFrontLowerLeg', worldPosition: [stanceX, pawAnkleY, frontZ - 0.01] },
    { name: 'LeftFrontUpperLeg', parent: 'Chest', worldPosition: [-stanceX, bodyY - 0.03, frontZ] },
    { name: 'LeftFrontLowerLeg', parent: 'LeftFrontUpperLeg', worldPosition: [-stanceX, legLower + 0.075, frontZ - 0.065] },
    { name: 'LeftFrontFoot', parent: 'LeftFrontLowerLeg', worldPosition: [-stanceX, pawAnkleY, frontZ - 0.01] },
    // Symmetric Rear Legs (Hips children)
    { name: 'RightRearUpperLeg', parent: 'Hips', worldPosition: [stanceX * 0.96, bodyY - 0.03, rearZ] },
    { name: 'RightRearLowerLeg', parent: 'RightRearUpperLeg', worldPosition: [stanceX * 0.96, legLower + 0.075, rearZ + 0.105] },
    { name: 'RightRearFoot', parent: 'RightRearLowerLeg', worldPosition: [stanceX * 0.96, pawAnkleY, rearZ - 0.01] },
    { name: 'LeftRearUpperLeg', parent: 'Hips', worldPosition: [-stanceX * 0.96, bodyY - 0.03, rearZ] },
    { name: 'LeftRearLowerLeg', parent: 'LeftRearUpperLeg', worldPosition: [-stanceX * 0.96, legLower + 0.075, rearZ + 0.105] },
    { name: 'LeftRearFoot', parent: 'LeftRearLowerLeg', worldPosition: [-stanceX * 0.96, pawAnkleY, rearZ - 0.01] },
  ];

  const sockets: SocketSpec[] = [
    { name: 'socket_mouth', boneName: 'Head', position: [0, headY - 0.07 * headScale, headZ - 0.34 * headScale], rotationDeg: [0, 0, 0] },
    { name: 'socket_back', boneName: 'Chest', position: [0, bodyY + 0.35 * bulk, 0], rotationDeg: [0, 0, 0] },
    { name: 'socket_head', boneName: 'Head', position: [0, headY + 0.16 * headScale, headZ], rotationDeg: [0, 0, 0] },
  ];

  return { parts, bones, sockets };
}

/**
 * 3. PROP PROCEDURAL (Sci-Fi Plasma Sword, Crate, Barrel)
 * - Lathe-turned ribbed grip, pommel, and emitter rings
 * - Watertight CSG boolean cutouts (crossguard vents, blade fuller & ricasso notches, crate recesses)
 * - 3D Spline-extruded plasma energy conduits feeding the blade spine
 */
function buildPropArchetype(bp: AssetBlueprint, rng: SeededRandom): ArchetypeBuildOutput {
  const p = bp.archetypeParams;
  const dl = bp.detailLevel;
  const variant = p.variant ?? 'sword';
  const seg = detailSegments(dl, 10, 16, 24);
  const bSeg = detailSegments(dl, 1, 2, 3);
  const tubeSeg = detailSegments(dl, 8, 12, 16);
  const parts: ProceduralPartOutput[] = [];
  const sockets: SocketSpec[] = [];

  if (variant === 'crate') {
    const w = 0.95 * p.bulk;
    const h = 0.72;
    const d = 0.78;
    let body = createBeveledBoxGeometry(w, h, d, 0.048, p.csgCutouts ? 1 : bSeg);
    if (p.csgCutouts) {
      const cutout = new THREE.BoxGeometry(w + 0.1, h * 0.38, d * 0.56);
      body = performCSG(body, cutout, 'subtract');
      cutout.dispose();
    }
    addPart(parts, 'crate_body', body, 'primary', undefined, [0, h * 0.5, 0]);

    const innerCore = createBeveledBoxGeometry(w * 0.86, h * 0.78, d * 0.86, 0.022, 1);
    addPart(parts, 'crate_inner_core', innerCore, 'secondary', undefined, [0, h * 0.5, 0]);

    const lid = createBeveledBoxGeometry(w * 1.03, 0.115, d * 1.03, 0.028, bSeg);
    addPart(parts, 'crate_lid', lid, 'accent', undefined, [0, h + 0.04, 0]);

    const latch = createBeveledBoxGeometry(0.12, 0.145, 0.065, 0.016, 1);
    addMirroredPart(parts, 'crate_latch', latch, 'metal', undefined, [w * 0.28, h * 0.88, -d * 0.51]);

    const statusStrip = createBeveledBoxGeometry(0.24, 0.042, 0.032, 0.008, 1);
    addPart(parts, 'crate_indicator', statusStrip, 'emissive', undefined, [0, h * 0.88, -d * 0.52]);

    sockets.push({ name: 'socket_top', position: [0, h + 0.1, 0], rotationDeg: [0, 0, 0] });
    return { parts, bones: [], sockets };
  }

  if (variant === 'barrel') {
    const profile: [number, number][] = [
      [0.01, 0],
      [0.3, 0],
      [0.32, 0.06],
      [0.34, 0.25],
      [0.37, 0.28],
      [0.37, 0.34],
      [0.34, 0.37],
      [0.34, 0.62],
      [0.37, 0.65],
      [0.37, 0.71],
      [0.34, 0.74],
      [0.32, 0.94],
      [0.3, 0.98],
      [0.27, 0.98],
      [0.27, 0.94],
      [0.01, 0.94],
    ];
    const body = createLatheProfileGeometry(profile, seg);
    addPart(parts, 'barrel_shell', body, 'primary');

    const cap = createLatheProfileGeometry(
      [
        [0.005, -0.03],
        [0.058, -0.03],
        [0.062, 0.01],
        [0.048, 0.032],
        [0.005, 0.032],
      ],
      seg
    );
    addPart(parts, 'barrel_cap', cap, 'metal', undefined, [0.13, 0.97, -0.08]);

    const band = new THREE.TorusGeometry(0.355, 0.018, 8, seg);
    band.rotateX(Math.PI / 2);
    addPart(parts, 'barrel_band_accent', band, 'accent', undefined, [0, 0.5, 0]);

    sockets.push({ name: 'socket_top', position: [0, 0.98, 0], rotationDeg: [0, 0, 0] });
    return { parts, bones: [], sockets };
  }

  // Signature Prop: Sci-Fi Plasma Greatsword (upright along Y, cutting axis aligned to Godot -Z)
  const bladeRatio = p.bladeLengthRatio * rng.range(0.95, 1.07);
  const guardWidth = rng.range(0.34, 0.43) * p.bulk;
  const pommelY = 0.075;
  const gripLen = 0.28;
  const guardY = pommelY + gripLen + 0.045;
  const bladeLen = 0.94 * bladeRatio;

  // Lathe-turned chamfered Pommel + Emissive Core
  const pommel = createLatheProfileGeometry(
    [
      [0.005, -0.055],
      [0.038, -0.048],
      [0.056, -0.015],
      [0.058, 0.022],
      [0.044, 0.048],
      [0.034, 0.052],
    ],
    Math.max(8, Math.floor(seg * 0.75))
  );
  addPart(parts, 'sword_pommel', pommel, 'metal', 'Root', [0, pommelY, 0]);

  const pommelGem = new THREE.OctahedronGeometry(0.034, 0);
  applyCoherentBoxUVs(pommelGem, 0.3);
  addPart(parts, 'sword_pommel_gem', pommelGem, 'emissive', 'Root', [0, pommelY - 0.052, 0]);

  // Multi-ring Lathe Ergonomic Handle Grip with arc-length UVs
  const gripProfile: [number, number][] = [
    [0.03, 0],
    [0.038, 0.035],
    [0.031, 0.075],
    [0.039, 0.115],
    [0.031, 0.155],
    [0.039, 0.195],
    [0.032, 0.235],
    [0.04, 0.265],
    [0.034, gripLen],
  ];
  const gripGeo = createLatheProfileGeometry(gripProfile, seg, 0.25);
  addPart(parts, 'sword_grip', gripGeo, 'secondary', 'Root', [0, pommelY + 0.035, 0]);

  // Sculpted Winged Crossguard with watertight CSG cooling vents & recessed center channel
  let guardMain = createExtrudedPolygonGeometry(
    [
      [-guardWidth * 0.5, -0.02],
      [-guardWidth * 0.22, -0.058],
      [guardWidth * 0.22, -0.058],
      [guardWidth * 0.5, -0.02],
      [guardWidth * 0.43, 0.065],
      [0.095, 0.095],
      [-0.095, 0.095],
      [-guardWidth * 0.43, 0.065],
    ],
    0.105,
    0.016,
    p.csgCutouts ? 1 : bSeg
  );
  if (p.csgCutouts) {
    const vent = new THREE.BoxGeometry(0.072, 0.046, 0.22);
    guardMain = carveRecess(guardMain, vent, [guardWidth * 0.26, 0.012, 0]);
    guardMain = carveRecess(guardMain, vent, [-guardWidth * 0.26, 0.012, 0]);
    vent.dispose();
  }
  addPart(parts, 'sword_crossguard', guardMain, 'accent', 'Root', [0, guardY, 0]);

  // Central Energy Emitter Housing (Beveled + CSG core socket)
  let emitter = createBeveledBoxGeometry(0.118, 0.145, 0.118, 0.024, p.csgCutouts ? 1 : bSeg);
  if (p.csgCutouts) {
    const coreHole = new THREE.CylinderGeometry(0.038, 0.038, 0.16, 10);
    coreHole.rotateX(Math.PI / 2);
    emitter = carveRecess(emitter, coreHole, [0, 0, 0]);
    coreHole.dispose();
  }
  addPart(parts, 'sword_emitter_housing', emitter, 'secondary', 'Root', [0, guardY + 0.082, 0]);

  // Lathe-turned emitter collar + glowing plasma cell
  const emitterCell = createLatheProfileGeometry(
    [
      [0.002, -0.064],
      [0.036, -0.058],
      [0.039, 0],
      [0.036, 0.058],
      [0.002, 0.064],
    ],
    seg
  );
  emitterCell.rotateX(Math.PI / 2);
  addPart(parts, 'sword_emitter_core', emitterCell, 'emissive', 'Root', [0, guardY + 0.082, 0]);

  // Sculpted Beveled Greatsword Blade with watertight CSG central fuller & ricasso notches
  const bladeShape: [number, number][] = [
    [-0.068, 0],
    [0.068, 0],
    [0.058, bladeLen * 0.78],
    [0, bladeLen],
    [-0.058, bladeLen * 0.78],
  ];
  let bladeGeo = createExtrudedPolygonGeometry(bladeShape, 0.038, 0.014, p.csgCutouts ? 1 : bSeg);
  if (p.csgCutouts) {
    const fuller = new THREE.BoxGeometry(0.028, bladeLen * 0.46, 0.11);
    bladeGeo = carveRecess(bladeGeo, fuller, [0, -bladeLen * 0.06, 0]);
    fuller.dispose();

    // Paired geometric heat-dissipation edge notches near ricasso
    const notch = new THREE.BoxGeometry(0.028, 0.055, 0.11);
    bladeGeo = carveRecess(bladeGeo, notch, [0.062, -bladeLen * 0.26, 0], [0, 0, 22]);
    bladeGeo = carveRecess(bladeGeo, notch, [-0.062, -bladeLen * 0.26, 0], [0, 0, -22]);
    notch.dispose();
  }
  addPart(parts, 'sword_blade_steel', bladeGeo, 'metal', 'Root', [0, guardY + 0.082 + bladeLen * 0.5, 0]);

  // Glowing Plasma Energy Conduit running inside the CSG fuller channel
  const plasmaCore = createBeveledBoxGeometry(0.018, bladeLen * 0.7, 0.016, 0.004, 1);
  addPart(parts, 'sword_plasma_conduit', plasmaCore, 'emissive', 'Root', [0, guardY + 0.082 + bladeLen * 0.44, 0]);

  // 3D Spline-extruded plasma energy feed tubes arcing from crossguard into blade ricasso
  const energyTube = createSplineTubeGeometry(
    [
      [0.055, guardY + 0.05, 0.042],
      [0.105, guardY + 0.15, 0.046],
      [0.088, guardY + 0.28, 0.028],
      [0.045, guardY + 0.36, 0.015],
    ],
    [0.014, 0.011, 0.01, 0.008],
    tubeSeg,
    8,
    'cubic_bezier'
  );
  addMirroredPart(parts, 'sword_energy_coil', energyTube, 'emissive', 'Root', [0, 0, 0]);

  // Twin beveled side spine brackets near guard
  const bracket = createBeveledBoxGeometry(0.026, 0.23, 0.056, 0.008, bSeg);
  addMirroredPart(parts, 'sword_blade_bracket', bracket, 'primary', 'Root', [0.072, guardY + 0.22, 0]);

  const bones: BoneDefinition[] = [{ name: 'Root', worldPosition: [0, 0, 0] }];
  sockets.push(
    { name: 'socket_grip', boneName: 'Root', position: [0, pommelY + gripLen * 0.55, 0], rotationDeg: [0, 0, 0] },
    { name: 'socket_blade_tip', boneName: 'Root', position: [0, guardY + 0.082 + bladeLen, 0], rotationDeg: [0, 0, 0] }
  );

  return { parts, bones, sockets };
}

/**
 * 4. ENVIRONMENT PROCEDURAL
 * - Stylized Tree: Fluted 3D-spline trunk with controlled Simplex 3D bark undulation,
 *   4 spline buttress roots, 2-tier recursive 3D-spline branches & twigs, and Simplex-sculpted canopy
 * - Modular Rock: 3D Ridged Simplex + Voronoi sculpted basalt monolith with groundPreserve,
 *   watertight CSG mineral vein cavity, and Lathe-collared hexagonal crystals
 * - Modular Architecture: Beveled metric stairs / fluted Lathe pillar
 */
function buildEnvironmentArchetype(bp: AssetBlueprint, rng: SeededRandom): ArchetypeBuildOutput {
  const p = bp.archetypeParams;
  const dl = bp.detailLevel;
  const variant = p.variant ?? 'tree';
  const seg = detailSegments(dl, 8, 12, 18);
  const bSeg = detailSegments(dl, 1, 2, 3);
  const tubeSeg = detailSegments(dl, 8, 12, 16);
  const parts: ProceduralPartOutput[] = [];
  const sockets: SocketSpec[] = [];

  if (variant === 'rock') {
    const rough = p.rockRoughness;
    const detail = detailSegments(dl, 1, 2, 3);

    // Primary sculpted monolith boulder (3D Ridged Simplex + Voronoi layered displacement + flat-grounded base)
    let mainBoulder = applyModifiers(
      new THREE.IcosahedronGeometry(0.84 * p.bulk, detail),
      [
        { type: 'taper', axis: 'y', amount: -0.26 },
        {
          type: 'noiseDisplace',
          noiseType: 'ridged_simplex',
          frequency: 2.1,
          amplitude: rough * 0.68,
          octaves: 3,
          groundPreserve: true,
        },
        {
          type: 'noiseDisplace',
          noiseType: 'voronoi',
          frequency: 2.4,
          amplitude: rough * 0.36,
          octaves: 2,
          groundPreserve: true,
        },
        { type: bp.style === 'low_poly' ? 'flatShade' : 'smoothShade' },
      ],
      bp.seed + 13
    );
    mainBoulder.scale(1.18, 0.9, 0.96);
    if (p.csgCutouts && detail <= 2) {
      // Watertight CSG recessed mineral vein pocket in upper front basalt face
      const pocket = new THREE.BoxGeometry(0.42, 0.36, 0.42);
      mainBoulder = carveRecess(mainBoulder, pocket, [0, 0.28, -0.52], [18, 12, 0]);
      pocket.dispose();
    } else {
      applyCoherentBoxUVs(mainBoulder, 0.65);
    }
    addPart(parts, 'rock_monolith_main', mainBoulder, 'stone', undefined, [0, 0.56, 0]);

    // 3-4 Clustered Secondary Flanking Stones sculpted with Simplex + Voronoi
    const subCount = rng.int(3, 4);
    for (let i = 0; i < subCount; i++) {
      const ang = (i / subCount) * Math.PI * 2 + rng.range(-0.35, 0.35);
      const dist = rng.range(0.56, 0.86) * p.bulk;
      const rad = rng.range(0.32, 0.52) * p.bulk;
      const sub = applyModifiers(
        new THREE.IcosahedronGeometry(rad, Math.max(1, detail - 1)),
        [
          {
            type: 'noiseDisplace',
            noiseType: 'ridged_simplex',
            frequency: 2.4,
            amplitude: rough * 0.52,
            octaves: 2,
            groundPreserve: true,
          },
          { type: 'flatShade' },
        ],
        bp.seed + 53 + i * 19
      );
      sub.scale(rng.range(0.85, 1.3), rng.range(0.65, 1.05), rng.range(0.85, 1.2));
      applyCoherentBoxUVs(sub, 0.6);
      addPart(
        parts,
        `rock_outcrop_${i}`,
        sub,
        i % 2 === 0 ? 'stone' : 'secondary',
        undefined,
        [Math.cos(ang) * dist, rad * 0.54, Math.sin(ang) * dist],
        [rng.range(-12, 12), rng.range(0, 180), rng.range(-12, 12)]
      );
    }

    // Glowing Faceted Mineral Crystal Cluster with Lathe-turned crystal prisms
    const crystalCount = rng.int(4, 5);
    for (let c = 0; c < crystalCount; c++) {
      const ch = rng.range(0.32, 0.62);
      const cr = rng.range(0.065, 0.115);
      const crystal = applyModifiers(
        createLatheProfileGeometry(
          [
            [cr * 0.72, -ch * 0.5],
            [cr, -ch * 0.35],
            [cr * 0.92, ch * 0.28],
            [cr * 0.45, ch * 0.42],
            [0.004, ch * 0.52],
          ],
          6
        ),
        [{ type: 'flatShade' }],
        bp.seed + 91 + c
      );
      addPart(
        parts,
        `mineral_crystal_${c}`,
        crystal,
        c < 2 ? 'emissive' : 'accent',
        undefined,
        [rng.range(-0.24, 0.24), 0.74 + rng.range(-0.08, 0.16), -0.18 + rng.range(-0.22, 0.22)],
        [rng.range(-30, 22), rng.range(0, 180), rng.range(-26, 26)]
      );
    }

    sockets.push({ name: 'socket_top', position: [0, 1.28, 0], rotationDeg: [0, 0, 0] });
    return { parts, bones: [], sockets };
  }

  if (variant === 'pillar' || variant === 'arch' || variant === 'stairs') {
    const grid = p.gridSizeMeters;
    if (variant === 'stairs') {
      const steps = Math.max(4, Math.round(grid * 4));
      const stepH = grid / steps;
      const stepD = grid / steps;
      for (let i = 0; i < steps; i++) {
        const box = createBeveledBoxGeometry(grid, stepH * (i + 1), stepD * 1.04, 0.018, 1);
        addPart(
          parts,
          `stair_step_${i}`,
          box,
          'stone',
          undefined,
          [0, (stepH * (i + 1)) * 0.5, grid * 0.5 - stepD * (i + 0.5)]
        );
      }
      const rail = createBeveledBoxGeometry(0.12, grid * 0.5, grid, 0.022, bSeg);
      addMirroredPart(parts, 'stair_stringer', rail, 'secondary', undefined, [grid * 0.5 - 0.06, grid * 0.25, 0]);
      sockets.push({ name: 'socket_top', position: [0, grid, -grid * 0.5], rotationDeg: [0, 0, 0] });
      return { parts, bones: [], sockets };
    }

    // Metric-grid Modular Pillar with Lathe-turned classical base, fluted spline shaft, and beveled capital
    const colH = grid * 1.5;
    const plinth = createBeveledBoxGeometry(grid * 0.46, 0.24, grid * 0.46, 0.032, bSeg);
    addPart(parts, 'pillar_plinth', plinth, 'secondary', undefined, [0, 0.12, 0]);

    const shaft = createSplineTubeGeometry(
      [[0, 0.22, 0], [0, colH * 0.5, 0], [0, colH - 0.22, 0]],
      [grid * 0.19, grid * 0.17, grid * 0.155],
      tubeSeg,
      seg,
      'catmull_rom',
      { fluteCount: 8, fluteDepth: 0.07 }
    );
    addPart(parts, 'pillar_shaft', shaft, 'stone');

    const capital = createBeveledBoxGeometry(grid * 0.48, 0.24, grid * 0.48, 0.032, bSeg);
    addPart(parts, 'pillar_capital', capital, 'accent', undefined, [0, colH - 0.12, 0]);

    sockets.push({ name: 'socket_top', position: [0, colH, 0], rotationDeg: [0, 0, 0] });
    return { parts, bones: [], sockets };
  }

  // Stylized Multi-Tier Recursive Branching Tree
  // Fluted 3D-spline curved trunk + Simplex 3D bark sculpting (groundPreserve) + buttress roots + 2-tier branches + Simplex foliage
  const trunkHeight = 1.7 * rng.range(0.94, 1.08);
  const trunkLeanX = rng.range(-0.2, 0.2);
  const trunkLeanZ = rng.range(-0.18, 0.18);
  const baseRadius = 0.275 * p.bulk;

  const trunkPts: [number, number, number][] = [
    [0, 0, 0],
    [trunkLeanX * 0.35, trunkHeight * 0.32, trunkLeanZ * 0.35],
    [trunkLeanX * 0.85, trunkHeight * 0.68, trunkLeanZ * 0.82],
    [trunkLeanX, trunkHeight, trunkLeanZ],
  ];
  const trunkGeo = applyModifiers(
    createSplineTubeGeometry(
      trunkPts,
      [baseRadius * 1.15, baseRadius * 0.72, baseRadius * 0.56, baseRadius * 0.4],
      detailSegments(dl, 10, 15, 22),
      seg,
      'catmull_rom',
      { fluteCount: 5, fluteDepth: 0.13, uvScaleMeters: 0.5 }
    ),
    [
      {
        type: 'noiseDisplace',
        noiseType: 'simplex',
        frequency: 2.8,
        amplitude: 0.032 * p.bulk,
        octaves: 3,
        axisMask: [1, 0.35, 1],
        groundPreserve: true,
      },
    ],
    bp.seed + 101
  );
  addPart(parts, 'tree_trunk', trunkGeo, 'bark', 'Trunk_01');

  // 4 Ground-gripping Fluted Buttress Roots along 3D CubicBezier curves
  for (let r = 0; r < 4; r++) {
    const ang = (r / 4) * Math.PI * 2 + rng.range(-0.28, 0.28);
    const rootReach = rng.range(0.5, 0.74) * p.bulk;
    const rootGeo = createSplineTubeGeometry(
      [
        [Math.cos(ang) * baseRadius * 0.45, trunkHeight * 0.24, Math.sin(ang) * baseRadius * 0.45],
        [Math.cos(ang) * rootReach * 0.52, 0.22, Math.sin(ang) * rootReach * 0.52],
        [Math.cos(ang) * rootReach * 0.82, 0.07, Math.sin(ang) * rootReach * 0.82],
        [Math.cos(ang) * rootReach, 0.025, Math.sin(ang) * rootReach],
      ],
      [baseRadius * 0.44, baseRadius * 0.3, baseRadius * 0.18, baseRadius * 0.1],
      tubeSeg,
      Math.max(6, Math.floor(seg * 0.65)),
      'cubic_bezier',
      { aspectRatio: 0.85 }
    );
    addPart(parts, `tree_root_${r}`, rootGeo, 'bark', 'Trunk_01');
  }

  // 2-Tier Recursive 3D Spline Branches + Secondary Twigs + Layered Canopy Clusters
  const branchCount = Math.min(6, Math.max(4, p.branchDepth + 1));
  const foliageClusters: Array<{ pos: [number, number, number]; r: number; scaleY: number }> = [
    { pos: [trunkLeanX, trunkHeight + 0.58, trunkLeanZ], r: 0.76 * p.foliageDensity, scaleY: 0.78 },
  ];

  for (let b = 0; b < branchCount; b++) {
    const ang = (b / branchCount) * Math.PI * 2 + rng.range(-0.22, 0.22);
    const startY = trunkHeight * rng.range(0.62, 0.94);
    const reach = rng.range(0.6, 0.96) * p.bulk;
    const rise = rng.range(0.48, 0.82);
    const sx = trunkLeanX * (startY / trunkHeight);
    const sz = trunkLeanZ * (startY / trunkHeight);
    const mx = sx + Math.cos(ang) * reach * 0.52;
    const my = startY + rise * 0.42;
    const mz = sz + Math.sin(ang) * reach * 0.52;
    const ex = sx + Math.cos(ang) * reach;
    const ey = startY + rise;
    const ez = sz + Math.sin(ang) * reach;

    const branchGeo = createSplineTubeGeometry(
      [
        [sx, startY, sz],
        [mx, my, mz],
        [ex, ey, ez],
      ],
      [baseRadius * 0.38, baseRadius * 0.24, baseRadius * 0.11],
      detailSegments(dl, 7, 11, 14),
      Math.max(6, Math.floor(seg * 0.6))
    );
    addPart(parts, `tree_branch_${b}`, branchGeo, 'bark', 'Canopy_01');

    foliageClusters.push({
      pos: [ex, ey + 0.16, ez],
      r: rng.range(0.46, 0.64) * p.foliageDensity,
      scaleY: rng.range(0.74, 0.88),
    });

    // Tier-2 Forked Sub-Branch (Twig) curving upward/outward for authentic branching silhouette
    if (p.branchDepth >= 2) {
      const twigAng = ang + (b % 2 === 0 ? 0.65 : -0.65);
      const twigReach = reach * rng.range(0.42, 0.58);
      const tx = mx + Math.cos(twigAng) * twigReach;
      const ty = my + rng.range(0.32, 0.52);
      const tz = mz + Math.sin(twigAng) * twigReach;

      const twigGeo = createSplineTubeGeometry(
        [
          [mx, my, mz],
          [(mx + tx) * 0.5, (my + ty) * 0.5 + 0.08, (mz + tz) * 0.5],
          [tx, ty, tz],
        ],
        [baseRadius * 0.2, baseRadius * 0.13, baseRadius * 0.06],
        detailSegments(dl, 5, 8, 10),
        6
      );
      addPart(parts, `tree_twig_${b}`, twigGeo, 'bark', 'Canopy_01');

      if (b % 2 === 0) {
        foliageClusters.push({
          pos: [tx, ty + 0.12, tz],
          r: rng.range(0.34, 0.46) * p.foliageDensity,
          scaleY: 0.78,
        });
      }
    }
  }

  // Organic 3D Simplex Noise-sculpted Canopy Blobs with coherent metric UVs
  const leafDetail = detailSegments(dl, 1, 2, 2);
  foliageClusters.forEach((cluster, idx) => {
    const blob = applyModifiers(
      new THREE.IcosahedronGeometry(cluster.r, leafDetail),
      [
        {
          type: 'noiseDisplace',
          noiseType: 'simplex',
          frequency: 2.5,
          amplitude: 0.18 * cluster.r,
          octaves: 3,
        },
        { type: bp.style === 'low_poly' ? 'flatShade' : 'smoothShade' },
      ],
      bp.seed + 211 + idx * 31
    );
    blob.scale(1.14, cluster.scaleY, 1.08);
    applyCoherentBoxUVs(blob, 0.65);
    addPart(
      parts,
      `tree_foliage_${idx}`,
      blob,
      idx % 3 === 2 ? 'accent' : 'foliage',
      'Canopy_01',
      cluster.pos
    );
  });

  const bones: BoneDefinition[] = [
    { name: 'Root', worldPosition: [0, 0, 0] },
    { name: 'Trunk_01', parent: 'Root', worldPosition: [0, 0.1, 0] },
    { name: 'Canopy_01', parent: 'Trunk_01', worldPosition: [trunkLeanX, trunkHeight * 0.85, trunkLeanZ] },
  ];
  sockets.push({ name: 'socket_canopy', boneName: 'Canopy_01', position: [trunkLeanX, trunkHeight + 1.15, trunkLeanZ], rotationDeg: [0, 0, 0] });

  return { parts, bones, sockets };
}

/**
 * 5. DECLARATIVE CUSTOM PARTS COMPILER (also appended onto any archetype when bp.parts.length > 0)
 * Resolves attachTo relative anchors, CSG booleans, modifiers, mirrorX, linearArray, and radialArray.
 */
export function buildCustomParts(
  partSpecs: readonly PartSpec[],
  detailLevel: DetailLevel,
  seed: number
): ProceduralPartOutput[] {
  const outputs: ProceduralPartOutput[] = [];
  const bboxById = new Map<string, THREE.Box3>();

  partSpecs.forEach((spec, idx) => {
    let geo = buildPrimitiveGeometry(spec.primitive, spec.params, detailLevel);

    // Apply non-destructive modifiers in local space
    if (spec.modifiers.length > 0) {
      geo = applyModifiers(geo, spec.modifiers, seed + idx * 67);
    }

    // Apply CSG boolean operands in local space
    for (const op of spec.csg) {
      const opGeo = buildPrimitiveGeometry(op.primitive, op.params, detailLevel);
      opGeo.scale(op.scale[0], op.scale[1], op.scale[2]);
      opGeo.rotateX(THREE.MathUtils.degToRad(op.rotationDeg[0]));
      opGeo.rotateY(THREE.MathUtils.degToRad(op.rotationDeg[1]));
      opGeo.rotateZ(THREE.MathUtils.degToRad(op.rotationDeg[2]));
      opGeo.translate(op.position[0], op.position[1], op.position[2]);
      const next = performCSG(geo, opGeo, op.operation);
      geo.dispose();
      opGeo.dispose();
      geo = next;
    }

    // Local scale & rotation
    geo.scale(spec.scale[0], spec.scale[1], spec.scale[2]);
    geo.rotateX(THREE.MathUtils.degToRad(spec.rotationDeg[0]));
    geo.rotateY(THREE.MathUtils.degToRad(spec.rotationDeg[1]));
    geo.rotateZ(THREE.MathUtils.degToRad(spec.rotationDeg[2]));
    geo.computeBoundingBox();

    // Compute world position (either explicit position or attachTo parent anchor + offsetPercent)
    const worldPos = new THREE.Vector3(...spec.position);
    if (spec.attachTo && bboxById.has(spec.attachTo.parentId)) {
      const parentBox = bboxById.get(spec.attachTo.parentId)!;
      const pCenter = new THREE.Vector3();
      const pSize = new THREE.Vector3();
      parentBox.getCenter(pCenter);
      parentBox.getSize(pSize);

      const selfSize = new THREE.Vector3();
      geo.boundingBox!.getSize(selfSize);

      const anchorPos = pCenter.clone();
      switch (spec.attachTo.anchor) {
        case 'top':
          anchorPos.y = parentBox.max.y + selfSize.y * 0.5;
          break;
        case 'bottom':
          anchorPos.y = parentBox.min.y - selfSize.y * 0.5;
          break;
        case 'right':
          anchorPos.x = parentBox.max.x + selfSize.x * 0.5;
          break;
        case 'left':
          anchorPos.x = parentBox.min.x - selfSize.x * 0.5;
          break;
        case 'front':
          anchorPos.z = parentBox.min.z - selfSize.z * 0.5; // -Z is Forward in Godot
          break;
        case 'back':
          anchorPos.z = parentBox.max.z + selfSize.z * 0.5;
          break;
        case 'center':
        default:
          break;
      }

      anchorPos.x += pSize.x * spec.attachTo.offsetPercent[0];
      anchorPos.y += pSize.y * spec.attachTo.offsetPercent[1];
      anchorPos.z += pSize.z * spec.attachTo.offsetPercent[2];
      worldPos.add(anchorPos);
    }

    geo.translate(worldPos.x, worldPos.y, worldPos.z);

    // Linear / Radial arrays
    if (spec.linearArray) {
      const arrayed = createLinearArrayGeometry(geo, spec.linearArray.count, spec.linearArray.offset);
      geo.dispose();
      geo = arrayed;
    }
    if (spec.radialArray) {
      const arrayed = createRadialArrayGeometry(
        geo,
        spec.radialArray.count,
        spec.radialArray.axis,
        spec.radialArray.radiusOffset
      );
      geo.dispose();
      geo = arrayed;
    }

    // Symmetry mirrorX
    if (spec.mirrorX) {
      const mirrored = mirrorGeometryX(geo);
      const combined = mergeCleanGeometries([geo, mirrored]);
      geo.dispose();
      mirrored.dispose();
      geo = combined;
    }

    geo.computeBoundingBox();
    bboxById.set(spec.id, geo.boundingBox!.clone());

    const finalName = `${spec.name ?? spec.id}${spec.godotSuffix ?? ''}`;
    outputs.push({
      name: finalName,
      geometry: ensureCleanGeometry(geo),
      materialKey: spec.material,
      boneName: spec.boneName,
      godotSuffix: spec.godotSuffix,
    });
  });

  return outputs;
}

export function buildArchetypeGeometry(bp: AssetBlueprint, rng: SeededRandom): ArchetypeBuildOutput {
  let result: ArchetypeBuildOutput;
  switch (bp.archetype) {
    case 'humanoid_modular':
      result = buildHumanoidArchetype(bp, rng);
      break;
    case 'creature_modular':
      result = buildCreatureArchetype(bp, rng);
      break;
    case 'prop_procedural':
      result = buildPropArchetype(bp, rng);
      break;
    case 'environment_procedural':
      result = buildEnvironmentArchetype(bp, rng);
      break;
    case 'custom_parts':
    default:
      result = { parts: [], bones: [], sockets: [] };
      break;
  }

  // Append any custom declarative parts specified in bp.parts[]
  if (bp.parts.length > 0) {
    const custom = buildCustomParts(bp.parts, bp.detailLevel, bp.seed + 997);
    result.parts.push(...custom);
  }

  // Append custom blueprint sockets
  if (bp.sockets.length > 0) {
    const existingNames = new Set(result.sockets.map((s) => s.name));
    for (const sock of bp.sockets) {
      if (!existingNames.has(sock.name)) {
        result.sockets.push(sock);
      }
    }
  }

  // Custom bone overrides if specified in rig.customBones
  if (bp.rig.customBones && bp.rig.customBones.length > 0) {
    result.bones = bp.rig.customBones.map((b) => ({
      name: b.name,
      parent: b.parent,
      worldPosition: b.position,
    }));
  }

  return result;
}
