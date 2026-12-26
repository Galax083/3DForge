import path from 'node:path';
import {
  type AssetBlueprint,
  validateBlueprint,
  type BlueprintValidationResult,
} from '../core/blueprint';
import { compileBlueprint, type CompiledAsset } from '../core/compiler';
import { hashStringToSeed } from '../core/prng';

/**
 * Deterministic Asset Store, JSON Patch / Override Mutator, Batch Generator,
 * and Secure Path Confinement utility for Godot project filesystem exports.
 */

export interface JsonPatchOp {
  op: 'replace' | 'add' | 'remove';
  path: string;
  value?: unknown;
}

export interface MutateAssetRequest {
  seed?: number;
  patch?: JsonPatchOp[];
  overrides?: Record<string, unknown>;
}

export interface BatchRangeSpec {
  path: string; // e.g. "targetHeightMeters" or "archetypeParams.bulk"
  min: number;
  max: number;
}

export interface BatchGenerateRequest {
  blueprint: unknown;
  count: number;
  seedStart?: number;
  seedStep?: number;
  ranges?: BatchRangeSpec[];
}

export interface StoredAssetRecord {
  assetId: string;
  createdAt: string;
  compiled: CompiledAsset;
}

const MAX_STORE_ITEMS = 40;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Safe deep merge blocking prototype pollution keys. */
export function safeDeepMerge(
  target: Record<string, unknown>,
  patch: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...target };
  for (const [k, v] of Object.entries(patch)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (isPlainObject(v) && isPlainObject(out[k])) {
      out[k] = safeDeepMerge(out[k] as Record<string, unknown>, v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

/** Applies a dotted or JSON-Pointer (/a/b/0) path assignment safely. */
export function setValueByPath(root: Record<string, unknown>, rawPath: string, value: unknown): void {
  const parts = rawPath
    .replace(/^\//, '')
    .split(/[/.]/)
    .filter(Boolean);
  if (parts.length === 0) return;
  for (const p of parts) {
    if (p === '__proto__' || p === 'constructor' || p === 'prototype') {
      throw new Error(`Invalid forbidden path segment: ${p}`);
    }
  }
  let cur: Record<string, unknown> | unknown[] = root;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    if (Array.isArray(cur)) {
      const idx = Number(key);
      if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) {
        throw new Error(`Array index out of bounds at "${rawPath}"`);
      }
      cur = cur[idx] as Record<string, unknown> | unknown[];
    } else {
      if (!isPlainObject(cur[key]) && !Array.isArray(cur[key])) {
        cur[key] = {};
      }
      cur = cur[key] as Record<string, unknown> | unknown[];
    }
  }
  const last = parts[parts.length - 1];
  if (Array.isArray(cur)) {
    const idx = Number(last);
    if (last === '-') {
      cur.push(value);
    } else if (Number.isInteger(idx) && idx >= 0 && idx <= cur.length) {
      cur[idx] = value;
    } else {
      throw new Error(`Invalid array target "${last}" in path "${rawPath}"`);
    }
  } else {
    cur[last] = value;
  }
}

export function deleteValueByPath(root: Record<string, unknown>, rawPath: string): void {
  const parts = rawPath
    .replace(/^\//, '')
    .split(/[/.]/)
    .filter(Boolean);
  if (parts.length === 0) return;
  let cur: Record<string, unknown> | unknown[] = root;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return;
    const next = Array.isArray(cur) ? cur[Number(key)] : cur[key];
    if (!next || typeof next !== 'object') return;
    cur = next as Record<string, unknown> | unknown[];
  }
  const last = parts[parts.length - 1];
  if (Array.isArray(cur)) {
    const idx = Number(last);
    if (Number.isInteger(idx) && idx >= 0 && idx < cur.length) cur.splice(idx, 1);
  } else if (last !== '__proto__' && last !== 'constructor' && last !== 'prototype') {
    delete cur[last];
  }
}

export function applyBlueprintMutation(
  base: AssetBlueprint,
  mutation: MutateAssetRequest
): Record<string, unknown> {
  let draft = JSON.parse(JSON.stringify(base)) as Record<string, unknown>;
  if (typeof mutation.seed === 'number') {
    draft.seed = Math.floor(mutation.seed);
  }
  if (mutation.overrides && isPlainObject(mutation.overrides)) {
    draft = safeDeepMerge(draft, mutation.overrides);
  }
  if (Array.isArray(mutation.patch)) {
    for (const op of mutation.patch) {
      if (op.op === 'replace' || op.op === 'add') {
        setValueByPath(draft, op.path, op.value);
      } else if (op.op === 'remove') {
        deleteValueByPath(draft, op.path);
      }
    }
  }
  return draft;
}

/**
 * Resolves the configured Godot 4.8 project root directory from environment variables.
 * Priority: GODOT_PROJECT_DIR -> GODOT_EXPORT_DIR (legacy alias) -> ./exports
 */
export function getGodotProjectDir(): string {
  const raw = process.env.GODOT_PROJECT_DIR?.trim() || process.env.GODOT_EXPORT_DIR?.trim();
  return raw ? path.resolve(raw) : path.resolve(process.cwd(), 'exports');
}

/**
 * Verifies that an already-confined target path cannot escape `baseDir` via a symlinked
 * existing ancestor directory on disk.
 */
export async function assertNoSymlinkEscape(
  fsPromises: typeof import('node:fs/promises'),
  baseDir: string,
  targetPath: string
): Promise<void> {
  await fsPromises.mkdir(baseDir, { recursive: true });
  const realBase = await fsPromises.realpath(baseDir);

  // Walk upward from targetPath's parent until we find an existing directory and verify its realpath
  let cursor = path.dirname(targetPath);
  while (true) {
    try {
      const realCursor = await fsPromises.realpath(cursor);
      const isInside = realCursor === realBase || realCursor.startsWith(realBase + path.sep);
      if (!isInside) {
        throw new Error('Rilevato symlink esterno alla directory GODOT_PROJECT_DIR consentita.');
      }
      return;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        throw err;
      }
      const parent = path.dirname(cursor);
      if (parent === cursor) return;
      cursor = parent;
    }
  }
}

export interface SafeProjectFileResult {
  filePath: string;
  relativePath: string;
  resPath: string;
}

/**
 * Strictly confines any relative file path (e.g. .glb or .png) inside GODOT_PROJECT_DIR
 * and maps it to a Godot 4.8 `res://...` resource path.
 * Blocks path traversal (..), absolute paths, drive letters, and control characters.
 */
export function resolveSafeProjectFilePath(
  baseDir: string,
  requestedPath: string,
  requiredExtension: '.glb' | '.png'
): SafeProjectFileResult {
  if (!requestedPath || typeof requestedPath !== 'string') {
    throw new Error('saveToPath deve essere una stringa non vuota.');
  }
  if (requestedPath.includes('\0') || /[\r\n]/.test(requestedPath)) {
    throw new Error('saveToPath contiene caratteri non validi.');
  }

  // Allow Antigravity to pass either "assets/enemies/drone_01.glb" or "res://assets/enemies/drone_01.glb"
  let trimmed = requestedPath.trim().replace(/\\/g, '/');
  if (trimmed.startsWith('res://')) {
    trimmed = trimmed.slice('res://'.length);
  }
  if (!trimmed || trimmed.startsWith('/') || /^[a-zA-Z]:/.test(trimmed)) {
    throw new Error('saveToPath deve essere un percorso relativo interno a GODOT_PROJECT_DIR.');
  }

  const segments = trimmed.split('/').filter((s) => s.length > 0);
  if (segments.length === 0 || segments.some((seg) => seg === '..' || seg === '.')) {
    throw new Error('saveToPath non può contenere sequenze di risalita ".." o segmenti non validi.');
  }

  const normalizedRel = segments.join('/');
  const withExt = normalizedRel.toLowerCase().endsWith(requiredExtension)
    ? normalizedRel
    : `${normalizedRel}${requiredExtension}`;

  const normalizedBase = path.resolve(baseDir);
  const resolvedFile = path.resolve(normalizedBase, withExt);

  if (!resolvedFile.startsWith(normalizedBase + path.sep)) {
    throw new Error('Percorso fuori dalla directory consentita GODOT_PROJECT_DIR.');
  }

  const relativePath = path.relative(normalizedBase, resolvedFile).replace(/\\/g, '/');
  return {
    filePath: resolvedFile,
    relativePath,
    resPath: `res://${relativePath}`,
  };
}

/**
 * Strictly confines a requested relative .glb export path inside GODOT_PROJECT_DIR.
 * Returns absolute disk paths + Godot 4.8 `res://...` paths for both .glb and sidecar .blueprint.json.
 */
export function resolveSafeExportPath(
  baseDir: string,
  requestedPath: string
): {
  glbPath: string;
  sidecarPath: string;
  relativePath: string;
  resPath: string;
  sidecarResPath: string;
} {
  const safe = resolveSafeProjectFilePath(baseDir, requestedPath, '.glb');
  const sidecarPath = safe.filePath.replace(/\.glb$/i, '.blueprint.json');
  const sidecarRel = safe.relativePath.replace(/\.glb$/i, '.blueprint.json');
  return {
    glbPath: safe.filePath,
    sidecarPath,
    relativePath: safe.relativePath,
    resPath: safe.resPath,
    sidecarResPath: `res://${sidecarRel}`,
  };
}

export class AssetRegistry {
  private readonly store = new Map<string, StoredAssetRecord>();

  computeAssetId(bp: AssetBlueprint): string {
    const hash = hashStringToSeed(JSON.stringify(bp)).toString(16).padStart(8, '0');
    const slug = bp.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 20);
    return `sf_${slug}_${hash}`;
  }

  generateFromBlueprint(input: unknown): {
    validation: BlueprintValidationResult;
    record?: StoredAssetRecord;
  } {
    const validation = validateBlueprint(input);
    if (!validation.valid || !validation.data) {
      return { validation };
    }
    const assetId = this.computeAssetId(validation.data);
    const existing = this.store.get(assetId);
    if (existing) {
      return { validation, record: existing };
    }

    const compiled = compileBlueprint(validation.data);
    const record: StoredAssetRecord = {
      assetId,
      createdAt: new Date().toISOString(),
      compiled,
    };

    // LRU eviction
    if (this.store.size >= MAX_STORE_ITEMS) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey) {
        const old = this.store.get(oldestKey);
        old?.compiled.dispose();
        this.store.delete(oldestKey);
      }
    }

    this.store.set(assetId, record);
    return { validation, record };
  }

  get(assetId: string): StoredAssetRecord | undefined {
    return this.store.get(assetId);
  }

  listIds(): string[] {
    return Array.from(this.store.keys());
  }

  mutate(
    assetId: string,
    mutation: MutateAssetRequest
  ): { found: boolean; validation?: BlueprintValidationResult; record?: StoredAssetRecord } {
    const existing = this.store.get(assetId);
    if (!existing) {
      return { found: false };
    }
    const mutatedDraft = applyBlueprintMutation(existing.compiled.blueprint, mutation);
    const result = this.generateFromBlueprint(mutatedDraft);
    return { found: true, validation: result.validation, record: result.record };
  }

  generateBatch(req: BatchGenerateRequest): {
    valid: boolean;
    errors?: BlueprintValidationResult['errors'];
    items?: Array<{
      assetId: string;
      seed: number;
      metrics: CompiledAsset['metrics'];
      godotAudit: CompiledAsset['godotAudit'];
    }>;
  } {
    const baseVal = validateBlueprint(req.blueprint);
    if (!baseVal.valid || !baseVal.data) {
      return { valid: false, errors: baseVal.errors };
    }
    const count = Math.min(20, Math.max(1, Math.floor(req.count || 1)));
    const seedStart = req.seedStart ?? baseVal.data.seed;
    const seedStep = req.seedStep ?? 1;
    const ranges = Array.isArray(req.ranges) ? req.ranges : [];

    const items: Array<{
      assetId: string;
      seed: number;
      metrics: CompiledAsset['metrics'];
      godotAudit: CompiledAsset['godotAudit'];
    }> = [];

    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0.5 : i / (count - 1);
      const draft = JSON.parse(JSON.stringify(baseVal.data)) as Record<string, unknown>;
      const seed = seedStart + i * seedStep;
      draft.seed = seed;
      draft.name = `${baseVal.data.name}_v${i + 1}`;

      for (const r of ranges) {
        if (typeof r.min === 'number' && typeof r.max === 'number' && r.path) {
          const val = Number((r.min + (r.max - r.min) * t).toFixed(4));
          setValueByPath(draft, r.path, val);
        }
      }

      const generated = this.generateFromBlueprint(draft);
      if (generated.record) {
        items.push({
          assetId: generated.record.assetId,
          seed,
          metrics: generated.record.compiled.metrics,
          godotAudit: generated.record.compiled.godotAudit,
        });
      }
    }

    return { valid: true, items };
  }
}

export const globalAssetRegistry = new AssetRegistry();
