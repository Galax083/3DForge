export {
  GODOT_HUMANOID_BONES,
  GODOT_QUADRUPED_BONES,
  GODOT_SECONDARY_CHAINS,
  resolveBoneName,
  validateGodotSkeletonHierarchy,
  type SkeletonHierarchyAudit,
} from './skeletonProfile';

export {
  applyEasing,
  easeInBack,
  easeInCubic,
  easeInExpo,
  easeInOutBack,
  easeInOutCubic,
  easeInOutQuad,
  easeInOutSine,
  easeInQuad,
  easeLinear,
  easeOutBack,
  easeOutCubic,
  easeOutElastic,
  easeOutExpo,
  easeOutQuad,
  easeOutQuint,
  evaluateActionCurve,
  type ActionKeyframe,
  type EasingName,
} from './easing';

export {
  computeWorldAlignedLocalQuat,
  evaluateFootGaitTarget,
  solveAnalyticalTwoBoneIK3D,
  solveTwoBoneIK,
  type AnalyticalTwoBoneIK3DInput,
  type AnalyticalTwoBoneIK3DOutput,
  type FootGaitParams,
  type FootGaitTarget,
  type TwoBoneIKResult,
} from './ikSolver';

export {
  simulateSpringChain,
  simulateSpringDamper1D,
  type SpringChainSegmentConfig,
  type SpringDamperOptions,
} from './springDamper';

export { synthesizeAnimationClip } from './synthesizer';
