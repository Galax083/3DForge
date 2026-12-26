import * as THREE from 'three';
import type { CompiledAsset } from './compiler';
import { encodeRGBAtoPNG } from './pngEncoder';

/**
 * Pure-TypeScript Deterministic Software 3D Contact Sheet Renderer
 * Renders a 2x2 Contact Sheet PNG:
 *  - Top-Left: Front (-Z)
 *  - Top-Right: Side (+X)
 *  - Bottom-Left: 3/4 Perspective
 *  - Bottom-Right: Wireframe + Bounding Box & Metric Scale (meters)
 * Optionally renders a 4-keyframe horizontal strip for any AnimationClip!
 * Works identically in Node.js (API/CLI) and Browser (window.ProcForgeAPI) without WebGL or native Canvas bindings.
 */

// Compact 5x7 uppercase/numeric pixel font for crisp view labels & metric scale readouts
const FONT_5X7: Record<string, string[]> = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '01010', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10011', '10101', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ':': ['00000', '01100', '01100', '00000', '01100', '01100', '00000'],
  '(': ['00010', '00100', '01000', '01000', '01000', '00100', '00010'],
  ')': ['01000', '00100', '00010', '00010', '00010', '00100', '01000'],
  '%': ['11001', '11010', '00100', '00100', '01011', '10011', '00000'],
  '_': ['00000', '00000', '00000', '00000', '00000', '00000', '11111'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

interface RasterTriangle {
  a: THREE.Vector3;
  b: THREE.Vector3;
  c: THREE.Vector3;
  normal: THREE.Vector3;
  color: [number, number, number];
  emissive: boolean;
}

function hexToRgb255(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function setPixel(
  buf: Uint8Array,
  w: number,
  h: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  a = 255
): void {
  if (x < 0 || x >= w || y < 0 || y >= h) return;
  const i = (y * w + x) * 4;
  if (a >= 255) {
    buf[i] = r;
    buf[i + 1] = g;
    buf[i + 2] = b;
    buf[i + 3] = 255;
  } else {
    const alpha = a / 255;
    buf[i] = Math.round(buf[i] * (1 - alpha) + r * alpha);
    buf[i + 1] = Math.round(buf[i + 1] * (1 - alpha) + g * alpha);
    buf[i + 2] = Math.round(buf[i + 2] * (1 - alpha) + b * alpha);
    buf[i + 3] = 255;
  }
}

function drawLine2D(
  buf: Uint8Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  g: number,
  b: number,
  a = 255
): void {
  let ix0 = Math.round(x0);
  let iy0 = Math.round(y0);
  const ix1 = Math.round(x1);
  const iy1 = Math.round(y1);
  const dx = Math.abs(ix1 - ix0);
  const dy = -Math.abs(iy1 - iy0);
  const sx = ix0 < ix1 ? 1 : -1;
  const sy = iy0 < iy1 ? 1 : -1;
  let err = dx + dy;

  for (let steps = 0; steps < w + h + 4; steps++) {
    setPixel(buf, w, h, ix0, iy0, r, g, b, a);
    if (ix0 === ix1 && iy0 === iy1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      ix0 += sx;
    }
    if (e2 <= dx) {
      err += dx;
      iy0 += sy;
    }
  }
}

function drawText(
  buf: Uint8Array,
  w: number,
  h: number,
  x: number,
  y: number,
  text: string,
  color: [number, number, number],
  scale = 1
): void {
  const upper = text.toUpperCase();
  let cursorX = x;
  for (let ci = 0; ci < upper.length; ci++) {
    const glyph = FONT_5X7[upper[ci]] ?? FONT_5X7[' '];
    for (let row = 0; row < 7; row++) {
      const line = glyph[row];
      for (let col = 0; col < 5; col++) {
        if (line[col] === '1') {
          for (let sy = 0; sy < scale; sy++) {
            for (let sx = 0; sx < scale; sx++) {
              setPixel(buf, w, h, cursorX + col * scale + sx, y + row * scale + sy, color[0], color[1], color[2], 255);
            }
          }
        }
      }
    }
    cursorX += 6 * scale;
  }
}

/** Extracts world-space (including SkinnedMesh bone-deformed!) triangles for software rendering. */
function extractSceneTriangles(rootGroup: THREE.Group): RasterTriangle[] {
  rootGroup.updateMatrixWorld(true);
  const triangles: RasterTriangle[] = [];
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const edge1 = new THREE.Vector3();
  const edge2 = new THREE.Vector3();

  rootGroup.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj.userData.isGodotCollider || obj.userData.isGodotGuide) return;
    const geo = obj.geometry;
    const pos = geo.getAttribute('position');
    if (!pos) return;

    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const previewHex: string = mat?.userData?.previewColor ?? '#8c96a6';
    const isEmissive = Boolean(mat?.userData?.previewEmissive);
    const color = hexToRgb255(previewHex);

    const isSkinned = obj instanceof THREE.SkinnedMesh && obj.skeleton;
    if (isSkinned) {
      obj.skeleton.update();
    }

    const getWorldVertex = (vi: number, out: THREE.Vector3): THREE.Vector3 => {
      out.set(pos.getX(vi), pos.getY(vi), pos.getZ(vi));
      if (isSkinned) {
        obj.applyBoneTransform(vi, out);
      }
      out.applyMatrix4(obj.matrixWorld);
      return out;
    };

    const idx = geo.index;
    const triCount = idx ? idx.count / 3 : pos.count / 3;
    const matArray = Array.isArray(obj.material) ? obj.material : null;
    const groups = geo.groups && geo.groups.length > 0 ? geo.groups : null;

    const getMatInfoForIndex = (indexOffset: number): { color: [number, number, number]; emissive: boolean } => {
      if (matArray && groups) {
        for (const g of groups) {
          if (indexOffset >= g.start && indexOffset < g.start + g.count) {
            const gm = matArray[g.materialIndex ?? 0];
            return {
              color: hexToRgb255(gm?.userData?.previewColor ?? '#8c96a6'),
              emissive: Boolean(gm?.userData?.previewEmissive),
            };
          }
        }
      }
      return { color, emissive: isEmissive };
    };

    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;

      const a = getWorldVertex(i0, vA).clone();
      const b = getWorldVertex(i1, vB).clone();
      const c = getWorldVertex(i2, vC).clone();

      edge1.subVectors(b, a);
      edge2.subVectors(c, a);
      const normal = new THREE.Vector3().crossVectors(edge1, edge2);
      if (normal.lengthSq() < 1e-10) continue;
      normal.normalize();

      const info = getMatInfoForIndex(t * 3);
      triangles.push({ a, b, c, normal, color: info.color, emissive: info.emissive });
    }
  });

  return triangles;
}

