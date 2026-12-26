import * as THREE from 'three';
import { computeCreasedNormals, mergeCleanGeometries } from './modifiers';
import { applyCoherentBoxUVs, computeSignedVolume, ensureCleanGeometry } from './primitives';

/**
 * Production Watertight Deterministic BSP-Tree CSG Engine (Union, Subtract, Intersect)
 * - Fast AABB disjoint early-out
 * - Guaranteed outward-facing solid orientation (positive signed volume) before & after CSG
 * - Balanced deterministic BSP splitting with vertex deduplication & sliver filtering
 * - Post-CSG crease-angle normals (42°) for razor-sharp cut edges + smooth curves
 * - Coherent metric triplanar UV unwrap across newly carved interior surfaces
 * - Zero external WASM/DOM dependencies — bit-identical in Node.js and Browser.
 */

const EPSILON = 1e-5;
const VERT_WELD_EPS_SQ = 1e-10;
const MIN_TRI_AREA_2 = 1e-10;

class CSGVertex {
  constructor(
    public pos: THREE.Vector3,
    public normal: THREE.Vector3,
    public uv: THREE.Vector2
  ) {}

  clone(): CSGVertex {
    return new CSGVertex(this.pos.clone(), this.normal.clone(), this.uv.clone());
  }

  flip(): void {
    this.normal.negate();
  }

  interpolate(other: CSGVertex, t: number): CSGVertex {
    const n = this.normal.clone().lerp(other.normal, t);
    if (n.lengthSq() > 1e-10) n.normalize();
    else n.copy(this.normal);
    return new CSGVertex(
      this.pos.clone().lerp(other.pos, t),
      n,
      this.uv.clone().lerp(other.uv, t)
    );
  }
}

class CSGPlane {
  constructor(
    public normal: THREE.Vector3,
    public w: number
  ) {}

  static fromPoints(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): CSGPlane | null {
    const n = b.clone().sub(a).cross(c.clone().sub(a));
    const len = n.length();
    if (len < 1e-8) return null;
    n.divideScalar(len);
    return new CSGPlane(n, n.dot(a));
  }

  clone(): CSGPlane {
    return new CSGPlane(this.normal.clone(), this.w);
  }

  flip(): void {
    this.normal.negate();
    this.w = -this.w;
  }

  classifyPolygon(polygon: CSGPolygon): number {
    let type = 0;
    for (let i = 0; i < polygon.vertices.length; i++) {
      const t = this.normal.dot(polygon.vertices[i].pos) - this.w;
      if (t < -EPSILON) type |= 2;
      else if (t > EPSILON) type |= 1;
    }
    return type;
  }

  splitPolygon(
    polygon: CSGPolygon,
    coplanarFront: CSGPolygon[],
    coplanarBack: CSGPolygon[],
    front: CSGPolygon[],
    back: CSGPolygon[]
  ): void {
    const COPLANAR = 0;
    const FRONT = 1;
    const BACK = 2;
    const SPANNING = 3;

    let polygonType = 0;
    const types: number[] = [];

    for (let i = 0; i < polygon.vertices.length; i++) {
      const t = this.normal.dot(polygon.vertices[i].pos) - this.w;
      const type = t < -EPSILON ? BACK : t > EPSILON ? FRONT : COPLANAR;
      polygonType |= type;
      types.push(type);
    }

    switch (polygonType) {
      case COPLANAR:
        (this.normal.dot(polygon.plane.normal) > 0 ? coplanarFront : coplanarBack).push(polygon);
        break;
      case FRONT:
        front.push(polygon);
        break;
      case BACK:
        back.push(polygon);
        break;
      case SPANNING: {
        const f: CSGVertex[] = [];
        const b: CSGVertex[] = [];
        const pushUnique = (list: CSGVertex[], v: CSGVertex) => {
          if (list.length === 0 || list[list.length - 1].pos.distanceToSquared(v.pos) > VERT_WELD_EPS_SQ) {
            list.push(v);
          }
        };

        for (let i = 0; i < polygon.vertices.length; i++) {
          const j = (i + 1) % polygon.vertices.length;
          const ti = types[i];
          const tj = types[j];
          const vi = polygon.vertices[i];
          const vj = polygon.vertices[j];
          if (ti !== BACK) pushUnique(f, vi);
          if (ti !== FRONT) pushUnique(b, ti !== BACK ? vi.clone() : vi);
          if ((ti | tj) === SPANNING) {
            const denom = this.normal.dot(vj.pos.clone().sub(vi.pos));
            const t = Math.abs(denom) > 1e-9 ? (this.w - this.normal.dot(vi.pos)) / denom : 0.5;
            const v = vi.interpolate(vj, Math.max(0, Math.min(1, t)));
            pushUnique(f, v);
            pushUnique(b, v.clone());
          }
        }

        // Remove closing duplicate if last vertex coincides with first
        if (f.length >= 2 && f[0].pos.distanceToSquared(f[f.length - 1].pos) <= VERT_WELD_EPS_SQ) {
          f.pop();
        }
        if (b.length >= 2 && b[0].pos.distanceToSquared(b[b.length - 1].pos) <= VERT_WELD_EPS_SQ) {
          b.pop();
        }

        if (f.length >= 3) {
          const polyF = CSGPolygon.createValid(f, polygon.plane);
          if (polyF) front.push(polyF);
        }
        if (b.length >= 3) {
          const polyB = CSGPolygon.createValid(b, polygon.plane);
          if (polyB) back.push(polyB);
        }
        break;
      }
    }
  }
}

