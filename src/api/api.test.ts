import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { PRESET_BLUEPRINTS } from '../core/presets';
import { resolveSafeExportPath, resolveSafeProjectFilePath } from './assetStore';
import { isAllowedCorsOrigin } from './cors';
import { validateLocalLoopbackAppUrl } from './headlessPreview';
import { createStandaloneApiApp } from './server';

const execFileAsync = promisify(execFile);

async function startTempApiServer(): Promise<{ server: http.Server; baseUrl: string }> {
  const app = createStandaloneApiApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return { server, baseUrl: `http://127.0.0.1:${addr.port}` };
}

test('local CORS allowlist permits localhost/127.0.0.1 and blocks untrusted origins without wildcard', () => {
  assert.equal(isAllowedCorsOrigin('http://localhost:3000'), true);
  assert.equal(isAllowedCorsOrigin('http://127.0.0.1:5173'), true);
  assert.equal(isAllowedCorsOrigin('http://[::1]:3000'), true);
  assert.equal(isAllowedCorsOrigin('https://evil.example.com', ''), false);
  assert.equal(isAllowedCorsOrigin('https://studio.local', 'https://studio.local'), true);
});

test('headless preview loopback validator blocks SSRF hosts and non-http schemes', () => {
  assert.equal(validateLocalLoopbackAppUrl('http://127.0.0.1:3000/foo'), 'http://127.0.0.1:3000');
  assert.equal(validateLocalLoopbackAppUrl('http://localhost:3000'), 'http://localhost:3000');
  assert.throws(() => validateLocalLoopbackAppUrl('http://169.254.169.254/latest/meta-data'));
  assert.throws(() => validateLocalLoopbackAppUrl('https://example.com'));
  assert.throws(() => validateLocalLoopbackAppUrl('file:///etc/passwd'));
});

test('GODOT_PROJECT_DIR path resolver maps relative and res:// paths safely and blocks traversal', () => {
  const base = '/tmp/my_godot_game';
  const r1 = resolveSafeExportPath(base, 'assets/enemies/drone_01.glb');
  assert.equal(r1.relativePath, 'assets/enemies/drone_01.glb');
  assert.equal(r1.resPath, 'res://assets/enemies/drone_01.glb');
  assert.equal(r1.sidecarResPath, 'res://assets/enemies/drone_01.blueprint.json');

  const r2 = resolveSafeExportPath(base, 'res://assets/enemies/drone_02');
  assert.equal(r2.resPath, 'res://assets/enemies/drone_02.glb');

  const p1 = resolveSafeProjectFilePath(base, 'assets/previews/sheet', '.png');
  assert.equal(p1.resPath, 'res://assets/previews/sheet.png');

  assert.throws(() => resolveSafeExportPath(base, '../../etc/passwd'));
  assert.throws(() => resolveSafeExportPath(base, 'res://../escape.glb'));
  assert.throws(() => resolveSafeExportPath(base, '/abs/path.glb'));
  assert.throws(() => resolveSafeExportPath(base, 'C:\\Windows\\evil.glb'));
});

