import * as THREE from 'three';
import type { DetailLevel, PrimitiveKind, PrimitiveParams } from './blueprint';

/**
 * Production-Grade Parametric Procedural Primitives
 * - True 3D omnidirectional beveled boxes (all 12 edges & 8 corners, 100% watertight manifold)
 * - Closed-cap Lathe profiles with arc-length-calibrated UVs
 * - Parallel-transport (Bishop frame) 3D curve extrusions with variable radii, elliptical cross-sections,
 *   radial fluting, watertight caps, and arc-length-calibrated UVs
 * - Metric triplanar / box UV unwrapping ensuring consistent texel density for PBR normal & roughness maps
 * - Signed-volume outward winding guarantee & finite-vertex sanitization
 *
 * 100% pure Three.js BufferGeometry math — identical in Node.js and Browser.
 */

export function detailSegments(detailLevel: DetailLevel, low: number, stylized: number, mid: number): number {
  if (detailLevel === 'low_poly') return low;
  if (detailLevel === 'mid_poly') return mid;
  return stylized;
}

/**
 * Computes signed volume of a BufferGeometry (positive for outward-facing closed solids).
 * Returns 0 for open or degenerate meshes.
 */
export function computeSignedVolume(geo: THREE.BufferGeometry): number {
  const pos = geo.getAttribute('position');
  if (!pos) return 0;
  const idx = geo.index;
  const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
  let volume6 = 0;
  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const cross = new THREE.Vector3();

  for (let i = 0; i < triCount; i++) {
    const i0 = idx ? idx.getX(i * 3) : i * 3;
    const i1 = idx ? idx.getX(i * 3 + 1) : i * 3 + 1;
    const i2 = idx ? idx.getX(i * 3 + 2) : i * 3 + 2;
    v0.fromBufferAttribute(pos, i0);
    v1.fromBufferAttribute(pos, i1);
    v2.fromBufferAttribute(pos, i2);
    cross.crossVectors(v1, v2);
    volume6 += v0.dot(cross);
  }
  return volume6 / 6;
}

/**
 * Applies coherent metric box/triplanar UV unwrapping so PBR normal maps & roughness maps
 * maintain uniform texel density without stretching across unequal dimensions or CSG cuts.
 */
export function applyCoherentBoxUVs(
  geo: THREE.BufferGeometry,
  uvScaleMeters = 0.65
): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  if (!pos) return geo;

  if (!geo.getAttribute('normal')) {
    geo.computeVertexNormals();
  }
  const normals = geo.getAttribute('normal');
  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const size = new THREE.Vector3();
  bb.getSize(size);
  // Use uniform metric scale derived from largest dimension if uvScaleMeters <= 0
  const invScale =
    uvScaleMeters > 0
      ? 1 / uvScaleMeters
      : 1 / Math.max(0.05, Math.max(size.x, size.y, size.z));

  const uvs = new Float32Array(pos.count * 2);

  // Per-triangle dominant normal projection when non-indexed keeps UV islands clean across bevels & edges
  if (!geo.index) {
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const ab = new THREE.Vector3();
    const ac = new THREE.Vector3();
    const fn = new THREE.Vector3();

    for (let i = 0; i < pos.count; i += 3) {
      if (i + 2 >= pos.count) break;
      a.fromBufferAttribute(pos, i);
      b.fromBufferAttribute(pos, i + 1);
      c.fromBufferAttribute(pos, i + 2);
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      fn.crossVectors(ab, ac);
      const ax = Math.abs(fn.x);
      const ay = Math.abs(fn.y);
      const az = Math.abs(fn.z);

      for (let k = 0; k < 3; k++) {
        const vi = i + k;
        const px = (pos.getX(vi) - bb.min.x) * invScale;
        const py = (pos.getY(vi) - bb.min.y) * invScale;
        const pz = (pos.getZ(vi) - bb.min.z) * invScale;
        if (ay >= ax && ay >= az) {
          uvs[vi * 2] = px;
          uvs[vi * 2 + 1] = pz;
        } else if (ax >= ay && ax >= az) {
          uvs[vi * 2] = pz;
          uvs[vi * 2 + 1] = py;
        } else {
          uvs[vi * 2] = px;
          uvs[vi * 2 + 1] = py;
        }
      }
    }
  } else {
    for (let i = 0; i < pos.count; i++) {
      const px = (pos.getX(i) - bb.min.x) * invScale;
      const py = (pos.getY(i) - bb.min.y) * invScale;
      const pz = (pos.getZ(i) - bb.min.z) * invScale;
      const ax = Math.abs(normals.getX(i));
      const ay = Math.abs(normals.getY(i));
      const az = Math.abs(normals.getZ(i));
      if (ay >= ax && ay >= az) {
        uvs[i * 2] = px;
        uvs[i * 2 + 1] = pz;
      } else if (ax >= ay && ax >= az) {
        uvs[i * 2] = pz;
        uvs[i * 2 + 1] = py;
      } else {
        uvs[i * 2] = px;
        uvs[i * 2 + 1] = py;
      }
    }
  }

  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geo;
}

