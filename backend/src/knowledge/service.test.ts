import Database from 'better-sqlite3';
import { beforeEach, afterEach, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { schema } from '../db/schema';
import { initializeInventory } from '../inventory/database';
import { commitOperation, previewOperation } from '../inventory/service';
import { initializeKnowledge } from './database';
import { fdaDocument } from './sources';
import { storeDocument, document } from './repository';
import { link, fingerprint, linkStatus, facts, previewUpload, confirmUpload, history, materials } from './service';
let db: Database.Database;
const d = fdaDocument({ set_id: '12345678-1234-1234-1234-123456789abc', openfda: { generic_name: ['IBUPROFEN'] }, active_ingredient: ['Active ingredient (in each tablet) Ibuprofen 200 mg'], warnings: ['Do not use if allergic.'], drug_interactions: ['Consult a doctor when using anticoagulants.'] })!;
beforeEach(() => { db = new Database(':memory:'); db.exec(schema); initializeInventory(db); initializeKnowledge(db); storeDocument(db, d); db.exec("INSERT INTO medicines(name,spec,quantity,expires_at,location) VALUES('布洛芬片','200mg','10片','2028-12-31','抽屉')"); });
afterEach(() => db.close());
it('requires confirmed current identity to link and invalidates only identity changes via V1', () => {
  const m = linkStatus(db, 1).medicine, fp = fingerprint(m);
  expect(() => link(db, 1, d.id, fp, false)).toThrow('确认');
  expect(link(db, 1, d.id, fp, true).status).toBe('linked');
  const p = previewOperation(db, { type: 'stock', medicineId: 1, mode: 'outbound', amount: '1', unit: '片', reason: '测试出库' });
  commitOperation(db, p.id, true); expect(linkStatus(db, 1).status).toBe('linked');
  const edit = previewOperation(db, { type: 'edit', medicineId: 1, medicine: { ...linkStatus(db, 1).medicine, spec: '400mg' } });
  commitOperation(db, edit.id, true); expect(linkStatus(db, 1).status).toBe('identity_changed');
  expect(() => link(db, 1, d.id, fp, true)).toThrow('已变化');
  expect(() => link(db, 1, d.id, fingerprint(linkStatus(db, 1).medicine), true)).toThrow('不一致');
});
it('does not link unknown brand/form/strength or expired documents', () => {
  db.exec("UPDATE medicines SET brand='未知国产品牌'"); let m = linkStatus(db, 1).medicine;
  expect(() => link(db, 1, d.id, fingerprint(m), true)).toThrow('不一致');
  db.exec("UPDATE medicines SET brand=NULL"); m = linkStatus(db, 1).medicine;
  const old = { ...d, id: 'old', retrievedAt: '2000-01-01T00:00:00Z' }; storeDocument(db, old);
  expect(() => link(db, 1, 'old', fingerprint(m), true)).toThrow('过旧');
});
it('rejects a different strength and missing structured form even with explicit confirmation', () => {
  const batch = linkStatus(db, 1).medicine;
  const wrongStrength = { ...d, id: 'wrong-strength', strength: '400mg' };
  const titleOnlyForm = { ...d, id: 'title-only-form', title: '布洛芬片', form: '' };
  for (const candidate of [wrongStrength, titleOnlyForm]) {
    storeDocument(db, candidate);
    expect(() => link(db, 1, candidate.id, fingerprint(batch), true)).toThrow('不一致');
  }
  expect(db.prepare('SELECT * FROM knowledge_links').all()).toEqual([]);
});
it.each([
  { evidence: { identityEvidence: { forms: ['tablet', 'capsule'] } }, field: '剂型' },
  { evidence: { identityEvidence: { manufacturers: ['甲厂', '乙厂'] } }, field: '厂家' },
  { evidence: { manufacturer: '甲厂 / 乙厂' }, field: '厂家' },
])('does not link a source whose $field is ambiguous', ({ evidence, field }) => {
  const batch = linkStatus(db, 1).medicine;
  const candidate = { ...d, id: 'ambiguous-identity', ...evidence };
  storeDocument(db, candidate);
  expect(() => link(db, 1, candidate.id, fingerprint(batch), true)).toThrow(field);
  expect(db.prepare('SELECT * FROM knowledge_links').all()).toEqual([]);
});
it.each(Array.from({ length: 20 }, (_, n) => n))('compares original fields and source per product without replacing missing facts case %i', n => {
  const other = { ...d, id: `other-${n}`, title: 'Other', fields: { ...d.fields, warnings: `Different warning ${n}`, interactions: '' } }; storeDocument(db, other);
  const before = db.prepare('SELECT * FROM medicines').all(), count = db.prepare('SELECT count(*) n FROM inventory_entries').get();
  const r = facts(db, [d.id, other.id], ['warnings', 'interactions']);
  expect(r.rows[0].cells.map(c => c.text)).toEqual([d.fields.warnings, other.fields.warnings]);
  expect(r.rows[1].cells[1]).toMatchObject({ available: false, source: { sourceId: other.sourceId } });
  expect(db.prepare('SELECT * FROM medicines').all()).toEqual(before); expect(db.prepare('SELECT count(*) n FROM inventory_entries').get()).toEqual(count);
});
it('extracts uploaded text into a review draft and preserves user provenance and missing fields', () => {
  const draft = previewUpload(db, { name: '布洛芬片', form: 'tablet', strength: '200mg', filename: '我的说明书.txt', text: '【成分】布洛芬200mg\n【注意事项】对本品过敏者禁用\n【贮藏】密封保存' });
  expect(materials(db)).toHaveLength(1); expect(draft.fields.interactions).toBe('');
  const input = { ...draft.identity, fields: draft.fields };
  expect(() => confirmUpload(db, draft.id, input, false)).toThrow('确认');
  const doc = confirmUpload(db, draft.id, input, true); expect(doc.source).toBe('user'); expect(doc.url).toBe('');
  expect(link(db, 1, doc.id, fingerprint(linkStatus(db, 1).medicine), true).status).toBe('linked');
  db.exec("UPDATE medicines SET brand='演示国产品牌'");
  const brandedDraft = previewUpload(db, { name: '布洛芬片', brand: '演示国产品牌', form: 'tablet', strength: '200mg', text: '【成分】布洛芬200mg' });
  const brandedDoc = confirmUpload(db, brandedDraft.id, { ...brandedDraft.identity, fields: brandedDraft.fields }, true);
  expect(link(db, 1, brandedDoc.id, fingerprint(linkStatus(db, 1).medicine), true).status).toBe('linked');
  expect(confirmUpload(db, draft.id, input, true).id).toBe(doc.id);
  expect(facts(db, [doc.id], ['interactions']).rows[0].cells[0].available).toBe(false);
  expect(history(db).total).toBeGreaterThan(0);
});
it('rejects empty uploads, unknown fields, duplicate documents and fabricated IDs', () => {
  expect(() => previewUpload(db, { name: '药', text: '' })).toThrow();
  const draft = previewUpload(db, { name: '药', text: '没有结构化字段' });
  expect(() => confirmUpload(db, draft.id, { name: '药', fields: draft.fields }, true)).toThrow('空资料');
  expect(() => facts(db, [d.id, d.id])).toThrow(); expect(() => facts(db, ['invented'])).toThrow('不存在');
  expect(() => facts(db, [d.id], ['__proto__' as any])).toThrow('字段');
});
it('preserves old inventory, knowledge associations and immutable versions across file restart and backup', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'v3-persistence-')); let file: Database.Database | undefined;
  try {
    const p = path.join(dir, 'old.db'); file = new Database(p); file.exec(schema); file.exec("INSERT INTO medicines(name,spec,quantity) VALUES('布洛芬片','200mg','大概半盒')");
    initializeKnowledge(file); initializeKnowledge(file); storeDocument(file, d); link(file, 1, d.id, fingerprint(linkStatus(file, 1).medicine), true);
    await file.backup(path.join(dir, 'backup.db')); file.close(); file = new Database(path.join(dir, 'backup.db')); initializeKnowledge(file);
    expect(linkStatus(file, 1).status).toBe('linked'); expect(linkStatus(file, 1).medicine.quantity).toBe('大概半盒'); expect(document(file, d.id).fields).toEqual(d.fields);
    expect(file.pragma('integrity_check', { simple: true })).toBe('ok');
  } finally { file?.close(); await rm(dir, { recursive: true, force: true }); }
});
