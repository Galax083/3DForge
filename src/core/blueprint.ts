import { z } from 'zod';

/**
 * SlagForge3D Asset Blueprint DSL
 * Declarative, strictly validated JSON specification for Godot 4.8 procedural assets.
 */

const HexColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Deve essere un colore esadecimale valido (#RRGGBB)');

const Vec3Schema = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);
const Vec2Schema = z.tuple([z.number().finite(), z.number().finite()]);

export const DetailLevelSchema = z.enum(['low_poly', 'stylized', 'mid_poly']);
export type DetailLevel = z.infer<typeof DetailLevelSchema>;

export const VisualStyleSchema = z.enum(['hard_surface', 'stylized', 'organic', 'low_poly']);
export type VisualStyle = z.infer<typeof VisualStyleSchema>;

export const ArchetypeSchema = z.enum([
  'humanoid_modular',
  'creature_modular',
  'prop_procedural',
  'environment_procedural',
  'custom_parts',
]);
export type Archetype = z.infer<typeof ArchetypeSchema>;

export const MaterialPatternSchema = z.enum([
  'brushed_metal',
  'stone',
  'wood',
  'matte_plastic',
  'fabric',
  'scifi_panels',
  'bark',
  'foliage',
]);
export type MaterialPattern = z.infer<typeof MaterialPatternSchema>;

export const TextureResolutionSchema = z.union([z.literal(256), z.literal(512), z.literal(1024)]);
export type TextureResolution = z.infer<typeof TextureResolutionSchema>;

export const MaterialSpecSchema = z.object({
  pattern: MaterialPatternSchema.default('matte_plastic'),
  baseColor: HexColorSchema.default('#8c96a6'),
  secondaryColor: HexColorSchema.optional(),
  roughness: z.number().min(0.04).max(1).default(0.55),
  metalness: z.number().min(0).max(1).default(0.1),
  emissiveColor: HexColorSchema.optional(),
  emissiveIntensity: z.number().min(0).max(5).default(0),
  edgeWear: z.number().min(0).max(1).default(0.15),
  dirt: z.number().min(0).max(1).default(0.1),
  normalStrength: z.number().min(0).max(2).default(0.6),
  textureResolution: TextureResolutionSchema.default(256),
  tiling: Vec2Schema.default([1, 1]),
});
export type MaterialSpec = z.infer<typeof MaterialSpecSchema>;

export const ModifierSpecSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('taper'),
    axis: z.enum(['x', 'y', 'z']).default('y'),
    amount: z.number().min(-0.85).max(1.5),
  }),
  z.object({
    type: z.literal('bend'),
    axis: z.enum(['x', 'y', 'z']).default('y'),
    angleDeg: z.number().min(-180).max(180),
  }),
  z.object({
    type: z.literal('twist'),
    axis: z.enum(['x', 'y', 'z']).default('y'),
    angleDeg: z.number().min(-360).max(360),
  }),
  z.object({
    type: z.literal('noiseDisplace'),
    noiseType: z.enum(['simplex', 'ridged_simplex', 'perlin', 'voronoi']).default('simplex'),
    frequency: z.number().min(0.1).max(20).default(2.5),
    amplitude: z.number().min(0).max(1.5).default(0.12),
    octaves: z.number().int().min(1).max(6).default(3),
    axisMask: Vec3Schema.optional(),
    groundPreserve: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('flatShade'),
  }),
  z.object({
    type: z.literal('smoothShade'),
  }),
]);
export type ModifierSpec = z.infer<typeof ModifierSpecSchema>;

export const PrimitiveKindSchema = z.enum([
  'beveled_box',
  'cylinder',
  'cone',
  'capsule',
  'sphere',
  'geodesic_sphere',
  'lathe',
  'extrude',
  'spline_tube',
]);
export type PrimitiveKind = z.infer<typeof PrimitiveKindSchema>;

