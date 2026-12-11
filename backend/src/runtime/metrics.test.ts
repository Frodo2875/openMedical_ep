import { afterEach, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { createMetrics } from './metrics';
import { authMiddleware } from '../middleware/auth';

vi.mock('../family/access', () => ({ sessionAdmin: (cookie?: string) => cookie === 'admin-session' }));
const token = 'test-metrics-token-with-32-characters';
afterEach(() => vi.unstubAllEnvs());

function setup(enabled = true, secret = token) {
  const metrics = createMetrics({ enabled, token: secret });
  const app = new Hono();
  app.use('/api/*', metrics.middleware);
  app.get('/api/metrics', metrics.serve);
  app.get('/api/documents/:id', c => c.json({ id: c.req.param('id') }));
  app.get('/api/fail', () => { throw Error('private error'); });
  app.onError((_, c) => c.json({ error: 'failed' }, 502));
  return { app, metrics };
}

it('is absent by default with no metrics registered', async () => {
  const { app, metrics } = setup(false);
  expect((await app.request('/api/metrics', { headers: { Authorization: `Bearer ${token}` } })).status).toBe(404);
  await app.request('/api/documents/example');
  expect(await metrics.registry.getMetricsAsJSON()).toEqual([]);
});

it('requires a strong scrape token or an authenticated admin and prevents caching', async () => {
  const { app } = setup();
  for (const authorization of ['', 'Bearer wrong', 'Basic ' + token]) {
    const r = await app.request('/api/metrics', { headers: { Authorization: authorization } });
    expect(r.status).toBe(401);
    expect(r.headers.get('cache-control')).toBe('no-store');
  }
  for (const headers of [{ Authorization: `Bearer ${token}` }, { cookie: 'admin-session' }]) {
    const r = await app.request('/api/metrics', { headers });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('text/plain');
  }
  expect((await setup(true, 'short').app.request('/api/metrics', { headers: { Authorization: 'Bearer short' } })).status).toBe(401);
  expect((await setup(true, '').app.request('/api/metrics')).status).toBe(401);
});

it('aggregates templates and never exposes request IDs, queries, headers or unknown paths', async () => {
  const { app, metrics } = setup();
  for (let n = 0; n < 40; n++) {
    await app.request(`/api/documents/private-person-${n}?q=private-medicine`, { headers: { Authorization: 'private-secret' } });
    await app.request(`/api/unknown-private-${n}`);
  }
  const text = await metrics.registry.metrics();
  expect(text).toContain('medkit_http_requests_total{method="GET",route="/api/documents/:id",status="200"} 40');
  expect(text).toContain('route="unmatched",status="404"} 40');
  expect(text).not.toMatch(/private-person|private-medicine|private-secret|unknown-private/);
  expect((text.match(/^medkit_http_requests_total\{/gm) ?? []).length).toBe(2);
  expect(text).toContain('medkit_http_handlers_active 0');
});

it('records error status and latency once, and excludes scrapes from business counts', async () => {
  const { app, metrics } = setup();
  expect((await app.request('/api/fail')).status).toBe(502);
  const before = await metrics.registry.getSingleMetricAsString('medkit_http_requests_total');
  for (let n = 0; n < 3; n++) await app.request('/api/metrics', { headers: { Authorization: `Bearer ${token}` } });
  expect(await metrics.registry.getSingleMetricAsString('medkit_http_requests_total')).toBe(before);
  expect(before).toContain('route="/api/fail",status="502"} 1');
  expect(await metrics.registry.getSingleMetricAsString('medkit_http_handler_duration_seconds')).toContain('status="502"} 1');
  expect(await metrics.registry.getSingleMetricAsString('medkit_http_handlers_active')).toContain('medkit_http_handlers_active 0');
});

it('scrape credentials cannot authenticate a business API', async () => {
  vi.stubEnv('AUTH_PASSWORD', 'configured-admin-password');
  vi.stubEnv('AUTH_PASSWORD_HASH', '');
  const { app } = setup();
  app.use('/api/business/*', authMiddleware);
  app.get('/api/business/records', c => c.json({ ok: true }));
  expect((await app.request('/api/business/records', { headers: { Authorization: `Bearer ${token}` } })).status).toBe(401);
});

it('keeps mounted API templates for early auth and handler errors with a production GET fallback', async () => {
  const metrics = createMetrics({ enabled: true, token });
  const app = new Hono();
  app.use('/api/*', metrics.middleware);
  app.use('/api/private/*', c => c.json({ error: 'login' }, 401));
  const child = new Hono();
  child.get('/documents/:id', c => c.json({ error: 'not found' }, 404));
  app.route('/api/knowledge', child);
  app.get('/api/private/records', c => c.json({ ok: true }));
  app.get('/*', c => c.json({ error: 'not found' }, 404));
  await app.request('/api/knowledge/documents/private-id');
  await app.request('/api/private/records');
  const text = await metrics.registry.metrics();
  expect(text).toContain('route="/api/knowledge/documents/:id",status="404"} 1');
  expect(text).toContain('route="/api/private/records",status="401"} 1');
  expect(text).not.toContain('private-id');
});