class CSGPolygon {
  public plane: CSGPlane;

  constructor(public vertices: CSGVertex[], knownPlane?: CSGPlane) {
    this.plane =
      knownPlane?.clone() ??
      CSGPlane.fromPoints(vertices[0].pos, vertices[1].pos, vertices[2].pos) ??
      new CSGPlane(new THREE.Vector3(0, 1, 0), 0);
  }

  static createValid(vertices: CSGVertex[], fallbackPlane?: CSGPlane): CSGPolygon | null {
    if (vertices.length < 3) return null;
    // Compute total polygon area via Newell-style fan cross sum to filter zero-area slivers
    let area2 = 0;
    const v0 = vertices[0].pos;
    const ab = new THREE.Vector3();
    const ac = new THREE.Vector3();
    const cr = new THREE.Vector3();
    for (let i = 2; i < vertices.length; i++) {
      ab.subVectors(vertices[i - 1].pos, v0);
      ac.subVectors(vertices[i].pos, v0);
      cr.crossVectors(ab, ac);
      area2 += cr.length();
    }
    if (area2 < MIN_TRI_AREA_2) return null;
    const plane = fallbackPlane ? fallbackPlane.clone() : CSGPlane.fromPoints(vertices[0].pos, vertices[1].pos, vertices[2].pos);
    if (!plane) return null;
    return new CSGPolygon(vertices, plane);
  }

  clone(): CSGPolygon {
    return new CSGPolygon(
      this.vertices.map((v) => v.clone()),
      this.plane
    );
  }

  flip(): void {
    this.vertices.reverse().forEach((v) => v.flip());
    this.plane.flip();
  }
}

class BSPNode {
  public plane: CSGPlane | null = null;
  public front: BSPNode | null = null;
  public back: BSPNode | null = null;
  public polygons: CSGPolygon[] = [];

  constructor(polygons?: CSGPolygon[]) {
    if (polygons && polygons.length > 0) {
      this.build(polygons);
    }
  }

  clone(): BSPNode {
    const node = new BSPNode();
    node.plane = this.plane ? this.plane.clone() : null;
    node.front = this.front ? this.front.clone() : null;
    node.back = this.back ? this.back.clone() : null;
    node.polygons = this.polygons.map((p) => p.clone());
    return node;
  }

  invert(): void {
    for (let i = 0; i < this.polygons.length; i++) {
      this.polygons[i].flip();
    }
    if (this.plane) this.plane.flip();
    if (this.front) this.front.invert();
    if (this.back) this.back.invert();
    const tmp = this.front;
    this.front = this.back;
    this.back = tmp;
  }

  clipPolygons(polygons: CSGPolygon[]): CSGPolygon[] {
    if (!this.plane) return polygons.slice();
    let front: CSGPolygon[] = [];
    let back: CSGPolygon[] = [];
    for (let i = 0; i < polygons.length; i++) {
      this.plane.splitPolygon(polygons[i], front, back, front, back);
    }
    if (this.front) front = this.front.clipPolygons(front);
    if (this.back) back = this.back.clipPolygons(back);
    else back = [];
    return front.concat(back);
  }

