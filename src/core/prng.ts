/**
 * Deterministic PRNG (Mulberry32) and 3D Procedural Noise
 * (Simplex 3D, Ridged Simplex fBm, Gradient/Perlin 3D, Tileable 2D, and Cellular Voronoi 3D)
 * 100% pure TypeScript, zero DOM dependencies, bit-identical across Node.js and Browser.
 */

export class SeededRandom {
  private state: number;

  constructor(seed: number) {
    this.state = (seed >>> 0) || 1;
  }

  /** Returns a deterministic float in [0, 1). */
  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  int(min: number, maxInclusive: number): number {
    return Math.floor(this.range(min, maxInclusive + 1));
  }

  signed(): number {
    return this.next() * 2 - 1;
  }

  chance(probability: number): boolean {
    return this.next() < probability;
  }

  pick<T>(items: readonly T[]): T {
    if (items.length === 0) {
      throw new Error('Cannot pick from an empty array');
    }
    return items[Math.floor(this.next() * items.length)];
  }

  /** Creates an independent deterministic sub-generator from a string or numeric salt. */
  fork(salt: string | number): SeededRandom {
    let h = this.state ^ 0x811c9dc5;
    const s = String(salt);
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return new SeededRandom(h >>> 0);
  }
}

export function hashStringToSeed(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const GRAD3: readonly [number, number, number][] = [
  [1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0],
  [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1],
  [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1],
];

// 3D Simplex skew/unskew constants (Ken Perlin / Stefan Gustavson)
const F3 = 1.0 / 3.0;
const G3 = 1.0 / 6.0;

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + t * (b - a);
}

export class NoiseField3D {
  private readonly perm: Uint8Array;
  private readonly permMod12: Uint8Array;

