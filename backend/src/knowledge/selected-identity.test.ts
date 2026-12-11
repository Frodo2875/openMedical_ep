import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { schema } from '../db/schema';
import { initializeKnowledge } from './database';
import { fdaDocument, versionDocument } from './sources';
import { storeDocument } from './repository';
import { answer, localPlan } from './conversation';
import type { Document } from './types';

let db: Database.Database;
let id: string;
beforeEach(() => {
  db = new Database(':memory:');
  db.exec(schema);
  initializeKnowledge(db);
  const doc = fdaDocument({
    set_id: '12345678-1234-1234-1234-123456789abc',
    openfda: { generic_name: ['IBUPROFEN'], brand_name: ['Advil'], manufacturer_name: ['Example'] },
    active_ingredient: ['Active ingredient (in each tablet) Ibuprofen 200 mg'],
  })!;
  id = doc.id;
  storeDocument(db, doc);
});
afterEach(() => db.close());

it.each([
  { strength: '400mg' }, { form: 'capsule' }, { ingredient: 'aspirin' },
  { manufacturer: 'Other' }, { brand: 'Other' },
])('asks for clarification when selected-source identity conflicts: %j', async identity => {
  const result = await answer(db, '布洛芬的成分', {
    intent: 'query', queries: [{ name: '布洛芬', ...identity }], fields: ['ingredients'],
  }, [id]);
  expect(result.kind).toBe('clarify');
  expect(result).toHaveProperty('code', 'SOURCE_IDENTITY_MISMATCH');
});

it('accepts matching normalized strength and form', async () => {
  expect((await answer(db, '布洛芬片的成分', {
    intent: 'query', queries: [{ name: '布洛芬片', strength: '0.2g', form: '片' }],
  }, [id])).kind).toBe('answer');
});

it('does not discard a conflicting identity during model-structure fallback', async () => {
  expect((await answer(db, '布洛芬的成分', {
    intent: 'clarify', queries: [{ name: '布洛芬', strength: '400mg' }],
  }, [id])).kind).toBe('clarify');
});

it.each([null, {}, { name: 1 }, { name: '布洛芬', strength: 200 }])('handles malformed parsed identity without throwing: %j', async query => {
  expect((await answer(db, '布洛芬的成分', { intent: 'query', queries: [query] }, [id])).kind).toBe('clarify');
});

it('asks for clarification if the selected source lacks the requested form', async () => {
  const unknown = fdaDocument({ set_id: '12345678-1234-1234-1234-123456789abc',
    openfda: { generic_name: ['IBUPROFEN'] }, active_ingredient: ['Ibuprofen 200 mg'] })!;
  storeDocument(db, unknown);
  expect((await answer(db, '布洛芬的成分', {
    intent: 'query', queries: [{ name: '布洛芬', form: 'tablet' }],
  }, [unknown.id])).kind).toBe('clarify');
});

function label(title: string, overrides: Partial<Omit<Document, 'id'>> = {}) {
  const doc = versionDocument({ title, source: 'user', sourceId: `fixture-${title}`, url: '', region: '隔离夹具', names: [title],
    ingredient: '', form: '', strength: '', manufacturer: '', updated: '', version: '1', retrievedAt: '2026-12-11T00:00:00Z',
    fields: { ingredients: '第一种规格的原文字段。另一种规格的原文字段。', indications: '适应证夹具。', contraindications: '禁忌夹具。', warnings: '', adverse: '', interactions: '', storage: '' },
    ...overrides });
  storeDocument(db, doc);
  return doc;
}

it.each([
  { title: '二甲双胍格列本脲胶囊', text: '二甲双胍格列本脲胶囊的禁忌', field: 'contraindications' },
  { title: '二甲双胍格列本脲片', text: '二甲双胍格列本脲片的适应证', field: 'indications' },
  { title: '醋酸氢化可的松片', text: '醋酸氢化可的松片的禁忌', field: 'contraindications' },
  { title: 'acetaminophen + codeine', text: 'How much acetaminophen is in acetaminophen and codeine?', field: 'ingredients' },
] as const)('quotes the selected original field for $title', async ({ title, text, field }) => {
  const doc = label(title);
  for (const plan of [localPlan(text), { intent: 'query', queries: [{ name: title }], fields: [field] }]) {
    const result = await answer(db, text, plan, [doc.id]);
    expect(result).toMatchObject({ kind: 'answer', documents: [expect.objectContaining({ id: doc.id })] });
    expect(result).toHaveProperty('rows', expect.arrayContaining([expect.objectContaining({ field, cells: [expect.objectContaining({
      text: doc.fields[field], source: expect.objectContaining({ sourceId: doc.sourceId }),
    })] })]));
  }
});

