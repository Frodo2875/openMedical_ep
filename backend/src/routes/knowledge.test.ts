import Database from 'better-sqlite3';
import { Hono } from 'hono';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { schema } from '../db/schema';
import { initializeKnowledge } from '../knowledge/database';
import { fdaDocument } from '../knowledge/sources';
import { storeDocument } from '../knowledge/repository';
let db: Database.Database;
vi.mock('../db/client', () => ({ getDb: () => db }));
vi.mock('../ai/client', () => ({ callAiJson: vi.fn(async () => ({ parsed: { intent: 'query', fields: ['ingredients', 'warnings'] } })) }));
import { knowledgeRouter } from './knowledge';
import { callAiJson } from '../ai/client';
import { authMiddleware } from '../middleware/auth';
const app = new Hono(); app.route('/knowledge', knowledgeRouter);
const doc = fdaDocument({ set_id: '12345678-1234-1234-1234-123456789abc', openfda: { generic_name: ['IBUPROFEN'] }, active_ingredient: ['ibuprofen 200mg'], warnings: ['Allergy alert'] })!;
beforeEach(() => { db = new Database(':memory:'); db.exec(schema); initializeKnowledge(db); storeDocument(db, doc); vi.clearAllMocks(); });
afterEach(() => { db.close(); vi.unstubAllEnvs(); });
it('protects knowledge endpoints with the existing authentication middleware', async () => {
  vi.stubEnv('AUTH_PASSWORD_HASH', 'configured');
  const protectedApp = new Hono(); protectedApp.use('/api/*', authMiddleware); protectedApp.route('/api/knowledge', knowledgeRouter);
  expect((await protectedApp.request('/api/knowledge/materials')).status).toBe(401);
});
it('uses configured model to select source fields, never its invented medical answer', async () => {
  const res = await app.request('/knowledge/ai-chat', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AI-Api-Key': 'test-only' }, body: JSON.stringify({ text: '布洛芬成分和注意事项', documentIds: [doc.id] }) });
  expect(res.status).toBe(200); const body = await res.json(); expect(body.parser).toBe('model'); expect(body.data.rows[0].cells[0].text).toBe(doc.fields.ingredients); expect(callAiJson).toHaveBeenCalledTimes(1);
});
it('blocks high-risk requests before model credentials or provider call', async () => {
  const res = await app.request('/knowledge/ai-chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: '给我开一个处方' }) });
  expect((await res.json()).data.kind).toBe('boundary'); expect(callAiJson).not.toHaveBeenCalled();
});
it('returns no fabricated facts for unknown IDs and malformed inputs', async () => {
  const res = await app.request('/knowledge/facts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ documentIds: ['invented'] }) });
  expect(res.status).toBe(404); expect((await res.json()).error).toContain('不存在');
});

const searchRequest = (body: unknown) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

it('returns original local evidence without calling the model, linking, or changing documents', async () => {
  const res = await app.request('/knowledge/text-search', searchRequest({ query: 'allergy alert', fields: ['warnings'] }));
  expect(res.status).toBe(200);
  expect((await res.json()).data).toMatchObject({ total: 1, items: [{ document: { id: doc.id, source: doc.source }, hits: [{ field: 'warnings', snippet: doc.fields.warnings }] }] });
  expect(callAiJson).not.toHaveBeenCalled();
  expect(db.prepare('SELECT * FROM knowledge_links').all()).toEqual([]);
  expect(db.prepare('SELECT json FROM knowledge_documents').all()).toEqual([{ json: JSON.stringify(doc) }]);
  expect(db.prepare('SELECT * FROM medicines').all()).toEqual([]);
});

it('protects local text search with existing authentication', async () => {
  vi.stubEnv('AUTH_PASSWORD_HASH', 'configured');
  const protectedApp = new Hono();
  protectedApp.use('/api/*', authMiddleware);
  protectedApp.route('/api/knowledge', knowledgeRouter);
  expect((await protectedApp.request('/api/knowledge/text-search', searchRequest({ query: 'allergy' }))).status).toBe(401);
});

it.each([{ query: '' }, { query: 'a'.repeat(101) }, { query: 'allergy', fields: ['__proto__'] }, { query: 'allergy', source: 'unknown' }, { query: 'allergy', offset: -1 }, { query: 'allergy', limit: 51 }])('rejects invalid text search parameters %j', async body => {
  expect((await app.request('/knowledge/text-search', searchRequest(body))).status).toBe(400);
});

it('treats FTS punctuation and operators as literal query text', async () => {
  const res = await app.request('/knowledge/text-search', searchRequest({ query: '"allergy" OR *' }));
  expect(res.status).toBe(200);
  expect((await res.json()).data.total).toBe(0);
});
