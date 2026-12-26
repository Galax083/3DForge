import { getBlueprintSchemaDocument } from '../core/blueprint';

/**
 * OpenAPI 3.1.0 Specification Generator for SlagForge3D API-first layer
 * Consumed directly by Antigravity at GET /api/v1/openapi.json.
 */

export function generateOpenApiSpec(serverUrl = 'http://localhost:3000') {
  const schemaDoc = getBlueprintSchemaDocument();

  return {
    openapi: '3.1.0',
    info: {
      title: 'SlagForge3D Procedural Asset API',
      version: '1.1.0',
      description:
        'API-first procedural 3D model, PBR material, Godot 4.x Skeleton3D rig, and 2-Bone IK AnimationClip generator calibrated for direct Godot 4.8 glTF 2.0 (.glb) import with GODOT_PROJECT_DIR confinement and res:// path mapping.',
    },
    servers: [{ url: serverUrl, description: 'Local SlagForge3D Server' }],
    paths: {
      '/api/health': {
        get: {
          operationId: 'getHealth',
          summary: 'Return server health, active mode, and configured GODOT_PROJECT_DIR',
          responses: {
            '200': { description: 'Server status JSON' },
          },
        },
      },
      '/api/v1/openapi.json': {
        get: {
          operationId: 'getOpenApiSpec',
          summary: 'Return this OpenAPI 3.1 specification',
          responses: {
            '200': { description: 'OpenAPI 3.1 JSON document' },
          },
        },
      },
      '/api/v1/schema': {
        get: {
          operationId: 'getBlueprintSchema',
          summary: 'Return complete Blueprint JSON Schema, archetypes, animation presets, materials, and Godot 4.8 rules',
          responses: {
            '200': {
              description: 'Complete self-instruction schema for Antigravity',
              content: { 'application/json': { schema: { type: 'object' } } },
            },
          },
        },
      },
      '/api/v1/presets': {
        get: {
          operationId: 'listPresets',
          summary: 'Return curated starter Blueprint presets',
          responses: {
            '200': { description: 'Array of starter Blueprint presets' },
          },
        },
      },
      '/api/v1/validate': {
        post: {
          operationId: 'validateBlueprint',
          summary: 'Strictly validate a Blueprint JSON and return LLM-fixable structured errors',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/AssetBlueprint' },
              },
            },
          },
          responses: {
            '200': { description: 'Blueprint is valid' },
            '422': {
              description: 'Validation failed with structured { path, code, message, suggestedFix } list',
            },
          },
        },
      },
      '/api/v1/generate': {
        post: {
          operationId: 'generateAsset',
          summary: 'Compile a Blueprint into a 3D mesh, PBR materials, Godot 4.x Skeleton3D, 2-Bone IK animations, and Godot audit',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/AssetBlueprint' },
              },
            },
          },
          responses: {
            '201': {
              description: 'Asset compiled successfully with metrics, godotAudit, and action links',
            },
            '422': { description: 'Blueprint validation failed' },
          },
        },
      },
      '/api/v1/assets/{id}/mutate': {
        post: {
          operationId: 'mutateAsset',
          summary: 'Apply JSON Patch or parameter/seed overrides to an existing generated asset',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    seed: { type: 'integer' },
                    overrides: { type: 'object' },
                    patch: {
                      type: 'array',
                      items: {
                        type: 'object',
                        required: ['op', 'path'],
                        properties: {
                          op: { type: 'string', enum: ['replace', 'add', 'remove'] },
                          path: { type: 'string' },
                          value: {},
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Mutated asset generated' },
            '404': { description: 'Asset ID not found' },
            '422': { description: 'Mutated Blueprint failed validation' },
          },
        },
      },
      '/api/v1/assets/{id}/export.glb': {
        get: {
          operationId: 'exportAssetGlb',
          summary: 'Export binary glTF 2.0 (.glb) for Godot 4.8: stream bytes or save confined inside GODOT_PROJECT_DIR and return res:// path',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            {
              name: 'exportMode',
              in: 'query',
              required: false,
              schema: { type: 'string', enum: ['full', 'animation_library'], default: 'full' },
              description: 'full = Mesh + Skeleton + PBR textures + Animations; animation_library = meshless bone hierarchy + AnimationClips for Godot 4.8 AnimationLibrary import',
            },
            {
              name: 'animationsOnly',
              in: 'query',
              required: false,
              schema: { type: 'boolean', default: false },
              description: 'Legacy boolean alias for exportMode=animation_library',
            },
            {
              name: 'saveToPath',
              in: 'query',
              required: false,
              schema: { type: 'string', example: 'assets/enemies/drone_01.glb' },
              description: 'Safe relative path inside GODOT_PROJECT_DIR (e.g. assets/enemies/drone_01.glb) to write .glb + sidecar .blueprint.json and receive res://...',
            },
          ],
          responses: {
            '200': {
              description: 'Binary .glb file or JSON confirmation with resPath and godotTscnExtResource when saveToPath is provided',
              content: {
                'model/gltf-binary': { schema: { type: 'string', format: 'binary' } },
                'application/json': {
                  schema: { $ref: '#/components/schemas/ExportSavedResponse' },
                },
              },
            },
            '400': { description: 'Invalid saveToPath outside GODOT_PROJECT_DIR' },
            '404': { description: 'Asset ID not found' },
          },
        },
      },
      '/api/v1/assets/{id}/export': {
        post: {
          operationId: 'exportAssetGlbPost',
          summary: 'JSON POST alias to save .glb + .blueprint.json inside GODOT_PROJECT_DIR and receive Godot res:// path',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          ],
          requestBody: {
            required: false,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    saveToPath: { type: 'string', example: 'assets/enemies/drone_01.glb' },
                    exportMode: { type: 'string', enum: ['full', 'animation_library'], default: 'full' },
                    animationsOnly: { type: 'boolean', default: false },
                  },
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'Saved .glb JSON metadata with resPath or binary stream if saveToPath omitted',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ExportSavedResponse' },
                },
                'model/gltf-binary': { schema: { type: 'string', format: 'binary' } },
              },
            },
            '400': { description: 'Invalid saveToPath outside GODOT_PROJECT_DIR' },
            '404': { description: 'Asset ID not found' },
          },
        },
      },
      '/api/v1/assets/{id}/preview': {
        get: {
          operationId: 'previewAssetContactSheet',
          summary: 'Render 2x2 Contact Sheet PNG (Front -Z, Side +X, 3/4, Wireframe+BBox+Metric Grid) or 4-frame animation strip via Playwright/Puppeteer WebGL or pure-TS fallback',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'width', in: 'query', required: false, schema: { type: 'integer', minimum: 320, maximum: 1280, default: 768 } },
            { name: 'height', in: 'query', required: false, schema: { type: 'integer', minimum: 240, maximum: 1280, default: 768 } },
            {
              name: 'animation',
              in: 'query',
              required: false,
              schema: { type: 'string', example: 'walk' },
              description: 'Optional AnimationClip name to render a 4-keyframe horizontal strip (0%, 25%, 50%, 75%)',
            },
            {
              name: 'renderer',
              in: 'query',
              required: false,
              schema: { type: 'string', enum: ['software', 'auto', 'playwright'], default: 'software' },
              description: 'software = instant deterministic pure-TS rasterizer; playwright/auto = tries local Playwright/Puppeteer WebGL on localhost app page and falls back cleanly to software renderer',
            },
            {
              name: 'saveToPath',
              in: 'query',
              required: false,
              schema: { type: 'string', example: 'assets/previews/drone_01_sheet.png' },
              description: 'Optional safe relative PNG path inside GODOT_PROJECT_DIR to save the preview on disk and receive res://...',
            },
          ],
          responses: {
            '200': {
              description: 'PNG image bytes (with X-SlagForge-Preview-Renderer header) or JSON save metadata when saveToPath is provided',
              content: {
                'image/png': { schema: { type: 'string', format: 'binary' } },
                'application/json': {
                  schema: { $ref: '#/components/schemas/PreviewSavedResponse' },
                },
              },
            },
            '400': { description: 'Unknown animation name or invalid saveToPath outside GODOT_PROJECT_DIR' },
            '404': { description: 'Asset ID not found' },
          },
        },
      },
      '/api/v1/batch': {
        post: {
          operationId: 'batchGenerateAssets',
          summary: 'Generate N variants from a base Blueprint by sweeping seed and parameter ranges',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['blueprint', 'count'],
                  properties: {
                    blueprint: { $ref: '#/components/schemas/AssetBlueprint' },
                    count: { type: 'integer', minimum: 1, maximum: 20 },
                    seedStart: { type: 'integer' },
                    seedStep: { type: 'integer', default: 1 },
                    ranges: {
                      type: 'array',
                      items: {
                        type: 'object',
                        required: ['path', 'min', 'max'],
                        properties: {
                          path: { type: 'string' },
                          min: { type: 'number' },
                          max: { type: 'number' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          responses: {
            '201': { description: 'Batch variants compiled' },
            '422': { description: 'Base Blueprint invalid' },
          },
        },
      },
    },
    components: {
      schemas: {
        AssetBlueprint: schemaDoc.jsonSchema,
        ExportSavedResponse: {
          type: 'object',
          properties: {
            saved: { type: 'boolean' },
            assetId: { type: 'string' },
            exportMode: { type: 'string', enum: ['full', 'animation_library'] },
            animationsOnly: { type: 'boolean' },
            hasMeshes: { type: 'boolean' },
            animationCount: { type: 'integer' },
            boneCount: { type: 'integer' },
            resPath: { type: 'string', example: 'res://assets/enemies/drone_01.glb' },
            sidecarResPath: { type: 'string', example: 'res://assets/enemies/drone_01.blueprint.json' },
            godotTscnExtResource: {
              type: 'string',
              example: '[ext_resource type="PackedScene" path="res://assets/enemies/drone_01.glb" id="1_drone_01"]',
            },
            glbRelativePath: { type: 'string' },
            sidecarRelativePath: { type: 'string' },
            byteLength: { type: 'integer' },
            godotProjectDir: { type: 'string' },
          },
        },
        PreviewSavedResponse: {
          type: 'object',
          properties: {
            saved: { type: 'boolean' },
            assetId: { type: 'string' },
            mode: { type: 'string', enum: ['contact_sheet_2x2', 'animation_strip_4f'] },
            animationName: { type: ['string', 'null'] },
            rendererUsed: { type: 'string', enum: ['playwright-webgl', 'puppeteer-webgl', 'software-fallback'] },
            fallbackReason: { type: ['string', 'null'] },
            resPath: { type: 'string', example: 'res://assets/previews/drone_01_sheet.png' },
            pngRelativePath: { type: 'string' },
            byteLength: { type: 'integer' },
            godotProjectDir: { type: 'string' },
          },
        },
      },
    },
  };
}
