import fs from 'node:fs';
import path from 'node:path';

const OUT_DIR = path.resolve('blueprints/alpha05');
fs.mkdirSync(OUT_DIR, { recursive: true });

const defaultArchParams = {
  bulk: 1,
  limbLength: 1,
  headScale: 1,
  hasPauldrons: false,
  hasTailOrAntenna: false,
  hasBackpackOrWings: false,
  gridSizeMeters: 2,
  branchDepth: 3,
  foliageDensity: 1,
  rockRoughness: 0.32,
  bladeLengthRatio: 1,
  csgCutouts: true,
};

function mat(pattern, baseColor, secondaryColor, roughness = 0.78, metalness = 0.08, opts = {}) {
  return {
    pattern,
    baseColor,
    secondaryColor,
    roughness,
    metalness,
    emissiveIntensity: opts.emissiveIntensity ?? 0,
    edgeWear: opts.edgeWear ?? 0.32,
    dirt: opts.dirt ?? 0.34,
    normalStrength: opts.normalStrength ?? 0.9,
    textureResolution: 256,
    tiling: opts.tiling ?? [1, 1],
  };
}

function part(id, primitive, params, material, position, rotationDeg = [0, 0, 0], scale = [1, 1, 1], mirrorX = false) {
  return {
    id,
    primitive,
    params,
    material,
    position,
    rotationDeg,
    scale,
    mirrorX,
    modifiers: [],
    csg: [],
    godotSuffix: '',
  };
}

function bp({
  name,
  seed,
  targetHeightMeters,
  primaryMaterialPattern,
  palette,
  materials,
  parts,
  sockets = [],
  colliderMode = 'none',
  colliderSuffix = '-col',
  externalCollider = true,
  triangleBudget = 2500,
  style = 'hard_surface',
}) {
  return {
    version: '1.0',
    name,
    seed,
    archetype: 'custom_parts',
    detailLevel: 'low_poly',
    style,
    targetHeightMeters,
    palette,
    primaryMaterialPattern,
    textureResolution: 256,
    textureSize: 256,
    materials,
    archetypeParams: defaultArchParams,
    parts,
    sockets,
    rig: { enabled: false, skinningMode: 'rigid' },
    animations: [],
    godot: {
      colliderMode,
      colliderSuffix,
      externalCollider,
      generateGuidesNoimp: false,
      forwardAxis: '-Z',
      originAtFloor: true,
      triangleBudget,
    },
  };
}

