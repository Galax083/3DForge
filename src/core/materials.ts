import * as THREE from 'three';
import type { MaterialPattern, MaterialSpec, PaletteSpec, TextureResolution } from './blueprint';
import { NoiseField3D } from './prng';

/**
 * Production Pure-TS Procedural PBR Material & Texture Generator
 * 3-Pass Physically Based Synthesis:
 *   Pass 1: Seamless multi-scale Height Field (tileable Simplex fBm + periodic Voronoi + surface features)
 *   Pass 2: Spatial Curvature (Convexity) & Cavity Extraction from Height Field:
 *           - Convex ridges & beveled edges -> smoother / glossier roughness + subtle edge wear & metallic sheen
 *           - Concave grooves & micro-cavities -> higher matte roughness + ambient occlusion darkening + dust/oxidation
 *   Pass 3: 3x3 Tileable Sobel Filter -> True OpenGL/glTF Tangent-Space Normal Map (+X right, +Y up, +Z out)
 *
 * Produces RGBA DataTextures (zero DOM <canvas> dependency, bit-identical in Node.js and Browser).
 */

export interface RawTextureBuffer {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface GeneratedMaterialBundle {
  name: string;
  material: THREE.MeshStandardMaterial;
  textures: {
    albedo: THREE.DataTexture;
    roughness: THREE.DataTexture;
    metalness: THREE.DataTexture;
    orm: THREE.DataTexture;
    normal: THREE.DataTexture;
    occlusion: THREE.DataTexture;
    emissive?: THREE.DataTexture;
  };
}

/**
 * Computes a single tangent-space normal sample using 3x3 Sobel gradients
 * in OpenGL (+X right, +Y up, +Z out) convention required by glTF 2.0 and Godot 4.8.
 */
export function sobelHeightToOpenGLNormal(
  hTL: number,
  hT: number,
  hTR: number,
  hL: number,
  hR: number,
  hBL: number,
  hB: number,
  hBR: number,
  strength: number
): [number, number, number] {
  const dx = (hTR + 2 * hR + hBR - (hTL + 2 * hL + hBL)) * strength;
  const dy = (hBL + 2 * hB + hBR - (hTL + 2 * hT + hTR)) * strength;
  const dz = 1.0;
  const invLen = 1 / Math.hypot(dx, dy, dz);
  return [
    Math.round((-dx * invLen * 0.5 + 0.5) * 255),
    Math.round((dy * invLen * 0.5 + 0.5) * 255),
    Math.round((dz * invLen * 0.5 + 0.5) * 255),
  ];
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function createDataTexture(
  data: Uint8Array,
  size: number,
  colorSpace: THREE.ColorSpace,
  tiling: readonly [number, number]
): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(tiling[0], tiling[1]);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  tex.userData.rawImage = { width: size, height: size, data } satisfies RawTextureBuffer;
  return tex;
}

/**
 * Generates seamless tileable PBR maps (Albedo, Curvature/Cavity Variable Roughness,
 * Metalness, Cavity Occlusion, 3x3 Sobel Tangent-Space Normal, and optional Emissive).
 */
export function buildProceduralMaterial(
  name: string,
  spec: MaterialSpec,
  seed: number
): GeneratedMaterialBundle {
  const size: TextureResolution = spec.textureResolution;
  const noise = new NoiseField3D(seed);
  const pixelCount = size * size;

  const albedoData = new Uint8Array(pixelCount * 4);
  const roughData = new Uint8Array(pixelCount * 4);
  const metalData = new Uint8Array(pixelCount * 4);
  const ormData = new Uint8Array(pixelCount * 4);
  const normalData = new Uint8Array(pixelCount * 4);
  const aoData = new Uint8Array(pixelCount * 4);

  const heightMap = new Float32Array(pixelCount);
  const colorMixMap = new Float32Array(pixelCount);
  const roughBiasMap = new Float32Array(pixelCount);
  const metalBiasMap = new Float32Array(pixelCount);
  const baseNoiseMap = new Float32Array(pixelCount);
  const fineNoiseMap = new Float32Array(pixelCount);
  const seamMap = new Float32Array(pixelCount);

  const hasEmissive = spec.emissiveIntensity > 0.01 && Boolean(spec.emissiveColor);
  const emissiveData = hasEmissive ? new Uint8Array(pixelCount * 4) : null;
  const emissiveMaskMap = hasEmissive ? new Float32Array(pixelCount) : null;

  const [baseR, baseG, baseB] = hexToRgb(spec.baseColor);
  const [sr, sg, sb] = hexToRgb(spec.secondaryColor ?? spec.baseColor);
  const [er, eg, eb] = hasEmissive ? hexToRgb(spec.emissiveColor!) : [0, 0, 0];

  const secR = spec.secondaryColor ? sr : clamp01(baseR * 0.72);
  const secG = spec.secondaryColor ? sg : clamp01(baseG * 0.72);
  const secB = spec.secondaryColor ? sb : clamp01(baseB * 0.72);

  // ============================================================================
  // PASS 1: Synthesize seamless multi-scale Height Field & Surface Masks
  // ============================================================================
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;

      const baseNoise = noise.tileable2D(u, v, 5, 3);
      const fineNoise = noise.tileable2D(u, v, 18, 2);
      baseNoiseMap[idx] = baseNoise;
      fineNoiseMap[idx] = fineNoise;

      let height = 0.5;
      let colorMix = 0;
      let roughBias = 0;
      let metalBias = 0;
      let seamMask = 0;
      let emissiveMask = 0;

      switch (spec.pattern) {
        case 'brushed_metal': {
          // Sleek anisotropic brushed steel micro-grain + subtle machined sheen variation
          const streak = noise.tileable2D(u * 0.25, v * 3.5, 16, 3);
          const microScratch = noise.tileable2D(u * 0.45, v * 8.0, 22, 2);
          height = 0.52 + streak * 0.085 + microScratch * 0.04;
          colorMix = clamp01(0.32 + streak * 0.25);
          roughBias = streak * 0.14 - 0.04 + microScratch * 0.05;
          metalBias = 0.12 + (1 - Math.abs(streak)) * 0.05;
          break;
        }
        case 'scifi_panels': {
          // Precision beveled armor plates, recessed panel seams, corner rivets, and tech hatch lines
          const cellX = (u * 4) % 1;
          const cellY = (v * 4) % 1;
          const border = Math.min(cellX, 1 - cellX, cellY, 1 - cellY);
          const groove = border < 0.036 ? 1 - border / 0.036 : 0;
          const bevelLip = border >= 0.036 && border < 0.082 ? 1 - (border - 0.036) / 0.046 : 0;
          const subSeam =
            Math.abs(cellX - 0.5) < 0.011 && cellY > 0.16 && cellY < 0.84
              ? 1 - Math.abs(cellX - 0.5) / 0.011
              : 0;
          const rivetDist = Math.min(
            Math.hypot(cellX - 0.11, cellY - 0.11),
            Math.hypot(cellX - 0.89, cellY - 0.11),
            Math.hypot(cellX - 0.11, cellY - 0.89),
            Math.hypot(cellX - 0.89, cellY - 0.89)
          );
          const rivetDome = rivetDist < 0.032 ? Math.sqrt(Math.max(0, 1 - (rivetDist / 0.032) ** 2)) : 0;
          const rivetRing = rivetDist >= 0.032 && rivetDist < 0.044 ? 1 : 0;
          const panelTone = ((Math.floor(u * 4) * 7 + Math.floor(v * 4) * 13) % 5) / 16;
          const brushed = noise.tileable2D(u * 0.35, v * 2.5, 14, 2);

          height =
            0.58 -
            groove * 0.36 -
            subSeam * 0.18 +
            bevelLip * 0.08 +
            rivetDome * 0.2 -
            rivetRing * 0.08 +
            brushed * 0.025;
          colorMix = clamp01(panelTone + groove * 0.55 + subSeam * 0.3);
          seamMask = Math.max(groove, subSeam * 0.7);
          roughBias = groove * 0.28 + subSeam * 0.16 - bevelLip * 0.14 - rivetDome * 0.12 + brushed * 0.04;
          metalBias = -groove * 0.26 + bevelLip * 0.16 + rivetDome * 0.18;
          emissiveMask = border > 0.042 && border < 0.068 && cellY > 0.44 && cellY < 0.56 ? 0.92 : 0;
          break;
        }
        case 'stone': {
          // Seamless periodic Voronoi rock facets + deep fissure cracks + micro mineral grain
          const vorMacro = noise.tileableVoronoi2D(u, v, 5, 5);
          const vorMicro = noise.tileableVoronoi2D(u + 0.37, v + 0.19, 11, 11);
          const crack = vorMacro.edge < 0.085 ? Math.pow(1 - vorMacro.edge / 0.085, 1.5) : 0;
          const chip = vorMicro.edge < 0.055 ? (1 - vorMicro.edge / 0.055) * 0.4 : 0;
          height =
            0.58 +
            baseNoise * 0.22 +
            fineNoise * 0.09 +
            (0.5 - vorMacro.f1) * 0.14 -
            crack * 0.38 -
            chip * 0.14;
          colorMix = clamp01(vorMacro.cellId * 0.5 + crack * 0.5 + baseNoise * 0.2);
          seamMask = Math.max(crack, chip * 0.55);
          roughBias = 0.14 + crack * 0.24 + fineNoise * 0.09;
          metalBias = -0.08;
          break;
        }
        case 'wood': {
          const grainPhase = (u * 7 + baseNoise * 0.55) * Math.PI * 2;
          const rings = Math.sin(grainPhase) * 0.5 + 0.5;
          const fiber = noise.tileable2D(u * 5, v * 0.45, 16, 2);
          const pore = Math.max(0, -fiber - 0.25) * 1.4;
          height = 0.5 + rings * 0.2 + fiber * 0.1 - pore * 0.18;
          colorMix = clamp01(rings * 0.62 + fiber * 0.24 + pore * 0.3);
          seamMask = pore;
          roughBias = (1 - rings) * 0.16 + pore * 0.22 + 0.04;
          metalBias = -0.1;
          break;
        }
        case 'bark': {
          // Deep vertical bark furrows + flaky plate ridges + moss/dust crevices
          const furrow = noise.tileable2D(u * 3.8, v * 0.42, 10, 4);
          const ridge = 1 - Math.abs(furrow);
          const flake = noise.tileableVoronoi2D(u, v * 0.5, 6, 4);
          const crack = flake.edge < 0.09 ? (1 - flake.edge / 0.09) * 0.65 : 0;
          height = 0.38 + ridge * 0.42 + fineNoise * 0.09 - crack * 0.28;
          colorMix = clamp01((1 - ridge) * 0.72 + crack * 0.38 + baseNoise * 0.16);
          seamMask = Math.max(crack, ridge < 0.35 ? 0.65 : 0);
          roughBias = 0.18 + (1 - ridge) * 0.18 + crack * 0.15;
          break;
        }
        case 'foliage': {
          const vor = noise.tileableVoronoi2D(u, v, 8, 8);
          const leafCluster = clamp01(1 - vor.f1 * 1.15);
          const vein = Math.abs(Math.sin((u * 8 + v * 8 + baseNoise * 0.5) * Math.PI * 2)) < 0.12 ? 0.1 : 0;
          height = 0.38 + leafCluster * 0.38 + vein + fineNoise * 0.08;
          colorMix = clamp01(vor.cellId * 0.58 + baseNoise * 0.2);
          roughBias = 0.08 + (1 - leafCluster) * 0.22;
          break;
        }
        case 'fabric': {
          const warp = Math.sin(u * size * 0.85) * 0.5 + 0.5;
          const weft = Math.sin(v * size * 0.85) * 0.5 + 0.5;
          const weave = Math.max(warp, weft) * 0.65 + warp * weft * 0.35;
          height = 0.44 + weave * 0.22 + baseNoise * 0.06;
          colorMix = clamp01(weave * 0.32 + baseNoise * 0.2);
          roughBias = 0.2 + (1 - weave) * 0.14;
          break;
        }
        case 'matte_plastic':
        default: {
          const stipple = noise.tileable2D(u, v, 24, 2);
          height = 0.5 + stipple * 0.055 + baseNoise * 0.04;
          colorMix = clamp01(0.2 + baseNoise * 0.16);
          roughBias = stipple * 0.08;
          break;
        }
      }

      heightMap[idx] = clamp01(height);
      colorMixMap[idx] = colorMix;
      roughBiasMap[idx] = roughBias;
      metalBiasMap[idx] = metalBias;
      seamMap[idx] = seamMask;
      if (emissiveMaskMap) emissiveMaskMap[idx] = emissiveMask;
    }
  }

  // ============================================================================
  // PASS 2 & 3: Spatial Curvature/Cavity Extraction + 3x3 Sobel Normal Synthesis
  // ============================================================================
  const normalStrength = Math.max(0.1, spec.normalStrength * 2.4);

  for (let y = 0; y < size; y++) {
    const ym1 = (y - 1 + size) % size;
    const yp1 = (y + 1) % size;
    const ym3 = (y - 3 + size) % size;
    const yp3 = (y + 3) % size;

    for (let x = 0; x < size; x++) {
      const xm1 = (x - 1 + size) % size;
      const xp1 = (x + 1) % size;
      const xm3 = (x - 3 + size) % size;
      const xp3 = (x + 3) % size;

      const idx = y * size + x;
      const p4 = idx * 4;
      const hc = heightMap[idx];

      // 3x3 neighborhood for Sobel normal gradient & fine curvature
      const hTL = heightMap[ym1 * size + xm1];
      const hT = heightMap[ym1 * size + x];
      const hTR = heightMap[ym1 * size + xp1];
      const hL = heightMap[y * size + xm1];
      const hR = heightMap[y * size + xp1];
      const hBL = heightMap[yp1 * size + xm1];
      const hB = heightMap[yp1 * size + x];
      const hBR = heightMap[yp1 * size + xp1];

      // Multi-radius neighborhood average for true macroscopic cavity & edge convexity
      const fineAvg = (hTL + hT + hTR + hL + hR + hBL + hB + hBR) * 0.125;
      const wideAvg =
        (heightMap[ym3 * size + x] +
          heightMap[yp3 * size + x] +
          heightMap[y * size + xm3] +
          heightMap[y * size + xp3]) *
        0.25;

      const laplacian = (hc - fineAvg) * 3.8 + (hc - wideAvg) * 2.4;
      // Convexity > 0 on exposed ridges/bevel edges -> glossier & subtly worn
      const convexity = clamp01(laplacian * 1.9);
      // Cavity > 0 in recessed grooves/cracks/pores -> rougher/matte & occluded
      const cavity = clamp01(-laplacian * 2.1 + seamMap[idx] * 0.55);

      // Ambient Occlusion factor (1.0 on open ridges, darkened down to ~0.48 inside deep cavities)
      const ao = clamp01(1.0 - cavity * 0.52);

      const baseNoise = baseNoiseMap[idx];
      const fineNoise = fineNoiseMap[idx];
      const dirtSignal = clamp01((cavity * 0.65 + Math.max(0, baseNoise + 0.3)) * spec.dirt * 1.25);
      const wearSignal = clamp01((convexity * 0.82 + Math.max(0, fineNoise) * 0.35) * (0.35 + spec.edgeWear * 1.15));

      let cr = mix(baseR, secR, colorMixMap[idx]);
      let cg = mix(baseG, secG, colorMixMap[idx]);
      let cb = mix(baseB, secB, colorMixMap[idx]);

      // Bake subtle cavity micro-occlusion into albedo for richer depth even without secondary UV AO
      const cavityShade = mix(1.0, 0.74, cavity);
      cr *= cavityShade;
      cg *= cavityShade;
      cb *= cavityShade;

      // Apply warm umber/soot dirt inside cavities
      cr = mix(cr, cr * 0.42 + 0.035, dirtSignal);
      cg = mix(cg, cg * 0.39 + 0.03, dirtSignal);
      cb = mix(cb, cb * 0.35 + 0.022, dirtSignal);

      // Apply polished edge wear brightening along convex ridges
      const edgeHighlight = wearSignal * (0.18 + spec.edgeWear * 0.4);
      cr = mix(cr, clamp01(cr + 0.24), edgeHighlight);
      cg = mix(cg, clamp01(cg + 0.25), edgeHighlight);
      cb = mix(cb, clamp01(cb + 0.27), edgeHighlight);

      // Physically motivated variable Roughness:
      //   - Exposed edges & convex ridges are smoother/glossier (-0.24 * convexity)
      //   - Recessed cavities & grooves trap dust/micro-shadow and become matte (+0.30 * cavity)
      const roughness = clamp01(
        spec.roughness +
          roughBiasMap[idx] +
          cavity * 0.3 +
          dirtSignal * 0.22 -
          convexity * 0.24 -
          wearSignal * 0.22
      );
      const metalness = clamp01(
        spec.metalness +
          metalBiasMap[idx] +
          wearSignal * 0.32 -
          cavity * 0.22 -
          dirtSignal * 0.28
      );

      albedoData[p4] = Math.round(clamp01(cr) * 255);
      albedoData[p4 + 1] = Math.round(clamp01(cg) * 255);
      albedoData[p4 + 2] = Math.round(clamp01(cb) * 255);
      albedoData[p4 + 3] = 255;

      const rByte = Math.round(roughness * 255);
      roughData[p4] = rByte;
      roughData[p4 + 1] = rByte;
      roughData[p4 + 2] = rByte;
      roughData[p4 + 3] = 255;

      const mByte = Math.round(metalness * 255);
      metalData[p4] = mByte;
      metalData[p4 + 1] = mByte;
      metalData[p4 + 2] = mByte;
      metalData[p4 + 3] = 255;

      const aoByte = Math.round(ao * 255);
      aoData[p4] = aoByte;
      aoData[p4 + 1] = aoByte;
      aoData[p4 + 2] = aoByte;
      aoData[p4 + 3] = 255;

      // Packed glTF 2.0 ORM texture: R = AO, G = Roughness, B = Metalness
      ormData[p4] = aoByte;
      ormData[p4 + 1] = rByte;
      ormData[p4 + 2] = mByte;
      ormData[p4 + 3] = 255;

      if (emissiveData && emissiveMaskMap) {
        const em = spec.pattern === 'scifi_panels' ? Math.max(0.25, emissiveMaskMap[idx]) : 1.0;
        emissiveData[p4] = Math.round(clamp01(er * em) * 255);
        emissiveData[p4 + 1] = Math.round(clamp01(eg * em) * 255);
        emissiveData[p4 + 2] = Math.round(clamp01(eb * em) * 255);
        emissiveData[p4 + 3] = 255;
      }

      // 3x3 Sobel gradient operator -> Tangent-Space Normal Map (OpenGL +Y up convention)
      const [nr, ng, nb] = sobelHeightToOpenGLNormal(
        hTL, hT, hTR, hL, hR, hBL, hB, hBR, normalStrength
      );
      normalData[p4] = nr;
      normalData[p4 + 1] = ng;
      normalData[p4 + 2] = nb;
      normalData[p4 + 3] = 255;
    }
  }

  const albedo = createDataTexture(albedoData, size, THREE.SRGBColorSpace, spec.tiling);
  const roughness = createDataTexture(roughData, size, THREE.NoColorSpace, spec.tiling);
  const metalness = createDataTexture(metalData, size, THREE.NoColorSpace, spec.tiling);
  const orm = createDataTexture(ormData, size, THREE.NoColorSpace, spec.tiling);
  const normal = createDataTexture(normalData, size, THREE.NoColorSpace, spec.tiling);
  const occlusion = createDataTexture(aoData, size, THREE.NoColorSpace, spec.tiling);
  const emissive = emissiveData
    ? createDataTexture(emissiveData, size, THREE.SRGBColorSpace, spec.tiling)
    : undefined;

  const material = new THREE.MeshStandardMaterial({
    name,
    color: new THREE.Color(0xffffff), // Keep white when map is bound so albedo isn't darkened
    map: albedo,
    roughnessMap: orm,
    metalnessMap: orm,
    aoMap: orm,
    aoMapIntensity: 0.75,
    normalMap: normal,
    normalScale: new THREE.Vector2(spec.normalStrength, spec.normalStrength),
    roughness: 1.0,
    metalness: 1.0,
    emissive: hasEmissive ? new THREE.Color(spec.emissiveColor) : new THREE.Color(0x000000),
    emissiveMap: emissive ?? null,
    emissiveIntensity: hasEmissive ? spec.emissiveIntensity : 0,
  });

  material.userData.ormRaw = orm.userData.rawImage;
  material.userData.occlusionRaw = occlusion.userData.rawImage;
  material.userData.previewColor = spec.baseColor;
  material.userData.previewEmissive = hasEmissive ? spec.emissiveColor : null;
  material.userData.previewRoughness = spec.roughness;
  material.userData.previewMetalness = spec.metalness;

  return {
    name,
    material,
    textures: { albedo, roughness, metalness, orm, normal, occlusion, emissive },
  };
}

