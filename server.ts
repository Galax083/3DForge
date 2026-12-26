import dotenv from 'dotenv';
dotenv.config({ quiet: true });
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { getGodotProjectDir } from './src/api/assetStore';
import { createLocalCorsMiddleware } from './src/api/cors';
import { createApiV1Router } from './src/api/router';

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST?.trim() || '127.0.0.1';
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();

  // Security headers, local CORS, & JSON body size limit
  app.disable('x-powered-by');
  app.use(createLocalCorsMiddleware());
  app.use(express.json({ limit: '2mb' }));

  // Mount versioned SlagForge3D API-first routes (/api/v1/*)
  app.use('/api/v1', createApiV1Router());

  // Healthcheck route
  app.get('/api/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'SlagForge3D',
      apiVersion: 'v1',
      godotProjectDir: getGodotProjectDir(),
      openApiUrl: '/api/v1/openapi.json',
    });
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, HOST, () => {
    console.log(`[SlagForge3D] Server listening on http://${HOST}:${PORT} (API: /api/v1/openapi.json)`);
  });
}

startServer().catch((err) => {
  console.error('[SlagForge3D] Failed to start server:', err);
  process.exit(1);
});