export const PrimitiveParamsSchema = z.object({
  width: z.number().positive().max(30).optional(),
  height: z.number().positive().max(30).optional(),
  depth: z.number().positive().max(30).optional(),
  bevel: z.number().min(0).max(2).optional(),
  radius: z.number().positive().max(15).optional(),
  radiusTop: z.number().min(0).max(15).optional(),
  radiusBottom: z.number().min(0).max(15).optional(),
  length: z.number().positive().max(30).optional(),
  radialSegments: z.number().int().min(3).max(48).optional(),
  heightSegments: z.number().int().min(1).max(32).optional(),
  detail: z.number().int().min(0).max(4).optional(),
  profile: z.array(Vec2Schema).min(2).max(64).optional(),
  polygon: z.array(Vec2Schema).min(3).max(64).optional(),
  extrudeDepth: z.number().positive().max(10).optional(),
  splinePoints: z.array(Vec3Schema).min(2).max(32).optional(),
  splineRadii: z.array(z.number().positive().max(5)).optional(),
  splineType: z.enum(['catmull_rom', 'cubic_bezier']).optional(),
  tubularSegments: z.number().int().min(4).max(64).optional(),
});
export type PrimitiveParams = z.infer<typeof PrimitiveParamsSchema>;

export const CsgOperandSchema = z.object({
  operation: z.enum(['union', 'subtract', 'intersect']),
  primitive: PrimitiveKindSchema,
  params: PrimitiveParamsSchema.default({}),
  position: Vec3Schema.default([0, 0, 0]),
  rotationDeg: Vec3Schema.default([0, 0, 0]),
  scale: Vec3Schema.default([1, 1, 1]),
});
export type CsgOperand = z.infer<typeof CsgOperandSchema>;

export const AttachAnchorSchema = z.object({
  parentId: z.string().min(1),
  anchor: z.enum(['top', 'bottom', 'left', 'right', 'front', 'back', 'center']).default('top'),
  offsetPercent: Vec3Schema.default([0, 0, 0]),
});

export const PartSpecSchema = z.object({
  id: z.string().min(1).regex(/^[a-z0-9_]+$/i, 'ID parte deve essere alfanumerico/underscore'),
  name: z.string().min(1).optional(),
  primitive: PrimitiveKindSchema,
  params: PrimitiveParamsSchema.default({}),
  material: z.string().default('primary'),
  position: Vec3Schema.default([0, 0, 0]),
  rotationDeg: Vec3Schema.default([0, 0, 0]),
  scale: Vec3Schema.default([1, 1, 1]),
  attachTo: AttachAnchorSchema.optional(),
  mirrorX: z.boolean().default(false),
  linearArray: z
    .object({
      count: z.number().int().min(2).max(16),
      offset: Vec3Schema,
    })
    .optional(),
  radialArray: z
    .object({
      count: z.number().int().min(2).max(24),
      axis: z.enum(['x', 'y', 'z']).default('y'),
      radiusOffset: z.number().min(0).max(10).default(0),
    })
    .optional(),
  modifiers: z.array(ModifierSpecSchema).default([]),
  csg: z.array(CsgOperandSchema).default([]),
  boneName: z.string().optional(),
  godotSuffix: z.enum(['', '-col', '-convcol', '-colonly', '-noimp']).default(''),
});
export type PartSpec = z.infer<typeof PartSpecSchema>;

export const SocketSpecSchema = z.object({
  name: z
    .string()
    .min(1)
    .regex(/^socket_[a-z0-9_]+$/, 'I socket Godot devono iniziare con socket_ in snake_case'),
  boneName: z.string().optional(),
  position: Vec3Schema,
  rotationDeg: Vec3Schema.default([0, 0, 0]),
});
export type SocketSpec = z.infer<typeof SocketSpecSchema>;

export const AnimationPresetSchema = z.enum([
  'idle',
  'walk',
  'run',
  'jump',
  'attack_melee',
  'attack_ranged',
  'hit_react',
  'death',
  'hover',
  'rotate_loop',
]);
export type AnimationPreset = z.infer<typeof AnimationPresetSchema>;