const BLUEPRINTS = [
  // 1. Arena 01: Parked white Sicilian sedan beyond the low wall
  bp({
    name: 'car_white_parked',
    seed: 5501,
    targetHeightMeters: 1.48,
    primaryMaterialPattern: 'matte_plastic',
    palette: { primary: '#d8d6cc', secondary: '#2d323a', accent: '#c95c2b', emissive: '#ffd28a', metal: '#6a727c' },
    materials: {
      body: mat('matte_plastic', '#d8d6cc', '#9c9b92', 0.62, 0.22, { dirt: 0.42 }),
      glass: mat('scifi_panels', '#24303c', '#141c24', 0.28, 0.55, { dirt: 0.18 }),
      rubber: mat('matte_plastic', '#222428', '#15171a', 0.88, 0.04, { dirt: 0.48 }),
      metal: mat('brushed_metal', '#6a727c', '#3c424a', 0.46, 0.78),
      lamp: mat('matte_plastic', '#ffd898', '#c89240', 0.25, 0.0, { emissiveIntensity: 1.4 }),
    },
    parts: [
      part('chassis_lower', 'beveled_box', { width: 1.76, height: 0.58, depth: 4.15, bevel: 0.08 }, 'body', [0, 0.56, 0]),
      part('cabin', 'beveled_box', { width: 1.54, height: 0.62, depth: 2.05, bevel: 0.09 }, 'body', [0, 1.12, -0.15]),
      part('windshield_f', 'beveled_box', { width: 1.42, height: 0.46, depth: 0.1, bevel: 0.02 }, 'glass', [0, 1.1, 0.88], [-22, 0, 0]),
      part('windshield_r', 'beveled_box', { width: 1.42, height: 0.44, depth: 0.1, bevel: 0.02 }, 'glass', [0, 1.1, -1.16], [22, 0, 0]),
      part('side_glass', 'beveled_box', { width: 1.58, height: 0.42, depth: 1.65, bevel: 0.02 }, 'glass', [0, 1.12, -0.15]),
      part('bumper_f', 'beveled_box', { width: 1.8, height: 0.22, depth: 0.24, bevel: 0.04 }, 'rubber', [0, 0.36, 2.06]),
      part('bumper_r', 'beveled_box', { width: 1.8, height: 0.22, depth: 0.24, bevel: 0.04 }, 'rubber', [0, 0.36, -2.06]),
      part('headlight_l', 'beveled_box', { width: 0.32, height: 0.16, depth: 0.08, bevel: 0.02 }, 'lamp', [-0.62, 0.64, 2.06], [0, 0, 0], [1, 1, 1], true),
      part('wheel_fl', 'cylinder', { height: 0.26, radiusTop: 0.32, radiusBottom: 0.32, radialSegments: 14 }, 'rubber', [-0.84, 0.32, 1.28], [0, 0, 90], [1, 1, 1], true),
      part('wheel_rl', 'cylinder', { height: 0.26, radiusTop: 0.32, radiusBottom: 0.32, radialSegments: 14 }, 'rubber', [-0.84, 0.32, -1.28], [0, 0, 90], [1, 1, 1], true),
      part('hub_fl', 'cylinder', { height: 0.28, radiusTop: 0.16, radiusBottom: 0.16, radialSegments: 10 }, 'metal', [-0.84, 0.32, 1.28], [0, 0, 90], [1, 1, 1], true),
      part('hub_rl', 'cylinder', { height: 0.28, radiusTop: 0.16, radiusBottom: 0.16, radialSegments: 10 }, 'metal', [-0.84, 0.32, -1.28], [0, 0, 90], [1, 1, 1], true),
    ],
    colliderMode: 'none',
    externalCollider: true,
    triangleBudget: 2500,
  }),

  // 2. Arena 01: Wooden pallet + stacked tires barricade
  bp({
    name: 'pallet_barricade',
    seed: 5502,
    targetHeightMeters: 1.18,
    primaryMaterialPattern: 'wood',
    palette: { primary: '#7d5b3b', secondary: '#24262b', accent: '#996d44', emissive: '#ff8822', metal: '#5a5f66' },
    materials: {
      wood: mat('wood', '#7d5b3b', '#4d3520', 0.86, 0.04, { dirt: 0.44 }),
      rubber: mat('matte_plastic', '#24262b', '#14161a', 0.9, 0.04, { dirt: 0.5 }),
      metal: mat('brushed_metal', '#5a5f66', '#32363c', 0.62, 0.72, { dirt: 0.4 }),
    },
    parts: [
      part('pallet_back', 'beveled_box', { width: 1.9, height: 1.12, depth: 0.14, bevel: 0.02 }, 'wood', [0, 0.56, -0.15], [8, 0, 0]),
      part('slat_1', 'beveled_box', { width: 1.95, height: 0.16, depth: 0.06, bevel: 0.01 }, 'wood', [0, 0.22, -0.05], [8, 0, 0]),
      part('slat_2', 'beveled_box', { width: 1.95, height: 0.16, depth: 0.06, bevel: 0.01 }, 'wood', [0, 0.56, -0.09], [8, 0, 0]),
      part('slat_3', 'beveled_box', { width: 1.95, height: 0.16, depth: 0.06, bevel: 0.01 }, 'wood', [0, 0.9, -0.13], [8, 0, 0]),
      part('tire_lo', 'cylinder', { height: 0.28, radiusTop: 0.34, radiusBottom: 0.34, radialSegments: 16 }, 'rubber', [-0.55, 0.14, 0.26]),
      part('tire_hi', 'cylinder', { height: 0.28, radiusTop: 0.33, radiusBottom: 0.33, radialSegments: 16 }, 'rubber', [-0.48, 0.42, 0.24], [0, 0, 6]),
      part('tire_lean', 'cylinder', { height: 0.26, radiusTop: 0.34, radiusBottom: 0.34, radialSegments: 16 }, 'rubber', [0.58, 0.34, 0.22], [72, -18, 0]),
      part('fence_post_l', 'cylinder', { height: 1.18, radiusTop: 0.05, radiusBottom: 0.05, radialSegments: 8 }, 'metal', [-0.95, 0.59, -0.22], [0, 0, 0], [1, 1, 1], true),
    ],
    colliderMode: 'box',
    colliderSuffix: '-col',
    externalCollider: false,
    triangleBudget: 2500,
  }),

  // 3. Arena 01: Industrial blue plastic drum
  bp({
    name: 'blue_drum',
    seed: 5503,
    targetHeightMeters: 0.96,
    primaryMaterialPattern: 'matte_plastic',
    palette: { primary: '#1e5aa8', secondary: '#14386b', accent: '#22262c', emissive: '#44aaff', metal: '#4a5058' },
    materials: {
      blue_plastic: mat('matte_plastic', '#1e5aa8', '#14386b', 0.56, 0.08, { dirt: 0.38 }),
      lid: mat('matte_plastic', '#22262c', '#121418', 0.65, 0.12),
      clamp: mat('brushed_metal', '#6e7680', '#3d4248', 0.42, 0.82),
    },
    parts: [
      part('body', 'lathe', {
        radialSegments: 18,
        profile: [[0.29, 0], [0.31, 0.04], [0.3, 0.28], [0.32, 0.32], [0.3, 0.36], [0.3, 0.62], [0.32, 0.66], [0.3, 0.7], [0.29, 0.9], [0.27, 0.93]],
      }, 'blue_plastic', [0, 0, 0]),
      part('lid', 'cylinder', { height: 0.05, radiusTop: 0.305, radiusBottom: 0.305, radialSegments: 18 }, 'lid', [0, 0.935, 0]),
      part('ring', 'cylinder', { height: 0.03, radiusTop: 0.315, radiusBottom: 0.315, radialSegments: 18 }, 'clamp', [0, 0.92, 0]),
    ],
    colliderMode: 'none',
    externalCollider: true,
    triangleBudget: 2500,
  }),

  // 4. Arena 01: Plastic green garden chair
  bp({
    name: 'green_chair',
    seed: 5504,
    targetHeightMeters: 0.84,
    primaryMaterialPattern: 'matte_plastic',
    palette: { primary: '#2d6e44', secondary: '#1d4b2d', accent: '#489160', emissive: '#66ff99', metal: '#485058' },
    materials: {
      green: mat('matte_plastic', '#2d6e44', '#1d4b2d', 0.58, 0.05, { dirt: 0.35 }),
    },
    parts: [
      part('seat', 'beveled_box', { width: 0.46, height: 0.05, depth: 0.44, bevel: 0.015 }, 'green', [0, 0.44, 0]),
      part('backrest', 'beveled_box', { width: 0.44, height: 0.4, depth: 0.05, bevel: 0.015 }, 'green', [0, 0.64, -0.2], [-10, 0, 0]),
      part('arm_l', 'beveled_box', { width: 0.06, height: 0.04, depth: 0.42, bevel: 0.01 }, 'green', [-0.23, 0.61, 0], [0, 0, 0], [1, 1, 1], true),
      part('leg_fl', 'beveled_box', { width: 0.05, height: 0.45, depth: 0.05, bevel: 0.01 }, 'green', [-0.2, 0.22, 0.18], [5, 0, -4], [1, 1, 1], true),
      part('leg_bl', 'beveled_box', { width: 0.05, height: 0.45, depth: 0.05, bevel: 0.01 }, 'green', [-0.2, 0.22, -0.18], [-6, 0, -4], [1, 1, 1], true),
      part('arm_post_l', 'beveled_box', { width: 0.04, height: 0.18, depth: 0.04, bevel: 0.01 }, 'green', [-0.23, 0.52, 0.17], [0, 0, 0], [1, 1, 1], true),
    ],
    colliderMode: 'none',
    externalCollider: true,
    triangleBudget: 2500,
  }),

  // 5. Arena 04 (Silence Forest): Carved Stone Totem Pillar
  bp({
    name: 'totem_pillar',
    seed: 5505,
    targetHeightMeters: 3.9,
    primaryMaterialPattern: 'stone',
    palette: { primary: '#566068', secondary: '#343c42', accent: '#3ea8ff', emissive: '#48b8ff', metal: '#465058' },
    materials: {
      stone: mat('stone', '#566068', '#343c42', 0.9, 0.04, { dirt: 0.45, normalStrength: 1.15 }),
      moss: mat('foliage', '#3b5842', '#263a2a', 0.88, 0.0, { dirt: 0.3 }),
      rune: mat('matte_plastic', '#48b8ff', '#1b6aa8', 0.2, 0.0, { emissiveIntensity: 2.4 }),
    },
    parts: [
      part('plinth', 'beveled_box', { width: 1.38, height: 0.58, depth: 1.38, bevel: 0.08 }, 'stone', [0, 0.29, 0]),
      part('shaft_lo', 'beveled_box', { width: 0.96, height: 1.5, depth: 0.96, bevel: 0.08 }, 'stone', [0, 1.32, 0]),
      part('mask_mid', 'beveled_box', { width: 1.12, height: 0.92, depth: 1.04, bevel: 0.09 }, 'stone', [0, 2.52, 0]),
      part('crown', 'beveled_box', { width: 1.24, height: 0.62, depth: 1.12, bevel: 0.09 }, 'stone', [0, 3.28, 0]),
      part('cap', 'cone', { height: 0.55, radius: 0.72, radialSegments: 6 }, 'moss', [0, 3.82, 0]),
      part('rune_eye_l', 'beveled_box', { width: 0.22, height: 0.12, depth: 0.08, bevel: 0.02 }, 'rune', [-0.24, 2.62, 0.52], [0, 0, 0], [1, 1, 1], true),
      part('rune_stripe', 'beveled_box', { width: 0.14, height: 0.95, depth: 0.06, bevel: 0.01 }, 'rune', [0, 1.35, 0.48]),
    ],
    colliderMode: 'none',
    externalCollider: true,
    triangleBudget: 2500,
  }),

  // 6. Arena 07 (Monastero ShadowSlug): Wing Chun Mook Yan Jong wooden dummy
  bp({
    name: 'mook_yan_jong',
    seed: 5506,
    targetHeightMeters: 1.76,
    primaryMaterialPattern: 'wood',
    palette: { primary: '#6e4527', secondary: '#3e2412', accent: '#9a2620', emissive: '#ffaa44', metal: '#464a50' },
    materials: {
      wood: mat('wood', '#6e4527', '#3e2412', 0.72, 0.06, { edgeWear: 0.38 }),
      frame: mat('wood', '#4a2e1a', '#2c190c', 0.82, 0.04),
      sash: mat('fabric', '#9a2620', '#5e1410', 0.88, 0.0),
    },
    parts: [
      part('base_l', 'beveled_box', { width: 0.16, height: 0.12, depth: 1.18, bevel: 0.02 }, 'frame', [-0.46, 0.06, 0], [0, 0, 0], [1, 1, 1], true),
      part('post_l', 'beveled_box', { width: 0.12, height: 1.42, depth: 0.12, bevel: 0.02 }, 'frame', [-0.46, 0.76, -0.18], [0, 0, 0], [1, 1, 1], true),
      part('rail_hi', 'beveled_box', { width: 1.06, height: 0.1, depth: 0.1, bevel: 0.015 }, 'frame', [0, 1.24, -0.18]),
      part('rail_lo', 'beveled_box', { width: 1.06, height: 0.1, depth: 0.1, bevel: 0.015 }, 'frame', [0, 0.56, -0.18]),
      part('trunk', 'cylinder', { height: 1.62, radiusTop: 0.13, radiusBottom: 0.14, radialSegments: 14 }, 'wood', [0, 0.94, 0]),
      part('sash_wrap', 'cylinder', { height: 0.18, radiusTop: 0.148, radiusBottom: 0.148, radialSegments: 14 }, 'sash', [0, 1.56, 0]),
      part('arm_hi_l', 'cylinder', { height: 0.56, radiusTop: 0.036, radiusBottom: 0.045, radialSegments: 10 }, 'wood', [-0.1, 1.32, 0.24], [82, 16, 0]),
      part('arm_hi_r', 'cylinder', { height: 0.56, radiusTop: 0.036, radiusBottom: 0.045, radialSegments: 10 }, 'wood', [0.1, 1.26, 0.24], [82, -16, 0]),
      part('arm_mid', 'cylinder', { height: 0.52, radiusTop: 0.038, radiusBottom: 0.046, radialSegments: 10 }, 'wood', [0, 1.02, 0.24], [90, 0, 0]),
      part('leg_bar', 'beveled_box', { width: 0.09, height: 0.1, depth: 0.58, bevel: 0.015 }, 'wood', [0, 0.52, 0.28], [18, 0, 0]),
    ],
    colliderMode: 'none',
    externalCollider: true,
    triangleBudget: 2500,
  }),

  // 7. Arena 10 (Ny: ~madonnina): Roadside Sicilian Votive Shrine
  bp({
    name: 'shrine_madonnina',
    seed: 5507,
    targetHeightMeters: 2.85,
    primaryMaterialPattern: 'stone',
    palette: { primary: '#9a968c', secondary: '#605d56', accent: '#ffb040', emissive: '#ffd27a', metal: '#4a4e54' },
    materials: {
      stone: mat('stone', '#9a968c', '#605d56', 0.88, 0.04, { dirt: 0.4 }),
      roof: mat('stone', '#784836', '#4a2b20', 0.84, 0.05),
      statue: mat('stone', '#dcd8ce', '#a8a296', 0.62, 0.08),
      glow: mat('matte_plastic', '#ffe29c', '#ffaa33', 0.2, 0.0, { emissiveIntensity: 2.6 }),
    },
    parts: [
      part('pedestal', 'beveled_box', { width: 1.9, height: 1.05, depth: 1.35, bevel: 0.06 }, 'stone', [0, 0.525, 0]),
      part('niche_back', 'beveled_box', { width: 1.56, height: 1.25, depth: 0.42, bevel: 0.05 }, 'stone', [0, 1.65, -0.34]),
      part('niche_col_l', 'beveled_box', { width: 0.26, height: 1.25, depth: 0.85, bevel: 0.04 }, 'stone', [-0.68, 1.65, 0], [0, 0, 0], [1, 1, 1], true),
      part('roof_slab', 'beveled_box', { width: 2.15, height: 0.26, depth: 1.56, bevel: 0.05 }, 'roof', [0, 2.38, 0]),
      part('gable', 'cone', { height: 0.52, radius: 1.12, radialSegments: 4 }, 'roof', [0, 2.74, 0], [0, 45, 0]),
      part('statue_body', 'capsule', { radius: 0.16, length: 0.58, capSegments: 6, radialSegments: 10 }, 'statue', [0, 1.48, 0.02]),
      part('lantern_l', 'beveled_box', { width: 0.2, height: 0.28, depth: 0.2, bevel: 0.02 }, 'glow', [-0.62, 1.18, 0.52], [0, 0, 0], [1, 1, 1], true),
    ],
    colliderMode: 'none',
    externalCollider: true,
    triangleBudget: 2500,
  }),

  // 8. Arena 09 (Ny: ~cimitero): Weathered Cemetery Gravestone Monolith
  bp({
    name: 'gravestone_monolith',
    seed: 5508,
    targetHeightMeters: 1.48,
    primaryMaterialPattern: 'stone',
    palette: { primary: '#7a7d7e', secondary: '#45484a', accent: '#5a6258', emissive: '#ffd27a', metal: '#464a4e' },
    materials: {
      stone: mat('stone', '#7a7d7e', '#45484a', 0.9, 0.04, { dirt: 0.46, normalStrength: 1.1 }),
      trim: mat('stone', '#565a5c', '#323538', 0.86, 0.06),
    },
    parts: [
      part('base', 'beveled_box', { width: 0.88, height: 0.22, depth: 0.44, bevel: 0.04 }, 'trim', [0, 0.11, 0]),
      part('slab', 'beveled_box', { width: 0.72, height: 1.02, depth: 0.24, bevel: 0.05 }, 'stone', [0, 0.72, 0]),
      part('arch_top', 'cylinder', { height: 0.24, radiusTop: 0.34, radiusBottom: 0.34, radialSegments: 12 }, 'stone', [0, 1.16, 0], [90, 0, 0]),
      part('cross_v', 'beveled_box', { width: 0.09, height: 0.42, depth: 0.06, bevel: 0.01 }, 'trim', [0, 0.86, 0.13]),
      part('cross_h', 'beveled_box', { width: 0.28, height: 0.08, depth: 0.06, bevel: 0.01 }, 'trim', [0, 0.96, 0.13]),
    ],
    colliderMode: 'none',
    externalCollider: true,
    triangleBudget: 2500,
  }),

  // 9. Arena 05 (Sala d'attesa bunker): Twin Peaks Lodge Floor Lamp
  bp({
    name: 'lodge_floor_lamp',
    seed: 5509,
    targetHeightMeters: 2.08,
    primaryMaterialPattern: 'brushed_metal',
    palette: { primary: '#2d2824', secondary: '#8e6b3a', accent: '#fff0c4', emissive: '#ffbe5c', metal: '#8e6b3a' },
    materials: {
      brass: mat('brushed_metal', '#8e6b3a', '#4a361a', 0.38, 0.82),
      shade: mat('fabric', '#fff0c4', '#d4b47a', 0.72, 0.0, { emissiveIntensity: 1.9 }),
    },
    parts: [
      part('foot', 'cylinder', { height: 0.08, radiusTop: 0.22, radiusBottom: 0.28, radialSegments: 16 }, 'brass', [0, 0.04, 0]),
      part('stem', 'cylinder', { height: 1.62, radiusTop: 0.028, radiusBottom: 0.036, radialSegments: 10 }, 'brass', [0, 0.88, 0]),
      part('collar', 'cylinder', { height: 0.08, radiusTop: 0.07, radiusBottom: 0.05, radialSegments: 12 }, 'brass', [0, 1.66, 0]),
      part('shade', 'cylinder', { height: 0.42, radiusTop: 0.18, radiusBottom: 0.28, radialSegments: 16 }, 'shade', [0, 1.87, 0]),
    ],
    colliderMode: 'none',
    externalCollider: true,
    triangleBudget: 2500,
  }),

  // 10. Hub 3D (Bunker Slug): Post-nuclear Federal CRT Terminal
  bp({
    name: 'bunker_terminal_fed',
    seed: 5510,
    targetHeightMeters: 1.88,
    primaryMaterialPattern: 'scifi_panels',
    palette: { primary: '#384048', secondary: '#1e242a', accent: '#52ff9a', emissive: '#38ff8c', metal: '#58626c' },
    materials: {
      casing: mat('scifi_panels', '#384048', '#20262c', 0.62, 0.58, { edgeWear: 0.42, dirt: 0.32 }),
      metal: mat('brushed_metal', '#58626c', '#2e343c', 0.48, 0.82),
      screen: mat('matte_plastic', '#24583c', '#123020', 0.22, 0.1, { emissiveIntensity: 2.2 }),
      amber: mat('matte_plastic', '#ff9b30', '#994c10', 0.25, 0.0, { emissiveIntensity: 2.0 }),
    },
    parts: [
      part('base_cab', 'beveled_box', { width: 1.12, height: 0.92, depth: 0.78, bevel: 0.05 }, 'casing', [0, 0.46, 0]),
      part('keyboard_deck', 'beveled_box', { width: 1.08, height: 0.14, depth: 0.42, bevel: 0.03 }, 'metal', [0, 0.94, 0.28], [16, 0, 0]),
      part('crt_hood', 'beveled_box', { width: 1.04, height: 0.78, depth: 0.66, bevel: 0.06 }, 'casing', [0, 1.38, -0.06]),
      part('crt_screen', 'beveled_box', { width: 0.82, height: 0.54, depth: 0.06, bevel: 0.02 }, 'screen', [0, 1.38, 0.27]),
      part('status_bar', 'beveled_box', { width: 0.34, height: 0.08, depth: 0.06, bevel: 0.01 }, 'amber', [-0.24, 1.82, 0.18]),
      part('antenna_l', 'cylinder', { height: 0.34, radiusTop: 0.018, radiusBottom: 0.026, radialSegments: 8 }, 'metal', [0.38, 1.92, -0.22]),
    ],
    colliderMode: 'box',
    colliderSuffix: '-col',
    externalCollider: false,
    triangleBudget: 2500,
  }),

  // 11. Stanza Allenamento 04: Pedana Allenamento
  bp({
    name: 'pedana_allenamento',
    seed: 5511,
    targetHeightMeters: 0.18,
    primaryMaterialPattern: 'brushed_metal',
    palette: { primary: '#343c46', secondary: '#1c222a', accent: '#36c5ff', emissive: '#36c5ff', metal: '#5a6672' },
    materials: {
      steel: mat('scifi_panels', '#343c46', '#1e242c', 0.56, 0.68, { edgeWear: 0.38 }),
      grid: mat('brushed_metal', '#283038', '#181e24', 0.64, 0.55),
      neon: mat('matte_plastic', '#36c5ff', '#166899', 0.2, 0.0, { emissiveIntensity: 2.4 }),
    },
    parts: [
      part('platform_base', 'cylinder', { height: 0.14, radiusTop: 2.55, radiusBottom: 2.75, radialSegments: 8 }, 'steel', [0, 0.07, 0]),
      part('platform_mat', 'cylinder', { height: 0.03, radiusTop: 2.28, radiusBottom: 2.28, radialSegments: 8 }, 'grid', [0, 0.155, 0]),
      part('neon_ring', 'cylinder', { height: 0.025, radiusTop: 2.44, radiusBottom: 2.44, radialSegments: 8 }, 'neon', [0, 0.145, 0]),
    ],
    colliderMode: 'none',
    externalCollider: true,
    triangleBudget: 2500,
  }),

  // 12. Stanza Allenamento 04: Mokujin Infetto (2 Stadio) — wooden dummy with organic infection + sentient left-shoulder eye
  bp({
    name: 'mokujin_stage2',
    seed: 5512,
    targetHeightMeters: 1.88,
    primaryMaterialPattern: 'bark',
    style: 'organic',
    palette: { primary: '#7a5436', secondary: '#3e2918', accent: '#52ff4d', emissive: '#ff3b3b', metal: '#4a3d2e' },
    materials: {
      bark: mat('bark', '#7a5436', '#422a18', 0.86, 0.04, { normalStrength: 1.25, dirt: 0.42 }),
      spore: mat('foliage', '#3b6a30', '#1e3c18', 0.72, 0.06, { emissiveIntensity: 0.65 }),
      eye_sclera: mat('matte_plastic', '#f2e8d4', '#c8b89a', 0.28, 0.0, { emissiveIntensity: 0.9 }),
      eye_pupil: mat('matte_plastic', '#ff2233', '#990c18', 0.15, 0.0, { emissiveIntensity: 2.8 }),
    },
    parts: [
      part('leg_l', 'cylinder', { height: 0.78, radiusTop: 0.11, radiusBottom: 0.1, radialSegments: 10 }, 'bark', [-0.16, 0.39, 0], [0, 0, 0], [1, 1, 1], true),
      part('pelvis', 'beveled_box', { width: 0.48, height: 0.22, depth: 0.28, bevel: 0.04 }, 'bark', [0, 0.84, 0]),
      part('torso', 'cylinder', { height: 0.56, radiusTop: 0.24, radiusBottom: 0.19, radialSegments: 12 }, 'bark', [0, 1.22, 0]),
      part('head', 'cylinder', { height: 0.34, radiusTop: 0.145, radiusBottom: 0.155, radialSegments: 12 }, 'bark', [0, 1.68, 0]),
      part('nose_peg', 'cylinder', { height: 0.12, radiusTop: 0.025, radiusBottom: 0.032, radialSegments: 8 }, 'bark', [0, 1.68, -0.18], [90, 0, 0]),
      part('arm_l', 'cylinder', { height: 0.64, radiusTop: 0.085, radiusBottom: 0.075, radialSegments: 10 }, 'bark', [-0.34, 1.18, 0], [0, 0, 14], [1, 1, 1], true),
      // Stage II organic infection growth on left shoulder + sentient eye
      part('spore_shoulder', 'geodesic_sphere', { radius: 0.17, detail: 1 }, 'spore', [-0.26, 1.48, -0.04]),
      part('spore_rib', 'geodesic_sphere', { radius: 0.12, detail: 1 }, 'spore', [-0.18, 1.26, -0.16]),
      part('sentient_eye_white', 'sphere', { radius: 0.085, widthSegments: 12, heightSegments: 8 }, 'eye_sclera', [-0.29, 1.52, -0.15]),
      part('sentient_eye_pupil', 'sphere', { radius: 0.045, widthSegments: 10, heightSegments: 8 }, 'eye_pupil', [-0.3, 1.52, -0.21]),
    ],
    colliderMode: 'none',
    externalCollider: true,
    triangleBudget: 2500,
  }),

  // 13. Accessory: Trilly (mazzo di chiavi / talismano alato)
  bp({
    name: 'trilly',
    seed: 5513,
    targetHeightMeters: 0.28,
    primaryMaterialPattern: 'brushed_metal',
    palette: { primary: '#d4b448', secondary: '#8a6c22', accent: '#6be8ff', emissive: '#6be8ff', metal: '#d4b448' },
    materials: {
      brass: mat('brushed_metal', '#d4b448', '#8a6c22', 0.34, 0.88),
      wing: mat('matte_plastic', '#7cecff', '#3a9ec8', 0.25, 0.15, { emissiveIntensity: 1.5 }),
    },
    parts: [
      part('ring', 'cylinder', { height: 0.025, radiusTop: 0.06, radiusBottom: 0.06, radialSegments: 14 }, 'brass', [0, 0.22, 0], [90, 0, 0]),
      part('key_a', 'beveled_box', { width: 0.032, height: 0.18, depth: 0.014, bevel: 0.004 }, 'brass', [-0.025, 0.1, 0], [0, 0, -10]),
      part('key_b', 'beveled_box', { width: 0.032, height: 0.16, depth: 0.014, bevel: 0.004 }, 'brass', [0.025, 0.11, 0.01], [0, 0, 12]),
      part('wing_l', 'beveled_box', { width: 0.1, height: 0.06, depth: 0.012, bevel: 0.004 }, 'wing', [-0.08, 0.22, 0], [0, 0, 18], [1, 1, 1], true),
    ],
    colliderMode: 'none',
    externalCollider: true,
    triangleBudget: 1500,
  }),

  // 14. Accessory: Jeff (borraccia da battaglia)
  bp({
    name: 'jeff',
    seed: 5514,
    targetHeightMeters: 0.3,
    primaryMaterialPattern: 'brushed_metal',
    palette: { primary: '#4e5d44', secondary: '#2c3626', accent: '#9a7a4a', emissive: '#88ff66', metal: '#707880' },
    materials: {
      canteen: mat('brushed_metal', '#4e5d44', '#2c3626', 0.56, 0.62, { dirt: 0.35 }),
      cap: mat('brushed_metal', '#707880', '#3d4248', 0.42, 0.85),
      strap: mat('fabric', '#6e4e2e', '#3e2a16', 0.85, 0.0),
    },
    parts: [
      part('flask', 'cylinder', { height: 0.22, radiusTop: 0.09, radiusBottom: 0.095, radialSegments: 14 }, 'canteen', [0, 0.11, 0], [0, 0, 0], [1, 1, 0.65]),
      part('neck', 'cylinder', { height: 0.045, radiusTop: 0.032, radiusBottom: 0.036, radialSegments: 10 }, 'cap', [0, 0.24, 0]),
      part('cap', 'cylinder', { height: 0.032, radiusTop: 0.038, radiusBottom: 0.038, radialSegments: 10 }, 'cap', [0, 0.28, 0]),
      part('belt_band', 'beveled_box', { width: 0.2, height: 0.04, depth: 0.14, bevel: 0.008 }, 'strap', [0, 0.12, 0]),
    ],
    colliderMode: 'none',
    externalCollider: true,
    triangleBudget: 1500,
  }),

  // 15. Accessory: Silvio come il gatto (Orologio)
  bp({
    name: 'silvio_orologio',
    seed: 5515,
    targetHeightMeters: 0.24,
    primaryMaterialPattern: 'brushed_metal',
    palette: { primary: '#c8a248', secondary: '#24201c', accent: '#f2e8cc', emissive: '#ffcf66', metal: '#c8a248' },
    materials: {
      gold: mat('brushed_metal', '#c8a248', '#7c6020', 0.32, 0.88),
      dial: mat('matte_plastic', '#f2e8cc', '#c8bc9a', 0.35, 0.05, { emissiveIntensity: 0.6 }),
      band: mat('fabric', '#2c221c', '#18120e', 0.82, 0.05),
    },
    parts: [
      part('strap', 'cylinder', { height: 0.045, radiusTop: 0.09, radiusBottom: 0.09, radialSegments: 16 }, 'band', [0, 0.1, 0]),
      part('bezel', 'cylinder', { height: 0.03, radiusTop: 0.06, radiusBottom: 0.06, radialSegments: 16 }, 'gold', [0, 0.1, 0.088], [90, 0, 0]),
      part('face', 'cylinder', { height: 0.012, radiusTop: 0.048, radiusBottom: 0.048, radialSegments: 16 }, 'dial', [0, 0.1, 0.104], [90, 0, 0]),
      part('cat_ear_l', 'cone', { height: 0.038, radius: 0.018, radialSegments: 6 }, 'gold', [-0.036, 0.165, 0.088], [0, 0, 16], [1, 1, 1], true),
    ],
    colliderMode: 'none',
    externalCollider: true,
    triangleBudget: 1500,
  }),

  // 16. Accessory: Goccia di Mare (collana)
  bp({
    name: 'goccia_di_mare',
    seed: 5516,
    targetHeightMeters: 0.26,
    primaryMaterialPattern: 'matte_plastic',
    palette: { primary: '#2aa8ff', secondary: '#0e4c88', accent: '#b8e8ff', emissive: '#44ccff', metal: '#b8c4d0' },
    materials: {
      gem: mat('matte_plastic', '#2aa8ff', '#0e4c88', 0.18, 0.12, { emissiveIntensity: 1.8 }),
      silver: mat('brushed_metal', '#b8c4d0', '#6e7a86', 0.3, 0.9),
    },
    parts: [
      part('drop_body', 'sphere', { radius: 0.062, widthSegments: 12, heightSegments: 10 }, 'gem', [0, 0.07, 0]),
      part('drop_tip', 'cone', { height: 0.095, radius: 0.056, radialSegments: 12 }, 'gem', [0, 0.14, 0]),
      part('bail', 'cylinder', { height: 0.025, radiusTop: 0.024, radiusBottom: 0.024, radialSegments: 12 }, 'silver', [0, 0.2, 0], [90, 0, 0]),
      part('cord_l', 'cylinder', { height: 0.08, radiusTop: 0.008, radiusBottom: 0.008, radialSegments: 8 }, 'silver', [-0.035, 0.23, 0], [0, 0, -28], [1, 1, 1], true),
    ],
    colliderMode: 'none',
    externalCollider: true,
    triangleBudget: 1500,
  }),

  // 17. Weapon: Katana ShadowSlug
  bp({
    name: 'katana_shadow',
    seed: 5517,
    targetHeightMeters: 1.15,
    primaryMaterialPattern: 'brushed_metal',
    palette: { primary: '#cfd6de', secondary: '#1c1e24', accent: '#a82222', emissive: '#5ce1ff', metal: '#cfd6de' },
    materials: {
      blade: mat('brushed_metal', '#cfd6de', '#7c8692', 0.24, 0.92),
      hilt: mat('fabric', '#1c1e24', '#101216', 0.85, 0.05),
      guard: mat('brushed_metal', '#a82222', '#521010', 0.42, 0.78),
    },
    parts: [
      part('tsuka', 'cylinder', { height: 0.28, radiusTop: 0.022, radiusBottom: 0.024, radialSegments: 10 }, 'hilt', [0, 0.14, 0]),
      part('tsuba', 'cylinder', { height: 0.018, radiusTop: 0.062, radiusBottom: 0.062, radialSegments: 14 }, 'guard', [0, 0.29, 0]),
      part('blade', 'beveled_box', { width: 0.016, height: 0.84, depth: 0.044, bevel: 0.004 }, 'blade', [0, 0.72, 0]),
    ],
    sockets: [{ name: 'socket_grip', position: [0, 0.16, 0], rotationDeg: [0, 0, 0] }],
    colliderMode: 'none',
    externalCollider: true,
    triangleBudget: 1500,
  }),

  // 18. Weapon: Chainsaw Sawjer (Sonny Sawjer)
  bp({
    name: 'chainsaw_sawjer',
    seed: 5518,
    targetHeightMeters: 0.42,
    primaryMaterialPattern: 'brushed_metal',
    palette: { primary: '#e65a1a', secondary: '#24262a', accent: '#c8cfd6', emissive: '#ff3322', metal: '#889098' },
    materials: {
      orange: mat('matte_plastic', '#e65a1a', '#9c360c', 0.48, 0.18, { edgeWear: 0.45, dirt: 0.35 }),
      steel: mat('brushed_metal', '#9aa2aa', '#4a5058', 0.38, 0.88),
      grip: mat('matte_plastic', '#222428', '#14161a', 0.82, 0.05),
    },
    parts: [
      part('engine', 'beveled_box', { width: 0.24, height: 0.26, depth: 0.36, bevel: 0.04 }, 'orange', [0, 0.14, 0.18]),
      part('top_handle', 'beveled_box', { width: 0.26, height: 0.04, depth: 0.24, bevel: 0.01 }, 'grip', [0, 0.34, 0.12]),
      part('bar', 'beveled_box', { width: 0.036, height: 0.14, depth: 0.68, bevel: 0.008 }, 'steel', [0, 0.14, -0.32]),
      part('tip', 'cylinder', { height: 0.036, radiusTop: 0.07, radiusBottom: 0.07, radialSegments: 12 }, 'steel', [0, 0.14, -0.66], [0, 0, 90]),
    ],
    sockets: [{ name: 'socket_grip', position: [0, 0.2, 0.32], rotationDeg: [0, 0, 0] }],
    colliderMode: 'none',
    externalCollider: true,
    triangleBudget: 2000,
  }),
];

for (const b of BLUEPRINTS) {
  const file = path.join(OUT_DIR, `${b.name}.blueprint.json`);
  fs.writeFileSync(file, JSON.stringify(b, null, 2));
  console.log(`Wrote ${file}`);
}