it.each([
  { title: '布洛芬片', text: '布洛芬片400 mg的成分', source: { strength: '200 mg' }, field: 'strength', reason: 'conflict', message: '规格' },
  { title: '布洛芬片', text: '布洛芬片400 mg的成分', source: {}, field: 'strength', reason: 'missing', message: '规格' },
  { title: '布洛芬片', text: '乙厂布洛芬片的成分', source: { manufacturer: '甲厂' }, field: 'manufacturer', reason: 'conflict', message: '厂家' },
  { title: '布洛芬片', text: '厂家：乙厂，布洛芬片的成分', source: {}, field: 'manufacturer', reason: 'missing', message: '厂家' },
  { title: '布洛芬片', text: '布洛芬胶囊的成分', source: {}, field: 'form', reason: 'conflict', message: '剂型' },
  { title: '布洛芬', text: '布洛芬胶囊的成分', source: {}, field: 'form', reason: 'missing', message: '剂型' },
  { title: '布洛芬缓释片', text: '布洛芬普通片的成分', source: {}, field: 'form', reason: 'conflict', message: '剂型' },
  { title: '氢化可的松片', text: '醋酸氢化可的松片的禁忌', source: {}, field: 'salt', reason: 'missing', message: '盐型' },
  { title: '醋酸氢化可的松片', text: '盐酸氢化可的松片的禁忌', source: {}, field: 'salt', reason: 'conflict', message: '盐型' },
  { title: '盐酸二甲双胍缓释片', text: '盐酸二甲双胍缓释片（Ⅱ）的禁忌', source: {}, field: 'model', reason: 'missing', message: '型号' },
  { title: '盐酸二甲双胍缓释片（Ⅰ）', text: '盐酸二甲双胍缓释片（Ⅱ）的禁忌', source: {}, field: 'model', reason: 'conflict', message: '型号' },
  { title: '二甲双胍格列本脲片', text: '二甲双胍格列本脲片 500mg/5mg 的成分', source: { strength: '500mg/2.5mg' }, field: 'strength', reason: 'conflict', message: '规格' },
  { title: '二甲双胍格列本脲片', text: '二甲双胍片的成分', source: {}, field: 'name', reason: 'conflict', message: '名称' },
  { title: '二甲双胍片', text: '二甲双胍格列本脲片的成分', source: {}, field: 'name', reason: 'conflict', message: '名称' },
  { title: '二甲双胍格列本脲片', text: '格列本脲片的成分', source: {}, field: 'name', reason: 'conflict', message: '名称' },
])('asks about $field ($reason) for $text even when the model omits it', async ({ title, source, text, field, reason, message }) => {
  const doc = label(title, source);
  for (const plan of [localPlan(text), { intent: 'query', queries: [], fields: ['ingredients'] }, { intent: 'clarify', queries: [] }]) {
    const result = await answer(db, text, plan, [doc.id]);
    expect(result).toMatchObject({ kind: 'clarify', code: 'SOURCE_IDENTITY_MISMATCH', identityIssues: expect.arrayContaining([expect.objectContaining({ field, reason })]) });
    expect(result.message).toContain(message);
    expect(result).not.toHaveProperty('rows');
  }
});

it('clarifies ambiguous selected candidates and only quotes the explicitly matching source', async () => {
  const first = label('布洛芬片', { form: '片', manufacturer: '甲厂', strength: '200mg' });
  const second = label('布洛芬胶囊', { form: '胶囊', manufacturer: '乙厂', strength: '400mg' });
  const ids = [first.id, second.id];
  const question = '布洛芬的成分';
  expect(await answer(db, question, localPlan(question), ids)).toMatchObject({ kind: 'clarify', identityIssues: expect.arrayContaining(
    ['manufacturer', 'strength', 'form'].map(field => expect.objectContaining({ field, reason: 'ambiguous' }))) });
  const exact = '甲厂布洛芬片200mg的成分';
  expect(await answer(db, exact, localPlan(exact), ids)).toMatchObject({ kind: 'answer', documents: [expect.objectContaining({ id: first.id })] });
  const impossible = '甲厂布洛芬片400mg的成分';
  expect(await answer(db, impossible, localPlan(impossible), ids)).toMatchObject({ kind: 'clarify', identityIssues: expect.arrayContaining([expect.objectContaining({ field: 'strength' })]) });
});

it('requires an independently mentioned medicine to have its own matching label', async () => {
  const compound = label('acetaminophen + codeine');
  const text = 'Compare acetaminophen and codeine adverse reactions.';
  expect(await answer(db, text, localPlan(text), [compound.id])).toMatchObject({ kind: 'clarify', identityIssues: expect.arrayContaining([expect.objectContaining({ field: 'name' })]) });
});

it('keeps each selected strength matched when a comparison names both explicitly', async () => {
  const first = label('布洛芬片', { strength: '200mg' });
  const second = label('布洛芬片', { strength: '400mg' });
  const text = '比较布洛芬片200mg和布洛芬片400mg的成分';
  const plan = { intent: 'compare', queries: [{ name: '布洛芬' }], fields: ['ingredients'] };
  expect(await answer(db, text, plan, [first.id, second.id])).toMatchObject({ kind: 'answer', documents: [
    expect.objectContaining({ id: first.id }), expect.objectContaining({ id: second.id }),
  ] });
});