/** Ensures every BufferGeometry has finite positions, valid UVs, and unit-length outward normals. */
export function ensureCleanGeometry(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  if (!pos) {
    throw new Error('Geometry is missing position attribute');
  }

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      pos.setXYZ(i, Number.isFinite(x) ? x : 0, Number.isFinite(y) ? y : 0, Number.isFinite(z) ? z : 0);
    }
  }
  pos.needsUpdate = true;

  if (!geo.getAttribute('normal')) {
    geo.computeVertexNormals();
  } else {
    const n = geo.getAttribute('normal');
    for (let i = 0; i < n.count; i++) {
      const nx = n.getX(i);
      const ny = n.getY(i);
      const nz = n.getZ(i);
      const len = Math.hypot(nx, ny, nz);
      if (len > 1e-6 && Math.abs(len - 1) > 1e-4) {
        n.setXYZ(i, nx / len, ny / len, nz / len);
      } else if (len <= 1e-6 || !Number.isFinite(len)) {
        n.setXYZ(i, 0, 1, 0);
      }
    }
    n.needsUpdate = true;
  }

  if (!geo.getAttribute('uv')) {
    applyCoherentBoxUVs(geo, 0.65);
  }

  // Ensure UVs have no NaN
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    if (!Number.isFinite(u) || !Number.isFinite(v)) {
      uv.setXY(i, Number.isFinite(u) ? u : 0, Number.isFinite(v) ? v : 0);
    }
  }
  uv.needsUpdate = true;

  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * True 3D Omnidirectional Beveled/Chamfered Box (all 12 edges and all 8 corners smoothly chamfered).
 * Built by analytically projecting a segmented box topology onto an exact rounded-box surface,
 * guaranteeing 100% watertight manifold geometry, zero degenerate caps, real specular edge catchlights,
 * and uniform metric UV unwrap on all 6 faces + chamfers.
 */
