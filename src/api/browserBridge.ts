import * as THREE from 'three';
import {
  type AssetBlueprint,
  getBlueprintSchemaDocument,
  validateBlueprint,
} from '../core/blueprint';
import { compileBlueprint, type CompiledAsset } from '../core/compiler';
import { exportCompiledAssetToGLB, type GlbExportOptions } from '../core/exporter';
import { PRESET_BLUEPRINTS } from '../core/presets';
import { renderContactSheetPNG, type PreviewRenderOptions } from '../core/previewRenderer';
import { hashStringToSeed } from '../core/prng';
import { generateOpenApiSpec } from './openapi';

/**
 * Browser Bridge (`window.ProcForgeAPI`)
 * Exposes 100% of the API-first functionality directly inside the browser sandbox
 * so Antigravity or QA tools can call and inspect SlagForge3D without external HTTP tooling.
 */

interface BrowserPatchOp {
  op: 'replace' | 'add' | 'remove';
  path: string;
  value?: unknown;
}

interface BrowserMutatePayload {
  seed?: number;
  overrides?: Record<string, unknown>;
  patch?: BrowserPatchOp[];
}

interface BrowserBatchPayload {
  blueprint: unknown;
  count: number;
  seedStart?: number;
  seedStep?: number;
  ranges?: Array<{ path: string; min: number; max: number }>;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function mergeDeep(target: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...target };
  for (const [k, v] of Object.entries(patch)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (isRecord(v) && isRecord(out[k])) {
      out[k] = mergeDeep(out[k] as Record<string, unknown>, v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function setPath(root: Record<string, unknown>, rawPath: string, value: unknown): void {
  const parts = rawPath.replace(/^\//, '').split(/[/.]/).filter(Boolean);
  let cur: Record<string, unknown> | unknown[] = root;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') return;
    if (Array.isArray(cur)) {
      cur = cur[Number(k)] as Record<string, unknown> | unknown[];
    } else {
      if (!isRecord(cur[k]) && !Array.isArray(cur[k])) cur[k] = {};
      cur = cur[k] as Record<string, unknown> | unknown[];
    }
  }
  const last = parts[parts.length - 1];
  if (!last || last === '__proto__' || last === 'constructor' || last === 'prototype') return;
  if (Array.isArray(cur)) cur[Number(last)] = value;
  else cur[last] = value;
}

function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

export interface ProcForgeBrowserAPI {
  version: string;
  getSchema: () => ReturnType<typeof getBlueprintSchemaDocument>;
  getOpenApi: () => ReturnType<typeof generateOpenApiSpec>;
  listPresets: () => typeof PRESET_BLUEPRINTS;
  validate: (blueprint: unknown) => ReturnType<typeof validateBlueprint>;
  generate: (blueprint: unknown) => {
    ok: boolean;
    assetId?: string;
    blueprint?: AssetBlueprint;
    metrics?: CompiledAsset['metrics'];
    godotAudit?: CompiledAsset['godotAudit'];
    errors?: ReturnType<typeof validateBlueprint>['errors'];
  };
  mutate: (assetId: string, mutation: BrowserMutatePayload) => {
    ok: boolean;
    assetId?: string;
    blueprint?: AssetBlueprint;
    metrics?: CompiledAsset['metrics'];
    godotAudit?: CompiledAsset['godotAudit'];
    error?: string;
  };
  exportGlb: (assetId: string, options?: GlbExportOptions) => Promise<{
    ok: boolean;
    filename?: string;
    exportMode?: 'full' | 'animation_library';
    hasMeshes?: boolean;
    animationCount?: number;
    boneCount?: number;
    byteLength?: number;
    glbBytes?: Uint8Array;
    sidecarBlueprintJson?: string;
    error?: string;
  }>;
  preview: (assetId: string, options?: PreviewRenderOptions) => {
    ok: boolean;
    pngBytes?: Uint8Array;
    dataUrl?: string;
    error?: string;
  };
  /** Full PBR Three.js WebGL 2x2 Contact Sheet / 4-frame Animation Strip renderer (used by Playwright/Puppeteer headless mode). */
  renderWebGLContactSheet: (blueprint: unknown, options?: PreviewRenderOptions) => {
    ok: boolean;
    dataUrl?: string;
    error?: string;
  };
  batch: (req: BrowserBatchPayload) => {
    ok: boolean;
    variants?: Array<{
      assetId: string;
      seed: number;
      metrics: CompiledAsset['metrics'];
      godotAudit: CompiledAsset['godotAudit'];
    }>;
    errors?: ReturnType<typeof validateBlueprint>['errors'];
  };
  getActiveAssetId: () => string | null;
}

declare global {
  interface Window {
    ProcForgeAPI?: ProcForgeBrowserAPI;
  }
}

export function installBrowserBridge(onSelectBlueprint?: (bp: AssetBlueprint) => void): ProcForgeBrowserAPI {
  const localCache = new Map<string, CompiledAsset>();
  let lastActiveId: string | null = null;

  const computeId = (bp: AssetBlueprint): string => {
    const hash = hashStringToSeed(JSON.stringify(bp)).toString(16).padStart(8, '0');
    const slug = bp.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 20);
    return `sf_${slug}_${hash}`;
  };

  const api: ProcForgeBrowserAPI = {
    version: '1.0.0',
    getSchema: () => getBlueprintSchemaDocument(),
    getOpenApi: () => generateOpenApiSpec(typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000'),
    listPresets: () => PRESET_BLUEPRINTS,
    validate: (bp: unknown) => validateBlueprint(bp),
    generate: (input: unknown) => {
      const val = validateBlueprint(input);
      if (!val.valid || !val.data) {
        return { ok: false, errors: val.errors };
      }
      const assetId = computeId(val.data);
      let compiled = localCache.get(assetId);
      if (!compiled) {
        if (localCache.size >= 16) {
          const oldest = localCache.keys().next().value;
          if (oldest) {
            localCache.get(oldest)?.dispose();
            localCache.delete(oldest);
          }
        }
        compiled = compileBlueprint(val.data);
        localCache.set(assetId, compiled);
      }
      lastActiveId = assetId;
      onSelectBlueprint?.(val.data);
      return {
        ok: true,
        assetId,
        blueprint: compiled.blueprint,
        metrics: compiled.metrics,
        godotAudit: compiled.godotAudit,
      };
    },
    mutate: (assetId: string, mutation: BrowserMutatePayload) => {
      const existing = localCache.get(assetId);
      if (!existing) return { ok: false, error: `Asset ${assetId} non trovato nel Browser Bridge` };
      let draft = JSON.parse(JSON.stringify(existing.blueprint)) as Record<string, unknown>;
      if (typeof mutation.seed === 'number') draft.seed = Math.floor(mutation.seed);
      if (mutation.overrides && isRecord(mutation.overrides)) {
        draft = mergeDeep(draft, mutation.overrides);
      }
      if (Array.isArray(mutation.patch)) {
        for (const op of mutation.patch) {
          if (op.op === 'replace' || op.op === 'add') setPath(draft, op.path, op.value);
        }
      }
      const res = api.generate(draft);
      if (!res.ok) return { ok: false, error: res.errors?.[0]?.message ?? 'Mutazione non valida' };
      return res;
    },
    exportGlb: async (assetId: string, options?: GlbExportOptions) => {
      const existing = localCache.get(assetId);
      if (!existing) return { ok: false, error: `Asset ${assetId} non trovato` };
      const out = await exportCompiledAssetToGLB(existing, options);
      return {
        ok: true,
        filename: out.filename,
        exportMode: out.exportMode,
        hasMeshes: out.hasMeshes,
        animationCount: out.animationCount,
        boneCount: out.boneCount,
        byteLength: out.byteLength,
        glbBytes: out.glbBytes,
        sidecarBlueprintJson: out.sidecarBlueprintJson,
      };
    },
    preview: (assetId: string, options?: PreviewRenderOptions) => {
      const existing = localCache.get(assetId);
      if (!existing) return { ok: false, error: `Asset ${assetId} non trovato` };
      const pngBytes = renderContactSheetPNG(existing, options);
      return {
        ok: true,
        pngBytes,
        dataUrl: bytesToDataUrl(pngBytes, 'image/png'),
      };
    },
    renderWebGLContactSheet: (input: unknown, options?: PreviewRenderOptions) => {
      const val = validateBlueprint(input);
      if (!val.valid || !val.data) {
        return { ok: false, error: val.errors[0]?.message ?? 'Blueprint non valido' };
      }
      const compiled = compileBlueprint(val.data);
      const width = Math.min(1280, Math.max(320, Math.round(options?.width ?? 768)));
      const height = Math.min(1280, Math.max(240, Math.round(options?.height ?? 768)));
      const animName = options?.animationName;
      const clip = animName ? compiled.animations.find((c) => c.name === animName) : undefined;
      if (animName && !clip) {
        compiled.dispose();
        return { ok: false, error: `Animazione "${animName}" non trovata` };
      }

      const outW = clip ? Math.max(640, width) : width;
      const outH = clip ? Math.max(240, Math.round(outW * 0.34)) : height;

      let glRenderer: THREE.WebGLRenderer | null = null;
      try {
        const outCanvas = document.createElement('canvas');
        outCanvas.width = outW;
        outCanvas.height = outH;
        const ctx = outCanvas.getContext('2d');
        if (!ctx) throw new Error('Contesto 2D non disponibile');

        const tileW = clip ? Math.floor(outW / 4) : Math.floor(outW / 2);
        const tileH = clip ? outH : Math.floor(outH / 2);

        glRenderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
        glRenderer.setPixelRatio(1);
        glRenderer.setSize(tileW, tileH);
        glRenderer.outputColorSpace = THREE.SRGBColorSpace;
        glRenderer.toneMapping = THREE.ACESFilmicToneMapping;
        glRenderer.toneMappingExposure = 1.1;

        const scene = new THREE.Scene();
        scene.background = new THREE.Color('#131720');
        scene.add(new THREE.HemisphereLight('#dbeafe', '#1e2430', 0.95));
        const keyLight = new THREE.DirectionalLight('#fff5e6', 2.2);
        keyLight.position.set(4, 7, -4.5);
        scene.add(keyLight);
        const rimLight = new THREE.DirectionalLight('#60a5fa', 1.1);
        rimLight.position.set(-4, 3, 5);
        scene.add(rimLight);

        const bounds = new THREE.Box3(
          new THREE.Vector3(...compiled.metrics.boundingBoxMeters.min),
          new THREE.Vector3(...compiled.metrics.boundingBoxMeters.max)
        );
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        bounds.getSize(size);
        bounds.getCenter(center);
        const maxDim = Math.max(0.5, size.x, size.y, size.z);
        const dist = maxDim * 2.15;

        const gridSize = Math.max(4, Math.ceil(maxDim * 2) * 2);
        const grid = new THREE.GridHelper(gridSize, gridSize, '#3b475c', '#252c3a');
        scene.add(grid);

        const fwdArrow = new THREE.ArrowHelper(
          new THREE.Vector3(0, 0, -1),
          new THREE.Vector3(0, 0.015, 0),
          Math.max(0.7, maxDim * 0.65),
          0x38bdf8,
          0.16,
          0.1
        );
        scene.add(fwdArrow);
        scene.add(compiled.rootGroup);

        const drawTileHeaderFooter = (vx: number, vy: number, vw: number, vh: number, topLabel: string, bottomLabel: string) => {
          ctx.strokeStyle = '#2d3546';
          ctx.lineWidth = 2;
          ctx.strokeRect(vx + 1, vy + 1, vw - 2, vh - 2);
          ctx.fillStyle = 'rgba(14, 16, 20, 0.72)';
          ctx.fillRect(vx + 6, vy + 6, Math.min(vw - 12, topLabel.length * 7.5 + 16), 20);
          ctx.fillRect(vx + 6, vy + vh - 26, Math.min(vw - 12, bottomLabel.length * 7 + 16), 20);
          ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.fillStyle = '#e7eaef';
          ctx.fillText(topLabel, vx + 12, vy + 20);
          ctx.fillStyle = '#f59e0b';
          ctx.fillText(bottomLabel, vx + 12, vy + vh - 12);
        };

        if (clip) {
          const mixer = new THREE.AnimationMixer(compiled.rootGroup);
          const action = mixer.clipAction(clip);
          action.play();
          const cam = new THREE.PerspectiveCamera(36, tileW / tileH, 0.05, 100);
          cam.position.set(center.x + dist * 0.72, center.y + dist * 0.28, center.z - dist * 0.85);
          cam.lookAt(center);
          const fractions = [0, 0.25, 0.5, 0.75];
          fractions.forEach((f, idx) => {
            mixer.setTime(clip.duration * f);
            compiled.rootGroup.updateMatrixWorld(true);
            glRenderer!.render(scene, cam);
            ctx.drawImage(glRenderer!.domElement, idx * tileW, 0, tileW, tileH);
            drawTileHeaderFooter(
              idx * tileW,
              0,
              tileW,
              tileH,
              `${clip.name.toUpperCase()} ${Math.round(f * 100)}%`,
              `T=${(clip.duration * f).toFixed(2)}s / ${clip.duration.toFixed(2)}s`
            );
          });
          mixer.stopAllAction();
        } else {
          const aspect = tileW / tileH;
          const orthoHalf = maxDim * 0.68;
          const dimLabel = `${size.x.toFixed(2)}m x ${size.y.toFixed(2)}m x ${size.z.toFixed(2)}m`;

          const camFront = new THREE.OrthographicCamera(-orthoHalf * aspect, orthoHalf * aspect, orthoHalf, -orthoHalf, 0.05, 100);
          camFront.position.set(center.x, center.y, center.z - dist);
          camFront.lookAt(center);
          glRenderer.render(scene, camFront);
          ctx.drawImage(glRenderer.domElement, 0, 0, tileW, tileH);
          drawTileHeaderFooter(0, 0, tileW, tileH, 'FRONT (-Z GODOT)', `SEED #${compiled.blueprint.seed}`);

          const camSide = new THREE.OrthographicCamera(-orthoHalf * aspect, orthoHalf * aspect, orthoHalf, -orthoHalf, 0.05, 100);
          camSide.position.set(center.x + dist, center.y, center.z);
          camSide.lookAt(center);
          glRenderer.render(scene, camSide);
          ctx.drawImage(glRenderer.domElement, tileW, 0, tileW, tileH);
          drawTileHeaderFooter(tileW, 0, tileW, tileH, 'SIDE (+X)', `H: ${size.y.toFixed(2)}m · 1M GRID`);

          const camPersp = new THREE.PerspectiveCamera(36, aspect, 0.05, 100);
          camPersp.position.set(center.x + dist * 0.68, center.y + dist * 0.34, center.z - dist * 0.78);
          camPersp.lookAt(center);
          glRenderer.render(scene, camPersp);
          ctx.drawImage(glRenderer.domElement, 0, tileH, tileW, tileH);
          drawTileHeaderFooter(0, tileH, tileW, tileH, '3/4 PERSPECTIVE (PBR)', `TRIS: ${compiled.metrics.triangleCount}`);

          // Wireframe + BBox tile
          const bboxHelper = new THREE.Box3Helper(bounds, 0xf59e0b);
          scene.add(bboxHelper);
          compiled.rootGroup.traverse((obj) => {
            if (obj instanceof THREE.Mesh && !obj.userData.isGodotCollider && !obj.userData.isGodotGuide) {
              const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
              mats.forEach((m) => {
                if ('wireframe' in m) (m as THREE.MeshStandardMaterial).wireframe = true;
              });
            }
          });
          glRenderer.render(scene, camPersp);
          ctx.drawImage(glRenderer.domElement, tileW, tileH, tileW, tileH);
          drawTileHeaderFooter(
            tileW,
            tileH,
            tileW,
            tileH,
            `WIREFRAME + BBOX (${compiled.metrics.boneCount} BONES)`,
            `${dimLabel} · ${compiled.metrics.triangleCount} TRIS`
          );
        }

        const dataUrl = outCanvas.toDataURL('image/png');
        return { ok: true, dataUrl };
      } catch (err) {
        // Fallback to pure-TS software contact sheet inside browser if WebGL context is unavailable
        const png = renderContactSheetPNG(compiled, { width, height, animationName: animName });
        return {
          ok: true,
          dataUrl: bytesToDataUrl(png, 'image/png'),
          error: err instanceof Error ? err.message : undefined,
        };
      } finally {
        glRenderer?.dispose();
        compiled.dispose();
      }
    },
    batch: (req: BrowserBatchPayload) => {
      const val = validateBlueprint(req.blueprint);
      if (!val.valid || !val.data) return { ok: false, errors: val.errors };
      const count = Math.min(12, Math.max(1, Math.floor(req.count || 1)));
      const seedStart = req.seedStart ?? val.data.seed;
      const seedStep = req.seedStep ?? 1;
      const variants: Array<{
        assetId: string;
        seed: number;
        metrics: CompiledAsset['metrics'];
        godotAudit: CompiledAsset['godotAudit'];
      }> = [];
      for (let i = 0; i < count; i++) {
        const t = count === 1 ? 0.5 : i / (count - 1);
        const draft = JSON.parse(JSON.stringify(val.data)) as Record<string, unknown>;
        const seed = seedStart + i * seedStep;
        draft.seed = seed;
        draft.name = `${val.data.name}_v${i + 1}`;
        for (const r of req.ranges ?? []) {
          setPath(draft, r.path, Number((r.min + (r.max - r.min) * t).toFixed(4)));
        }
        const gen = api.generate(draft);
        if (gen.ok && gen.assetId && gen.metrics && gen.godotAudit) {
          variants.push({ assetId: gen.assetId, seed, metrics: gen.metrics, godotAudit: gen.godotAudit });
        }
      }
      return { ok: true, variants };
    },
    getActiveAssetId: () => lastActiveId,
  };

  if (typeof window !== 'undefined') {
    window.ProcForgeAPI = api;
  }
  return api;
}
