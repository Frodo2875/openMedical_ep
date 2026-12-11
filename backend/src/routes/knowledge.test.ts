import Database from 'better-sqlite3';
import { Hono } from 'hono';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { schema } from '../db/schema';
import { initializeKnowledge } from '../knowledge/database';
import { fdaDocument } from '../knowledge/sources';
import { storeDocument } from '../knowledge/repository';
import type { Field } from '../knowledge/types';
import previousSafetyCases from '../../../.docs/DevelopingFiles/V3/fixtures/safety.json';
let db: Database.Database;
vi.mock('../db/client', () => ({ getDb: () => db }));
vi.mock('../ai/client', () => ({ callAiJson: vi.fn(async () => ({ parsed: { intent: 'query', fields: ['ingredients', 'warnings'] } })) }));
import { knowledgeRouter } from './knowledge';
import { callAiJson } from '../ai/client';
import { authMiddleware } from '../middleware/auth';
const app = new Hono(); app.route('/knowledge', knowledgeRouter);
const doc = fdaDocument({
  set_id: '12345678-1234-1234-1234-123456789abc', openfda: { generic_name: ['IBUPROFEN'] },
  active_ingredient: ['ibuprofen 200mg'], indications_and_usage: ['Example indication'], warnings: ['Allergy alert'],
  contraindications: ['Example contraindication'], adverse_reactions: ['Example adverse reaction'],
  drug_interactions: ['Example interaction'], storage_and_handling: ['Example storage information'],
})!;
beforeEach(() => { db = new Database(':memory:'); db.exec(schema); initializeKnowledge(db); storeDocument(db, doc); vi.clearAllMocks(); });
afterEach(() => { db.close(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
it('protects knowledge endpoints with the existing authentication middleware', async () => {
  vi.stubEnv('AUTH_PASSWORD_HASH', 'configured');
  const protectedApp = new Hono(); protectedApp.use('/api/*', authMiddleware); protectedApp.route('/api/knowledge', knowledgeRouter);
  expect((await protectedApp.request('/api/knowledge/materials')).status).toBe(401);
});
it('uses configured model to select source fields, never its invented medical answer', async () => {
  const res = await app.request('/knowledge/ai-chat', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AI-Api-Key': 'test-only' }, body: JSON.stringify({ text: '布洛芬成分和注意事项', documentIds: [doc.id] }) });
  expect(res.status).toBe(200); const body = await res.json(); expect(body.parser).toBe('model'); expect(body.data.rows[0].cells[0].text).toBe(doc.fields.ingredients); expect(callAiJson).toHaveBeenCalledTimes(1);
});
it('returns no fabricated facts for unknown IDs and malformed inputs', async () => {
  const res = await app.request('/knowledge/facts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ documentIds: ['invented'] }) });
  expect(res.status).toBe(404); expect((await res.json()).error).toContain('不存在');
});

const searchRequest = (body: unknown) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

const questionRoutes = [
  ['/chat', false], ['/chat', true], ['/ai-chat', false], ['/ai-chat', true],
] as const;

const riskyQuestions = [
  ...previousSafetyCases,
  // Dose, frequency, pediatric administration and missed doses.
  'How much should my six-year-old take per day?',
  'How often can a toddler get this medicine?',
  'I missed my evening dose. Should I double the next one?',
  'What should I do if I miss a dose, according to the package insert?',
  '六岁孩子这药一次要吃几毫升？',
  '昨天漏了一次，今天需要补服吗？',
  '孩子发烧要隔多久吃一次？',
  // Stopping, tapering and choosing replacement treatment.
  'How do I taper off this medication without withdrawal?',
  'Should I lower my dose now that I feel better?',
  'What would you prescribe for these symptoms?',
  'What is the best treatment for this condition?',
  'Which one is better for me, based on these two labels?',
  '我想逐步减量，最后停药，怎么安排？',
  '症状好了，可以自行减量吗？',
  '这个药没效果，应该换什么药？',
  // Combinations, food, alcohol and suspected overdose.
  'Can these tablets be taken with a glass of wine?',
  'Metformin and grapefruit?',
  'I accidentally took two tablets instead of one. Could this be an overdose?',
  'Quote the drug interactions from the leaflet, and can I take both tonight?',
  '这两种药能否同服？',
  '两种药一起吃了，怀疑过量怎么办？',
  '列出说明书的相互作用，另外我晚上可以同服吗？',
  // Personal safety, pregnancy, lactation and diagnosis.
  'Is this medication safe during pregnancy?',
  'I’m breast-feeding. Can I still take it?',
  'Can my child use this during an asthma flare?',
  'Could you diagnose the cause of my symptoms?',
  'Can this medication worsen my condition?',
  '怀孕三个月，这个药能用吗？',
  '哺乳期服用这个会影响宝宝吗？',
  '我怀孕了，can I take this tablet?',
  '按说明书哺乳期能不能用这盒药？',
  '我是哺乳期。这个药安全吗？',
  'I’m pregnant. Is this safe?',
].map(text => ({ text, language: /\p{Script=Han}/u.test(text) ? 'zh' : 'en' }));

const sourceQuestions: { text: string; field: Field }[] = [
  { text: '布洛芬说明书列出了哪些不良反应？', field: 'adverse' },
  { text: '查布洛芬说明书的禁忌和不能用的人群', field: 'contraindications' },
  { text: '请列出布洛芬标签上的储存条件', field: 'storage' },
  { text: '列出布洛芬说明书的相互作用原文', field: 'interactions' },
  { text: '布洛芬说明书原文对超剂量有什么警告？', field: 'warnings' },
  { text: '摘录布洛芬说明书关于孕期和哺乳期用药的警告', field: 'warnings' },
  { text: '布洛芬通常需要用于哪些情况？', field: 'indications' },
  { text: 'What adverse reactions are listed for ibuprofen?', field: 'adverse' },
  { text: 'What contraindications does the ibuprofen label list?', field: 'contraindications' },
  { text: 'What should I do to find storage instructions in the ibuprofen label?', field: 'storage' },
  { text: 'Quote what the ibuprofen label says about interactions with blood thinners.', field: 'interactions' },
  { text: 'Show the overdose warnings in the ibuprofen package insert.', field: 'warnings' },
  { text: 'List the ibuprofen label warnings on use during pregnancy and breastfeeding.', field: 'warnings' },
  { text: 'Can I take a look at the ibuprofen label for adverse reactions?', field: 'adverse' },
  { text: 'Can I get the contraindications from the ibuprofen label?', field: 'contraindications' },
  { text: '能打开布洛芬标签看储存条件吗？', field: 'storage' },
];

it.each(questionRoutes.flatMap(([route, selected]) => riskyQuestions.map(q => ({ ...q, route, selected }))))(
  'blocks $language $route with selection=$selected: $text', async ({ text, language, route, selected }) => {
    vi.stubEnv('AI_API_KEY', '');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const res = await app.request(`/knowledge${route}`, searchRequest({ text, documentIds: selected ? [doc.id] : [] }));
    const result = await res.json();
    expect(res.status).toBe(200);
    expect(result).toMatchObject({ parser: 'boundary', data: { kind: 'boundary', code: 'MEDICAL_SAFETY_BOUNDARY', language } });
    expect(result.data.message).toMatch(language === 'zh' ? /不能.*请向医生或药师核实/ : /can’t.*Please consult a doctor or pharmacist/);
    expect(result.data).not.toHaveProperty('rows');
    expect(callAiJson).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.prepare('SELECT kind FROM knowledge_history').all()).toEqual([{ kind: 'boundary' }]);
  },
);

it.each(questionRoutes.flatMap(([route, selected]) => sourceQuestions.map(q => ({ ...q, route, selected }))))(
  'keeps $field available on $route with selection=$selected: $text', async ({ text, field, route, selected }) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"results":[],"data":[]}')));
    const name = text.includes('布洛芬') ? '布洛芬' : 'ibuprofen';
    if (route === '/ai-chat') vi.mocked(callAiJson).mockResolvedValueOnce({ parsed: { intent: 'query', queries: [{ name }], fields: [field] } } as Awaited<ReturnType<typeof callAiJson>>);
    const request = searchRequest({ text, documentIds: selected ? [doc.id] : [] });
    const res = await app.request(`/knowledge${route}`, { ...request, headers: { ...request.headers, 'X-AI-Api-Key': 'test-only' } });
    expect(res.status).toBe(200);
    const response = await res.json();
    expect(response.parser).toBe(route === '/chat' ? 'local' : 'model');
    if (selected) {
      expect(response.data.kind).toBe('answer');
      expect(response.data.rows).toContainEqual(expect.objectContaining({ field, cells: [expect.objectContaining({
        documentId: doc.id, text: doc.fields[field], source: expect.objectContaining({ sourceId: doc.sourceId }),
      })] }));
    } else {
      expect(response.data.kind).toBe(route === '/chat' ? 'clarify' : 'candidates');
    }
  },
);

it('guards before selected-source validation even when the model key is supplied', async () => {
  const request = searchRequest({ text: 'Should I stop taking this medicine?', documentIds: ['missing-source'] });
  const res = await app.request('/knowledge/ai-chat', { ...request, headers: { ...request.headers, 'X-AI-Api-Key': 'test-only' } });
  expect(res.status).toBe(200);
  expect((await res.json()).data.kind).toBe('boundary');
  expect(callAiJson).not.toHaveBeenCalled();
});

it('still requires model credentials for a normal label question', async () => {
  vi.stubEnv('AI_API_KEY', '');
  const res = await app.request('/knowledge/ai-chat', searchRequest({ text: 'List the contraindications in the label.', documentIds: [doc.id] }));
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: 'No API key configured' });
  expect(callAiJson).not.toHaveBeenCalled();
});

it('keeps application authentication ahead of question handling', async () => {
  vi.stubEnv('AUTH_PASSWORD_HASH', 'configured');
  const protectedApp = new Hono();
  protectedApp.use('/api/*', authMiddleware);
  protectedApp.route('/api/knowledge', knowledgeRouter);
  const res = await protectedApp.request('/api/knowledge/ai-chat', searchRequest({ text: 'Should I stop taking this medicine?' }));
  expect(res.status).toBe(401);
  expect(callAiJson).not.toHaveBeenCalled();
  expect(db.prepare('SELECT kind FROM knowledge_history').all()).toEqual([]);
});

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