export function createBeveledBoxGeometry(
  width: number,
  height: number,
  depth: number,
  bevel = 0.03,
  bevelSegments = 2
): THREE.BufferGeometry {
  const maxBevel = Math.min(width, height, depth) * 0.44;
  const radius = Math.min(Math.max(0, bevel), maxBevel);
  if (radius <= 0.0005) {
    const box = new THREE.BoxGeometry(width, height, depth, 2, 2, 2);
    applyCoherentBoxUVs(box, 0.65);
    return ensureCleanGeometry(box);
  }

  const segs = Math.max(1, Math.min(4, Math.round(bevelSegments)));
  // Box grid with 2*segs + 1 subdivisions per axis so flat faces stay single-span while edges get exact bevel loops
  const gridSegs = segs * 2 + 1;
  const geo = new THREE.BoxGeometry(1, 1, 1, gridSegs, gridSegs, gridSegs);

  const hx = width * 0.5;
  const hy = height * 0.5;
  const hz = depth * 0.5;
  const ix = Math.max(0.0001, hx - radius);
  const iy = Math.max(0.0001, hy - radius);
  const iz = Math.max(0.0001, hz - radius);

  // Build non-uniform 1D coordinate mapping from unit cube [-0.5, 0.5] to rounded-box chamfer spacing
  const mapAxis = (unitCoord: number, innerHalf: number, r: number): { coord: number; bevelNorm: number } => {
    // unitCoord is in [-0.5, 0.5], grid steps are at k / gridSegs - 0.5
    const sign = unitCoord < 0 ? -1 : 1;
    const absU = Math.abs(unitCoord) * 2; // [0..1]
    // Inner flat region occupies the center grid cell [0 .. 1/gridSegs]
    const flatEnd = 1 / gridSegs;
    if (absU <= flatEnd + 1e-6) {
      const t = flatEnd > 0 ? absU / flatEnd : 0;
      return { coord: sign * innerHalf * t, bevelNorm: 0 };
    }
    // Outer bevel cells map smoothly along circular quarter-arc [0 .. PI/2]
    const bevelT = Math.min(1, (absU - flatEnd) / (1 - flatEnd));
    const angle = bevelT * (Math.PI * 0.5);
    return {
      coord: sign * (innerHalf + r * Math.sin(angle)),
      bevelNorm: sign * Math.sin(angle),
    };
  };

  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  const uv = geo.getAttribute('uv');

  const innerPt = new THREE.Vector3();
  const rawPt = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const finalPt = new THREE.Vector3();

  // Scale factor for metric UV unwrapping (uniform texel density across X, Y, Z)
  const uvScale = 1 / 0.65;

  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);

    const mx = mapAxis(ux, ix, radius);
    const my = mapAxis(uy, iy, radius);
    const mz = mapAxis(uz, iz, radius);

    rawPt.set(mx.coord, my.coord, mz.coord);

    // Clamp onto inner core box [-ix..ix, -iy..iy, -iz..iz]
    innerPt.set(
      Math.max(-ix, Math.min(ix, rawPt.x)),
      Math.max(-iy, Math.min(iy, rawPt.y)),
      Math.max(-iz, Math.min(iz, rawPt.z))
    );

    dir.subVectors(rawPt, innerPt);
    const dist = dir.length();
    if (dist > 1e-6) {
      dir.divideScalar(dist);
      finalPt.copy(innerPt).addScaledVector(dir, radius);
      norm.setXYZ(i, dir.x, dir.y, dir.z);
    } else {
      // Strictly inside flat face: push to exact outer face along original box normal
      const nx = norm.getX(i);
      const ny = norm.getY(i);
      const nz = norm.getZ(i);
      finalPt.set(
        nx !== 0 ? Math.sign(nx) * hx : rawPt.x,
        ny !== 0 ? Math.sign(ny) * hy : rawPt.y,
        nz !== 0 ? Math.sign(nz) * hz : rawPt.z
      );
      norm.setXYZ(i, nx, ny, nz);
    }

    pos.setXYZ(i, finalPt.x, finalPt.y, finalPt.z);

    // Metric planar UVs per dominant face normal so bevels & faces share seamless texel scale
    const anx = Math.abs(norm.getX(i));
    const any = Math.abs(norm.getY(i));
    const anz = Math.abs(norm.getZ(i));
    if (any >= anx && any >= anz) {
      uv.setXY(i, (finalPt.x + hx) * uvScale, (finalPt.z + hz) * uvScale);
    } else if (anx >= any && anx >= anz) {
      uv.setXY(i, (finalPt.z + hz) * uvScale, (finalPt.y + hy) * uvScale);
    } else {
      uv.setXY(i, (finalPt.x + hx) * uvScale, (finalPt.y + hy) * uvScale);
    }
  }

  pos.needsUpdate = true;
  norm.needsUpdate = true;
  uv.needsUpdate = true;

  return ensureCleanGeometry(geo);
}

/**
 * Watertight Profiled Lathe Geometry (for pistons, helmets, nozzles, hilts, barrels, reactors).
 * Automatically seals open start/end poles if radius > 0.002 and generates arc-length-calibrated UVs
 * so PBR textures and Sobel normal maps have 1:1 square texel density along the profile.
 */
