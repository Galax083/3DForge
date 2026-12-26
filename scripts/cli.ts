import dotenv from 'dotenv';
dotenv.config({ quiet: true });
import fs from 'node:fs/promises';
import path from 'node:path';
import { getBlueprintSchemaDocument, validateBlueprint } from '../src/core/blueprint';
import { compileBlueprint } from '../src/core/compiler';
import { exportCompiledAssetToGLB, type GlbExportMode } from '../src/core/exporter';
import { PRESET_BLUEPRINTS } from '../src/core/presets';
import {
  assertNoSymlinkEscape,
  getGodotProjectDir,
  globalAssetRegistry,
  resolveSafeExportPath,
  resolveSafeProjectFilePath,
} from '../src/api/assetStore';
import { renderHeadlessPreviewPNG, type PreviewRendererMode } from '../src/api/headlessPreview';

/**
 * SlagForge3D Headless Production CLI for Antigravity
 * Commands:
 *   npm run cli -- schema
 *   npm run cli -- presets
 *   npm run cli -- validate <blueprint.json>
 *   npm run cli -- generate <blueprint.json | preset_id>
 *   npm run cli -- preview <blueprint.json | preset_id> --out <relative.png> [--animation <name>] [--renderer auto|playwright|software] [--app-url http://127.0.0.1:3000]
 *   npm run cli -- export <blueprint.json | preset_id> --out <relative.glb> [--export-mode full|animation_library] [--animations-only]
 */