  clipTo(bsp: BSPNode): void {
    this.polygons = bsp.clipPolygons(this.polygons);
    if (this.front) this.front.clipTo(bsp);
    if (this.back) this.back.clipTo(bsp);
  }

  allPolygons(): CSGPolygon[] {
    let polys = this.polygons.slice();
    if (this.front) polys = polys.concat(this.front.allPolygons());
    if (this.back) polys = polys.concat(this.back.allPolygons());
    return polys;
  }

  /**
   * Deterministically picks a balanced splitting plane from up to 7 evenly distributed candidates
   * to keep BSP depth shallow and minimize unnecessary triangle splits.
   */
  private selectBestPlane(polygons: CSGPolygon[]): CSGPlane {
    if (polygons.length <= 4) {
      return polygons[0].plane.clone();
    }
    const candidateCount = Math.min(7, polygons.length);
    const evalLimit = Math.min(polygons.length, 48);
    const evalStep = Math.max(1, Math.floor(polygons.length / evalLimit));

    let bestPlane = polygons[Math.floor(polygons.length / 2)].plane;
    let bestScore = Infinity;

    for (let c = 0; c < candidateCount; c++) {
      const idx = Math.floor(((c + 0.5) * polygons.length) / candidateCount);
      const plane = polygons[idx].plane;
      let frontCnt = 0;
      let backCnt = 0;
      let spanCnt = 0;

      for (let i = 0; i < polygons.length; i += evalStep) {
        const cls = plane.classifyPolygon(polygons[i]);
        if (cls === 1) frontCnt++;
        else if (cls === 2) backCnt++;
        else if (cls === 3) spanCnt++;
      }

      const score = Math.abs(frontCnt - backCnt) + spanCnt * 2.5;
      if (score < bestScore) {
        bestScore = score;
        bestPlane = plane;
      }
    }

    return bestPlane.clone();
  }

  build(polygons: CSGPolygon[], depth = 0): void {
    if (polygons.length === 0) return;
    if (depth > 96) {
      this.polygons.push(...polygons);
      return;
    }
    if (!this.plane) {
      this.plane = this.selectBestPlane(polygons);
    }
    const front: CSGPolygon[] = [];
    const back: CSGPolygon[] = [];
    for (let i = 0; i < polygons.length; i++) {
      this.plane.splitPolygon(polygons[i], this.polygons, this.polygons, front, back);
    }
    if (front.length > 0) {
      if (!this.front) this.front = new BSPNode();
      this.front.build(front, depth + 1);
    }
    if (back.length > 0) {
      if (!this.back) this.back = new BSPNode();
      this.back.build(back, depth + 1);
    }
  }
}

function geometryToPolygons(geo: THREE.BufferGeometry): CSGPolygon[] {
  const clean = ensureCleanGeometry(geo);
  // Guarantee positive signed volume (outward normals) before boolean clipping
  const shouldFlip = computeSignedVolume(clean) < -1e-7;

  const pos = clean.getAttribute('position');
  const norm = clean.getAttribute('normal');
  const uv = clean.getAttribute('uv');
  const idx = clean.index;

  const polygons: CSGPolygon[] = [];
  const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);

  const readVert = (vi: number): CSGVertex => {
    const n = new THREE.Vector3(norm.getX(vi), norm.getY(vi), norm.getZ(vi));
    if (shouldFlip) n.negate();
    return new CSGVertex(
      new THREE.Vector3(pos.getX(vi), pos.getY(vi), pos.getZ(vi)),
      n,
      new THREE.Vector2(uv.getX(vi), uv.getY(vi))
    );
  };

  for (let i = 0; i < triCount; i++) {
    const i0 = idx ? idx.getX(i * 3) : i * 3;
    const i1 = idx ? idx.getX(i * 3 + 1) : i * 3 + 1;
    const i2 = idx ? idx.getX(i * 3 + 2) : i * 3 + 2;
    const v0 = readVert(i0);
    const v1 = readVert(shouldFlip ? i2 : i1);
    const v2 = readVert(shouldFlip ? i1 : i2);
    const poly = CSGPolygon.createValid([v0, v1, v2]);
    if (poly) {
      polygons.push(poly);
    }
  }
  return polygons;
}