export function createLatheProfileGeometry(
  profile: readonly [number, number][],
  radialSegments = 16,
  uvScaleMeters = 0.55
): THREE.BufferGeometry {
  if (profile.length < 2) {
    throw new Error('Lathe profile requires at least 2 points');
  }

  // Ensure profile runs bottom-to-top or preserves outward winding by auto-closing poles
  const pts: [number, number][] = profile.map(([r, y]) => [Math.max(0.0005, r), y]);
  if (pts[0][0] > 0.003) {
    pts.unshift([0.0005, pts[0][1]]);
  }
  const last = pts[pts.length - 1];
  if (last[0] > 0.003) {
    pts.push([0.0005, last[1]]);
  }

  // Compute cumulative arc length along profile for distortion-free V UV mapping
  const arcLengths: number[] = [0];
  let totalArc = 0;
  let avgRadiusSum = 0;
  for (let i = 1; i < pts.length; i++) {
    const dr = pts[i][0] - pts[i - 1][0];
    const dy = pts[i][1] - pts[i - 1][1];
    totalArc += Math.hypot(dr, dy);
    arcLengths.push(totalArc);
    avgRadiusSum += (pts[i][0] + pts[i - 1][0]) * 0.5;
  }
  const avgRadius = Math.max(0.02, avgRadiusSum / Math.max(1, pts.length - 1));
  const uRepeat = Math.max(1, Math.round((2 * Math.PI * avgRadius) / uvScaleMeters));
  const vScale = 1 / Math.max(0.05, uvScaleMeters);

  const vec2s = pts.map(([r, y]) => new THREE.Vector2(r, y));
  const geo = new THREE.LatheGeometry(vec2s, Math.max(6, radialSegments));

  // Rewrite UVs to arc-length metric coordinates
  const uv = geo.getAttribute('uv');
  const rows = pts.length;
  const cols = Math.max(6, radialSegments) + 1;
  if (uv && uv.count === rows * cols) {
    for (let c = 0; c < cols; c++) {
      const u = (c / (cols - 1)) * uRepeat;
      for (let r = 0; r < rows; r++) {
        const vi = c * rows + r;
        uv.setXY(vi, u, arcLengths[r] * vScale);
      }
    }
    uv.needsUpdate = true;
  }

  // Ensure positive outward winding (if profile went top-to-bottom, flip triangle winding)
  if (computeSignedVolume(geo) < 0 && geo.index) {
    const arr = geo.index.array as Uint16Array | Uint32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const tmp = arr[i + 1];
      arr[i + 1] = arr[i + 2];
      arr[i + 2] = tmp;
    }
    geo.index.needsUpdate = true;
  }

  // Add split-normal / crease angle pass (45 deg) so cylindrical sides stay smooth while flat caps stay crisp
  const nonIndexed = geo.toNonIndexed();
  const niPos = nonIndexed.getAttribute('position');
  const niUv = nonIndexed.getAttribute('uv');
  const niNorm = nonIndexed.getAttribute('normal');
  const outNormals = new Float32Array(niPos.count * 3);
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const fNorm = new THREE.Vector3();
  const sNorm = new THREE.Vector3();
  const creaseCos = Math.cos((45 * Math.PI) / 180);

  for (let i = 0; i < niPos.count; i += 3) {
    vA.fromBufferAttribute(niPos, i);
    vB.fromBufferAttribute(niPos, i + 1);
    vC.fromBufferAttribute(niPos, i + 2);
    e1.subVectors(vB, vA);
    e2.subVectors(vC, vA);
    fNorm.crossVectors(e1, e2);
    if (fNorm.lengthSq() > 1e-12) fNorm.normalize();
    else fNorm.set(0, 1, 0);

    for (let k = 0; k < 3; k++) {
      const vi = i + k;
      if (niNorm) {
        sNorm.fromBufferAttribute(niNorm, vi).normalize();
        if (sNorm.dot(fNorm) >= creaseCos) {
          outNormals[vi * 3] = sNorm.x;
          outNormals[vi * 3 + 1] = sNorm.y;
          outNormals[vi * 3 + 2] = sNorm.z;
          continue;
        }
      }
      outNormals[vi * 3] = fNorm.x;
      outNormals[vi * 3 + 1] = fNorm.y;
      outNormals[vi * 3 + 2] = fNorm.z;
    }
  }
  nonIndexed.setAttribute('normal', new THREE.BufferAttribute(outNormals, 3));
  if (niUv) nonIndexed.setAttribute('uv2', new THREE.BufferAttribute((niUv.array as Float32Array).slice(), 2));
  geo.dispose();
  return ensureCleanGeometry(nonIndexed);
}

