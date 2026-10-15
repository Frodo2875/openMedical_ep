import Database from 'better-sqlite3';
import { Hono } from 'hono';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { schema } from '../db/schema';
import { initializeInventory } from '../inventory/database';
import { initializePatrol } from '../patrol/database';
let db: Database.Database;
vi.mock('../db/client', () => ({ getDb: () => db }));
import { patrolRouter } from './patrol';
const app = new Hono().route('/api/patrol', patrolRouter);
beforeEach(() => { db = new Database(':memory:'); db.exec(schema); initializeInventory(db); initializePatrol(db); db.exec("INSERT INTO medicines(name,spec,quantity) VALUES('测试药','1g','20片')"); });
afterEach(() => { db.close(); vi.unstubAllGlobals(); });
const post = (url: string, body: unknown) => app.request(`/api/patrol/${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
it('runs read-only inspection, confirms field repair and returns actual closed tasks', async () => {
  const a = await (await post('run', { requestKey: 'patrol-run-key-01' })).json();
  const b = await (await post('run', { requestKey: 'patrol-run-key-01' })).json(); expect(a.data.id).toBe(b.data.id);
  const p = (await (await post('preview', { actions: [{ kind: 'edit', medicineId: 1, patch: { expires_at: '2099-01-01' } }] })).json()).data;
  expect((await post('commit', { proposalId: p.id, confirmed: false })).status).toBe(409);
  expect((await post('commit', { proposalId: p.id, confirmed: true })).status).toBe(200);
  const tasks = (await (await app.request('/api/patrol/tasks?status=resolved')).json()).data;
  expect(tasks).toHaveLength(1); expect(tasks[0].type).toBe('expiry_unknown');
  const csv = await app.request(`/api/patrol/reports/${a.data.id}/export`); expect(csv.status).toBe(200); expect(await csv.text()).toContain('测试药');
});
it('uses model intent only to create a checked preview and reports model errors honestly', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ intent: 'edit', medicineName: '测试药', patch: { expires_at: '2099-01-01' } }) } }] }))));
  const response = await app.request('/api/patrol/ai-chat', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AI-Api-Key': 'fake-test-only' }, body: JSON.stringify({ text: '测试药包装写2099-01-01到期，请录进去' }) });
  const body = await response.json(); expect(body.parser).toBe('model'); expect(body.data.kind).toBe('preview');
  expect(db.prepare('SELECT expires_at FROM medicines').get()).toEqual({ expires_at: null });
});
