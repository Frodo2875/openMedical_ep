import { timingSafeEqual } from 'node:crypto';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from '@prometheus-io/client';
import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { matchedRoutes } from 'hono/route';
import { sessionAdmin } from '../family/access';

export function createMetrics(options: { enabled: boolean; token?: string }) {
  const registry = new Registry();
  const registers = [registry];
  // Do not register listeners or collect process metrics when disabled.
  const requests = options.enabled ? new Counter({
    name: 'medkit_http_requests_total', help: 'HTTP responses produced by API handlers.',
    labelNames: ['method', 'route', 'status'] as const, registers,
  }) : undefined;
  const duration = options.enabled ? new Histogram({
    name: 'medkit_http_handler_duration_seconds',
    help: 'API handler time until Response creation; excludes streaming body delivery.',
    labelNames: ['method', 'route', 'status'] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 5, 15, 60, 120], registers,
  }) : undefined;
  const active = options.enabled ? new Gauge({
    name: 'medkit_http_handlers_active', help: 'API handlers currently producing a Response.', registers,
  }) : undefined;
  if (options.enabled) collectDefaultMetrics({ register: registry, prefix: 'medkit_' });

  const middleware = createMiddleware(async (c, next) => {
    if (!options.enabled || c.req.path === '/api/metrics') return next();
    const start = performance.now();
    active!.inc();
    try {
      await next();
    } finally {
      active!.dec();
      // Hono supplies the registered template, never the user's URL or query.
      // Production also has a GET /* static-file fallback. Ignore middleware and
      // catch-all entries so they cannot hide a matched API route, even on 401/404.
      const matched = [...matchedRoutes(c)].reverse().find(r => r.method !== 'ALL'
        && r.path.startsWith('/api/') && !r.path.includes('*'));
      const route = matched?.path ?? 'unmatched';
      const method = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].includes(c.req.method)
        ? c.req.method : 'OTHER';
      const labels = { method, route, status: String(c.res.status) };
      requests!.inc(labels);
      duration!.observe(labels, (performance.now() - start) / 1000);
    }
  });

  async function serve(c: Context) {
    if (!options.enabled) return c.json({ error: 'Not Found' }, 404);
    c.header('Cache-Control', 'no-store');
    const expected = options.token?.trim();
    const supplied = c.req.header('Authorization')?.match(/^Bearer (\S+)$/)?.[1];
    const validToken = !!expected && expected.length >= 32 && !!supplied
      && Buffer.byteLength(supplied) === Buffer.byteLength(expected)
      && timingSafeEqual(Buffer.from(supplied), Buffer.from(expected));
    if (!validToken && !sessionAdmin(c.req.header('cookie'))) {
      return c.json({ error: 'Metrics authentication required' }, 401);
    }
    return c.body(await registry.metrics(), 200, { 'Content-Type': registry.contentType });
  }
  return { middleware, serve, registry };
}