interface ViewportRenderOpts {
  buf: Uint8Array;
  fullW: number;
  fullH: number;
  vx: number;
  vy: number;
  vw: number;
  vh: number;
  camera: THREE.Camera;
  triangles: readonly RasterTriangle[];
  wireframe: boolean;
  bounds: THREE.Box3;
  showBBox: boolean;
  label: string;
  subLabel?: string;
}

function renderViewportTile(opts: ViewportRenderOpts): void {
  const { buf, fullW, fullH, vx, vy, vw, vh, camera, triangles, wireframe, bounds, showBBox, label, subLabel } = opts;

  // Fill dark studio panel gradient background
  for (let y = 0; y < vh; y++) {
    const t = y / vh;
    const bgR = Math.round(18 + (1 - t) * 10);
    const bgG = Math.round(21 + (1 - t) * 11);
    const bgB = Math.round(27 + (1 - t) * 13);
    for (let x = 0; x < vw; x++) {
      setPixel(buf, fullW, fullH, vx + x, vy + y, bgR, bgG, bgB, 255);
    }
  }

  // Tile border
  for (let x = 0; x < vw; x++) {
    setPixel(buf, fullW, fullH, vx + x, vy, 44, 51, 64, 255);
    setPixel(buf, fullW, fullH, vx + x, vy + vh - 1, 44, 51, 64, 255);
  }
  for (let y = 0; y < vh; y++) {
    setPixel(buf, fullW, fullH, vx, vy + y, 44, 51, 64, 255);
    setPixel(buf, fullW, fullH, vx + vw - 1, vy + y, 44, 51, 64, 255);
  }

  camera.updateMatrixWorld(true);
  const vpMatrix = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const zBuffer = new Float32Array(vw * vh);
  zBuffer.fill(Infinity);

  const projectPoint = (p: THREE.Vector3): { x: number; y: number; z: number } | null => {
    const v4 = new THREE.Vector4(p.x, p.y, p.z, 1).applyMatrix4(vpMatrix);
    if (Math.abs(v4.w) < 1e-6) return null;
    const ndcX = v4.x / v4.w;
    const ndcY = v4.y / v4.w;
    const ndcZ = v4.z / v4.w;
    if (ndcZ < -1.1 || ndcZ > 1.1) return null;
    return {
      x: (ndcX * 0.5 + 0.5) * vw,
      y: (1 - (ndcY * 0.5 + 0.5)) * vh,
      z: ndcZ,
    };
  };

  // Draw 1m studio ground grid on y=0
  const gridExtent = Math.max(2, Math.ceil(Math.max(bounds.max.x - bounds.min.x, bounds.max.z - bounds.min.z) * 1.1));
  for (let g = -gridExtent; g <= gridExtent; g++) {
    const p1 = projectPoint(new THREE.Vector3(g, 0, -gridExtent));
    const p2 = projectPoint(new THREE.Vector3(g, 0, gridExtent));
    if (p1 && p2) {
      drawLine2D(buf, fullW, fullH, vx + p1.x, vy + p1.y, vx + p2.x, vy + p2.y, 40, 47, 58, 130);
    }
    const q1 = projectPoint(new THREE.Vector3(-gridExtent, 0, g));
    const q2 = projectPoint(new THREE.Vector3(gridExtent, 0, g));
    if (q1 && q2) {
      drawLine2D(buf, fullW, fullH, vx + q1.x, vy + q1.y, vx + q2.x, vy + q2.y, 40, 47, 58, 130);
    }
  }

  // Draw Godot -Z Forward indicator line on floor (cyan/green)
  const f0 = projectPoint(new THREE.Vector3(0, 0.01, 0));
  const f1 = projectPoint(new THREE.Vector3(0, 0.01, -Math.max(0.8, (bounds.max.z - bounds.min.z) * 0.9)));
  if (f0 && f1) {
    drawLine2D(buf, fullW, fullH, vx + f0.x, vy + f0.y, vx + f1.x, vy + f1.y, 56, 189, 248, 220);
  }

  // Lighting vectors (warm key + cool fill + rim)
  const keyDir = new THREE.Vector3(0.55, 0.78, -0.52).normalize();
  const fillDir = new THREE.Vector3(-0.6, 0.35, 0.65).normalize();

  for (let ti = 0; ti < triangles.length; ti++) {
    const tri = triangles[ti];
    const p0 = projectPoint(tri.a);
    const p1 = projectPoint(tri.b);
    const p2 = projectPoint(tri.c);
    if (!p0 || !p1 || !p2) continue;

    if (wireframe) {
      drawLine2D(buf, fullW, fullH, vx + p0.x, vy + p0.y, vx + p1.x, vy + p1.y, 125, 211, 252, 165);
      drawLine2D(buf, fullW, fullH, vx + p1.x, vy + p1.y, vx + p2.x, vy + p2.y, 125, 211, 252, 165);
      drawLine2D(buf, fullW, fullH, vx + p2.x, vy + p2.y, vx + p0.x, vy + p0.y, 125, 211, 252, 165);
      continue;
    }

    const area = (p1.x - p0.x) * (p2.y - p0.y) - (p2.x - p0.x) * (p1.y - p0.y);
    if (Math.abs(area) < 0.05) continue;

    const minX = Math.max(0, Math.floor(Math.min(p0.x, p1.x, p2.x)));
    const maxX = Math.min(vw - 1, Math.ceil(Math.max(p0.x, p1.x, p2.x)));
    const minY = Math.max(0, Math.floor(Math.min(p0.y, p1.y, p2.y)));
    const maxY = Math.min(vh - 1, Math.ceil(Math.max(p0.y, p1.y, p2.y)));

    let r: number, g: number, b: number;
    if (tri.emissive) {
      r = Math.min(255, Math.round(tri.color[0] * 1.15));
      g = Math.min(255, Math.round(tri.color[1] * 1.15));
      b = Math.min(255, Math.round(tri.color[2] * 1.15));
    } else {
      const ndlKey = Math.max(0, tri.normal.dot(keyDir));
      const ndlFill = Math.max(0, tri.normal.dot(fillDir));
      const hemi = (tri.normal.y * 0.5 + 0.5) * 0.28 + 0.18;
      const shadeR = hemi + ndlKey * 0.78 + ndlFill * 0.2;
      const shadeG = hemi + ndlKey * 0.74 + ndlFill * 0.24;
      const shadeB = hemi + ndlKey * 0.68 + ndlFill * 0.32;
      r = Math.min(255, Math.round(tri.color[0] * shadeR));
      g = Math.min(255, Math.round(tri.color[1] * shadeG));
      b = Math.min(255, Math.round(tri.color[2] * shadeB));
    }

    const invArea = 1 / area;
    for (let py = minY; py <= maxY; py++) {
      for (let px = minX; px <= maxX; px++) {
        const w0 = ((p1.x - px) * (p2.y - py) - (p2.x - px) * (p1.y - py)) * invArea;
        const w1 = ((p2.x - px) * (p0.y - py) - (p0.x - px) * (p2.y - py)) * invArea;
        const w2 = 1 - w0 - w1;
        if (w0 >= -0.001 && w1 >= -0.001 && w2 >= -0.001) {
          const z = w0 * p0.z + w1 * p1.z + w2 * p2.z;
          const zi = py * vw + px;
          if (z < zBuffer[zi]) {
            zBuffer[zi] = z;
            setPixel(buf, fullW, fullH, vx + px, vy + py, r, g, b, 255);
          }
        }
      }
    }
  }

  // Draw Bounding Box in amber for the wireframe/scale tile
  if (showBBox) {
    const mn = bounds.min;
    const mx = bounds.max;
    const corners = [
      new THREE.Vector3(mn.x, mn.y, mn.z),
      new THREE.Vector3(mx.x, mn.y, mn.z),
      new THREE.Vector3(mx.x, mx.y, mn.z),
      new THREE.Vector3(mn.x, mx.y, mn.z),
      new THREE.Vector3(mn.x, mn.y, mx.z),
      new THREE.Vector3(mx.x, mn.y, mx.z),
      new THREE.Vector3(mx.x, mx.y, mx.z),
      new THREE.Vector3(mn.x, mx.y, mx.z),
    ].map(projectPoint);

    const edges: [number, number][] = [
      [0, 1], [1, 2], [2, 3], [3, 0],
      [4, 5], [5, 6], [6, 7], [7, 4],
      [0, 4], [1, 5], [2, 6], [3, 7],
    ];
    for (const [i, j] of edges) {
      const c0 = corners[i];
      const c1 = corners[j];
      if (c0 && c1) {
        drawLine2D(buf, fullW, fullH, vx + c0.x, vy + c0.y, vx + c1.x, vy + c1.y, 245, 158, 11, 240);
      }
    }
  }

  // View Title Overlay
  drawText(buf, fullW, fullH, vx + 10, vy + 10, label, [231, 234, 239], 1);
  if (subLabel) {
    drawText(buf, fullW, fullH, vx + 10, vy + vh - 16, subLabel, [245, 158, 11], 1);
  }
}

