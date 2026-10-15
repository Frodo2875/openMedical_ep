import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { schema } from '../db/schema';
import { initializeInventory } from './database';
import { commitOperation, getHistory, historyCsv, previewOperation } from './service';

let db: Database.Database;
beforeEach(() => {
  db = new Database(':memory:'); db.exec(schema);
  db.exec("INSERT INTO medicines(name,quantity,spec,expires_at) VALUES('布洛芬','20片','300mg','2028-06-01')");
  initializeInventory(db);
});
afterEach(() => { vi.useRealTimers(); db.close(); });
const stock = (amount: string, mode = 'outbound', extra = {}) => ({ type: 'stock', medicineId: 1, mode, amount, unit: '片', reason: '使用', ...extra });
const quantity = () => (db.prepare('SELECT quantity FROM medicines WHERE id=1').get() as { quantity: string }).quantity;

describe('confirmed inventory transactions', () => {
  it('does not write inventory while previewing or when confirmation is false', () => {
    const p = previewOperation(db, stock('2'));
    expect(p.before).toBe('20片'); expect(p.after).toBe('18片');
    expect(quantity()).toBe('20片');
    expect(() => commitOperation(db, p.id, false)).toThrow('尚未确认');
    expect(getHistory(db).total).toBe(1);
  });
  it('commits once and returns the same result on request retry', () => {
    const p = previewOperation(db, stock('2'), 'agent', 'retry-test-0001');
    expect(previewOperation(db, stock('2'), 'agent', 'retry-test-0001').id).toBe(p.id);
    const result = commitOperation(db, p.id, true);
    expect(commitOperation(db, p.id, true)).toEqual(result);
    expect(quantity()).toBe('18片');
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]).toMatchObject({ source: 'agent', reason: '使用', delta_milli: -2000 });
  });
  it('refuses to reuse an idempotency key for a different operation', () => {
    previewOperation(db, stock('2'), 'http', 'same-key-001');
    expect(() => previewOperation(db, stock('3'), 'http', 'same-key-001')).toThrow('不能绑定不同');
  });
  it('rejects payload substitution on a legacy confirmation token', () => {
    const p = previewOperation(db, stock('2'));
    expect(() => commitOperation(db, p.id, true, stock('10'))).toThrow('不一致');
    expect(quantity()).toBe('20片');
  });
  it('rejects stale concurrent previews after the first writer commits', () => {
    const first = previewOperation(db, stock('15'));
    const second = previewOperation(db, stock('15'));
    commitOperation(db, first.id, true);
    expect(() => commitOperation(db, second.id, true)).toThrow('已变化');
    expect(quantity()).toBe('5片');
  });
  it('rejects stale batch metadata, not only stale quantity', () => {
    const p = previewOperation(db, stock('2'));
    db.exec("UPDATE medicines SET expires_at='2029-01-01' WHERE id=1");
    expect(() => commitOperation(db, p.id, true)).toThrow('已变化');
  });
  it('rejects expired previews without writing', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-15T00:00:00Z'));
    const p = previewOperation(db, stock('2'));
    vi.advanceTimersByTime(600_001);
    expect(() => commitOperation(db, p.id, true)).toThrow('过期');
    expect(quantity()).toBe('20片');
  });
  it.each([stock('21'), stock('2', 'outbound', { unit: '盒' }), stock('-1'), stock('0.0001')])('rejects unsafe stock input %j', command => {
    expect(() => previewOperation(db, command)).toThrow();
    expect(quantity()).toBe('20片');
  });
  it('retains unstructured legacy text until explicit stocktake', () => {
    db.exec("UPDATE medicines SET quantity='约半盒' WHERE id=1");
    expect(() => previewOperation(db, stock('1'))).toThrow('先盘点');
    const p = previewOperation(db, stock('8', 'set'));
    commitOperation(db, p.id, true);
    expect(quantity()).toBe('8片');
  });
  it('adds and counts exact decimal quantities without floating point drift', () => {
    commitOperation(db, previewOperation(db, stock('0.1', 'set')).id, true);
    commitOperation(db, previewOperation(db, stock('0.2', 'inbound')).id, true);
    expect(quantity()).toBe('0.3片');
  });
  it('compensates partially, links history, and prevents over-correction', () => {
    const original = commitOperation(db, previewOperation(db, stock('2')).id, true).entries[0];
    const p = previewOperation(db, stock('1', 'correction', { relatedEntryId: original.id, reason: '多扣一片' }));
    expect(p.originalEntry).toEqual(original);
    const result = commitOperation(db, p.id, true);
    expect(quantity()).toBe('19片');
    expect(result.entries[0].related_entry_id).toBe(original.id);
    expect(result.entries[0].type).toBe('correction');
    expect(() => previewOperation(db, stock('2', 'correction', { relatedEntryId: original.id }))).toThrow('超过');
    expect(getHistory(db, { type: 'outbound' }).entries[0].delta_milli).toBe(-2000);
  });
  it('retains deleted batch history with name, specification and expiry snapshots', () => {
    commitOperation(db, previewOperation(db, { type: 'delete', medicineId: 1, reason: '清理过期药' }).id, true);
    const history = getHistory(db, { medicineId: 1 });
    expect(history.total).toBe(2);
    expect(history.entries[0]).toMatchObject({ type: 'delete', medicine_name: '布洛芬', spec: '300mg', expires_at: '2028-06-01' });
  });
  it('rolls back an entire import on a second-row storage failure', () => {
    db.exec("CREATE TRIGGER simulate_failure BEFORE INSERT ON medicines WHEN NEW.name='fail' BEGIN SELECT RAISE(ABORT,'storage failure'); END;");
    const p = previewOperation(db, { type: 'import', medicines: [{ name: 'first', quantity: '1片' }, { name: 'fail', quantity: '2片' }] });
    expect(() => commitOperation(db, p.id, true)).toThrow('storage failure');
    expect((db.prepare('SELECT COUNT(*) n FROM medicines').get() as { n: number }).n).toBe(1);
    expect(getHistory(db).total).toBe(1);
    expect(db.prepare('SELECT result_json FROM inventory_proposals WHERE id=?').get(p.id)).toEqual({ result_json: null });
  });
  it('filters and paginates history and rejects invalid input', () => {
    commitOperation(db, previewOperation(db, stock('2')).id, true);
    expect(getHistory(db, { type: 'outbound', medicineId: 1 }).total).toBe(1);
    expect(getHistory(db, { limit: 1 }).entries).toHaveLength(1);
    expect(getHistory(db, { offset: 1 }).entries[0].type).toBe('opening');
    expect(() => getHistory(db, { from: 'invalid' })).toThrow();
    expect(() => getHistory(db, { limit: -1 })).toThrow();
  });
  it('exports CSV with escaped fields and formula protection', () => {
    const entries = getHistory(db).entries;
    entries[0].medicine_name = '=SUM(1,2)'; entries[0].reason = '含"引号,换行\n';
    const csv = historyCsv(entries);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain("'=SUM(1,2)");
    expect(csv).toContain('含""引号,换行');
  });
  it('filters calendar dates in the configured business timezone', () => {
    db.exec("INSERT INTO app_settings(key,value) VALUES('timezone','Asia/Shanghai')");
    db.prepare(`INSERT INTO inventory_entries(id,medicine_id,medicine_name,type,reason,source,created_at)
      VALUES(?,?,?,?,?,?,?)`).run('timezone-test', 1, '布洛芬', 'outbound', '使用', 'http', '2026-10-14T18:00:00.000Z');
    expect(getHistory(db, { from: '2026-10-15', to: '2026-10-15', type: 'outbound' }).total).toBe(1);
    expect(getHistory(db, { from: '2026-10-14', to: '2026-10-14', type: 'outbound' }).total).toBe(0);
  });
});
