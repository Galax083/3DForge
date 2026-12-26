/**
 * Procedural Animation Easing Curves & Keyframed Action Envelopes
 * Supports ease-in-out, anticipation (back-pull), explosive strike/launch,
 * follow-through overshoot, and damped settle for attack_melee, jump, and hit_react.
 */

export type EasingName =
  | 'linear'
  | 'easeInQuad'
  | 'easeOutQuad'
  | 'easeInOutQuad'
  | 'easeInCubic'
  | 'easeOutCubic'
  | 'easeInOutCubic'
  | 'easeInOutSine'
  | 'easeInExpo'
  | 'easeOutExpo'
  | 'easeOutQuint'
  | 'easeInBack'
  | 'easeOutBack'
  | 'easeInOutBack'
  | 'easeOutElastic';

function clamp01(t: number): number {
  return t <= 0 ? 0 : t >= 1 ? 1 : t;
}

export function easeLinear(t: number): number {
  return clamp01(t);
}

export function easeInQuad(t: number): number {
  const x = clamp01(t);
  return x * x;
}

export function easeOutQuad(t: number): number {
  const x = clamp01(t);
  return 1 - (1 - x) * (1 - x);
}

export function easeInOutQuad(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
}

export function easeInCubic(t: number): number {
  const x = clamp01(t);
  return x * x * x;
}

export function easeOutCubic(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 3);
}

export function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function easeInOutSine(t: number): number {
  const x = clamp01(t);
  return -(Math.cos(Math.PI * x) - 1) / 2;
}

export function easeInExpo(t: number): number {
  const x = clamp01(t);
  return x === 0 ? 0 : Math.pow(2, 10 * x - 10);
}

export function easeOutExpo(t: number): number {
  const x = clamp01(t);
  return x === 1 ? 1 : 1 - Math.pow(2, -10 * x);
}

export function easeOutQuint(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 5);
}

/** Pulls slightly backward before accelerating forward (classic animation anticipation). */
export function easeInBack(t: number, overshoot = 1.70158): number {
  const x = clamp01(t);
  const c3 = overshoot + 1;
  return c3 * x * x * x - overshoot * x * x;
}

/** Overshoots target then settles smoothly (classic animation follow-through). */
export function easeOutBack(t: number, overshoot = 1.70158): number {
  const x = clamp01(t);
  const c3 = overshoot + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + overshoot * Math.pow(x - 1, 2);
}

/** Combined anticipation pull-back and follow-through overshoot. */
export function easeInOutBack(t: number, overshoot = 1.70158): number {
  const x = clamp01(t);
  const c2 = overshoot * 1.525;
  return x < 0.5
    ? (Math.pow(2 * x, 2) * ((c2 + 1) * 2 * x - c2)) / 2
    : (Math.pow(2 * x - 2, 2) * ((c2 + 1) * (x * 2 - 2) + c2) + 2) / 2;
}

/** Damped elastic settle for impact recoil and springy follow-through. */
export function easeOutElastic(t: number): number {
  const x = clamp01(t);
  if (x === 0 || x === 1) return x;
  const c4 = (2 * Math.PI) / 3;
  return Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * c4) + 1;
}

export function applyEasing(name: EasingName, t: number): number {
  switch (name) {
    case 'easeInQuad':
      return easeInQuad(t);
    case 'easeOutQuad':
      return easeOutQuad(t);
    case 'easeInOutQuad':
      return easeInOutQuad(t);
    case 'easeInCubic':
      return easeInCubic(t);
    case 'easeOutCubic':
      return easeOutCubic(t);
    case 'easeInOutCubic':
      return easeInOutCubic(t);
    case 'easeInOutSine':
      return easeInOutSine(t);
    case 'easeInExpo':
      return easeInExpo(t);
    case 'easeOutExpo':
      return easeOutExpo(t);
    case 'easeOutQuint':
      return easeOutQuint(t);
    case 'easeInBack':
      return easeInBack(t);
    case 'easeOutBack':
      return easeOutBack(t);
    case 'easeInOutBack':
      return easeInOutBack(t);
    case 'easeOutElastic':
      return easeOutElastic(t);
    case 'linear':
    default:
      return easeLinear(t);
  }
}

export interface ActionKeyframe {
  /** Normalized clip time in [0, 1]. */
  t: number;
  /** Target scalar value at time t. */
  value: number;
  /** Easing curve applied to the segment arriving AT this keyframe from the previous keyframe. */
  easing?: EasingName;
}

/**
 * Evaluates a multi-phase piecewise-eased action curve at normalized time u in [0, 1].
 * Enables expressive anticipation -> explosive action -> follow-through overshoot -> smooth recovery.
 */
export function evaluateActionCurve(u: number, keyframes: readonly ActionKeyframe[]): number {
  if (keyframes.length === 0) return 0;
  if (keyframes.length === 1) return keyframes[0].value;
  if (u <= keyframes[0].t) return keyframes[0].value;
  const last = keyframes[keyframes.length - 1];
  if (u >= last.t) return last.value;

  for (let i = 1; i < keyframes.length; i++) {
    const prev = keyframes[i - 1];
    const next = keyframes[i];
    if (u <= next.t) {
      const span = Math.max(1e-6, next.t - prev.t);
      const localT = (u - prev.t) / span;
      const eased = applyEasing(next.easing ?? 'easeInOutCubic', localT);
      return prev.value + (next.value - prev.value) * eased;
    }
  }
  return last.value;
}
