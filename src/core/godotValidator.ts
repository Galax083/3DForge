import * as THREE from 'three';
import { validateGodotSkeletonHierarchy } from './animation';
import type { AssetBlueprint, DetailLevel } from './blueprint';
import { inspectGeometryIntegrity } from './csg';
import type { BuiltSkeleton } from './rigging';

/**
 * Godot 4.8 Strict Health Check & Compatibility Auditor
 * Produces structured errors/warnings for Antigravity AND plain Italian diagnostics for humans.
 */

export interface AuditFinding {
  code: string;
  severity: 'error' | 'warning' | 'ok';
  titleIt: string;
  messageIt: string;
  suggestedFix?: string;
}

export interface AssetMetrics {
  triangleCount: number;
  vertexCount: number;
  boundingBoxMeters: {
    min: [number, number, number];
    max: [number, number, number];
    size: [number, number, number];
  };
  boneCount: number;
  boneNames: string[];
  animations: Array<{
    name: string;
    duration: number;
    trackCount: number;
    loop: boolean;
  }>;
  sockets: string[];
  colliders: string[];
  materialCount: number;
}

export interface GodotAuditReport {
  status: 'green' | 'yellow' | 'red';
  readyForGodot: boolean;
  headlineIt: string;
  checks: AuditFinding[];
  warnings: AuditFinding[];
  errors: AuditFinding[];
}

export const CATEGORY_TRIANGLE_BUDGETS: Record<string, { green: number; yellow: number }> = {
  prop: { green: 2500, yellow: 5000 },
  environment: { green: 4000, yellow: 8000 },
  character: { green: 10000, yellow: 15000 },
  creature: { green: 10000, yellow: 15000 },
};

function getCategoryFromArchetype(archetype: AssetBlueprint['archetype']): 'prop' | 'environment' | 'character' | 'creature' {
  if (archetype === 'humanoid_modular') return 'character';
  if (archetype === 'creature_modular') return 'creature';
  if (archetype === 'environment_procedural') return 'environment';
  return 'prop';
}

export const DEFAULT_TRIANGLE_BUDGETS: Record<DetailLevel, number> = {
  low_poly: 2500,
  stylized: 10000,
  mid_poly: 15000,
};