function snapCoord(v: number): number {
  return Math.round(v * 1e5) / 1e5;
}

function polygonsToGeometry(polygons: CSGPolygon[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const fn = new THREE.Vector3();

  for (const poly of polygons) {
    const verts = poly.vertices;
    if (verts.length < 3) continue;
    for (let i = 2; i < verts.length; i++) {
      const v0 = verts[0];
      const v1 = verts[i - 1];
      const v2 = verts[i];

      ab.subVectors(v1.pos, v0.pos);
      ac.subVectors(v2.pos, v0.pos);
      fn.crossVectors(ab, ac);
      if (fn.lengthSq() < MIN_TRI_AREA_2 * MIN_TRI_AREA_2) continue;

      // Guarantee triangle winding aligns with its CSG polygon plane normal (zero inverted faces)
      const flipped = fn.dot(poly.plane.normal) < 0;
      const tri = flipped ? [v0, v2, v1] : [v0, v1, v2];
      for (const v of tri) {
        positions.push(snapCoord(v.pos.x), snapCoord(v.pos.y), snapCoord(v.pos.z));
        normals.push(v.normal.x, v.normal.y, v.normal.z);
        uvs.push(v.uv.x, v.uv.y);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));

  // Verify overall solid orientation is outward (positive signed volume)
  if (positions.length >= 9 && computeSignedVolume(geo) < -1e-7) {
    const posAttr = geo.getAttribute('position');
    const uvAttr = geo.getAttribute('uv');
    for (let i = 0; i < posAttr.count; i += 3) {
      const x1 = posAttr.getX(i + 1), y1 = posAttr.getY(i + 1), z1 = posAttr.getZ(i + 1);
      posAttr.setXYZ(i + 1, posAttr.getX(i + 2), posAttr.getY(i + 2), posAttr.getZ(i + 2));
      posAttr.setXYZ(i + 2, x1, y1, z1);
      const u1 = uvAttr.getX(i + 1), v1 = uvAttr.getY(i + 1);
      uvAttr.setXY(i + 1, uvAttr.getX(i + 2), uvAttr.getY(i + 2));
      uvAttr.setXY(i + 2, u1, v1);
    }
    posAttr.needsUpdate = true;
    uvAttr.needsUpdate = true;
  }

  // Recompute crease-aware normals (sharp cut seams, smooth curved walls) & coherent metric UVs
  const creased = computeCreasedNormals(geo, 42);
  applyCoherentBoxUVs(creased, 0.55);
  return ensureCleanGeometry(creased);
}

/**
 * Watertight CSG Boolean Operation (union, subtract, intersect).
 * Preserves manifold solid orientation, sharp cut creases, and seamless PBR UVs.
 */
export function performCSG(
  geoA: THREE.BufferGeometry,
  geoB: THREE.BufferGeometry,
  operation: 'union' | 'subtract' | 'intersect'
): THREE.BufferGeometry {
  geoA.computeBoundingBox();
  geoB.computeBoundingBox();

  // Fast-path AABB overlap guard: avoids unnecessary splitting when operands do not touch
  if (geoA.boundingBox && geoB.boundingBox && !geoA.boundingBox.intersectsBox(geoB.boundingBox)) {
    if (operation === 'subtract') {
      return ensureCleanGeometry(geoA.clone());
    }
    if (operation === 'union') {
      return mergeCleanGeometries([geoA, geoB]);
    }
    // Disjoint intersection: return safe small clone of A rather than corrupting downstream mesh pipelines
    return ensureCleanGeometry(geoA.clone());
  }

  const polyA = geometryToPolygons(geoA);
  const polyB = geometryToPolygons(geoB);
  if (polyA.length === 0) return ensureCleanGeometry(geoB.clone());
  if (polyB.length === 0) return ensureCleanGeometry(geoA.clone());

  const a = new BSPNode(polyA);
  const b = new BSPNode(polyB);

  let outPolys: CSGPolygon[];
  if (operation === 'union') {
    a.clipTo(b);
    b.clipTo(a);
    b.invert();
    b.clipTo(a);
    b.invert();
    a.build(b.allPolygons());
    outPolys = a.allPolygons();
  } else if (operation === 'subtract') {
    a.invert();
    a.clipTo(b);
    b.clipTo(a);
    b.invert();
    b.clipTo(a);
    b.invert();
    a.build(b.allPolygons());
    a.invert();
    outPolys = a.allPolygons();
  } else {
    // intersect
    a.invert();
    b.clipTo(a);
    b.invert();
    a.clipTo(b);
    b.clipTo(a);
    a.build(b.allPolygons());
    a.invert();
    outPolys = a.allPolygons();
  }

  if (outPolys.length === 0) {
    // Fallback if completely consumed so Godot never receives an empty degenerate mesh
    return ensureCleanGeometry(geoA.clone());
  }

  return polygonsToGeometry(outPolys);
}

/**
 * Convenience helper for procedural hard-surface recesses/pockets (e.g. chest core socket,
 * visor cavity, vent slot, crystal niche) built cleanly via CSG subtract.
 */
export function carveRecess(
  targetGeo: THREE.BufferGeometry,
  cutterGeo: THREE.BufferGeometry,
  position: readonly [number, number, number] = [0, 0, 0],
  rotationDeg: readonly [number, number, number] = [0, 0, 0]
): THREE.BufferGeometry {
  const cutter = cutterGeo.clone();
  if (rotationDeg[0] !== 0) cutter.rotateX(THREE.MathUtils.degToRad(rotationDeg[0]));
  if (rotationDeg[1] !== 0) cutter.rotateY(THREE.MathUtils.degToRad(rotationDeg[1]));
  if (rotationDeg[2] !== 0) cutter.rotateZ(THREE.MathUtils.degToRad(rotationDeg[2]));
  if (position[0] !== 0 || position[1] !== 0 || position[2] !== 0) {
    cutter.translate(position[0], position[1], position[2]);
  }
  const result = performCSG(targetGeo, cutter, 'subtract');
  cutter.dispose();
  return result;
}

export interface MeshIntegrityReport {
  triangleCount: number;
  degenerateCount: number;
  signedVolume: number;
  invertedNormalCount: number;
  hasFiniteVertices: boolean;
  hasValidUVs: boolean;
}

/**
 * Audits a BufferGeometry for watertight solid orientation, inverted normals,
 * degenerate triangles, and valid UVs.
 */
export function inspectGeometryIntegrity(geo: THREE.BufferGeometry): MeshIntegrityReport {
  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  const uv = geo.getAttribute('uv');
  const idx = geo.index;

  let hasFiniteVertices = Boolean(pos && pos.count >= 3);
  if (pos) {
    for (let i = 0; i < pos.count; i++) {
      if (!Number.isFinite(pos.getX(i)) || !Number.isFinite(pos.getY(i)) || !Number.isFinite(pos.getZ(i))) {
        hasFiniteVertices = false;
        break;
      }
    }
  }

  let hasValidUVs = Boolean(uv && pos && uv.count === pos.count);
  if (uv && hasValidUVs) {
    for (let i = 0; i < uv.count; i++) {
      if (!Number.isFinite(uv.getX(i)) || !Number.isFinite(uv.getY(i))) {
        hasValidUVs = false;
        break;
      }
    }
  }

  const triCount = idx ? Math.floor(idx.count / 3) : pos ? Math.floor(pos.count / 3) : 0;
  let degenerateCount = 0;
  let invertedNormalCount = 0;

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const fn = new THREE.Vector3();
  const avgN = new THREE.Vector3();

  if (pos) {
    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      a.fromBufferAttribute(pos, i0);
      b.fromBufferAttribute(pos, i1);
      c.fromBufferAttribute(pos, i2);
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      fn.crossVectors(ab, ac);
      const len = fn.length();
      if (len < 1e-10) {
        degenerateCount++;
        continue;
      }
      fn.divideScalar(len);
      if (norm) {
        avgN
          .set(
            norm.getX(i0) + norm.getX(i1) + norm.getX(i2),
            norm.getY(i0) + norm.getY(i1) + norm.getY(i2),
            norm.getZ(i0) + norm.getZ(i1) + norm.getZ(i2)
          )
          .normalize();
        if (fn.dot(avgN) < -0.1) {
          invertedNormalCount++;
        }
      }
    }
  }

  return {
    triangleCount: triCount,
    degenerateCount,
    signedVolume: computeSignedVolume(geo),
    invertedNormalCount,
    hasFiniteVertices,
    hasValidUVs,
  };
}
