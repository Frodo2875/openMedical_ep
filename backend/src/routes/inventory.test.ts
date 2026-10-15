import Database from 'better-sqlite3';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { schema } from '../db/schema';
let db: Database.Database;
vi.mock('../db/client', () => ({ getDb: () => db }));
import { inventoryRouter } from './inventory';
import { medicinesRouter } from './medicines';
const app = new Hono().route('/api/inventory', inventoryRouter).route('/api/medicines', medicinesRouter);
beforeEach(() => { db = new Database(':memory:'); db.exec(schema); db.exec("INSERT INTO medicines(name,quantity) VALUES('布洛芬','20片')"); });
afterEach(() => { vi.unstubAllGlobals(); db.close(); });
async function post(path: string, body: unknown) {
  return app.request(`/api/inventory/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}
describe('inventory HTTP contract', () => {
  it('previews, requires confirmation, commits and replays without duplicate writes', async () => {
    const preview = await post('preview', { command: { type: 'stock', medicineId: 1, mode: 'outbound', amount: '2', unit: '片', reason: '丢弃' } });
    expect(preview.status).toBe(200);
    const { data: p } = await preview.json();
    expect((await post('commit', { proposalId: p.id, confirmed: false })).status).toBe(409);
    const success = await post('commit', { proposalId: p.id, confirmed: true });
    expect((await success.json()).data.medicine.quantity).toBe('18片');
    expect((await post('commit', { proposalId: p.id, confirmed: true })).status).toBe(200);
    const history = await app.request('/api/inventory/history?medicineId=1&type=outbound');
    expect((await history.json()).data.total).toBe(1);
    const csv = await app.request('/api/inventory/export?medicineId=1');
    expect(csv.headers.get('content-type')).toContain('text/csv');
    expect(await csv.text()).toContain('丢弃');
  });
  it('rejects old write entry points without a preview token', async () => {
    for (const [route, method, body] of [
      ['/api/medicines', 'POST', { name: 'new' }],
      ['/api/medicines/1', 'PUT', { name: '布洛芬', quantity: '1片' }],
      ['/api/medicines/1', 'DELETE', undefined],
      ['/api/medicines/import', 'POST', { medicines: [{ name: 'new' }] }],
    ] as const) {
      const response = await app.request(route, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      expect(response.status).toBe(409);
    }
    expect(db.prepare('SELECT quantity FROM medicines WHERE id=1').get()).toEqual({ quantity: '20片' });
  });
  it('rejects malformed previews and history filters without 500s', async () => {
    expect((await post('preview', { command: { type: 'stock', medicineId: 1, mode: 'outbound', amount: '50', unit: '片', reason: '使用' } })).status).toBe(400);
    expect((await app.request('/api/inventory/history?limit=-1')).status).toBe(400);
  });
  it('uses optional model proposals through the same confirmation gate', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: {
      content: JSON.stringify({ medicineName: '布洛芬', mode: 'inbound', amount: '2', unit: '片', reason: '补充库存' }),
    } }] }), { headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const response = await app.request('/api/inventory/ai-chat', { method: 'POST', headers: {
      'Content-Type': 'application/json', 'X-AI-Api-Key': 'fake-test-key', 'X-AI-Base-Url': 'https://provider.test', 'X-AI-Model': 'test-model',
    }, body: JSON.stringify({ text: '布洛芬库存添上二片，事由购置' }) });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.parser).toBe('model');
    expect(body.data.kind).toBe('preview'); expect(body.data.preview.after).toBe('22片');
    expect(body.data.preview.command.reason).toBe('购置');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(db.prepare('SELECT quantity FROM medicines WHERE id=1').get()).toEqual({ quantity: '20片' });
  });
});