export const AnimationSpecSchema = z.object({
  name: z
    .string()
    .min(1)
    .regex(/^[a-z][a-z0-9_]*$/, 'Il nome clip animazione deve essere in snake_case (es. walk, attack_01)'),
  preset: AnimationPresetSchema,
  duration: z.number().min(0.2).max(10).default(1.2),
  frequency: z.number().min(0.2).max(6).default(1.0),
  amplitude: z.number().min(0.05).max(2.5).default(1.0),
  weight: z.number().min(0.2).max(2.5).default(1.0),
  secondaryIntensity: z.number().min(0).max(2).default(0.6),
  loop: z.boolean().default(true),
});
export type AnimationSpec = z.infer<typeof AnimationSpecSchema>;

export const GodotOptionsSchema = z.object({
  colliderMode: z.enum(['none', 'box', 'convex', 'trimesh']).default('convex'),
  colliderSuffix: z.enum(['-col', '-convcol', '-colonly']).default('-convcol'),
  externalCollider: z.boolean().default(false),
  generateGuidesNoimp: z.boolean().default(false),
  forwardAxis: z.literal('-Z').default('-Z'),
  originAtFloor: z.literal(true).default(true),
  triangleBudget: z.number().int().min(100).max(100000).optional(),
});
export type GodotOptions = z.infer<typeof GodotOptionsSchema>;

export const PaletteSchema = z.object({
  primary: HexColorSchema.default('#4f6478'),
  secondary: HexColorSchema.default('#2a323e'),
  accent: HexColorSchema.default('#e58e26'),
  emissive: HexColorSchema.default('#38bdf8'),
  metal: HexColorSchema.default('#9aa5b4'),
});
export type PaletteSpec = z.infer<typeof PaletteSchema>;

export const ArchetypeParamsSchema = z.object({
  // Humanoid & Creature params
  variant: z
    .enum([
      'robot',
      'knight',
      'drone',
      'quadruped',
      'biped_beast',
      'sword',
      'rifle',
      'crate',
      'barrel',
      'hover_vehicle',
      'tree',
      'rock',
      'pillar',
      'arch',
      'stairs',
    ])
    .optional(),
  bulk: z.number().min(0.5).max(1.8).default(1.0),
  limbLength: z.number().min(0.6).max(1.5).default(1.0),
  headScale: z.number().min(0.5).max(1.8).default(1.0),
  hasPauldrons: z.boolean().default(true),
  hasTailOrAntenna: z.boolean().default(true),
  hasBackpackOrWings: z.boolean().default(true),
  // Environment params
  gridSizeMeters: z.number().min(0.5).max(8).default(2.0),
  branchDepth: z.number().int().min(1).max(4).default(3),
  foliageDensity: z.number().min(0.3).max(2.0).default(1.0),
  rockRoughness: z.number().min(0.05).max(0.8).default(0.32),
  // Prop params
  bladeLengthRatio: z.number().min(0.4).max(1.4).default(1.0),
  csgCutouts: z.boolean().default(true),
});
export type ArchetypeParams = z.infer<typeof ArchetypeParamsSchema>;

export const RigOptionsSchema = z.object({
  enabled: z.boolean().default(true),
  skinningMode: z.enum(['rigid', 'smooth']).default('rigid'),
  customBones: z
    .array(
      z.object({
        name: z.string().min(1),
        parent: z.string().optional(),
        position: Vec3Schema,
      })
    )
    .optional(),
});
export type RigOptions = z.infer<typeof RigOptionsSchema>;