  constructor(seed: number) {
    const rng = new SeededRandom(seed);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rng.next() * (i + 1));
      const tmp = p[i];
      p[i] = p[j];
      p[j] = tmp;
    }
    this.perm = new Uint8Array(512);
    this.permMod12 = new Uint8Array(512);
    for (let i = 0; i < 512; i++) {
      this.perm[i] = p[i & 255];
      this.permMod12[i] = this.perm[i] % 12;
    }
  }

  /**
   * True 3D Simplex Noise (isotropic, artifact-free gradients) in [-1, 1].
   * Superior to classic lattice Perlin for organic 3D surface displacement.
   */
  simplex3(xin: number, yin: number, zin: number): number {
    const perm = this.perm;
    const permMod12 = this.permMod12;

    // Skew the input space to determine which simplex cell we're in
    const s = (xin + yin + zin) * F3;
    const i = Math.floor(xin + s);
    const j = Math.floor(yin + s);
    const k = Math.floor(zin + s);
    const t = (i + j + k) * G3;

    // Unskew cell origin back to (x, y, z) space
    const X0 = i - t;
    const Y0 = j - t;
    const Z0 = k - t;
    const x0 = xin - X0;
    const y0 = yin - Y0;
    const z0 = zin - Z0;

    // Determine which simplex (tetrahedron) we are in
    let i1: number, j1: number, k1: number;
    let i2: number, j2: number, k2: number;

    if (x0 >= y0) {
      if (y0 >= z0) {
        i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 1; k2 = 0;
      } else if (x0 >= z0) {
        i1 = 1; j1 = 0; k1 = 0; i2 = 1; j2 = 0; k2 = 1;
      } else {
        i1 = 0; j1 = 0; k1 = 1; i2 = 1; j2 = 0; k2 = 1;
      }
    } else {
      if (y0 < z0) {
        i1 = 0; j1 = 0; k1 = 1; i2 = 0; j2 = 1; k2 = 1;
      } else if (x0 < z0) {
        i1 = 0; j1 = 1; k1 = 0; i2 = 0; j2 = 1; k2 = 1;
      } else {
        i1 = 0; j1 = 1; k1 = 0; i2 = 1; j2 = 1; k2 = 0;
      }
    }

    const x1 = x0 - i1 + G3;
    const y1 = y0 - j1 + G3;
    const z1 = z0 - k1 + G3;
    const x2 = x0 - i2 + 2.0 * G3;
    const y2 = y0 - j2 + 2.0 * G3;
    const z2 = z0 - k2 + 2.0 * G3;
    const x3 = x0 - 1.0 + 3.0 * G3;
    const y3 = y0 - 1.0 + 3.0 * G3;
    const z3 = z0 - 1.0 + 3.0 * G3;

    const ii = i & 255;
    const jj = j & 255;
    const kk = k & 255;

    const gi0 = permMod12[ii + perm[jj + perm[kk]]];
    const gi1 = permMod12[ii + i1 + perm[jj + j1 + perm[kk + k1]]];
    const gi2 = permMod12[ii + i2 + perm[jj + j2 + perm[kk + k2]]];
    const gi3 = permMod12[ii + 1 + perm[jj + 1 + perm[kk + 1]]];

    let n0 = 0;
    let t0 = 0.6 - x0 * x0 - y0 * y0 - z0 * z0;
    if (t0 >= 0) {
      t0 *= t0;
      const g = GRAD3[gi0];
      n0 = t0 * t0 * (g[0] * x0 + g[1] * y0 + g[2] * z0);
    }

    let n1 = 0;
    let t1 = 0.6 - x1 * x1 - y1 * y1 - z1 * z1;
    if (t1 >= 0) {
      t1 *= t1;
      const g = GRAD3[gi1];
      n1 = t1 * t1 * (g[0] * x1 + g[1] * y1 + g[2] * z1);
    }

    let n2 = 0;
    let t2 = 0.6 - x2 * x2 - y2 * y2 - z2 * z2;
    if (t2 >= 0) {
      t2 *= t2;
      const g = GRAD3[gi2];
      n2 = t2 * t2 * (g[0] * x2 + g[1] * y2 + g[2] * z2);
    }

    let n3 = 0;
    let t3 = 0.6 - x3 * x3 - y3 * y3 - z3 * z3;
    if (t3 >= 0) {
      t3 *= t3;
      const g = GRAD3[gi3];
      n3 = t3 * t3 * (g[0] * x3 + g[1] * y3 + g[2] * z3);
    }

    // Scale to approximately [-1, 1]
    return Math.max(-1, Math.min(1, 32.0 * (n0 + n1 + n2 + n3)));
  }

  /** Multi-octave 3D Simplex Fractional Brownian Motion (fBm) in [-1, 1]. */
  simplexFbm3(x: number, y: number, z: number, octaves = 4, lacunarity = 2.05, gain = 0.5): number {
    let sum = 0;
    let amp = 0.5;
    let freq = 1.0;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += amp * this.simplex3(x * freq, y * freq, z * freq);
      norm += amp;
      freq *= lacunarity;
      amp *= gain;
    }
    return norm > 0 ? sum / norm : 0;
  }

  /** Ridged multifractal 3D Simplex noise in [-1, 1], ideal for fractured rock ledges and chitin plates. */
  ridgedSimplex3(x: number, y: number, z: number, octaves = 3, lacunarity = 2.1, gain = 0.5): number {
    let sum = 0;
    let amp = 0.5;
    let freq = 1.0;
    let weight = 1.0;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      let signal = 1.0 - Math.abs(this.simplex3(x * freq, y * freq, z * freq));
      signal *= signal * weight;
      weight = Math.max(0.15, Math.min(1.0, signal * 1.8));
      sum += signal * amp;
      norm += amp;
      freq *= lacunarity;
      amp *= gain;
    }
    return norm > 0 ? (sum / norm) * 2.0 - 1.0 : 0;
  }

  /** Classic Perlin 3D gradient noise in approximately [-1, 1]. */
  perlin3(x: number, y: number, z: number): number {
    const X = Math.floor(x) & 255;
    const Y = Math.floor(y) & 255;
    const Z = Math.floor(z) & 255;

    const xf = x - Math.floor(x);
    const yf = y - Math.floor(y);
    const zf = z - Math.floor(z);

    const u = fade(xf);
    const v = fade(yf);
    const w = fade(zf);

    const p = this.perm;
    const A = p[X] + Y;
    const AA = p[A] + Z;
    const AB = p[A + 1] + Z;
    const B = p[X + 1] + Y;
    const BA = p[B] + Z;
    const BB = p[B + 1] + Z;

    const dotGrad = (hash: number, dx: number, dy: number, dz: number): number => {
      const g = GRAD3[hash % 12];
      return g[0] * dx + g[1] * dy + g[2] * dz;
    };

    return lerp(
      lerp(
        lerp(dotGrad(p[AA], xf, yf, zf), dotGrad(p[BA], xf - 1, yf, zf), u),
        lerp(dotGrad(p[AB], xf, yf - 1, zf), dotGrad(p[BB], xf - 1, yf - 1, zf), u),
        v
      ),
      lerp(
        lerp(dotGrad(p[AA + 1], xf, yf, zf - 1), dotGrad(p[BA + 1], xf - 1, yf, zf - 1), u),
        lerp(dotGrad(p[AB + 1], xf, yf - 1, zf - 1), dotGrad(p[BB + 1], xf - 1, yf - 1, zf - 1), u),
        v
      ),
      w
    );
  }

  /** Fractional Brownian Motion (fBm) 3D noise in approximately [-1, 1]. */
  fbm3(x: number, y: number, z: number, octaves = 4, lacunarity = 2.0, gain = 0.5): number {
    let sum = 0;
    let amp = 0.5;
    let freq = 1.0;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += amp * this.perlin3(x * freq, y * freq, z * freq);
      norm += amp;
      freq *= lacunarity;
      amp *= gain;
    }
    return norm > 0 ? sum / norm : 0;
  }

  /** Tileable 2D Simplex fBm mapped onto a periodic torus in 3D space (seamless at U=0/1 & V=0/1). */
  tileable2D(u: number, v: number, freq: number, octaves = 4): number {
    const a = u * Math.PI * 2;
    const b = v * Math.PI * 2;
    const r = Math.max(0.25, freq / (Math.PI * 2));
    const nx = Math.cos(a) * r + 13.7;
    const ny = Math.sin(a) * r + Math.cos(b) * r + 7.3;
    const nz = Math.sin(b) * r + 29.1;
    return this.simplexFbm3(nx, ny, nz, octaves, 2.05, 0.5);
  }

  /** Tileable 2D cellular Voronoi in [0, 1] with exact periodic boundary wrapping (no seams at UV edges). */
  tileableVoronoi2D(u: number, v: number, cellsX: number, cellsY: number): { f1: number; edge: number; cellId: number } {
    const gx = ((u % 1) + 1) % 1 * cellsX;
    const gy = ((v % 1) + 1) % 1 * cellsY;
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    let f1 = 10;
    let f2 = 10;
    let cellId = 0;

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const cx = ix + dx;
        const cy = iy + dy;
        const wx = ((cx % cellsX) + cellsX) % cellsX;
        const wy = ((cy % cellsY) + cellsY) % cellsY;
        const h1 = this.perm[(this.perm[wx & 255] + (wy & 255)) & 255];
        const h2 = this.perm[(h1 + 89) & 255];
        const px = cx + 0.12 + (h1 / 255) * 0.76;
        const py = cy + 0.12 + (h2 / 255) * 0.76;
        const dist = Math.hypot(px - gx, py - gy);
        if (dist < f1) {
          f2 = f1;
          f1 = dist;
          cellId = h1 / 255;
        } else if (dist < f2) {
          f2 = dist;
        }
      }
    }

    return {
      f1: Math.min(1, f1),
      edge: Math.min(1, Math.max(0, f2 - f1)),
      cellId,
    };
  }

  /** 3D Cellular Voronoi distance F1 and edge distance (F2 - F1) in [0, 1]. */
  voronoi3(x: number, y: number, z: number): { f1: number; edge: number; cellId: number } {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    let f1 = 10;
    let f2 = 10;
    let cellId = 0;

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const cx = ix + dx;
          const cy = iy + dy;
          const cz = iz + dz;
          const h1 = this.perm[(this.perm[(this.perm[cx & 255] + (cy & 255)) & 255] + (cz & 255)) & 255];
          const h2 = this.perm[(h1 + 73) & 255];
          const h3 = this.perm[(h2 + 137) & 255];
          const px = cx + h1 / 255;
          const py = cy + h2 / 255;
          const pz = cz + h3 / 255;
          const dist = Math.hypot(px - x, py - y, pz - z);
          if (dist < f1) {
            f2 = f1;
            f1 = dist;
            cellId = h1 / 255;
          } else if (dist < f2) {
            f2 = dist;
          }
        }
      }
    }

    return {
      f1: Math.min(1, f1),
      edge: Math.min(1, Math.max(0, f2 - f1)),
      cellId,
    };
  }
}
