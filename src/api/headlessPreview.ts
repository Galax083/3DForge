import type { CompiledAsset } from '../core/compiler';
import { renderContactSheetPNG, type PreviewRenderOptions } from '../core/previewRenderer';

/**
 * Dual-Backend Headless Contact Sheet & Animation Strip PNG Renderer
 *
 * 1. Optional Headless Browser WebGL path (`renderer: 'playwright'` or `'auto'`):
 *    Dynamically loads locally installed `playwright` or `puppeteer`, opens the local
 *    SlagForge3D app page (`http://127.0.0.1:<port>` — strictly loopback-validated to prevent SSRF),
 *    and invokes `window.ProcForgeAPI.renderWebGLContactSheet(...)` for full PBR WebGL rendering.
 * 2. Deterministic Pure-TypeScript Software Fallback (`renderer: 'software'` or automatic fallback):
 *    Uses `renderContactSheetPNG` (zero external dependencies, 100% deterministic 2x2 Front/Side/3-4/Wireframe
 *    with 1m grid + dimensions/triangles legend, plus 4-frame animation strip).
 */

export type PreviewRendererMode = 'auto' | 'playwright' | 'software';

export interface HeadlessPreviewOptions extends PreviewRenderOptions {
  renderer?: PreviewRendererMode;
  /** Local loopback URL of the running SlagForge3D web app (e.g. http://127.0.0.1:3000). */
  localAppUrl?: string;
  /** Timeout in ms for headless browser render attempt. Defaults to 8000ms. */
  timeoutMs?: number;
}

export interface HeadlessPreviewResult {
  pngBytes: Uint8Array;
  rendererUsed: 'playwright-webgl' | 'puppeteer-webgl' | 'software-fallback';
  mode: 'contact_sheet_2x2' | 'animation_strip_4f';
  fallbackReason?: string;
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/** Strictly enforces loopback-only http:// URLs so headless browser automation can never be abused for SSRF. */
export function validateLocalLoopbackAppUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('localAppUrl non è un URL valido.');
  }
  if (parsed.protocol !== 'http:') {
    throw new Error('localAppUrl deve usare il protocollo http:// locale.');
  }
  if (!LOOPBACK_HOSTS.has(parsed.hostname)) {
    throw new Error('localAppUrl è limitato esclusivamente a host locali (localhost / 127.0.0.1 / ::1).');
  }
  return `${parsed.protocol}//${parsed.host}`;
}

interface MinimalBrowserPage {
  goto: (url: string, opts?: Record<string, unknown>) => Promise<unknown>;
  waitForFunction: (fn: string | (() => unknown), opts?: Record<string, unknown>) => Promise<unknown>;
  evaluate: <T, Arg>(fn: (arg: Arg) => Promise<T> | T, arg: Arg) => Promise<T>;
}

interface MinimalBrowser {
  newPage: () => Promise<MinimalBrowserPage>;
  close: () => Promise<void>;
}

async function tryLaunchLocalHeadlessBrowser(): Promise<{
  driver: 'playwright-webgl' | 'puppeteer-webgl';
  browser: MinimalBrowser;
} | null> {
  // Dynamic import strings prevent bundlers from requiring playwright/puppeteer as mandatory dependencies
  const pwModName = 'playwright';
  try {
    const pw = (await import(/* @vite-ignore */ pwModName)) as {
      chromium?: { launch: (opts: Record<string, unknown>) => Promise<MinimalBrowser> };
    };
    if (pw?.chromium?.launch) {
      const browser = await pw.chromium.launch({
        headless: true,
        args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
      });
      return { driver: 'playwright-webgl', browser };
    }
  } catch {
    // Playwright package not installed or browser binary unavailable; try puppeteer next
  }

  const pupModName = 'puppeteer';
  try {
    const pup = (await import(/* @vite-ignore */ pupModName)) as {
      default?: { launch: (opts: Record<string, unknown>) => Promise<MinimalBrowser> };
      launch?: (opts: Record<string, unknown>) => Promise<MinimalBrowser>;
    };
    const launcher = pup?.default?.launch ?? pup?.launch;
    if (launcher) {
      const browser = await launcher({
        headless: true,
        args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
      });
      return { driver: 'puppeteer-webgl', browser };
    }
  } catch {
    // Puppeteer not installed either
  }

  return null;
}

/**
 * Renders a Contact Sheet (2x2) or 4-Frame Animation Strip PNG using Playwright/Puppeteer WebGL
 * against the local SlagForge3D page when requested and available, or falls back cleanly
 * to the deterministic pure-TS software renderer.
 */
