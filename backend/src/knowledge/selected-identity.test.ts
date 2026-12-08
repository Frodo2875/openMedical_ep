import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { schema } from '../db/schema';
import { initializeKnowledge } from './database';
import { fdaDocument } from './sources';
import { storeDocument } from './repository';
import { answer } from './conversation';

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
