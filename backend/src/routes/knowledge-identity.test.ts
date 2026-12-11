import Database from 'better-sqlite3';
import { Hono } from 'hono';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { callAiJson } from '../ai/client';
import { schema } from '../db/schema';
import { initializeKnowledge } from '../knowledge/database';
import { fdaDocument } from '../knowledge/sources';
import { storeDocument } from '../knowledge/repository';
import { knowledgeRouter } from './knowledge';

let db: Database.Database;
vi.mock('../db/client', () => ({ getDb: () => db }));
vi.mock('../ai/client', () => ({ callAiJson: vi.fn() }));

const app = new Hono();
app.route('/api/knowledge', knowledgeRouter);
const label = fdaDocument({
  set_id: '12345678-1234-1234-1234-123456789abc',
  openfda: { generic_name: ['IBUPROFEN'], dosage_form: ['TABLET'], manufacturer_name: ['甲厂'] },
  active_ingredient: ['Ibuprofen 200 mg per tablet'],
})!;
beforeEach(() => {
  db = new Database(':memory:'); db.exec(schema); initializeKnowledge(db); storeDocument(db, label);
  vi.mocked(callAiJson).mockReset();
});
afterEach(() => db.close());

it.each([
  { route: 'chat', parser: 'local' }, { route: 'ai-chat', parser: 'model' },
  { route: 'ai-chat', parser: 'source-fallback' },
])('returns specific conflicts on $parser', async ({ route, parser }) => {
  if (parser === 'source-fallback') vi.mocked(callAiJson).mockRejectedValueOnce(new Error('provider offline'));
  else vi.mocked(callAiJson).mockResolvedValueOnce({ parsed: { intent: 'query', queries: [{ name: '布洛芬' }] } } as Awaited<ReturnType<typeof callAiJson>>);
  const response = await app.request(`/api/knowledge/${route}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AI-Api-Key': 'test-only' },
    body: JSON.stringify({ text: '乙厂布洛芬胶囊 400mg 的成分', documentIds: [label.id] }),
  });
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result).toMatchObject({ parser, data: { kind: 'clarify', code: 'SOURCE_IDENTITY_MISMATCH', identityIssues: expect.arrayContaining([
    { field: 'strength', reason: 'conflict', requested: '400mg', available: ['200 mg'] },
    { field: 'manufacturer', reason: 'conflict', requested: '乙厂', available: ['甲厂'] },
    { field: 'form', reason: 'conflict', requested: '胶囊', available: ['tablet'] },
  ]) } });
  expect(result.data.message).toMatch(/规格.*厂家.*剂型/u);
  expect(result.data).not.toHaveProperty('rows');
});

it('keeps retrospective text search metadata unchanged when identity evidence is present', async () => {
  const withEvidence = { ...label, id: 'identity-evidence', identityEvidence: { manufacturers: ['甲厂', '乙厂'] } };
  storeDocument(db, withEvidence);
  const response = await app.request('/api/knowledge/text-search', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: 'ibuprofen' }),
  });
  expect(response.status).toBe(200);
  const { data } = await response.json();
  const match = data.items.find((item: { document: { id: string } }) => item.document.id === withEvidence.id);
  expect(match).toMatchObject({ document: { id: withEvidence.id }, hits: [expect.objectContaining({ field: 'ingredients' })] });
  expect(match.document).not.toHaveProperty('identityEvidence');
});
