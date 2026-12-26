/**
 * Procedural Secondary Motion Physics Engine (Sub-Stepped 2nd-Order Spring-Damper)
 * Drives multi-segment chains (Tail_01..03, Antenna_01..02, Cape_01..03, Canopy_01)
 * with realistic inertia, phase lag, traveling-wave whip, and exact loop closure.
 */

export interface SpringDamperOptions {
  stiffness: number;
  damping: number;
  /** Number of internal physics substeps per animation frame for unconditional stability. */
  substeps?: number;
  /** If true, pre-rolls 3 full cycles and guarantees exact frame[0] === frame[N] loop closure. */
  loop: boolean;
}

export interface SpringChainSegmentConfig {
  stiffness: number;
  damping: number;
  /** Gain applied to parent velocity/acceleration coupling. */
  inertiaGain: number;
  /** Maximum angular deflection in radians for clean physical clamping. */
  maxAngleRad: number;
}

/**
 * Simulates a single-axis damped harmonic oscillator driven by `targetSamples[0..N]`.
 * Uses semi-implicit Euler integration with sub-stepping for crisp, drift-free stability.
 */
export function simulateSpringDamper1D(
  targetSamples: readonly number[],
  dt: number,
  options: SpringDamperOptions
): number[] {
  const totalSamples = targetSamples.length;
  if (totalSamples <= 1) return targetSamples.slice();

  const steps = totalSamples - 1;
  const substeps = Math.max(1, options.substeps ?? 4);
  const subDt = dt / substeps;
  const k = Math.max(1, options.stiffness);
  const c = Math.max(0.1, options.damping);

  let pos = options.loop ? targetSamples[0] : 0;
  let vel = 0;

  const passes = options.loop ? 4 : 1;

  for (let pass = 0; pass < passes; pass++) {
    const out: number[] = new Array(totalSamples);
    for (let i = 0; i < steps; i++) {
      if (pass === passes - 1) {
        out[i] = pos;
      }
      const curTarget = targetSamples[i];
      const nextTarget = targetSamples[(i + 1) % steps];
      for (let s = 0; s < substeps; s++) {
        const frac = s / substeps;
        const interpTarget = curTarget + (nextTarget - curTarget) * frac;
        const accel = -k * (pos - interpTarget) - c * vel;
        vel += accel * subDt;
        pos += vel * subDt;
      }
    }

    if (pass === passes - 1) {
      if (options.loop) {
        // Blend residual numerical discrepancy across the last 12% of frames so loop is C1-smooth and exact
        const residual = out[0] - pos;
        const blendSpan = Math.max(2, Math.floor(steps * 0.12));
        for (let b = 0; b < blendSpan; b++) {
          const idx = steps - blendSpan + b;
          const w = (b + 1) / (blendSpan + 1);
          const smoothW = w * w * (3 - 2 * w);
          out[idx] += residual * smoothW;
        }
        out[steps] = out[0];
      } else {
        out[steps] = pos;
      }
      return out;
    }
  }

  return targetSamples.slice();
}

/**
 * Simulates a coupled multi-segment secondary chain (e.g. Tail_01 -> Tail_02 -> Tail_03,
 * Cape_01 -> Cape_02 -> Cape_03, or Antenna_01 -> Antenna_02).
 * Each downstream segment is driven by the preceding segment's motion + velocity lag,
 * producing an organic traveling wave with natural whip and follow-through.
 */
export function simulateSpringChain(
  rootDrivePitch: readonly number[],
  rootDriveYaw: readonly number[],
  rootDriveRoll: readonly number[],
  dt: number,
  segments: readonly SpringChainSegmentConfig[],
  loop: boolean
): Array<{ pitch: number[]; yaw: number[]; roll: number[] }> {
  const results: Array<{ pitch: number[]; yaw: number[]; roll: number[] }> = [];
  const n = rootDrivePitch.length;

  let prevPitch = rootDrivePitch.slice();
  let prevYaw = rootDriveYaw.slice();
  let prevRoll = rootDriveRoll.slice();

  const clampAngle = (v: number, lim: number) => Math.max(-lim, Math.min(lim, v));

  for (let segIdx = 0; segIdx < segments.length; segIdx++) {
    const cfg = segments[segIdx];

    // Couple segment drive with parent position + finite-difference parent velocity for whip lag
    const driveP: number[] = new Array(n);
    const driveY: number[] = new Array(n);
    const driveR: number[] = new Array(n);

    for (let i = 0; i < n; i++) {
      const prevIdx = i === 0 ? (loop ? n - 2 : 0) : i - 1;
      const vp = (prevPitch[i] - prevPitch[prevIdx]) / Math.max(1e-4, dt);
      const vy = (prevYaw[i] - prevYaw[prevIdx]) / Math.max(1e-4, dt);
      const vr = (prevRoll[i] - prevRoll[prevIdx]) / Math.max(1e-4, dt);

      const scale = segIdx === 0 ? cfg.inertiaGain : 1.0 + segIdx * 0.12;
      driveP[i] = prevPitch[i] * scale - vp * 0.035 * cfg.inertiaGain;
      driveY[i] = prevYaw[i] * scale - vy * 0.04 * cfg.inertiaGain;
      driveR[i] = prevRoll[i] * scale - vr * 0.035 * cfg.inertiaGain;
    }

    const simPitch = simulateSpringDamper1D(driveP, dt, {
      stiffness: cfg.stiffness,
      damping: cfg.damping,
      substeps: 4,
      loop,
    }).map((v) => clampAngle(v, cfg.maxAngleRad));

    const simYaw = simulateSpringDamper1D(driveY, dt, {
      stiffness: cfg.stiffness * 0.9,
      damping: cfg.damping * 0.92,
      substeps: 4,
      loop,
    }).map((v) => clampAngle(v, cfg.maxAngleRad));

    const simRoll = simulateSpringDamper1D(driveR, dt, {
      stiffness: cfg.stiffness * 0.95,
      damping: cfg.damping * 0.95,
      substeps: 4,
      loop,
    }).map((v) => clampAngle(v, cfg.maxAngleRad));

    results.push({ pitch: simPitch, yaw: simYaw, roll: simRoll });

    prevPitch = simPitch;
    prevYaw = simYaw;
    prevRoll = simRoll;
  }

  return results;
}
