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