export const BlueprintSchema = z.object({
  version: z.literal('1.0').default('1.0'),
  name: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z0-9_\-\s]+$/, 'Nome asset deve contenere solo lettere, numeri, spazi, _ o -'),
  seed: z.number().int().min(0).max(2147483647).default(4201),
  archetype: ArchetypeSchema,
  detailLevel: DetailLevelSchema.default('stylized'),
  style: VisualStyleSchema.default('hard_surface'),
  targetHeightMeters: z.number().min(0.1).max(20).default(1.85),
  palette: PaletteSchema.default({
    primary: '#4f6478',
    secondary: '#2a323e',
    accent: '#e58e26',
    emissive: '#38bdf8',
    metal: '#9aa5b4',
  }),
  primaryMaterialPattern: MaterialPatternSchema.default('scifi_panels'),
  textureResolution: TextureResolutionSchema.default(512),
  textureSize: TextureResolutionSchema.optional(),
  materials: z.record(z.string(), MaterialSpecSchema).optional(),
  archetypeParams: ArchetypeParamsSchema.default({
    bulk: 1.0,
    limbLength: 1.0,
    headScale: 1.0,
    hasPauldrons: true,
    hasTailOrAntenna: true,
    hasBackpackOrWings: true,
    gridSizeMeters: 2.0,
    branchDepth: 3,
    foliageDensity: 1.0,
    rockRoughness: 0.32,
    bladeLengthRatio: 1.0,
    csgCutouts: true,
  }),
  parts: z.array(PartSpecSchema).default([]),
  sockets: z.array(SocketSpecSchema).default([]),
  rig: RigOptionsSchema.default({ enabled: true, skinningMode: 'rigid' }),
  animations: z.array(AnimationSpecSchema).default([]),
  godot: GodotOptionsSchema.default({
    colliderMode: 'convex',
    colliderSuffix: '-convcol',
    externalCollider: false,
    generateGuidesNoimp: false,
    forwardAxis: '-Z',
    originAtFloor: true,
  }),
});

export type AssetBlueprint = z.infer<typeof BlueprintSchema>;

export interface StructuredValidationError {
  path: string;
  code: string;
  message: string;
  suggestedFix: string;
}

export interface BlueprintValidationResult {
  valid: boolean;
  data?: AssetBlueprint;
  errors: StructuredValidationError[];
}

function suggestFixForIssue(issue: z.ZodIssue): string {
  const pathStr = issue.path.join('.');
  if (pathStr.includes('color') || pathStr.includes('palette')) {
    return 'Usa un codice colore esadecimale a 6 cifre, ad esempio "#4f6478".';
  }
  if (pathStr.includes('sockets')) {
    return 'Nomina i socket in snake_case iniziando con "socket_", es. "socket_hand_r" o "socket_muzzle".';
  }
  if (pathStr.includes('animations') && pathStr.endsWith('name')) {
    return 'Usa un nome animazione in snake_case minuscolo, es. "idle", "walk", "attack_01".';
  }
  if (pathStr === 'archetype') {
    return 'Scegli uno degli archetipi supportati: humanoid_modular, creature_modular, prop_procedural, environment_procedural, custom_parts.';
  }
  if (pathStr === 'detailLevel') {
    return 'Imposta detailLevel su "low_poly", "stylized" oppure "mid_poly".';
  }
  if (pathStr === 'textureResolution') {
    return 'Imposta textureResolution su 256, 512 oppure 1024.';
  }
  if (pathStr === 'targetHeightMeters') {
    return 'Imposta targetHeightMeters tra 0.1 e 20 metri (es. 1.85 per un umanoide).';
  }
  if (issue.code === 'invalid_type') {
    return `Correggi il tipo del campo "${pathStr || 'root'}" secondo lo schema restituito da GET /api/v1/schema.`;
  }
  return `Verifica il valore del campo "${pathStr || 'root'}" e consulta GET /api/v1/schema per i valori ammessi.`;
}