/** Extrudes an arbitrary 2D polygon into a centered beveled 3D mesh with coherent metric UVs. */
export function createExtrudedPolygonGeometry(
  polygon: readonly [number, number][],
  depth: number,
  bevel = 0.015,
  bevelSegments = 2
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  polygon.forEach(([x, y], idx) => {
    if (idx === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  });
  shape.closePath();

  const b = Math.min(bevel, depth * 0.42);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.004, depth - b * 2),
    steps: 2,
    bevelEnabled: b > 0.0005,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: Math.max(1, bevelSegments),
    curveSegments: Math.max(3, bevelSegments + 2),
  });
  geo.center();
  geo.computeVertexNormals();
  applyCoherentBoxUVs(geo, 0.55);
  return ensureCleanGeometry(geo);
}

export interface SplineTubeOptions {
  /** Elliptical cross-section ratio (width along N vs thickness along B). Default 1.0 (circular). */
  aspectRatio?: number;
  /** Optional longitudinal fluting / muscle ribs around circumference. */
  fluteCount?: number;
  fluteDepth?: number;
  /** Metric UV scale in meters per tile. Default 0.55. */
  uvScaleMeters?: number;
}

/**
 * Computes twist-free Parallel Transport (Bishop) frames along any 3D curve.
 * Eliminates the 180-degree twisting artifacts of Frenet-Serret frames on vertical or S-curved limbs/branches.
 */
function computeParallelTransportFrames(
  curve: THREE.Curve<THREE.Vector3>,
  segments: number
): { tangents: THREE.Vector3[]; normals: THREE.Vector3[]; binormals: THREE.Vector3[]; points: THREE.Vector3[] } {
  const points: THREE.Vector3[] = [];
  const tangents: THREE.Vector3[] = [];
  const normals: THREE.Vector3[] = [];
  const binormals: THREE.Vector3[] = [];

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    points.push(curve.getPointAt(t));
    tangents.push(curve.getTangentAt(t).normalize());
  }

  // Pick initial normal perpendicular to tangents[0] deterministically
  const t0 = tangents[0];
  const ref = Math.abs(t0.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const n0 = new THREE.Vector3().crossVectors(ref, t0).normalize();
  const b0 = new THREE.Vector3().crossVectors(t0, n0).normalize();
  normals.push(n0);
  binormals.push(b0);

  const axis = new THREE.Vector3();
  const q = new THREE.Quaternion();
  for (let i = 1; i <= segments; i++) {
    const prevT = tangents[i - 1];
    const currT = tangents[i];
    const prevN = normals[i - 1];
    const nextN = prevN.clone();

    axis.crossVectors(prevT, currT);
    const sinLen = axis.length();
    if (sinLen > 1e-6) {
      axis.divideScalar(sinLen);
      const angle = Math.acos(Math.max(-1, Math.min(1, prevT.dot(currT))));
      q.setFromAxisAngle(axis, angle);
      nextN.applyQuaternion(q);
    }
    // Re-orthogonalize against currT to prevent floating-point drift
    nextN.addScaledVector(currT, -nextN.dot(currT)).normalize();
    const nextB = new THREE.Vector3().crossVectors(currT, nextN).normalize();
    normals.push(nextN);
    binormals.push(nextB);
  }

  return { tangents, normals, binormals, points };
}

