import dotenv from 'dotenv';
dotenv.config({ quiet: true });
import express from 'express';
import { pathToFileURL } from 'node:url';
import { getGodotProjectDir } from './assetStore';
import { createLocalCorsMiddleware } from './cors';
import { createApiV1Router } from './router';

/**
 * Standalone Production Local Express API Server (`npm run api`)
 * Designed for headless local operation alongside Godot 4.8 and Antigravity agents.
 * Exposes:
 *  - Full REST API on /api/v1/*
 *  - OpenAPI 3.1 specification on /api/v1/openapi.json
 *  - Local-origin CORS protection
 *  - Strict GODOT_PROJECT_DIR confinement with res://... return paths
 */

export function createStandaloneApiApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(createLocalCorsMiddleware());
  app.use(express.json({ limit: '2mb' }));

  app.use('/api/v1', createApiV1Router());

  app.get('/api/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'SlagForge3D',
      mode: 'api_standalone',
      apiVersion: 'v1',
      godotProjectDir: getGodotProjectDir(),
      openApiUrl: '/api/v1/openapi.json',
    });
  });

  app.get('/', (_req, res) => {
    res.status(200).json({
      service: 'SlagForge3D API',
      openApi: '/api/v1/openapi.json',
      schema: '/api/v1/schema',
      presets: '/api/v1/presets',
      health: '/api/health',
    });
  });

  return app;
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  const port = Number(process.env.API_PORT || process.env.PORT) || 3000;
  const host = process.env.API_HOST?.trim() || process.env.HOST?.trim() || '127.0.0.1';
  const app = createStandaloneApiApp();
  app.listen(port, host, () => {
    console.log(
      `[SlagForge3D API] Listening on http://${host}:${port} | OpenAPI 3.1: http://${host}:${port}/api/v1/openapi.json | GODOT_PROJECT_DIR=${getGodotProjectDir()}`
    );
  });
}
