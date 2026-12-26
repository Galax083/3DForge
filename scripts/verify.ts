import assert from 'node:assert/strict';
import dotenv from 'dotenv';
dotenv.config({ quiet: true });

import { resolveSafeExportPath } from '../src/api/assetStore';
import { renderHeadlessPreviewPNG } from '../src/api/headlessPreview';
import { compileBlueprint } from '../src/core/compiler';
import { exportCompiledAssetToGLB } from '../src/core/exporter';
import { sobelHeightToOpenGLNormal } from '../src/core/materials';
import { PRESET_BLUEPRINTS } from '../src/core/presets';
import { computeSignedVolume, createLatheProfileGeometry } from '../src/core/primitives';
import { auditGlbBytes } from './auditGlb';

async function main() {
  // 1. Unit test: Sobel normal map OpenGL (+Y up) convention
  const [, ngPosY] = sobelHeightToOpenGLNormal(
    0, 0, 0,
    0.5, 0.5,
    1, 1, 1,
    1.0
  );
  assert.ok(ngPosY > 128, `Expected OpenGL +Y normal G > 128 for positive dy gradient, got ${ngPosY}`);

  // 2. Unit test: Lathe winding normalization (ascending & descending Y profiles)
  const asc = createLatheProfileGeometry([[0.4, 0], [0.4, 1]], 12);
  const desc = createLatheProfileGeometry([[0.4, 1], [0.4, 0]], 12);
  const volAsc = computeSignedVolume(asc);
  const volDesc = computeSignedVolume(desc);
  asc.dispose();
  desc.dispose();
  assert.ok(volAsc > 0, `Expected positive signed volume for ascending lathe profile, got ${volAsc}`);
  assert.ok(volDesc > 0, `Expected positive signed volume for descending lathe profile, got ${volDesc}`);

  // 3. Path normalization & traversal guard
  const safe = resolveSafeExportPath('C:\\SLA', 'assets\\models\\props\\test.glb');
  assert.equal(safe.resPath, 'res://assets/models/props/test.glb');
  assert.throws(() => resolveSafeExportPath('C:\\SLA', '../escape.glb'));

  // 4. Smoke test on robot_guardian preset
  const preset = PRESET_BLUEPRINTS.find((p) => p.id === 'robot_guardian');
  assert.ok(preset, 'robot_guardian preset must exist');
  const compiled = compileBlueprint(preset.blueprint);
  try {
    const exported = await exportCompiledAssetToGLB(compiled, { exportMode: 'full' });
    const audit = auditGlbBytes(exported.glbBytes, 'robot_guardian.glb');
    const preview = await renderHeadlessPreviewPNG(compiled, {
      width: 768,
      height: 768,
      renderer: 'software',
    });

    assert.equal(audit.magic, 'glTF');
    assert.equal(audit.meshCount, 1, `Expected meshCount === 1, got ${audit.meshCount}`);
    assert.equal(audit.skinCount, 1, `Expected skinCount === 1, got ${audit.skinCount}`);
    assert.equal(audit.colliderMeshes, 0, `Expected colliderMeshes === 0, got ${audit.colliderMeshes}`);
    assert.equal(audit.hasExtrasBloat, false, 'GLB must not contain raw ormRaw/occlusionRaw in extras');
    assert.ok(audit.fileBytes < 3_500_000, `Expected GLB < 3.5MB, got ${audit.fileBytes}`);
    assert.ok(
      preview.pngBytes.byteLength < 400_000,
      `Expected Contact Sheet PNG < 400KB, got ${preview.pngBytes.byteLength}`
    );
    assert.ok(Math.abs(audit.minY) < 0.005, `Expected minY === 0, got ${audit.minY}`);
    assert.equal(compiled.blueprint.godot.forwardAxis, '-Z');

    console.log(
      JSON.stringify(
        {
          ok: true,
          preset: 'robot_guardian',
          audit,
          contactSheetPngBytes: preview.pngBytes.byteLength,
          godotStatus: compiled.godotAudit.status,
          sobelOpenGLG: ngPosY,
          latheVolumes: { asc: Math.round(volAsc * 1000) / 1000, desc: Math.round(volDesc * 1000) / 1000 },
        },
        null,
        2
      )
    );
  } finally {
    compiled.dispose();
  }
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
  process.exit(1);
});
