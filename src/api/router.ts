import fs from 'node:fs/promises';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import { getBlueprintSchemaDocument, validateBlueprint } from '../core/blueprint';
import { exportCompiledAssetToGLB, type GlbExportMode } from '../core/exporter';
import { PRESET_BLUEPRINTS } from '../core/presets';
import {
  assertNoSymlinkEscape,
  getGodotProjectDir,
  globalAssetRegistry,
  resolveSafeExportPath,
  resolveSafeProjectFilePath,
  type BatchGenerateRequest,
  type MutateAssetRequest,
} from './assetStore';
import { renderHeadlessPreviewPNG, type PreviewRendererMode } from './headlessPreview';
import { generateOpenApiSpec } from './openapi';

/**
 * Versioned REST API Router (/api/v1/*) designed for Antigravity & automated Godot 4.8 pipelines.
 */

function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_');
}

function buildGodotTscnSnippet(resPath: string, exportMode: GlbExportMode): string {
  const idSlug = path
    .basename(resPath, '.glb')
    .replace(/[^a-zA-Z0-9_]/g, '_')
    .slice(0, 24) || 'asset';
  if (exportMode === 'animation_library') {
    return `[ext_resource type="AnimationLibrary" path="${resPath}" id="1_${idSlug}"]`;
  }
  return `[ext_resource type="PackedScene" path="${resPath}" id="1_${idSlug}"]`;
}