export function validateBlueprint(input: unknown): BlueprintValidationResult {
  const normalized =
    input && typeof input === 'object' && !Array.isArray(input)
      ? { ...(input as Record<string, unknown>) }
      : input;
  if (normalized && typeof normalized === 'object') {
    const rec = normalized as Record<string, unknown>;
    const isChar = rec.archetype === 'humanoid_modular' || rec.archetype === 'creature_modular';
    if (isChar) {
      const g = (rec.godot && typeof rec.godot === 'object' ? { ...(rec.godot as Record<string, unknown>) } : {}) as Record<string, unknown>;
      if (g.colliderMode === undefined) g.colliderMode = 'none';
      if (g.generateGuidesNoimp === undefined) g.generateGuidesNoimp = false;
      rec.godot = g;
    }
  }
  const parsed = BlueprintSchema.safeParse(normalized);
  if (parsed.success) {
    // Extra semantic validation: attachTo parentId must exist in parts
    const errors: StructuredValidationError[] = [];
    const partIds = new Set(parsed.data.parts.map((p) => p.id));
    parsed.data.parts.forEach((part, idx) => {
      if (part.attachTo && !partIds.has(part.attachTo.parentId)) {
        errors.push({
          path: `parts.${idx}.attachTo.parentId`,
          code: 'unknown_parent_part',
          message: `La parte "${part.id}" fa riferimento al genitore inesistente "${part.attachTo.parentId}".`,
          suggestedFix: `Definisci prima la parte "${part.attachTo.parentId}" in parts[] oppure rimuovi attachTo.`,
        });
      }
    });
    if (errors.length > 0) {
      return { valid: false, errors };
    }
    return { valid: true, data: parsed.data, errors: [] };
  }

  const errors: StructuredValidationError[] = parsed.error.issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.join('.') : '$root',
    code: issue.code,
    message: issue.message,
    suggestedFix: suggestFixForIssue(issue),
  }));

  return { valid: false, errors };
}

/**
 * Exports a comprehensive JSON Schema + catalog metadata so Antigravity
 * can self-instruct via GET /api/v1/schema without external docs.
 */