test('standalone Express API serves OpenAPI 3.1, enforces CORS, renders 2x2 + 4-frame previews, and saves confined GLB + res:// paths', async () => {
  const tmpGodotDir = await fs.mkdtemp(path.join(os.tmpdir(), 'slagforge_godot_proj_'));
  const prevEnv = process.env.GODOT_PROJECT_DIR;
  process.env.GODOT_PROJECT_DIR = tmpGodotDir;

  const { server, baseUrl } = await startTempApiServer();
  try {
    // 1. OpenAPI 3.1 + Local CORS preflight
    const optLocal = await fetch(`${baseUrl}/api/v1/openapi.json`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:5173' },
    });
    assert.equal(optLocal.status, 204);
    assert.equal(optLocal.headers.get('access-control-allow-origin'), 'http://localhost:5173');

    const optEvil = await fetch(`${baseUrl}/api/v1/openapi.json`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://untrusted.example.com' },
    });
    assert.equal(optEvil.status, 403);
    assert.equal(optEvil.headers.get('access-control-allow-origin'), null);

    const openApiRes = await fetch(`${baseUrl}/api/v1/openapi.json`);
    assert.equal(openApiRes.status, 200);
    const openApi = (await openApiRes.json()) as {
      openapi: string;
      paths: Record<string, unknown>;
    };
    assert.equal(openApi.openapi, '3.1.0');
    assert.ok(openApi.paths['/api/v1/assets/{id}/preview']);
    assert.ok(openApi.paths['/api/v1/assets/{id}/export.glb']);
    assert.ok(openApi.paths['/api/v1/assets/{id}/export']);

    // 2. Generate asset
    const genRes = await fetch(`${baseUrl}/api/v1/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(PRESET_BLUEPRINTS[0].blueprint),
    });
    assert.equal(genRes.status, 201);
    const genData = (await genRes.json()) as { assetId: string; godotAudit: { status: string } };
    assert.ok(genData.assetId.startsWith('sf_'));
    assert.equal(genData.godotAudit.status, 'green');

    // 3. Preview 2x2 Contact Sheet PNG (binary)
    const sheetRes = await fetch(`${baseUrl}/api/v1/assets/${genData.assetId}/preview?width=640&height=640`);
    assert.equal(sheetRes.status, 200);
    assert.equal(sheetRes.headers.get('content-type'), 'image/png');
    assert.equal(sheetRes.headers.get('x-slagforge-preview-mode'), 'contact_sheet_2x2');
    const sheetBytes = new Uint8Array(await sheetRes.arrayBuffer());
    assert.deepEqual(Array.from(sheetBytes.subarray(0, 4)), [137, 80, 78, 71]);

    // 4. Preview 4-frame animation strip PNG + saveToPath inside GODOT_PROJECT_DIR
    const stripSaveRes = await fetch(
      `${baseUrl}/api/v1/assets/${genData.assetId}/preview?animation=walk&renderer=auto&saveToPath=assets/previews/drone_walk.png`
    );
    assert.equal(stripSaveRes.status, 200);
    const stripSaved = (await stripSaveRes.json()) as {
      saved: boolean;
      mode: string;
      resPath: string;
      byteLength: number;
    };
    assert.equal(stripSaved.saved, true);
    assert.equal(stripSaved.mode, 'animation_strip_4f');
    assert.equal(stripSaved.resPath, 'res://assets/previews/drone_walk.png');
    assert.ok(stripSaved.byteLength > 1000);
    const savedPngStat = await fs.stat(path.join(tmpGodotDir, 'assets/previews/drone_walk.png'));
    assert.equal(savedPngStat.size, stripSaved.byteLength);

    // Invalid animation name returns 400
    const badAnimRes = await fetch(`${baseUrl}/api/v1/assets/${genData.assetId}/preview?animation=does_not_exist`);
    assert.equal(badAnimRes.status, 400);

    // 5. Export full GLB confined in GODOT_PROJECT_DIR -> returns res:// path + sidecar .blueprint.json
    const expRes = await fetch(
      `${baseUrl}/api/v1/assets/${genData.assetId}/export.glb?saveToPath=assets/enemies/drone_01.glb`
    );
    assert.equal(expRes.status, 200);
    const expJson = (await expRes.json()) as {
      saved: boolean;
      resPath: string;
      sidecarResPath: string;
      godotTscnExtResource: string;
      hasMeshes: boolean;
      byteLength: number;
    };
    assert.equal(expJson.saved, true);
    assert.equal(expJson.hasMeshes, true);
    assert.equal(expJson.resPath, 'res://assets/enemies/drone_01.glb');
    assert.equal(expJson.sidecarResPath, 'res://assets/enemies/drone_01.blueprint.json');
    assert.ok(expJson.godotTscnExtResource.includes('res://assets/enemies/drone_01.glb'));

    const glbDisk = await fs.readFile(path.join(tmpGodotDir, 'assets/enemies/drone_01.glb'));
    assert.equal(glbDisk.byteLength, expJson.byteLength);
    const sidecarDisk = JSON.parse(
      await fs.readFile(path.join(tmpGodotDir, 'assets/enemies/drone_01.blueprint.json'), 'utf-8')
    );
    assert.equal(sidecarDisk.seed, PRESET_BLUEPRINTS[0].blueprint.seed);

    // 6. POST /export with animation_library mode
    const libRes = await fetch(`${baseUrl}/api/v1/assets/${genData.assetId}/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        saveToPath: 'assets/enemies/drone_01_anims.glb',
        exportMode: 'animation_library',
      }),
    });
    assert.equal(libRes.status, 200);
    const libJson = (await libRes.json()) as {
      hasMeshes: boolean;
      exportMode: string;
      resPath: string;
      godotTscnExtResource: string;
    };
    assert.equal(libJson.hasMeshes, false);
    assert.equal(libJson.exportMode, 'animation_library');
    assert.equal(libJson.resPath, 'res://assets/enemies/drone_01_anims.glb');
    assert.ok(libJson.godotTscnExtResource.includes('AnimationLibrary'));

    // 7. Path traversal & symlink escape blocked with HTTP 400
    const travRes = await fetch(
      `${baseUrl}/api/v1/assets/${genData.assetId}/export.glb?saveToPath=../../outside.glb`
    );
    assert.equal(travRes.status, 400);

    const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), 'slagforge_outside_'));
    const symlinkPath = path.join(tmpGodotDir, 'evil_link');
    await fs.symlink(outsideDir, symlinkPath);
    const symRes = await fetch(
      `${baseUrl}/api/v1/assets/${genData.assetId}/export.glb?saveToPath=evil_link/escape.glb`
    );
    assert.equal(symRes.status, 400);
    await fs.rm(outsideDir, { recursive: true, force: true });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (prevEnv === undefined) delete process.env.GODOT_PROJECT_DIR;
    else process.env.GODOT_PROJECT_DIR = prevEnv;
    await fs.rm(tmpGodotDir, { recursive: true, force: true });
  }
});

