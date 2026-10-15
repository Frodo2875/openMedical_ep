import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { schema } from '../db/schema';
import cases from '../../../.docs/DevelopingFiles/fixtures/v1-nl-cases.json';
import { interpretInventory, modelInventoryProposal } from './conversation';
import { commitOperation, getHistory, previewOperation } from './service';
let db: Database.Database;
beforeEach(() => {
  db = new Database(':memory:'); db.exec(schema);
  db.exec("INSERT INTO medicines(name,quantity,spec,expires_at) VALUES('布洛芬','20片','300mg','2028-06-01'),('维生素C','10片','100mg','2029-01-01')");
  db.exec("INSERT INTO app_settings VALUES('timezone','Asia/Shanghai')");
});
afterEach(() => db.close());

describe('predeclared offline natural-language acceptance cases', () => {
  it.each(cases)('$text -> $kind', fixture => {
    if (fixture.duplicate) db.exec("INSERT INTO medicines(name,quantity,spec,expires_at) VALUES('布洛芬','5粒','200mg','2029-01-01')");
    if (fixture.seedCorrection) commitOperation(db, previewOperation(db, {
      type: 'stock', medicineId: 1, mode: 'outbound', amount: '2', unit: '片', reason: '使用',
    }).id, true);
    const before = JSON.stringify(db.prepare('SELECT * FROM medicines').all());
    if (fixture.kind === 'error') {
      expect(() => interpretInventory(db, fixture.text)).toThrow(fixture.error);
      expect(JSON.stringify(db.prepare('SELECT * FROM medicines').all())).toBe(before);
      return;
    }
    const result = interpretInventory(db, fixture.text);
    expect(result.kind).toBe(fixture.kind);
    expect(JSON.stringify(db.prepare('SELECT * FROM medicines').all())).toBe(before);
    if (result.kind === 'preview') {
      const command = result.preview.command;
      expect(command.type === 'stock' ? command.mode : command.type).toBe(fixture.mode);
      expect(result.preview.after).toBe(fixture.after);
      const committed = commitOperation(db, result.preview.id, true);
      if (fixture.mode === 'delete') expect(committed.deleted).toBe(true);
      else expect(committed.medicine?.quantity).toBe(fixture.after);
      expect(committed.entries.length).toBeGreaterThan(0);
      expect(committed.entries[0].source).toBe('agent');
    }
  });
});