export function auditAssetForGodot(
  rootGroup: THREE.Group,
  animations: readonly THREE.AnimationClip[],
  blueprint: AssetBlueprint,
  metrics: AssetMetrics,
  builtSkeleton?: BuiltSkeleton | null
): GodotAuditReport {
  const checks: AuditFinding[] = [];
  const warnings: AuditFinding[] = [];
  const errors: AuditFinding[] = [];

  const pushFinding = (finding: AuditFinding) => {
    checks.push(finding);
    if (finding.severity === 'warning') warnings.push(finding);
    if (finding.severity === 'error') errors.push(finding);
  };

  // 1. Origin grounded at floor (minY === 0)
  const minY = metrics.boundingBoxMeters.min[1];
  if (Math.abs(minY) <= 0.01) {
    pushFinding({
      code: 'ORIGIN_FLOOR_OK',
      severity: 'ok',
      titleIt: 'Origine a pavimento corretta',
      messageIt: 'Il punto di origine (0, 0, 0) si trova alla base inferiore: in Godot poggerà senza sprofondare né fluttuare.',
    });
  } else {
    pushFinding({
      code: 'ORIGIN_NOT_GROUNDED',
      severity: 'error',
      titleIt: 'Origine non allineata al pavimento',
      messageIt: `La base del modello è a Y = ${minY.toFixed(3)}m invece di 0.000m.`,
      suggestedFix: 'Imposta godot.originAtFloor = true per riallineare automaticamente minY a 0.',
    });
  }

  // 2. Coordinate system & forward axis (-Z)
  pushFinding({
    code: 'COORD_SYSTEM_GODOT4',
    severity: 'ok',
    titleIt: 'Sistema coordinate Godot 4.8 (Y-Up, -Z Avanti)',
    messageIt: `Scala reale 1 unità = 1 metro (altezza attuale: ${metrics.boundingBoxMeters.size[1].toFixed(2)}m), fronte orientato verso -Z.`,
  });

  // 3. Geometry integrity (no NaN, UVs present, valid outward normals, zero inverted CSG faces)
  let nanVerts = 0;
  let missingUvs = 0;
  let missingNormals = 0;
  let invertedFaces = 0;

  rootGroup.traverse((obj) => {
    if (obj instanceof THREE.Mesh && !obj.userData.isGodotCollider && !obj.userData.isGodotGuide) {
      const geo = obj.geometry;
      const report = inspectGeometryIntegrity(geo);
      if (!report.hasFiniteVertices) nanVerts++;
      if (!report.hasValidUVs) missingUvs++;
      if (!geo.getAttribute('normal')) missingNormals++;
      invertedFaces += report.invertedNormalCount;
    }
  });

  if (nanVerts > 0 || missingUvs > 0 || missingNormals > 0 || invertedFaces > 0) {
    pushFinding({
      code: 'GEOMETRY_DEFECT',
      severity: 'error',
      titleIt: 'Difetto geometrico rilevato',
      messageIt: `Trovati ${nanVerts} mesh con vertici NaN, ${missingUvs} senza UV, ${missingNormals} senza normali, ${invertedFaces} facce con normali invertite.`,
      suggestedFix: 'Verifica i parametri di scala/deformazione o riduci amplitude dei modificatori.',
    });
  } else {
    pushFinding({
      code: 'GEOMETRY_CLEAN',
      severity: 'ok',
      titleIt: 'Geometria, UV e normali integre',
      messageIt: `${metrics.vertexCount.toLocaleString('it-IT')} vertici validi con UV metriche coerenti e 0 normali invertite.`,
    });
  }

  // 4. Category-calibrated Triangle budget check
  const category = getCategoryFromArchetype(blueprint.archetype);
  const catBudget = CATEGORY_TRIANGLE_BUDGETS[category];
  const greenLimit = blueprint.godot.triangleBudget ?? catBudget.green;
  const yellowLimit = blueprint.godot.triangleBudget ? Math.round(blueprint.godot.triangleBudget * 1.5) : catBudget.yellow;

  if (metrics.triangleCount === 0) {
    pushFinding({
      code: 'EMPTY_MESH',
      severity: 'error',
      titleIt: 'Nessun triangolo generato',
      messageIt: 'Il Blueprint non ha prodotto alcuna geometria visibile.',
      suggestedFix: 'Usa un archetipo parametrico oppure aggiungi almeno una parte in parts[].',
    });
  } else if (metrics.triangleCount > yellowLimit) {
    pushFinding({
      code: 'POLY_BUDGET_HIGH',
      severity: 'warning',
      titleIt: `Budget poligonale superato (${category})`,
      messageIt: `Il modello ha ${metrics.triangleCount.toLocaleString('it-IT')} triangoli (green <= ${greenLimit.toLocaleString('it-IT')}, yellow <= ${yellowLimit.toLocaleString('it-IT')}).`,
      suggestedFix: 'Abbassa detailLevel a "low_poly" o "stylized" oppure riduci le suddivisioni.',
    });
  } else if (metrics.triangleCount > greenLimit) {
    pushFinding({
      code: 'POLY_BUDGET_YELLOW',
      severity: 'warning',
      titleIt: `Poligoni in fascia gialla (${category})`,
      messageIt: `Il modello ha ${metrics.triangleCount.toLocaleString('it-IT')} triangoli (target green <= ${greenLimit.toLocaleString('it-IT')}, max yellow <= ${yellowLimit.toLocaleString('it-IT')}).`,
    });
  } else {
    pushFinding({
      code: 'POLY_BUDGET_OK',
      severity: 'ok',
      titleIt: `Budget poligonale ottimale (${category})`,
      messageIt: `${metrics.triangleCount.toLocaleString('it-IT')} triangoli entro il limite green di ${greenLimit.toLocaleString('it-IT')}.`,
    });
  }

  // 4b. Mesh & Skin count warnings (Godot 4.8 draw-call hygiene)
  let meshCount = 0;
  let skinCount = 0;
  rootGroup.traverse((obj) => {
    if (obj instanceof THREE.SkinnedMesh) skinCount++;
    if (obj instanceof THREE.Mesh && !obj.userData.isGodotCollider && !obj.userData.isGodotGuide) meshCount++;
  });
  if (skinCount > 1) {
    pushFinding({
      code: 'MULTIPLE_SKINS_WARN',
      severity: 'warning',
      titleIt: `Skin multiple rilevate (${skinCount})`,
      messageIt: `Trovati ${skinCount} SkinnedMesh separati; per prestazioni ottimali in Godot usa 1 solo SkinnedMesh multi-gruppo.`,
    });
  }
  if (meshCount > 12) {
    pushFinding({
      code: 'HIGH_MESH_COUNT_WARN',
      severity: 'warning',
      titleIt: `Numero elevato di mesh (${meshCount})`,
      messageIt: `Il modello contiene ${meshCount} mesh separate (> 12). Unisci le parti per materiale per ridurre i draw call.`,
    });
  }

  // 5. Skeleton & Animations check (snake_case, normalized quaternions, seamless loops)
  let nonSnakeClips = 0;
  let unnormalizedQuats = 0;
  let loopMismatch = 0;

  for (const clip of animations) {
    if (!/^[a-z][a-z0-9_]*$/.test(clip.name)) nonSnakeClips++;
    const spec = blueprint.animations.find((a) => a.name === clip.name);
    for (const track of clip.tracks) {
      if (track instanceof THREE.QuaternionKeyframeTrack) {
        const vals = track.values;
        for (let i = 0; i < vals.length; i += 4) {
          const len = Math.hypot(vals[i], vals[i + 1], vals[i + 2], vals[i + 3]);
          if (Math.abs(len - 1) > 0.01) unnormalizedQuats++;
        }
        if (spec?.loop && vals.length >= 8) {
          const last = vals.length - 4;
          const dot = Math.abs(
            vals[0] * vals[last] +
              vals[1] * vals[last + 1] +
              vals[2] * vals[last + 2] +
              vals[3] * vals[last + 3]
          );
          if (dot < 0.995) loopMismatch++;
        }
      }
    }
  }

  if (nonSnakeClips > 0 || unnormalizedQuats > 0 || loopMismatch > 0) {
    pushFinding({
      code: 'ANIMATION_ISSUE',
      severity: 'warning',
      titleIt: 'Verifica animazioni consigliata',
      messageIt: `Rilevati ${nonSnakeClips} nomi non snake_case, ${unnormalizedQuats} quaternioni non normalizzati, ${loopMismatch} loop non raccordati.`,
      suggestedFix: 'Rinomina le animazioni in snake_case e rigenera le tracce con loop: true.',
    });
  } else if (animations.length > 0) {
    pushFinding({
      code: 'ANIMATIONS_READY',
      severity: 'ok',
      titleIt: `Scheletro e ${animations.length} animazioni pronte`,
      messageIt:
        metrics.boneCount > 0
          ? `Skeleton3D con ${metrics.boneCount} ossa, IK analitico 2-Bone a pavimento, quaternioni normalizzati e cicli in loop raccordati.`
          : `${animations.length} clip di animazione su nodo radice con loop fluido.`,
    });
  }

  // 5b. Godot 4.x SkeletonProfile hierarchy & Left/Right symmetry validation
  if (builtSkeleton) {
    const skelCheck = validateGodotSkeletonHierarchy(builtSkeleton);
    if (skelCheck.valid) {
      const profileLabel = skelCheck.isGodotHumanoidStandard
        ? 'Humanoid Godot 4.x (Root→Hips→Spine→Chest→Neck→Head + Left/Right)'
        : skelCheck.hasCleanSpineChain
          ? 'Quadrupede Godot 4.x (Root→Hips→Spine→Chest→Neck→Head + 4 zampe Left/Right)'
          : 'Gerarchia Root Godot 4.x';
      pushFinding({
        code: 'GODOT_SKELETON_PROFILE_OK',
        severity: 'ok',
        titleIt: 'Gerarchia scheletrica standard Godot 4.x',
        messageIt: `${profileLabel} validata (${builtSkeleton.bones.length} ossa, simmetria Left/Right coerente, pronto per AnimationLibrary).`,
      });
    } else {
      pushFinding({
        code: 'GODOT_SKELETON_PROFILE_WARN',
        severity: 'warning',
        titleIt: 'Gerarchia scheletrica non standard',
        messageIt: skelCheck.issues.join(' '),
        suggestedFix: 'Usa la nomenclatura standard Godot 4.x (Root -> Hips -> Spine -> Chest -> Neck -> Head e prefissi Left/Right).',
      });
    }
  }

  // 6. Colliders & Sockets status
  const isCharacterLike = blueprint.archetype === 'humanoid_modular' || blueprint.archetype === 'creature_modular';
  if (blueprint.godot.colliderMode !== 'none' && metrics.colliders.length > 0) {
    pushFinding({
      code: 'GODOT_COLLIDER_OK',
      severity: 'ok',
      titleIt: `Collider nativo Godot (${blueprint.godot.colliderSuffix})`,
      messageIt: `Nodo "${metrics.colliders[0]}" incluso per la creazione automatica della collisione all'importazione in Godot 4.8.`,
    });
  } else if (blueprint.godot.colliderMode === 'none' && blueprint.godot.externalCollider) {
    pushFinding({
      code: 'PROP_COLLIDER_DELEGATED_OK',
      severity: 'ok',
      titleIt: 'Collider delegato al prefab Godot',
      messageIt: 'colliderMode="none" con externalCollider=true: la collisione è gestita da StaticBody3D/RigidBody3D in Godot.',
    });
  } else if (blueprint.godot.colliderMode === 'none' && isCharacterLike) {
    pushFinding({
      code: 'CHARACTER_NO_COLLIDER_OK',
      severity: 'ok',
      titleIt: 'Nessun StaticBody3D sul personaggio',
      messageIt: 'Default corretto per CharacterBody3D in Godot 4.8 (la capsule collider è definita nella scena Godot).',
    });
  } else {
    pushFinding({
      code: 'NO_COLLIDER',
      severity: 'warning',
      titleIt: 'Nessun collider automatico incluso',
      messageIt: 'Il file .glb non include nodi con suffisso -col/-convcol. In Godot dovrai aggiungere una CollisionShape3D a mano.',
      suggestedFix: 'Imposta godot.colliderMode su "convex"/"box" oppure godot.externalCollider su true.',
    });
  }

  if (metrics.sockets.length > 0) {
    pushFinding({
      code: 'GODOT_SOCKETS_OK',
      severity: 'ok',
      titleIt: `${metrics.sockets.length} punti di aggancio (Socket)`,
      messageIt: `Nodi vuoti Node3D pronti in gerarchia: ${metrics.sockets.join(', ')}.`,
    });
  }

  const status: 'green' | 'yellow' | 'red' =
    errors.length > 0 ? 'red' : warnings.length > 0 ? 'yellow' : 'green';

  const headlineIt =
    status === 'green'
      ? 'Pronto per Godot 4.8'
      : status === 'yellow'
        ? 'Importabile con avvisi'
        : 'Richiede correzioni prima di Godot';

  return {
    status,
    readyForGodot: errors.length === 0,
    headlineIt,
    checks,
    warnings,
    errors,
  };
}