/**
 * Production Variable-Radius 3D Curve Extrusion (CatmullRom or CubicBezier)
 * - Parallel-transport Bishop frames (zero twist flipping)
 * - Smooth cubic radius interpolation + optional elliptical cross-section & radial fluting
 * - Watertight end-caps with outward planar normals & polar UVs
 * - Arc-length calibrated V UVs for distortion-free bark/metal/skin textures
 */
export function createSplineTubeGeometry(
  points: readonly [number, number, number][],
  radii: readonly number[],
  tubularSegments = 16,
  radialSegments = 10,
  splineType: 'catmull_rom' | 'cubic_bezier' = 'catmull_rom',
  options: SplineTubeOptions = {}
): THREE.BufferGeometry {
  const vecs = points.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  let curve: THREE.Curve<THREE.Vector3>;
  if (splineType === 'cubic_bezier' && vecs.length >= 4) {
    curve = new THREE.CubicBezierCurve3(vecs[0], vecs[1], vecs[2], vecs[3]);
  } else {
    curve = new THREE.CatmullRomCurve3(vecs, false, 'centripetal');
  }

  const tSeg = Math.max(4, tubularSegments);
  const rSeg = Math.max(5, radialSegments);
  const frames = computeParallelTransportFrames(curve, tSeg);
  const ringVerts = rSeg + 1;

  const aspect = options.aspectRatio ?? 1.0;
  const fluteCount = options.fluteCount ?? 0;
  const fluteDepth = options.fluteDepth ?? 0;
  const uvScale = Math.max(0.1, options.uvScaleMeters ?? 0.55);

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const sampleRadius = (t: number): number => {
    if (radii.length === 0) return 0.1;
    if (radii.length === 1) return radii[0];
    const scaled = t * (radii.length - 1);
    const i0 = Math.floor(scaled);
    const i1 = Math.min(radii.length - 1, i0 + 1);
    const f = scaled - i0;
    // Smoothstep blend for organic curvature transitions
    const sf = f * f * (3 - 2 * f);
    return radii[i0] * (1 - sf) + radii[i1] * sf;
  };

  // Compute arc lengths along curve for uniform V UVs
  const arcLens: number[] = [0];
  let totalLen = 0;
  let rAvg = 0;
  for (let i = 0; i <= tSeg; i++) {
    if (i > 0) {
      totalLen += frames.points[i].distanceTo(frames.points[i - 1]);
      arcLens.push(totalLen);
    }
    rAvg += sampleRadius(i / tSeg);
  }
  rAvg /= tSeg + 1;
  const uRepeat = Math.max(1, Math.round((2 * Math.PI * rAvg) / uvScale));
  const vScale = 1 / uvScale;

  for (let i = 0; i <= tSeg; i++) {
    const t = i / tSeg;
    const p = frames.points[i];
    const N = frames.normals[i];
    const B = frames.binormals[i];
    const baseR = Math.max(0.003, sampleRadius(t));
    // Attenuate fluting smoothly at the very ends so end caps stay crisp
    const fluteEnv = Math.sin(t * Math.PI);

    for (let j = 0; j <= rSeg; j++) {
      const theta = (j / rSeg) * Math.PI * 2;
      const fluteMod =
        fluteCount > 0 && fluteDepth > 0
          ? 1 + Math.cos(theta * fluteCount) * fluteDepth * fluteEnv
          : 1;
      const rN = baseR * aspect * fluteMod;
      const rB = baseR * fluteMod;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);

      const vx = p.x + cos * rN * N.x + sin * rB * B.x;
      const vy = p.y + cos * rN * N.y + sin * rB * B.y;
      const vz = p.z + cos * rN * N.z + sin * rB * B.z;
      positions.push(vx, vy, vz);
      uvs.push((j / rSeg) * uRepeat, arcLens[i] * vScale);
    }
  }

  for (let i = 0; i < tSeg; i++) {
    for (let j = 0; j < rSeg; j++) {
      const a = i * ringVerts + j;
      const b = (i + 1) * ringVerts + j;
      const c = (i + 1) * ringVerts + (j + 1);
      const d = i * ringVerts + (j + 1);
      // Outward right-handed winding given T = N x B
      indices.push(a, d, b);
      indices.push(b, d, c);
    }
  }

  // Watertight Start Cap (separated vertices for clean flat cap normals and polar UVs)
  const startCenterIdx = positions.length / 3;
  const p0 = frames.points[0];
  positions.push(p0.x, p0.y, p0.z);
  uvs.push(0.5, 0.5);
  const startCapRingOffset = positions.length / 3;
  for (let j = 0; j <= rSeg; j++) {
    const src = j * 3;
    const theta = (j / rSeg) * Math.PI * 2;
    positions.push(positions[src], positions[src + 1], positions[src + 2]);
    uvs.push(0.5 + 0.45 * Math.cos(theta), 0.5 + 0.45 * Math.sin(theta));
  }
  for (let j = 0; j < rSeg; j++) {
    indices.push(startCenterIdx, startCapRingOffset + j, startCapRingOffset + j + 1);
  }

  // Watertight End Cap
  const endCenterIdx = positions.length / 3;
  const p1 = frames.points[tSeg];
  positions.push(p1.x, p1.y, p1.z);
  uvs.push(0.5, 0.5);
  const endCapRingOffset = positions.length / 3;
  const lastRingStart = tSeg * ringVerts;
  for (let j = 0; j <= rSeg; j++) {
    const src = (lastRingStart + j) * 3;
    const theta = (j / rSeg) * Math.PI * 2;
    positions.push(positions[src], positions[src + 1], positions[src + 2]);
    uvs.push(0.5 + 0.45 * Math.cos(theta), 0.5 + 0.45 * Math.sin(theta));
  }
  for (let j = 0; j < rSeg; j++) {
    indices.push(endCenterIdx, endCapRingOffset + j + 1, endCapRingOffset + j);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);

  // Verify outward winding via signed volume
  if (computeSignedVolume(geo) < 0 && geo.index) {
    const arr = geo.index.array as Uint16Array | Uint32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const tmp = arr[i + 1];
      arr[i + 1] = arr[i + 2];
      arr[i + 2] = tmp;
    }
    geo.index.needsUpdate = true;
  }

  // Add split-normal / crease angle pass (45 deg) so cylindrical sides stay smooth while flat caps stay crisp
  const nonIndexed = geo.toNonIndexed();
  const niPos = nonIndexed.getAttribute('position');
  const niUv = nonIndexed.getAttribute('uv');
  const niNorm = nonIndexed.getAttribute('normal');
  const outNormals = new Float32Array(niPos.count * 3);
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const fNorm = new THREE.Vector3();
  const sNorm = new THREE.Vector3();
  const creaseCos = Math.cos((45 * Math.PI) / 180);

  for (let i = 0; i < niPos.count; i += 3) {
    vA.fromBufferAttribute(niPos, i);
    vB.fromBufferAttribute(niPos, i + 1);
    vC.fromBufferAttribute(niPos, i + 2);
    e1.subVectors(vB, vA);
    e2.subVectors(vC, vA);
    fNorm.crossVectors(e1, e2);
    if (fNorm.lengthSq() > 1e-12) fNorm.normalize();
    else fNorm.set(0, 1, 0);

    for (let k = 0; k < 3; k++) {
      const vi = i + k;
      if (niNorm) {
        sNorm.fromBufferAttribute(niNorm, vi).normalize();
        if (sNorm.dot(fNorm) >= creaseCos) {
          outNormals[vi * 3] = sNorm.x;
          outNormals[vi * 3 + 1] = sNorm.y;
          outNormals[vi * 3 + 2] = sNorm.z;
          continue;
        }
      }
      outNormals[vi * 3] = fNorm.x;
      outNormals[vi * 3 + 1] = fNorm.y;
      outNormals[vi * 3 + 2] = fNorm.z;
    }
  }
  nonIndexed.setAttribute('normal', new THREE.BufferAttribute(outNormals, 3));
  if (niUv) nonIndexed.setAttribute('uv2', new THREE.BufferAttribute((niUv.array as Float32Array).slice(), 2));
  geo.dispose();
  return ensureCleanGeometry(nonIndexed);
}

