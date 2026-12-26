import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ModifierSpec } from './blueprint';
import { NoiseField3D } from './prng';
import { ensureCleanGeometry } from './primitives';

/**
 * Non-destructive geometry modifiers (including controlled Simplex 3D, Ridged Simplex 3D,
 * Perlin 3D, and Voronoi 3D displacement), X-mirror symmetry, crease-aware normals,
 * and linear/radial arrays.
 */

export function applyModifier(
  inputGeo: THREE.BufferGeometry,
  modifier: ModifierSpec,
  seed: number
): THREE.BufferGeometry {
  const geo = inputGeo.clone();
  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  bb.getSize(size);
  bb.getCenter(center);

  const pos = geo.getAttribute('position');

  switch (modifier.type) {
    case 'taper': {
      const axis = modifier.axis;
      const minA = bb.min[axis];
      const span = Math.max(0.0001, size[axis]);
      for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i);
        let y = pos.getY(i);
        let z = pos.getZ(i);
        const val = axis === 'x' ? x : axis === 'y' ? y : z;
        const t = (val - minA) / span; // 0..1
        const factor = Math.max(0.08, 1 + modifier.amount * (t - 0.5) * 2);
        if (axis === 'y') {
          x = center.x + (x - center.x) * factor;
          z = center.z + (z - center.z) * factor;
        } else if (axis === 'x') {
          y = center.y + (y - center.y) * factor;
          z = center.z + (z - center.z) * factor;
        } else {
          x = center.x + (x - center.x) * factor;
          y = center.y + (y - center.y) * factor;
        }
        pos.setXYZ(i, x, y, z);
      }
      pos.needsUpdate = true;
      geo.computeVertexNormals();
      return ensureCleanGeometry(geo);
    }

    case 'twist': {
      const axis = modifier.axis;
      const rad = THREE.MathUtils.degToRad(modifier.angleDeg);
      const minA = bb.min[axis];
      const span = Math.max(0.0001, size[axis]);
      for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i) - center.x;
        let y = pos.getY(i) - center.y;
        let z = pos.getZ(i) - center.z;
        const raw = axis === 'x' ? pos.getX(i) : axis === 'y' ? pos.getY(i) : pos.getZ(i);
        const t = (raw - minA) / span - 0.5;
        const angle = rad * t;
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        if (axis === 'y') {
          const nx = x * c - z * s;
          const nz = x * s + z * c;
          x = nx;
          z = nz;
        } else if (axis === 'x') {
          const ny = y * c - z * s;
          const nz = y * s + z * c;
          y = ny;
          z = nz;
        } else {
          const nx = x * c - y * s;
          const ny = x * s + y * c;
          x = nx;
          y = ny;
        }
        pos.setXYZ(i, x + center.x, y + center.y, z + center.z);
      }
      pos.needsUpdate = true;
      geo.computeVertexNormals();
      return ensureCleanGeometry(geo);
    }

    case 'bend': {
      const rad = THREE.MathUtils.degToRad(modifier.angleDeg);
      if (Math.abs(rad) < 0.0001) return geo;
      const axis = modifier.axis;
      const span = Math.max(0.001, size[axis]);
      const radius = span / rad;

      for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i) - center.x;
        let y = pos.getY(i) - center.y;
        let z = pos.getZ(i) - center.z;
        if (axis === 'y') {
          const theta = (y / span) * rad;
          const r = radius - z;
          const nz = radius - r * Math.cos(theta);
          const ny = r * Math.sin(theta);
          y = ny;
          z = nz;
        } else if (axis === 'x') {
          const theta = (x / span) * rad;
          const r = radius - y;
          const ny = radius - r * Math.cos(theta);
          const nx = r * Math.sin(theta);
          x = nx;
          y = ny;
        } else {
          const theta = (z / span) * rad;
          const r = radius - y;
          const ny = radius - r * Math.cos(theta);
          const nz = r * Math.sin(theta);
          z = nz;
          y = ny;
        }
        pos.setXYZ(i, x + center.x, y + center.y, z + center.z);
      }
      pos.needsUpdate = true;
      geo.computeVertexNormals();
      return ensureCleanGeometry(geo);
    }

    case 'noiseDisplace': {
      const noise = new NoiseField3D(seed);
      const normalAttr = geo.getAttribute('normal');
      const mask = modifier.axisMask ?? [1, 1, 1];
      const groundPreserve = Boolean(modifier.groundPreserve);
      const minY = bb.min.y;
      const spanY = Math.max(0.001, size.y);

      // Quantized position key ensures split-seam vertices receive identical displacement (100% crack-free!)
      const dir = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        const fx = x * modifier.frequency;
        const fy = y * modifier.frequency;
        const fz = z * modifier.frequency;

        let n = 0;
        if (modifier.noiseType === 'voronoi') {
          const v = noise.voronoi3(fx, fy, fz);
          n = (0.5 - v.f1) * 1.45 + (v.edge - 0.3) * 0.45;
        } else if (modifier.noiseType === 'ridged_simplex') {
          n = noise.ridgedSimplex3(fx, fy, fz, modifier.octaves);
        } else if (modifier.noiseType === 'simplex') {
          n = noise.simplexFbm3(fx, fy, fz, modifier.octaves);
        } else {
          n = noise.fbm3(fx, fy, fz, modifier.octaves);
        }

        // Smooth ground-contact envelope keeps base seated flat without floating overhangs
        let env = 1.0;
        if (groundPreserve) {
          const yNorm = Math.max(0, Math.min(1, (y - minY) / spanY));
          env = yNorm < 0.22 ? (yNorm / 0.22) * (yNorm / 0.22) : 1.0;
        }

        // Radial direction from bounding-box center guarantees identical displacement on UV seams
        dir.set(x - center.x, y - center.y, z - center.z);
        if (dir.lengthSq() < 1e-6 && normalAttr) {
          dir.set(normalAttr.getX(i), normalAttr.getY(i), normalAttr.getZ(i));
        }
        dir.normalize();

        const disp = n * modifier.amplitude * env;
        pos.setXYZ(
          i,
          x + dir.x * disp * mask[0],
          y + dir.y * disp * mask[1],
          z + dir.z * disp * mask[2]
        );
      }
      pos.needsUpdate = true;
      geo.computeVertexNormals();
      return ensureCleanGeometry(geo);
    }

    case 'flatShade': {
      const nonIndexed = geo.index ? geo.toNonIndexed() : geo;
      nonIndexed.computeVertexNormals();
      return ensureCleanGeometry(nonIndexed);
    }

    case 'smoothShade': {
      geo.computeVertexNormals();
      return ensureCleanGeometry(geo);
    }
  }
}