/**
 * Builds the default semantic material library (primary, secondary, accent, metal, emissive, bark, foliage, stone)
 * merged with any custom Blueprint material overrides.
 */
export function buildMaterialLibrary(
  palette: PaletteSpec,
  primaryPattern: MaterialPattern,
  textureResolution: TextureResolution,
  overrides: Record<string, MaterialSpec> | undefined,
  seed: number,
  requiredKeys?: Set<string>
): Map<string, GeneratedMaterialBundle> {
  const isMetallicPrimary = primaryPattern === 'brushed_metal' || primaryPattern === 'scifi_panels';
  const defaults: Record<string, MaterialSpec> = {
    primary: {
      pattern: primaryPattern,
      baseColor: palette.primary,
      secondaryColor: palette.secondary,
      roughness: isMetallicPrimary ? 0.36 : 0.72,
      metalness: isMetallicPrimary ? 0.78 : 0.08,
      emissiveIntensity: 0,
      edgeWear: isMetallicPrimary ? 0.34 : 0.16,
      dirt: 0.16,
      normalStrength: 0.9,
      textureResolution,
      tiling: [1, 1],
    },
    secondary: {
      pattern: isMetallicPrimary ? 'matte_plastic' : 'fabric',
      baseColor: palette.secondary,
      roughness: 0.74,
      metalness: 0.18,
      emissiveIntensity: 0,
      edgeWear: 0.14,
      dirt: 0.2,
      normalStrength: 0.65,
      textureResolution,
      tiling: [1, 1],
    },
    accent: {
      pattern: 'brushed_metal',
      baseColor: palette.accent,
      roughness: 0.28,
      metalness: 0.68,
      emissiveIntensity: 0,
      edgeWear: 0.3,
      dirt: 0.1,
      normalStrength: 0.75,
      textureResolution,
      tiling: [1, 1],
    },
    metal: {
      pattern: 'brushed_metal',
      baseColor: palette.metal,
      roughness: 0.22,
      metalness: 0.9,
      emissiveIntensity: 0,
      edgeWear: 0.32,
      dirt: 0.12,
      normalStrength: 0.8,
      textureResolution,
      tiling: [1, 1],
    },
    emissive: {
      pattern: 'matte_plastic',
      baseColor: palette.emissive,
      roughness: 0.18,
      metalness: 0.1,
      emissiveColor: palette.emissive,
      emissiveIntensity: 1.9,
      edgeWear: 0,
      dirt: 0,
      normalStrength: 0.2,
      textureResolution,
      tiling: [1, 1],
    },
    bark: {
      pattern: 'bark',
      baseColor: palette.secondary,
      secondaryColor: palette.primary,
      roughness: 0.86,
      metalness: 0.02,
      emissiveIntensity: 0,
      edgeWear: 0.12,
      dirt: 0.28,
      normalStrength: 1.25,
      textureResolution,
      tiling: [2, 2],
    },
    foliage: {
      pattern: 'foliage',
      baseColor: palette.primary,
      secondaryColor: palette.accent,
      roughness: 0.76,
      metalness: 0.0,
      emissiveIntensity: 0,
      edgeWear: 0.06,
      dirt: 0.1,
      normalStrength: 0.85,
      textureResolution,
      tiling: [1, 1],
    },
    stone: {
      pattern: 'stone',
      baseColor: palette.primary,
      secondaryColor: palette.secondary,
      roughness: 0.82,
      metalness: 0.06,
      emissiveIntensity: 0,
      edgeWear: 0.24,
      dirt: 0.3,
      normalStrength: 1.25,
      textureResolution,
      tiling: [1, 1],
    },
  };

  const merged: Record<string, MaterialSpec> = { ...defaults, ...(overrides ?? {}) };
  const lib = new Map<string, GeneratedMaterialBundle>();
  let idx = 0;
  for (const [key, spec] of Object.entries(merged)) {
    const seedOffset = idx * 131;
    idx++;
    if (requiredKeys && key !== 'primary' && !requiredKeys.has(key)) {
      continue;
    }
    lib.set(key, buildProceduralMaterial(`mat_${key}`, spec, seed + seedOffset));
  }
  return lib;
}