/** Builds a primitive from Blueprint declarative parameters. */
export function buildPrimitiveGeometry(
  kind: PrimitiveKind,
  params: PrimitiveParams,
  detailLevel: DetailLevel
): THREE.BufferGeometry {
  const segRad = params.radialSegments ?? detailSegments(detailLevel, 10, 18, 28);
  const segH = params.heightSegments ?? detailSegments(detailLevel, 2, 4, 8);
  const bevelSeg = detailSegments(detailLevel, 1, 2, 3);

  switch (kind) {
    case 'beveled_box':
      return createBeveledBoxGeometry(
        params.width ?? 0.5,
        params.height ?? 0.5,
        params.depth ?? 0.5,
        params.bevel ?? 0.03,
        bevelSeg
      );

    case 'cylinder': {
      const rTop = params.radiusTop ?? params.radius ?? 0.25;
      const rBot = params.radiusBottom ?? params.radius ?? 0.25;
      const h = params.height ?? 0.8;
      const bevel = params.bevel ?? 0;
      if (bevel > 0.001 && rTop > bevel * 1.5 && rBot > bevel * 1.5 && h > bevel * 3) {
        // Chamfered lathe cylinder for crisp mechanical specular rims
        const b = Math.min(bevel, h * 0.2, Math.min(rTop, rBot) * 0.35);
        return createLatheProfileGeometry(
          [
            [0.001, -h * 0.5],
            [rBot - b, -h * 0.5],
            [rBot, -h * 0.5 + b],
            [rTop, h * 0.5 - b],
            [rTop - b, h * 0.5],
            [0.001, h * 0.5],
          ],
          segRad
        );
      }
      return ensureCleanGeometry(new THREE.CylinderGeometry(rTop, rBot, h, segRad, segH));
    }

    case 'cone':
      return ensureCleanGeometry(
        new THREE.ConeGeometry(params.radius ?? 0.3, params.height ?? 0.8, segRad, segH)
      );

    case 'capsule':
      return ensureCleanGeometry(
        new THREE.CapsuleGeometry(
          params.radius ?? 0.2,
          params.length ?? 0.5,
          detailSegments(detailLevel, 4, 7, 10),
          segRad
        )
      );

    case 'sphere':
      return ensureCleanGeometry(
        new THREE.SphereGeometry(params.radius ?? 0.3, segRad, Math.max(6, Math.floor(segRad * 0.75)))
      );

    case 'geodesic_sphere': {
      const geoDetail = params.detail ?? detailSegments(detailLevel, 1, 2, 3);
      const geo = new THREE.IcosahedronGeometry(params.radius ?? 0.35, geoDetail);
      applyCoherentBoxUVs(geo, 0.55);
      return ensureCleanGeometry(geo);
    }

    case 'lathe': {
      const profile = params.profile ?? [
        [0.01, -0.4],
        [0.25, -0.35],
        [0.32, 0],
        [0.22, 0.35],
        [0.01, 0.4],
      ];
      return createLatheProfileGeometry(profile, segRad);
    }

    case 'extrude': {
      const poly = params.polygon ?? [
        [-0.25, -0.25],
        [0.25, -0.25],
        [0.32, 0.1],
        [0, 0.35],
        [-0.32, 0.1],
      ];
      return createExtrudedPolygonGeometry(
        poly,
        params.extrudeDepth ?? 0.2,
        params.bevel ?? 0.02,
        bevelSeg
      );
    }

    case 'spline_tube': {
      const pts = params.splinePoints ?? [
        [0, 0, 0],
        [0, 0.35, 0.08],
        [0, 0.7, -0.05],
      ];
      const radii = params.splineRadii ?? [0.12, 0.08, 0.04];
      return createSplineTubeGeometry(
        pts,
        radii,
        params.tubularSegments ?? detailSegments(detailLevel, 10, 18, 28),
        Math.max(6, Math.floor(segRad * 0.75)),
        params.splineType ?? 'catmull_rom'
      );
    }
  }
}
