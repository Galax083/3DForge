import type { NextFunction, Request, Response } from 'express';

/**
 * Local-Production CORS Middleware for SlagForge3D API
 *
 * Allows:
 * - Local loopback browser origins: http://localhost(:port)?, http://127.0.0.1(:port)?, http://[::1](:port)?
 * - Explicit origins configured via CORS_ORIGINS="https://app.example.com,http://192.168.1.10:3000"
 * - Non-browser local agents (Antigravity, curl, CLI) which send no Origin header
 *
 * Never emits wildcard Access-Control-Allow-Origin: *.
 */

const LOCAL_LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export function isAllowedCorsOrigin(origin: string, extraOriginsEnv = process.env.CORS_ORIGINS): boolean {
  if (!origin || typeof origin !== 'string') return false;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }

  if (parsed.protocol === 'http:' && LOCAL_LOOPBACK_HOSTS.has(parsed.hostname)) {
    return true;
  }
  if (parsed.protocol === 'https:' && LOCAL_LOOPBACK_HOSTS.has(parsed.hostname)) {
    return true;
  }

  if (extraOriginsEnv && extraOriginsEnv.trim().length > 0) {
    const allowlist = extraOriginsEnv
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (allowlist.includes(parsed.origin)) {
      return true;
    }
  }

  return false;
}

export function createLocalCorsMiddleware() {
  return (req: Request, res: Response, next: NextFunction): void => {
    const origin = req.headers.origin;
    res.setHeader('Vary', 'Origin');

    if (typeof origin === 'string' && origin.length > 0) {
      if (isAllowedCorsOrigin(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
        res.setHeader(
          'Access-Control-Expose-Headers',
          'Content-Disposition, X-SlagForge-Export-Mode, X-SlagForge-Sidecar-Filename, X-SlagForge-Preview-Renderer, X-SlagForge-Preview-Mode'
        );
        res.setHeader('Access-Control-Max-Age', '600');
      } else if (req.method === 'OPTIONS') {
        res.status(403).json({
          error: 'Origin CORS non autorizzata. Usa localhost/127.0.0.1 oppure configura CORS_ORIGINS.',
        });
        return;
      }
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    next();
  };
}