function parseFlags(args: string[]): { positional: string[]; flags: Record<string, string | boolean> } {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = args[i + 1];
      if (next && !next.startsWith('--')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}

async function loadBlueprintInput(source: string): Promise<unknown> {
  const preset = PRESET_BLUEPRINTS.find((p) => p.id === source || p.blueprint.name === source);
  if (preset) return preset.blueprint;
  const resolved = path.resolve(source);
  const raw = await fs.readFile(resolved, 'utf-8');
  return JSON.parse(raw);
}

function buildTscnExtResource(resPath: string, exportMode: GlbExportMode): string {
  const idSlug = path
    .basename(resPath, '.glb')
    .replace(/[^a-zA-Z0-9_]/g, '_')
    .slice(0, 24) || 'asset';
  return exportMode === 'animation_library'
    ? `[ext_resource type="AnimationLibrary" path="${resPath}" id="1_${idSlug}"]`
    : `[ext_resource type="PackedScene" path="${resPath}" id="1_${idSlug}"]`;
}

async function main() {
  const [, , command, ...rest] = process.argv;
  const { positional, flags } = parseFlags(rest);

  if (!command || command === 'help' || command === '--help') {
    console.log(
      JSON.stringify(
        {
          tool: 'SlagForge3D CLI',
          godotProjectDir: getGodotProjectDir(),
          commands: [
            'schema',
            'presets',
            'validate <blueprint.json|preset_id>',
            'generate <blueprint.json|preset_id>',
            'preview <blueprint.json|preset_id> --out <relative.png> [--animation <clip>] [--renderer auto|playwright|software] [--app-url http://127.0.0.1:3000]',
            'export <blueprint.json|preset_id> --out <relative.glb> [--export-mode full|animation_library] [--animations-only]',
          ],
        },
        null,
        2
      )
    );
    return;
  }

  if (command === 'schema') {
    console.log(JSON.stringify(getBlueprintSchemaDocument(), null, 2));
    return;
  }

  if (command === 'presets') {
    console.log(
      JSON.stringify(
        PRESET_BLUEPRINTS.map((p) => ({
          id: p.id,
          labelIt: p.labelIt,
          archetype: p.blueprint.archetype,
          seed: p.blueprint.seed,
          animations: p.blueprint.animations.map((a) => a.name),
        })),
        null,
        2
      )
    );
    return;
  }

  const inputArg = positional[0];
  if (!inputArg) {
    console.error(JSON.stringify({ error: `Specifica un file blueprint.json o un preset_id per "${command}".` }));
    process.exit(1);
  }

  const rawInput = await loadBlueprintInput(inputArg);

  if (command === 'validate') {
    const res = validateBlueprint(rawInput);
    console.log(JSON.stringify(res, null, 2));
    process.exit(res.valid ? 0 : 1);
  }

  if (command === 'generate') {
    const { validation, record } = globalAssetRegistry.generateFromBlueprint(rawInput);
    if (!validation.valid || !record) {
      console.error(JSON.stringify({ valid: false, errors: validation.errors }, null, 2));
      process.exit(1);
    }
    console.log(
      JSON.stringify(
        {
          assetId: record.assetId,
          metrics: record.compiled.metrics,
          godotAudit: record.compiled.godotAudit,
        },
        null,
        2
      )
    );
    return;
  }

  if (command === 'preview') {
    const val = validateBlueprint(rawInput);
    if (!val.valid || !val.data) {
      console.error(JSON.stringify({ valid: false, errors: val.errors }, null, 2));
      process.exit(1);
    }
    const compiled = compileBlueprint(val.data);
    try {
      const godotProjectDir = getGodotProjectDir();
      const animationName = typeof flags.animation === 'string' ? flags.animation.trim() : undefined;
      const rawRenderer = typeof flags.renderer === 'string' ? flags.renderer.trim() : 'auto';
      const renderer: PreviewRendererMode =
        rawRenderer === 'playwright' || rawRenderer === 'software' || rawRenderer === 'auto'
          ? rawRenderer
          : 'auto';
      const localAppUrl = typeof flags['app-url'] === 'string' ? flags['app-url'].trim() : undefined;
      const width = typeof flags.width === 'string' ? Number(flags.width) : 768;
      const height = typeof flags.height === 'string' ? Number(flags.height) : 768;

      const defaultRelName = animationName
        ? `previews/${val.data.name}_${animationName}_strip.png`
        : `previews/${val.data.name}_contact_sheet.png`;
      const relTarget = typeof flags.out === 'string' ? flags.out : defaultRelName;
      const safe = resolveSafeProjectFilePath(godotProjectDir, relTarget, '.png');
      await assertNoSymlinkEscape(fs, godotProjectDir, safe.filePath);

      const rendered = await renderHeadlessPreviewPNG(compiled, {
        width: Number.isFinite(width) ? width : 768,
        height: Number.isFinite(height) ? height : 768,
        animationName,
        renderer,
        localAppUrl,
      });

      await fs.mkdir(path.dirname(safe.filePath), { recursive: true });
      await fs.writeFile(safe.filePath, rendered.pngBytes);

      console.log(
        JSON.stringify(
          {
            ok: true,
            mode: rendered.mode,
            animationName: animationName ?? null,
            rendererUsed: rendered.rendererUsed,
            fallbackReason: rendered.fallbackReason ?? null,
            previewPath: safe.filePath,
            resPath: safe.resPath,
            godotProjectDir,
            byteLength: rendered.pngBytes.byteLength,
          },
          null,
          2
        )
      );
    } finally {
      compiled.dispose();
    }
    return;
  }

  if (command === 'export') {
    const val = validateBlueprint(rawInput);
    if (!val.valid || !val.data) {
      console.error(JSON.stringify({ valid: false, errors: val.errors }, null, 2));
      process.exit(1);
    }
    const compiled = compileBlueprint(val.data);
    try {
      const animationsOnly =
        flags['export-mode'] === 'animation_library' || Boolean(flags['animations-only']);
      const exportMode: GlbExportMode = animationsOnly ? 'animation_library' : 'full';
      const exported = await exportCompiledAssetToGLB(compiled, { exportMode });
      const godotProjectDir = getGodotProjectDir();
      const relTarget = typeof flags.out === 'string' ? flags.out : exported.filename;
      const safe = resolveSafeExportPath(godotProjectDir, relTarget);
      await assertNoSymlinkEscape(fs, godotProjectDir, safe.glbPath);

      await fs.mkdir(path.dirname(safe.glbPath), { recursive: true });
      await fs.writeFile(safe.glbPath, exported.glbBytes);
      await fs.writeFile(safe.sidecarPath, exported.sidecarBlueprintJson, 'utf-8');

      console.log(
        JSON.stringify(
          {
            ok: true,
            glbPath: safe.glbPath,
            sidecarBlueprintPath: safe.sidecarPath,
            resPath: safe.resPath,
            sidecarResPath: safe.sidecarResPath,
            godotTscnExtResource: buildTscnExtResource(safe.resPath, exported.exportMode),
            godotProjectDir,
            byteLength: exported.byteLength,
            exportMode: exported.exportMode,
            hasMeshes: exported.hasMeshes,
            animationCount: exported.animationCount,
            boneCount: exported.boneCount,
            animationsOnly,
          },
          null,
          2
        )
      );
    } finally {
      compiled.dispose();
    }
    return;
  }

  console.error(JSON.stringify({ error: `Comando sconosciuto: "${command}"` }));
  process.exit(1);
}

main().catch((err) => {
  console.error(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
  process.exit(1);
});