test('headless CLI preview and export respect GODOT_PROJECT_DIR and return Godot res:// paths', async () => {
  const tmpGodotDir = await fs.mkdtemp(path.join(os.tmpdir(), 'slagforge_cli_godot_'));
  const env = { ...process.env, GODOT_PROJECT_DIR: tmpGodotDir };

  try {
    const prevRun = await execFileAsync(
      'npx',
      ['--no-install', 'tsx', 'scripts/cli.ts', 'preview', 'robot_guardian', '--out', 'assets/previews/bot_sheet.png', '--renderer', 'software'],
      { env }
    );
    const prevJson = JSON.parse(prevRun.stdout) as { ok: boolean; resPath: string; mode: string; byteLength: number };
    assert.equal(prevJson.ok, true);
    assert.equal(prevJson.mode, 'contact_sheet_2x2');
    assert.equal(prevJson.resPath, 'res://assets/previews/bot_sheet.png');
    assert.ok(prevJson.byteLength > 2000);

    const expRun = await execFileAsync(
      'npx',
      ['--no-install', 'tsx', 'scripts/cli.ts', 'export', 'robot_guardian', '--out', 'assets/enemies/drone_01.glb'],
      { env }
    );
    const expJson = JSON.parse(expRun.stdout) as {
      ok: boolean;
      resPath: string;
      sidecarResPath: string;
      godotTscnExtResource: string;
    };
    assert.equal(expJson.ok, true);
    assert.equal(expJson.resPath, 'res://assets/enemies/drone_01.glb');
    assert.equal(expJson.sidecarResPath, 'res://assets/enemies/drone_01.blueprint.json');
    assert.ok(expJson.godotTscnExtResource.includes('res://assets/enemies/drone_01.glb'));

    await fs.stat(path.join(tmpGodotDir, 'assets/enemies/drone_01.glb'));
    await fs.stat(path.join(tmpGodotDir, 'assets/enemies/drone_01.blueprint.json'));
  } finally {
    await fs.rm(tmpGodotDir, { recursive: true, force: true });
  }
});