export interface PreviewRenderOptions {
  width?: number;
  height?: number;
  animationName?: string;
}

/**
 * Generates a Contact Sheet PNG (2x2 multi-view or 4-keyframe animation strip if animationName is specified).
 */
export function renderContactSheetPNG(
  compiled: CompiledAsset,
  options: PreviewRenderOptions = {}
): Uint8Array {
  const width = Math.min(1280, Math.max(320, options.width ?? 768));
  const height = Math.min(1280, Math.max(240, options.height ?? 768));
  const bounds = new THREE.Box3(
    new THREE.Vector3(...compiled.metrics.boundingBoxMeters.min),
    new THREE.Vector3(...compiled.metrics.boundingBoxMeters.max)
  );
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  bounds.getSize(size);
  bounds.getCenter(center);
  const maxDim = Math.max(0.5, size.x, size.y, size.z);
  const dist = maxDim * 2.15;

  // Mode B: 4-Keyframe Animation Strip
  if (options.animationName) {
    const clip = compiled.animations.find((c) => c.name === options.animationName);
    if (clip) {
      const stripW = Math.max(640, width);
      const stripH = Math.max(220, Math.round(stripW * 0.34));
      const tileW = Math.floor(stripW / 4);
      const buf = new Uint8Array(stripW * stripH * 4);

      const mixer = new THREE.AnimationMixer(compiled.rootGroup);
      const action = mixer.clipAction(clip);
      action.play();

      const cam = new THREE.PerspectiveCamera(36, tileW / stripH, 0.05, 100);
      cam.position.set(center.x + dist * 0.72, center.y + dist * 0.28, center.z - dist * 0.85);
      cam.lookAt(center);

      const fractions = [0, 0.25, 0.5, 0.75];
      fractions.forEach((f, idx) => {
        mixer.setTime(clip.duration * f);
        const tris = extractSceneTriangles(compiled.rootGroup);
        renderViewportTile({
          buf,
          fullW: stripW,
          fullH: stripH,
          vx: idx * tileW,
          vy: 0,
          vw: tileW,
          vh: stripH,
          camera: cam,
          triangles: tris,
          wireframe: false,
          bounds,
          showBBox: false,
          label: `${clip.name} ${Math.round(f * 100)}%`,
          subLabel: `T=${(clip.duration * f).toFixed(2)}S`,
        });
      });

      // Reset pose to t=0 so compiled asset isn't left mid-animation
      mixer.setTime(0);
      mixer.stopAllAction();
      return encodeRGBAtoPNG(stripW, stripH, buf);
    }
  }

  // Mode A: 2x2 Multi-View Contact Sheet (Front -Z, Side +X, 3/4 Perspective, Wireframe + BBox)
  const buf = new Uint8Array(width * height * 4);
  const halfW = Math.floor(width / 2);
  const halfH = Math.floor(height / 2);
  const aspect = halfW / halfH;
  const orthoHalf = maxDim * 0.68;

  const triangles = extractSceneTriangles(compiled.rootGroup);
  const dimLabel = `${size.x.toFixed(2)}M X ${size.y.toFixed(2)}M X ${size.z.toFixed(2)}M`;

  // 1. Top-Left: Front (-Z faces viewer -> camera placed at -Z looking toward origin)
  const camFront = new THREE.OrthographicCamera(
    -orthoHalf * aspect,
    orthoHalf * aspect,
    orthoHalf,
    -orthoHalf,
    0.05,
    100
  );
  camFront.position.set(center.x, center.y, center.z - dist);
  camFront.lookAt(center);
  renderViewportTile({
    buf,
    fullW: width,
    fullH: height,
    vx: 0,
    vy: 0,
    vw: halfW,
    vh: halfH,
    camera: camFront,
    triangles,
    wireframe: false,
    bounds,
    showBBox: false,
    label: 'FRONT (-Z GODOT)',
    subLabel: `SEED ${compiled.blueprint.seed}`,
  });

  // 2. Top-Right: Side (+X)
  const camSide = new THREE.OrthographicCamera(
    -orthoHalf * aspect,
    orthoHalf * aspect,
    orthoHalf,
    -orthoHalf,
    0.05,
    100
  );
  camSide.position.set(center.x + dist, center.y, center.z);
  camSide.lookAt(center);
  renderViewportTile({
    buf,
    fullW: width,
    fullH: height,
    vx: halfW,
    vy: 0,
    vw: width - halfW,
    vh: halfH,
    camera: camSide,
    triangles,
    wireframe: false,
    bounds,
    showBBox: false,
    label: 'SIDE (+X)',
    subLabel: `H: ${size.y.toFixed(2)}M`,
  });

  // 3. Bottom-Left: 3/4 Perspective
  const camPersp = new THREE.PerspectiveCamera(36, aspect, 0.05, 100);
  camPersp.position.set(center.x + dist * 0.68, center.y + dist * 0.34, center.z - dist * 0.78);
  camPersp.lookAt(center);
  renderViewportTile({
    buf,
    fullW: width,
    fullH: height,
    vx: 0,
    vy: halfH,
    vw: halfW,
    vh: height - halfH,
    camera: camPersp,
    triangles,
    wireframe: false,
    bounds,
    showBBox: false,
    label: '3/4 PERSPECTIVE',
    subLabel: `TRIS: ${compiled.metrics.triangleCount}`,
  });

  // 4. Bottom-Right: Wireframe + Bounding Box & Metric Scale Legend
  const gridLegend = `1M GRID | ${dimLabel} | TRIS ${compiled.metrics.triangleCount}`;
  renderViewportTile({
    buf,
    fullW: width,
    fullH: height,
    vx: halfW,
    vy: halfH,
    vw: width - halfW,
    vh: height - halfH,
    camera: camPersp,
    triangles,
    wireframe: true,
    bounds,
    showBBox: true,
    label: `WIREFRAME + BBOX (${compiled.metrics.boneCount} BONES)`,
    subLabel: gridLegend,
  });

  return encodeRGBAtoPNG(width, height, buf);
}