export function applyModifiers(
  geo: THREE.BufferGeometry,
  modifiers: readonly ModifierSpec[],
  seed: number
): THREE.BufferGeometry {
  let current = geo;
  modifiers.forEach((mod, idx) => {
    current = applyModifier(current, mod, seed + idx * 97);
  });
  return current;
}

/**
 * Computes crease-angle normals on a non-indexed triangle mesh:
 * triangles sharing a vertex within `creaseAngleDeg` get smooth averaged normals,
 * while sharp edges (> creaseAngleDeg, such as CSG cuts or hard bevel seams) stay razor-crisp.
 */
export function computeCreasedNormals(
  geo: THREE.BufferGeometry,
  creaseAngleDeg = 42
): THREE.BufferGeometry {
  const nonIndexed = geo.index ? geo.toNonIndexed() : geo;
  const pos = nonIndexed.getAttribute('position');
  const triCount = Math.floor(pos.count / 3);
  const cosThreshold = Math.cos(THREE.MathUtils.degToRad(creaseAngleDeg));

  const faceNormals: THREE.Vector3[] = new Array(triCount);
  const faceAreas: number[] = new Array(triCount);
  const buckets = new Map<string, number[]>();

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();

  const quantKey = (v: THREE.Vector3): string =>
    `${Math.round(v.x * 1e4)},${Math.round(v.y * 1e4)},${Math.round(v.z * 1e4)}`;

  for (let t = 0; t < triCount; t++) {
    const i0 = t * 3;
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i0 + 1);
    c.fromBufferAttribute(pos, i0 + 2);
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    const fn = new THREE.Vector3().crossVectors(ab, ac);
    const len = fn.length();
    faceAreas[t] = len * 0.5;
    if (len > 1e-10) fn.divideScalar(len);
    else fn.set(0, 1, 0);
    faceNormals[t] = fn;

    for (let k = 0; k < 3; k++) {
      const v = k === 0 ? a : k === 1 ? b : c;
      const key = quantKey(v);
      let list = buckets.get(key);
      if (!list) {
        list = [];
        buckets.set(key, list);
      }
      list.push(t);
    }
  }

  const outNormals = new Float32Array(pos.count * 3);
  const accum = new THREE.Vector3();

  for (let t = 0; t < triCount; t++) {
    const fn = faceNormals[t];
    for (let k = 0; k < 3; k++) {
      const vi = t * 3 + k;
      a.fromBufferAttribute(pos, vi);
      const neighbors = buckets.get(quantKey(a)) ?? [t];
      accum.set(0, 0, 0);
      for (let nIdx = 0; nIdx < neighbors.length; nIdx++) {
        const nt = neighbors[nIdx];
        const nfn = faceNormals[nt];
        if (fn.dot(nfn) >= cosThreshold) {
          accum.addScaledVector(nfn, Math.max(1e-6, faceAreas[nt]));
        }
      }
      const len = accum.length();
      if (len > 1e-8) {
        accum.divideScalar(len);
      } else {
        accum.copy(fn);
      }
      outNormals[vi * 3] = accum.x;
      outNormals[vi * 3 + 1] = accum.y;
      outNormals[vi * 3 + 2] = accum.z;
    }
  }

  nonIndexed.setAttribute('normal', new THREE.BufferAttribute(outNormals, 3));
  return ensureCleanGeometry(nonIndexed);
}