export async function renderHeadlessPreviewPNG(
  compiled: CompiledAsset,
  options: HeadlessPreviewOptions = {}
): Promise<HeadlessPreviewResult> {
  const mode: 'contact_sheet_2x2' | 'animation_strip_4f' = options.animationName
    ? 'animation_strip_4f'
    : 'contact_sheet_2x2';

  // Validate requested animation name upfront so callers get a clear 400/404 instead of silent mismatch
  if (options.animationName) {
    const exists = compiled.animations.some((c) => c.name === options.animationName);
    if (!exists) {
      const available = compiled.animations.map((c) => c.name);
      throw new Error(
        `Animazione "${options.animationName}" non trovata nell'asset. Clip disponibili: ${
          available.length > 0 ? available.join(', ') : 'nessuna'
        }.`
      );
    }
  }

  const requestedRenderer: PreviewRendererMode = options.renderer ?? 'software';
  const width = Math.min(1280, Math.max(320, Math.round(options.width ?? 768)));
  const height = Math.min(1280, Math.max(240, Math.round(options.height ?? 768)));

  if (requestedRenderer === 'playwright' || requestedRenderer === 'auto') {
    const defaultPort = Number(process.env.PORT) || 3000;
    const rawUrl = options.localAppUrl?.trim() || `http://127.0.0.1:${defaultPort}`;
    let safeBaseUrl: string;
    try {
      safeBaseUrl = validateLocalLoopbackAppUrl(rawUrl);
    } catch (err) {
      if (requestedRenderer === 'playwright') {
        throw err;
      }
      const pngBytes = renderContactSheetPNG(compiled, {
        width,
        height,
        animationName: options.animationName,
      });
      return {
        pngBytes,
        rendererUsed: 'software-fallback',
        mode,
        fallbackReason: err instanceof Error ? err.message : 'URL locale non valido',
      };
    }

    const launched = await tryLaunchLocalHeadlessBrowser();
    if (launched) {
      try {
        const timeoutMs = Math.min(15000, Math.max(1500, options.timeoutMs ?? 8000));
        const page = await launched.browser.newPage();
        await page.goto(`${safeBaseUrl}/?headlessPreview=1`, {
          waitUntil: 'domcontentloaded',
          timeout: timeoutMs,
        });
        await page.waitForFunction(
          '() => Boolean(window.ProcForgeAPI && typeof window.ProcForgeAPI.renderWebGLContactSheet === "function")',
          { timeout: timeoutMs }
        );

        const dataUrl = await page.evaluate(
          async (payload: {
            blueprint: unknown;
            width: number;
            height: number;
            animationName?: string;
          }) => {
            const api = (
              window as unknown as {
                ProcForgeAPI?: {
                  renderWebGLContactSheet?: (
                    bp: unknown,
                    opts: { width: number; height: number; animationName?: string }
                  ) => { ok: boolean; dataUrl?: string; error?: string };
                };
              }
            ).ProcForgeAPI;
            if (!api?.renderWebGLContactSheet) {
              throw new Error('ProcForgeAPI.renderWebGLContactSheet non disponibile');
            }
            const res = api.renderWebGLContactSheet(payload.blueprint, {
              width: payload.width,
              height: payload.height,
              animationName: payload.animationName,
            });
            if (!res.ok || !res.dataUrl) {
              throw new Error(res.error || 'Errore rendering WebGL Contact Sheet');
            }
            return res.dataUrl;
          },
          {
            blueprint: compiled.blueprint,
            width,
            height,
            animationName: options.animationName,
          }
        );

        const b64 = dataUrl.replace(/^data:image\/png;base64,/, '');
        const pngBytes = new Uint8Array(Buffer.from(b64, 'base64'));
        return {
          pngBytes,
          rendererUsed: launched.driver,
          mode,
        };
      } catch (err) {
        const fallbackReason =
          err instanceof Error ? err.message : 'Headless WebGL render non riuscito, usato fallback software';
        const pngBytes = renderContactSheetPNG(compiled, {
          width,
          height,
          animationName: options.animationName,
        });
        return {
          pngBytes,
          rendererUsed: 'software-fallback',
          mode,
          fallbackReason,
        };
      } finally {
        await launched.browser.close().catch(() => {});
      }
    }

    // Playwright/Puppeteer not installed: use coherent deterministic pure-TS software renderer
    const pngBytes = renderContactSheetPNG(compiled, {
      width,
      height,
      animationName: options.animationName,
    });
    return {
      pngBytes,
      rendererUsed: 'software-fallback',
      mode,
      fallbackReason: 'Playwright/Puppeteer non installato localmente; usato renderer software deterministico',
    };
  }

  // Explicit software mode (fast, zero-browser, 100% deterministic)
  const pngBytes = renderContactSheetPNG(compiled, {
    width,
    height,
    animationName: options.animationName,
  });
  return {
    pngBytes,
    rendererUsed: 'software-fallback',
    mode,
  };
}
