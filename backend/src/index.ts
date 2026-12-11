import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { allowedOrigin, browserProtection, listenHost, staticPath } from './runtime/security';
import { serve } from '@hono/node-server';
import { cors } from 'hono/cors';
import { Hono } from 'hono';

import { getDb } from './db/client';
import { logAuthMode } from './auth/password';
import { startSessionCleanup } from './auth/session';
import { authRouter } from './routes/auth';
import { aiRouter } from './routes/ai';
import { medicinesRouter } from './routes/medicines';
import { notificationsRouter } from './routes/notifications';
import { settingsRouter } from './routes/settings';
import { inventoryRouter } from './routes/inventory';
import { patrolRouter } from './routes/patrol';
import { familyRouter } from './routes/family';
import { familyProtection } from './family/access';
import { startFamilyScheduler } from './family/scheduler';
import { knowledgeRouter } from './routes/knowledge';
import { authMiddleware } from './middleware/auth';
import { startNotificationScheduler } from './services/notifier';
import { startPatrolScheduler } from './patrol/scheduler';
import { createMetrics } from './runtime/metrics';

const app = new Hono();

function loadProjectEnv() {
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), '../.env'),
  ];

  for (const candidate of candidates) {
    if (!existsSync(candidate)) {
      continue;
    }

    try {
      process.loadEnvFile(candidate);
      return;
    } catch (error) {
      console.warn(
        `Failed to load env file at ${candidate}: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`,
      );
    }
  }
}

loadProjectEnv();

if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.https_proxy || process.env.http_proxy) {
  setGlobalDispatcher(new EnvHttpProxyAgent());
  console.log('Environment proxy configured (NO_PROXY honored)');
}
const hostname = listenHost();

const port = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

getDb();

function getFrontendDistPath() {
  const candidates = [
    path.resolve(process.cwd(), '../frontend/dist'),
    path.resolve(process.cwd(), './frontend/dist'),
  ];

  return candidates.find((candidate) => existsSync(candidate)) || candidates[0];
}

function getContentType(filePath: string) {
  const extension = path.extname(filePath);

  switch (extension) {
    case '.html':
      return 'text/html; charset=utf-8';
    case '.js':
      return 'application/javascript; charset=utf-8';
    case '.css':
      return 'text/css; charset=utf-8';
    case '.json':
      return 'application/json; charset=utf-8';
    case '.svg':
      return 'image/svg+xml';
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.ico':
      return 'image/x-icon';
    case '.woff':
      return 'font/woff';
    case '.woff2':
      return 'font/woff2';
    default:
      return 'application/octet-stream';
  }
}

async function serveFile(filePath: string) {
  const buffer = await fs.readFile(filePath);
  return new Response(buffer, {
    headers: {
      'Content-Type': getContentType(filePath),
    },
  });
}

const metrics = createMetrics({
  enabled: process.env.MEDKIT_METRICS_ENABLED === '1',
  token: process.env.MEDKIT_METRICS_TOKEN,
});
app.use('/api/*', metrics.middleware);
app.use('/api/*', browserProtection);
app.use('/api/*', cors({ origin: (origin, c) => allowedOrigin(origin, c.req.url) ? origin : '', credentials: true }));

app.route('/api/auth', authRouter);
app.get('/api/health', (c) => c.json({ status: 'ok' }));
// Separate read-only scrape credentials never authorize business API access.
app.get('/api/metrics', metrics.serve);
app.use('/api/*', authMiddleware);
app.use('/api/*', familyProtection);

app.route('/api/medicines', medicinesRouter);
app.route('/api/ai', aiRouter);
app.route('/api/notifications', notificationsRouter);
app.route('/api/settings', settingsRouter);
app.route('/api/inventory', inventoryRouter);
app.route('/api/patrol', patrolRouter);
app.route('/api/knowledge', knowledgeRouter);
app.route('/api/family', familyRouter);

if (isProduction) {
  const frontendDist = getFrontendDistPath();
  const indexFile = path.join(frontendDist, 'index.html');

  app.get('/*', async (c) => {
    if (c.req.path.startsWith('/api/')) return c.json({ error: 'Not Found' }, 404);
    const file = staticPath(frontendDist, c.req.path);
    if (file) return serveFile(file);
    if (c.req.path.includes('.') || c.req.path.includes('%') || c.req.path.includes('\\')) return c.notFound();
    const safeIndex=staticPath(frontendDist,'/index.html');
    return safeIndex?serveFile(safeIndex):c.notFound();
  });
}

app.notFound(c => c.json({ error: 'Not Found' }, 404));

serve({
  fetch: app.fetch,
  port,
  hostname,
});

logAuthMode();
startSessionCleanup();
startNotificationScheduler();
startPatrolScheduler();
startFamilyScheduler();
console.log(`MedKit server running on port ${port}`);