describe('ambiguity and model boundary', () => {
  it('preserves an explicit reason and does not equate an unspecified outbound with medication', () => {
    const result = interpretInventory(db, '布洛芬出库2片，原因是送给亲友');
    if (result.kind !== 'preview') throw new Error('preview required');
    expect(result.preview.command).toMatchObject({ reason: '送给亲友' });
    const neutral = interpretInventory(db, '布洛芬出库2片');
    if (neutral.kind !== 'preview') throw new Error('preview required');
    expect(neutral.preview.command).toMatchObject({ reason: '出库（未说明用途）' });
    const explained = interpretInventory(db, '布洛芬出库2片，原因是上次购买5片用于转赠');
    if (explained.kind !== 'preview') throw new Error('preview required');
    expect(explained.preview.command).toMatchObject({ mode: 'outbound', amount: '2', reason: '上次购买5片用于转赠' });
  });
  it('asks for missing model reasons and rejects quantities invented by the model', () => {
    const value = { medicineName: '布洛芬', mode: 'outbound', amount: '2', unit: '片' };
    expect(modelInventoryProposal(db, value, 1, undefined, '布洛芬拿走2片').kind).toBe('clarify');
    expect(modelInventoryProposal(db, { ...value, reason: '转赠', amount: '3' }, 1, undefined, '布洛芬拿走2片，事由转赠').kind).toBe('clarify');
    expect(modelInventoryProposal(db, { ...value, reason: '服药' }, 1, undefined, '布洛芬拿走2片').kind).toBe('clarify');
    expect(modelInventoryProposal(db, { ...value, reason: '转赠' }, 1, undefined, '布洛芬拿走-2片，事由转赠').kind).toBe('clarify');
    expect(modelInventoryProposal(db, { ...value, reason: '转赠', amount: '1.001' }, 1, undefined, '布洛芬拿走1.001片，事由转赠').kind).toBe('preview');
    expect(db.prepare('SELECT quantity FROM medicines WHERE id=1').get()).toEqual({ quantity: '20片' });
  });
  it('supports explicit independent new batches from model output without guessing missing fields', () => {
    const value = { medicineName: '阿莫西林', mode: 'create', amount: '20', unit: '粒', spec: '250mg', expiresAt: '2028-06-01' };
    const raw = '全新一批阿莫西林，规格250mg，20粒，到期2028-06-01';
    expect(modelInventoryProposal(db, value, undefined, undefined, raw).kind).toBe('preview');
    expect(modelInventoryProposal(db, value, undefined, undefined, '全新一批阿莫西林20粒').kind).toBe('clarify');
  });
  it('applies model history dates/type and validates invalid filters', () => {
    const result = modelInventoryProposal(db, { medicineName: '布洛芬', mode: 'history', from: '2026-10-01', to: '2026-10-15', historyType: 'outbound' });
    expect(result.kind).toBe('history');
    if (result.kind === 'history') expect(result.filter).toMatchObject({ from: '2026-10-01', to: '2026-10-15', type: 'outbound' });
    expect(() => modelInventoryProposal(db, { medicineName: '布洛芬', mode: 'history', from: 'bad-date' })).toThrow();
    const raw = '布洛芬最近30天的扣账';
    const local = interpretInventory(db, '布洛芬最近30天历史');
    const fromModel = modelInventoryProposal(db, { medicineName: '布洛芬', mode: 'history', from: '2020-01-01', to: '2020-01-02' }, 1, undefined, raw);
    if (local.kind !== 'history' || fromModel.kind !== 'history') throw new Error('history required');
    expect(fromModel.filter.from).toBe(local.filter.from);
    expect(fromModel.filter.to).toBe(local.filter.to);
  });
  it('binds model correction to an actual event, never to a model-provided ID', () => {
    const original = commitOperation(db, previewOperation(db, { type: 'stock', medicineId: 1, mode: 'outbound', amount: '2', unit: '片', reason: '使用' }).id, true).entries[0];
    const value = { medicineName: '布洛芬', mode: 'correction', amount: '1', unit: '片', reason: '错误扣账', originalType: 'outbound', relatedEntryId: 'invented' };
    const result = modelInventoryProposal(db, value, 1, undefined, '布洛芬上一笔扣账冲销1片，事由错误扣账');
    if (result.kind !== 'preview') throw new Error('preview required');
    expect(result.preview.originalEntry?.id).toBe(original.id);
    expect(result.preview.after).toBe('19片');
    expect(modelInventoryProposal(db, value, 1, undefined, '布洛芬扣账冲销1片').kind).toBe('clarify');
  });
  it('requires explicit selection for same-name batches and then uses selected batch only', () => {
    db.exec("INSERT INTO medicines(name,quantity) VALUES('布洛芬','9片')");
    const result = interpretInventory(db, '布洛芬出库2片');
    expect(result.kind).toBe('clarify');
    if (result.kind === 'clarify') expect(result.candidates).toHaveLength(2);
    const selected = interpretInventory(db, '布洛芬出库2片', 3);
    expect(selected.kind).toBe('preview');
    if (selected.kind === 'preview') expect(selected.preview.after).toBe('7片');
  });
  it('queries history of a deleted batch by name and by ID', () => {
    commitOperation(db, previewOperation(db, { type: 'delete', medicineId: 1, reason: '清理' }).id, true);
    const result = interpretInventory(db, '查看布洛芬历史');
    expect(result.kind).toBe('history');
    if (result.kind === 'history') expect(result.history.total).toBe(2);
    expect(interpretInventory(db, '批次1历史').kind).toBe('history');
  });
  it('does not trust model-supplied IDs and never commits model suggestions', () => {
    const before = getHistory(db).total;
    expect(modelInventoryProposal(db, { medicineId: 1, mode: 'outbound', amount: 2, unit: '片', reason: '使用' }).kind).toBe('clarify');
    const result = modelInventoryProposal(db, { medicineName: '布洛芬', mode: 'outbound', amount: '2', unit: '片', reason: '使用' });
    expect(result.kind).toBe('preview');
    expect(getHistory(db).total).toBe(before);
    expect(db.prepare('SELECT quantity FROM medicines WHERE id=1').get()).toEqual({ quantity: '20片' });
  });
});