export function createApiV1Router(): express.Router {
  const router = express.Router();

  // 0. OpenAPI 3.1 Specification
  router.get('/openapi.json', (req: Request, res: Response) => {
    const host = req.get('host') || 'localhost:3000';
    const proto = req.protocol || 'http';
    res.status(200).json(generateOpenApiSpec(`${proto}://${host}`));
  });

  // 1. Blueprint JSON Schema + Archetypes + Presets + Godot Rules
  router.get('/schema', (_req: Request, res: Response) => {
    res.status(200).json(getBlueprintSchemaDocument());
  });

  // Bonus helper: Starter Presets catalog
  router.get('/presets', (_req: Request, res: Response) => {
    res.status(200).json({
      count: PRESET_BLUEPRINTS.length,
      presets: PRESET_BLUEPRINTS,
    });
  });

  // 2. Strict Blueprint Validation with LLM-fixable structured errors
  router.post('/validate', (req: Request, res: Response) => {
    const result = validateBlueprint(req.body);
    if (!result.valid) {
      res.status(422).json({
        valid: false,
        errors: result.errors,
      });
      return;
    }
    res.status(200).json({
      valid: true,
      normalizedBlueprint: result.data,
      errors: [],
    });
  });

  // 3. Compile Blueprint -> AssetId + Metrics + Godot Audit
  router.post('/generate', (req: Request, res: Response) => {
    const { validation, record } = globalAssetRegistry.generateFromBlueprint(req.body);
    if (!validation.valid || !record) {
      res.status(422).json({
        error: 'Blueprint non valido',
        errors: validation.errors,
      });
      return;
    }

    res.status(201).json({
      assetId: record.assetId,
      createdAt: record.createdAt,
      blueprint: record.compiled.blueprint,
      metrics: record.compiled.metrics,
      godotAudit: record.compiled.godotAudit,
      links: {
        exportGlb: `/api/v1/assets/${record.assetId}/export.glb`,
        exportAnimationLibrary: `/api/v1/assets/${record.assetId}/export.glb?exportMode=animation_library`,
        exportAnimationsOnly: `/api/v1/assets/${record.assetId}/export.glb?animationsOnly=true`,
        preview: `/api/v1/assets/${record.assetId}/preview`,
        previewAnimation:
          record.compiled.animations[0]
            ? `/api/v1/assets/${record.assetId}/preview?animation=${record.compiled.animations[0].name}`
            : undefined,
        mutate: `/api/v1/assets/${record.assetId}/mutate`,
      },
    });
  });

  // 4. Mutate existing Asset via JSON Patch or overrides/seed
  router.post('/assets/:id/mutate', (req: Request, res: Response) => {
    const assetId = String(req.params.id || '');
    const body = (req.body ?? {}) as MutateAssetRequest;
    const outcome = globalAssetRegistry.mutate(assetId, body);

    if (!outcome.found) {
      res.status(404).json({
        error: 'Asset non trovato',
        assetId,
        suggestedFix: 'Genera prima l\'asset tramite POST /api/v1/generate e usa l\'assetId restituito.',
      });
      return;
    }

    if (!outcome.validation?.valid || !outcome.record) {
      res.status(422).json({
        error: 'Mutazione non valida',
        errors: outcome.validation?.errors ?? [],
      });
      return;
    }

    res.status(200).json({
      assetId: outcome.record.assetId,
      parentAssetId: assetId,
      createdAt: outcome.record.createdAt,
      blueprint: outcome.record.compiled.blueprint,
      metrics: outcome.record.compiled.metrics,
      godotAudit: outcome.record.compiled.godotAudit,
      links: {
        exportGlb: `/api/v1/assets/${outcome.record.assetId}/export.glb`,
        exportAnimationLibrary: `/api/v1/assets/${outcome.record.assetId}/export.glb?exportMode=animation_library`,
        preview: `/api/v1/assets/${outcome.record.assetId}/preview`,
      },
    });
  });

  // Shared export handler for both GET /assets/:id/export.glb and POST /assets/:id/export
  const handleGlbExport = async (
    req: Request,
    res: Response,
    params: {
      assetId: string;
      exportMode: GlbExportMode;
      saveToPath: string;
    }
  ) => {
    const record = globalAssetRegistry.get(params.assetId);
    if (!record) {
      res.status(404).json({ error: 'Asset non trovato', assetId: params.assetId });
      return;
    }

    const animationsOnly = params.exportMode === 'animation_library';

    try {
      const exported = await exportCompiledAssetToGLB(record.compiled, {
        exportMode: params.exportMode,
      });

      if (params.saveToPath) {
        const godotProjectDir = getGodotProjectDir();
        const safeTarget = resolveSafeExportPath(godotProjectDir, params.saveToPath);
        await assertNoSymlinkEscape(fs, godotProjectDir, safeTarget.glbPath);
        await fs.mkdir(path.dirname(safeTarget.glbPath), { recursive: true });
        await fs.writeFile(safeTarget.glbPath, exported.glbBytes);
        await fs.writeFile(safeTarget.sidecarPath, exported.sidecarBlueprintJson, 'utf-8');

        res.status(200).json({
          saved: true,
          assetId: params.assetId,
          exportMode: exported.exportMode,
          animationsOnly,
          hasMeshes: exported.hasMeshes,
          animationCount: exported.animationCount,
          boneCount: exported.boneCount,
          resPath: safeTarget.resPath,
          sidecarResPath: safeTarget.sidecarResPath,
          godotTscnExtResource: buildGodotTscnSnippet(safeTarget.resPath, exported.exportMode),
          glbRelativePath: safeTarget.relativePath,
          sidecarRelativePath: safeTarget.relativePath.replace(/\.glb$/i, '.blueprint.json'),
          byteLength: exported.byteLength,
          godotProjectDir,
        });
        return;
      }

      const safeDownloadName = sanitizeFilename(exported.filename);
      res.setHeader('Content-Type', 'model/gltf-binary');
      res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadName}"`);
      res.setHeader('X-SlagForge-Export-Mode', exported.exportMode);
      res.setHeader(
        'X-SlagForge-Sidecar-Filename',
        safeDownloadName.replace(/\.glb$/i, '.blueprint.json')
      );
      res.status(200).send(Buffer.from(exported.glbBytes));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Errore esportazione GLB';
      const isPathError =
        msg.includes('saveToPath') ||
        msg.includes('GODOT_PROJECT_DIR') ||
        msg.includes('symlink') ||
        msg.includes('directory consentita');
      res.status(isPathError ? 400 : 500).json({ error: msg });
    }
  };

  // 5a. Export Binary glTF 2.0 (.glb) via GET (streams binary or saves into GODOT_PROJECT_DIR with res:// path)
  router.get('/assets/:id/export.glb', async (req: Request, res: Response) => {
    const assetId = String(req.params.id || '');
    const rawExportMode = typeof req.query.exportMode === 'string' ? req.query.exportMode.trim() : '';
    const animationsOnly =
      rawExportMode === 'animation_library' ||
      req.query.animationsOnly === 'true' ||
      req.query.animationsOnly === '1';
    const exportMode: GlbExportMode = animationsOnly ? 'animation_library' : 'full';
    const saveToPath = typeof req.query.saveToPath === 'string' ? req.query.saveToPath.trim() : '';

    await handleGlbExport(req, res, { assetId, exportMode, saveToPath });
  });

  // 5b. Export convenience JSON endpoint: POST /api/v1/assets/:id/export { saveToPath, exportMode }
  router.post('/assets/:id/export', async (req: Request, res: Response) => {
    const assetId = String(req.params.id || '');
    const body = (req.body ?? {}) as {
      saveToPath?: unknown;
      exportMode?: unknown;
      animationsOnly?: unknown;
    };
    const animationsOnly =
      body.exportMode === 'animation_library' || body.animationsOnly === true;
    const exportMode: GlbExportMode = animationsOnly ? 'animation_library' : 'full';
    const saveToPath = typeof body.saveToPath === 'string' ? body.saveToPath.trim() : '';

    await handleGlbExport(req, res, { assetId, exportMode, saveToPath });
  });

  // 6. Render Deterministic 2x2 Contact Sheet PNG (or 4-keyframe Animation Strip)
  // Supports ?renderer=auto|playwright|software, ?animation=<clip>, ?saveToPath=<relative.png>
  router.get('/assets/:id/preview', async (req: Request, res: Response) => {
    const assetId = String(req.params.id || '');
    const record = globalAssetRegistry.get(assetId);
    if (!record) {
      res.status(404).json({ error: 'Asset non trovato', assetId });
      return;
    }

    const width = req.query.width ? Number(req.query.width) : 768;
    const height = req.query.height ? Number(req.query.height) : 768;
    const animationName = typeof req.query.animation === 'string' ? req.query.animation.trim() : undefined;
    const rawRenderer = typeof req.query.renderer === 'string' ? req.query.renderer.trim() : 'software';
    const renderer: PreviewRendererMode =
      rawRenderer === 'playwright' || rawRenderer === 'auto' || rawRenderer === 'software'
        ? rawRenderer
        : 'software';
    const saveToPath = typeof req.query.saveToPath === 'string' ? req.query.saveToPath.trim() : '';

    const localPort = Number(process.env.PORT || process.env.API_PORT) || 3000;
    const localAppUrl = `http://127.0.0.1:${localPort}`;

    try {
      const rendered = await renderHeadlessPreviewPNG(record.compiled, {
        width: Number.isFinite(width) ? width : 768,
        height: Number.isFinite(height) ? height : 768,
        animationName: animationName || undefined,
        renderer,
        localAppUrl,
      });

      if (saveToPath) {
        const godotProjectDir = getGodotProjectDir();
        const safeTarget = resolveSafeProjectFilePath(godotProjectDir, saveToPath, '.png');
        await assertNoSymlinkEscape(fs, godotProjectDir, safeTarget.filePath);
        await fs.mkdir(path.dirname(safeTarget.filePath), { recursive: true });
        await fs.writeFile(safeTarget.filePath, rendered.pngBytes);

        res.status(200).json({
          saved: true,
          assetId,
          mode: rendered.mode,
          animationName: animationName || null,
          rendererUsed: rendered.rendererUsed,
          fallbackReason: rendered.fallbackReason ?? null,
          resPath: safeTarget.resPath,
          pngRelativePath: safeTarget.relativePath,
          byteLength: rendered.pngBytes.byteLength,
          godotProjectDir,
        });
        return;
      }

      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-SlagForge-Preview-Renderer', rendered.rendererUsed);
      res.setHeader('X-SlagForge-Preview-Mode', rendered.mode);
      res.status(200).send(Buffer.from(rendered.pngBytes));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Errore generazione anteprima';
      const isClientErr =
        msg.includes('Animazione') ||
        msg.includes('saveToPath') ||
        msg.includes('GODOT_PROJECT_DIR') ||
        msg.includes('symlink') ||
        msg.includes('localAppUrl');
      res.status(isClientErr ? 400 : 500).json({ error: msg });
    }
  });

  // 7. Batch Generation (N variants sweeping seed + parameter ranges)
  router.post('/batch', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as BatchGenerateRequest;
    const outcome = globalAssetRegistry.generateBatch(body);
    if (!outcome.valid) {
      res.status(422).json({
        error: 'Blueprint base non valido per generazione batch',
        errors: outcome.errors ?? [],
      });
      return;
    }
    res.status(201).json({
      count: outcome.items?.length ?? 0,
      variants: outcome.items ?? [],
    });
  });

  return router;
}