export function getBlueprintSchemaDocument() {
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'SlagForge3D Asset Blueprint v1.0',
    description:
      'Dichiarazione procedurale deterministica per la generazione di modelli 3D glTF 2.0 (.glb), PBR, rig Skeleton3D e AnimationClip compatibili con Godot 4.8.',
    godotStandards: {
      exportFormat: 'glTF 2.0 Binary (.glb)',
      coordinateSystem: 'Right-handed, Y-Up, -Z Forward',
      unitScale: '1 unit = 1 meter',
      originConvention: 'Bottom-center of bounding box (minY = 0.0, centerX = 0, centerZ = 0)',
      supportedImportSuffixes: ['-col', '-convcol', '-colonly', '-noimp'],
      socketConvention: 'Empty Node3D named socket_<slot> (e.g. socket_hand_r, socket_muzzle, socket_head)',
      animationNaming: 'snake_case (e.g. idle, walk, run, jump, attack_01)',
      triangleBudgets: {
        low_poly: 2500,
        stylized: 8500,
        mid_poly: 24000,
      },
    },
    catalogs: {
      archetypes: [
        {
          id: 'humanoid_modular',
          variants: ['robot', 'knight', 'drone'],
          description: 'Personaggi umanoidi, mech o droni modulari con auto-rig Skeleton3D e socket mani/testa.',
        },
        {
          id: 'creature_modular',
          variants: ['quadruped', 'biped_beast'],
          description: 'Creature quadrupedi o bestie bipedi con spina dorsale, zampe IK e coda con fisica secondaria.',
        },
        {
          id: 'prop_procedural',
          variants: ['sword', 'rifle', 'crate', 'barrel', 'hover_vehicle'],
          description: 'Armi, casse, barili e veicoli modulari con intagli CSG booleani e socket di impugnatura/volata.',
        },
        {
          id: 'environment_procedural',
          variants: ['tree', 'rock', 'pillar', 'arch', 'stairs'],
          description: 'Rocce frattali Voronoi, alberi con branching ricorsivo e moduli architettonici su griglia metrica.',
        },
        {
          id: 'custom_parts',
          variants: [],
          description: 'Composizione completamente custom via parts[] (primitive, deformatori, CSG, simmetria, array).',
        },
      ],
      primitives: [
        'beveled_box',
        'cylinder',
        'cone',
        'capsule',
        'sphere',
        'geodesic_sphere',
        'lathe',
        'extrude',
        'spline_tube',
      ],
      modifiers: ['taper', 'bend', 'twist', 'noiseDisplace', 'flatShade', 'smoothShade'],
      csgOperations: ['union', 'subtract', 'intersect'],
      materialPatterns: [
        'brushed_metal',
        'stone',
        'wood',
        'matte_plastic',
        'fabric',
        'scifi_panels',
        'bark',
        'foliage',
      ],
      textureResolutions: [256, 512, 1024],
      animationPresets: [
        'idle',
        'walk',
        'run',
        'jump',
        'attack_melee',
        'attack_ranged',
        'hit_react',
        'death',
        'hover',
        'rotate_loop',
      ],
      detailLevels: ['low_poly', 'stylized', 'mid_poly'],
      styles: ['hard_surface', 'stylized', 'organic', 'low_poly'],
    },
    jsonSchema: {
      type: 'object',
      required: ['name', 'archetype'],
      properties: {
        version: { type: 'string', const: '1.0', default: '1.0' },
        name: { type: 'string', minLength: 1, maxLength: 64 },
        seed: { type: 'integer', minimum: 0, maximum: 2147483647, default: 4201 },
        archetype: {
          type: 'string',
          enum: ['humanoid_modular', 'creature_modular', 'prop_procedural', 'environment_procedural', 'custom_parts'],
        },
        detailLevel: { type: 'string', enum: ['low_poly', 'stylized', 'mid_poly'], default: 'stylized' },
        style: { type: 'string', enum: ['hard_surface', 'stylized', 'organic', 'low_poly'], default: 'hard_surface' },
        targetHeightMeters: { type: 'number', minimum: 0.1, maximum: 20, default: 1.85 },
        primaryMaterialPattern: {
          type: 'string',
          enum: ['brushed_metal', 'stone', 'wood', 'matte_plastic', 'fabric', 'scifi_panels', 'bark', 'foliage'],
        },
        textureResolution: { type: 'integer', enum: [256, 512, 1024], default: 256 },
        palette: {
          type: 'object',
          properties: {
            primary: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
            secondary: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
            accent: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
            emissive: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
            metal: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
          },
        },
        archetypeParams: { type: 'object' },
        parts: { type: 'array', items: { type: 'object' } },
        sockets: {
          type: 'array',
          items: {
            type: 'object',
            required: ['name', 'position'],
            properties: {
              name: { type: 'string', pattern: '^socket_[a-z0-9_]+$' },
              boneName: { type: 'string' },
              position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
              rotationDeg: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
            },
          },
        },
        rig: {
          type: 'object',
          properties: {
            enabled: { type: 'boolean', default: true },
            skinningMode: { type: 'string', enum: ['rigid', 'smooth'], default: 'rigid' },
          },
        },
        animations: {
          type: 'array',
          items: {
            type: 'object',
            required: ['name', 'preset'],
            properties: {
              name: { type: 'string', pattern: '^[a-z][a-z0-9_]*$' },
              preset: {
                type: 'string',
                enum: [
                  'idle',
                  'walk',
                  'run',
                  'jump',
                  'attack_melee',
                  'attack_ranged',
                  'hit_react',
                  'death',
                  'hover',
                  'rotate_loop',
                ],
              },
              duration: { type: 'number', minimum: 0.2, maximum: 10 },
              frequency: { type: 'number', minimum: 0.2, maximum: 6 },
              amplitude: { type: 'number', minimum: 0.05, maximum: 2.5 },
              weight: { type: 'number', minimum: 0.2, maximum: 2.5 },
              secondaryIntensity: { type: 'number', minimum: 0, maximum: 2 },
              loop: { type: 'boolean' },
            },
          },
        },
        godot: {
          type: 'object',
          properties: {
            colliderMode: { type: 'string', enum: ['none', 'box', 'convex', 'trimesh'] },
            colliderSuffix: { type: 'string', enum: ['-col', '-convcol', '-colonly'] },
            generateGuidesNoimp: { type: 'boolean' },
            forwardAxis: { type: 'string', const: '-Z' },
            originAtFloor: { type: 'boolean', const: true },
            triangleBudget: { type: 'integer', minimum: 100, maximum: 100000 },
          },
        },
      },
    },
  };
}
