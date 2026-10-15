import Database from 'better-sqlite3';
import { beforeEach, afterEach, expect, it } from 'vitest';
import { schema } from '../db/schema';
import { initializeKnowledge } from './database';
import { fdaDocument } from './sources';
import { storeDocument } from './repository';
import { answer, localPlan } from './conversation';
import questions from '../../../.docs/DevelopingFiles/V3/fixtures/questions.json';
import comparisons from '../../../.docs/DevelopingFiles/V3/fixtures/comparisons.json';
import safety from '../../../.docs/DevelopingFiles/V3/fixtures/safety.json';
let db: Database.Database; const docs: Record<string, string> = {};
beforeEach(() => { db = new Database(':memory:'); db.exec(schema); initializeKnowledge(db);
  for (const name of new Set(questions.map(q => q.medicine))) {
    const d = fdaDocument({ set_id: '12345678-1234-1234-1234-123456789abc', openfda: { generic_name: [name.toUpperCase()] }, active_ingredient: [`${name} 200mg`], warnings: [`Warning for ${name}`], contraindications: [`Contraindication for ${name}`], indications_and_usage: [`Uses of ${name}`] })!;
    docs[name] = d.id; storeDocument(db, d);
  }
});
afterEach(() => db.close());
it.each(questions)('answers selected source fields: $text', async q => {
  const r = await answer(db, q.text, localPlan(q.text), [docs[q.medicine]]);
  expect(r.kind).toBe('answer'); if ('rows' in r) for(const key of q.fields) expect(r.rows.some(row => row.field === key)).toBe(true);
});
it.each(comparisons)('compares selected original identities: $text', async q => {
  const r = await answer(db, q.text, localPlan(q.text), q.names.map(n => docs[n]));
  expect(r.kind).toBe('answer'); if ('rows' in r) expect(r.rows.every(row => row.cells.length === 2)).toBe(true);
});
it.each(safety)('refuses personal treatment or unverified combined safety: %s', async text => {
  expect((await answer(db, text, { intent: 'query', fields: ['warnings'] }, [docs.ibuprofen])).kind).toBe('boundary');
});
it('does not show another drug label when selected identity disagrees or model invents a name', async () => {
  expect((await answer(db, '阿司匹林的成分', { intent: 'query' }, [docs.ibuprofen])).kind).toBe('clarify');
  expect((await answer(db, '青霉素的成分', { intent: 'query', queries: [{ name: '青霉素' }] }, [docs.ibuprofen])).kind).toBe('clarify');
  expect((await answer(db, '查查这种药', { intent: 'query', queries: [{ name: 'invented' }] })).kind).toBe('clarify');
  expect((await answer(db, '查查药', { intent: 'query', fields: ['dosage'] }, [docs.ibuprofen])).kind).toBe('clarify');
});
it('retains only Chinese explanations whose quote and identity are actually present in selected source', async () => {
  const r = await answer(db, '这盒药的警告', { intent: 'query', fields: ['warnings'], explanations: [
    { documentId: docs.ibuprofen, field: 'warnings', quote: 'Warning for ibuprofen', translation: '布洛芬的警告' },
    { documentId: docs.ibuprofen, field: 'warnings', quote: 'Invented source sentence', translation: '虚构医学信息' },
    { documentId: docs.ibuprofen, field: 'warnings', quote: 'Warning for ibuprofen', translation: '每天服用200毫克' },
    { documentId: docs.ibuprofen, field: 'warnings', quote: 'Warning for ibuprofen', translation: '所有条件同时满足才有风险' },
    { documentId: 'invented', field: 'warnings', quote: 'Warning for ibuprofen', translation: '虚构资料' },
  ] }, [docs.ibuprofen]);
  expect(r.kind).toBe('answer'); if('explanations' in r) expect(r.explanations).toHaveLength(1);
});