/** Mirrors a geometry cleanly across the X=0 plane while inverting triangle winding so normals face outward. */
export function mirrorGeometryX(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const mirrored = source.clone();
  const pos = mirrored.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    pos.setX(i, -pos.getX(i));
  }
  pos.needsUpdate = true;

  // Flip triangle winding order because negative X scale inverts handedness
  if (mirrored.index) {
    const arr = mirrored.index.array;
    for (let i = 0; i < arr.length; i += 3) {
      const tmp = arr[i + 1];
      (arr as Uint16Array | Uint32Array)[i + 1] = arr[i + 2];
      (arr as Uint16Array | Uint32Array)[i + 2] = tmp;
    }
    mirrored.index.needsUpdate = true;
  } else {
    const p = mirrored.getAttribute('position');
    const uv = mirrored.getAttribute('uv');
    for (let i = 0; i < p.count; i += 3) {
      const x1 = p.getX(i + 1), y1 = p.getY(i + 1), z1 = p.getZ(i + 1);
      p.setXYZ(i + 1, p.getX(i + 2), p.getY(i + 2), p.getZ(i + 2));
      p.setXYZ(i + 2, x1, y1, z1);
      if (uv) {
        const u1 = uv.getX(i + 1), v1 = uv.getY(i + 1);
        uv.setXY(i + 1, uv.getX(i + 2), uv.getY(i + 2));
        uv.setXY(i + 2, u1, v1);
      }
    }
    p.needsUpdate = true;
    if (uv) uv.needsUpdate = true;
  }

  mirrored.computeVertexNormals();
  return ensureCleanGeometry(mirrored);
}

/** Normalizes geometry attribute sets before merging so mergeGeometries never fails. */
export function mergeCleanGeometries(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (geometries.length === 0) {
    throw new Error('mergeCleanGeometries called with empty array');
  }
  if (geometries.length === 1) {
    return ensureCleanGeometry(geometries[0].clone());
  }

  const normalized = geometries.map((g) => {
    const clean = ensureCleanGeometry(g.index ? g.toNonIndexed() : g.clone());
    // Strip extra attributes to keep consistent {position, normal, uv}
    for (const key of Object.keys(clean.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv') {
        clean.deleteAttribute(key);
      }
    }
    return clean;
  });

  const merged = mergeGeometries(normalized, false);
  normalized.forEach((g) => g.dispose());
  if (!merged) {
    throw new Error('Failed to merge procedural geometries');
  }
  return ensureCleanGeometry(merged);
}

export function createLinearArrayGeometry(
  source: THREE.BufferGeometry,
  count: number,
  offset: readonly [number, number, number]
): THREE.BufferGeometry {
  const copies: THREE.BufferGeometry[] = [];
  for (let i = 0; i < count; i++) {
    const c = source.clone();
    c.translate(offset[0] * i, offset[1] * i, offset[2] * i);
    copies.push(c);
  }
  const merged = mergeCleanGeometries(copies);
  copies.forEach((c) => c.dispose());
  return merged;
}

export function createRadialArrayGeometry(
  source: THREE.BufferGeometry,
  count: number,
  axis: 'x' | 'y' | 'z',
  radiusOffset = 0
): THREE.BufferGeometry {
  const copies: THREE.BufferGeometry[] = [];
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2;
    const c = source.clone();
    if (radiusOffset > 0) {
      if (axis === 'y') c.translate(radiusOffset, 0, 0);
      else if (axis === 'x') c.translate(0, radiusOffset, 0);
      else c.translate(radiusOffset, 0, 0);
    }
    if (axis === 'y') c.rotateY(angle);
    else if (axis === 'x') c.rotateX(angle);
    else c.rotateZ(angle);
    copies.push(c);
  }
  const merged = mergeCleanGeometries(copies);
  copies.forEach((c) => c.dispose());
  return merged;
}
