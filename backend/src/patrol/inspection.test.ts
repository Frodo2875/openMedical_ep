import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { schema } from '../db/schema';
import { initializeInventory } from '../inventory/database';
import { initializePatrol, defaultConfig } from './database';
import { inspect } from './inspection';
import { scanRules } from './rules';
import { currentFindings, reconcileTasks } from './reconcile';

let db: Database.Database;
const now = new Date('2026-10-15T04:00:00Z');
const normal = { id: 1, name: '测试药', brand: '', spec: '100mg', quantity: '20片', expires_at: '2028-06-01', location: '测试柜' };
beforeEach(() => { db = new Database(':memory:'); db.exec(schema); initializeInventory(db); initializePatrol(db); db.prepare("INSERT INTO app_settings VALUES('timezone','Asia/Shanghai')").run(); });
afterEach(() => db.close());
const scenarios = [
  ['normal', {}, null, []], ['expired', { expires_at: '2026-10-14' }, null, ['expired']],
  ['today', { expires_at: '2026-10-15' }, null, ['expiring']], ['threshold-day', { expires_at: '2026-11-14' }, null, ['expiring']],
  ['outside-threshold', { expires_at: '2026-11-15' }, null, []], ['missing-expiry', { expires_at: '' }, null, ['expiry_unknown']],
  ['invalid-date', { expires_at: '2026-02-30' }, null, ['expiry_unknown']], ['valid-leap', { expires_at: '2028-02-29' }, null, []],
  ['invalid-leap', { expires_at: '2027-02-29' }, null, ['expiry_unknown']], ['missing-name', { name: '' }, null, ['missing_information']],
  ['missing-spec', { spec: '' }, null, ['missing_information']], ['missing-quantity', { quantity: '' }, null, ['missing_information']],
  ['legacy-quantity', { quantity: '大概半盒' }, null, ['missing_information']], ['no-unit', { quantity: '20' }, null, ['missing_information']],
  ['low', { quantity: '4片' }, { amount: '5', unit: '片' }, ['low_stock']], ['equal', { quantity: '5片' }, { amount: '5', unit: '片' }, []],
  ['above', { quantity: '6片' }, { amount: '5', unit: '片' }, []], ['zero-low', { quantity: '0片' }, { amount: '1', unit: '片' }, ['low_stock']],
  ['no-threshold', { quantity: '0片' }, null, []], ['unit-mismatch', { quantity: '1盒' }, { amount: '5', unit: '片' }, ['missing_information']],
  ['decimal-low', { quantity: '0.125ml' }, { amount: '0.126', unit: 'ml' }, ['low_stock']], ['decimal-equal', { quantity: '0.125ml' }, { amount: '0.125', unit: 'ml' }, []],
  ['alias-unit', { quantity: '1毫升' }, { amount: '2', unit: 'ml' }, ['low_stock']], ['negative-legacy', { quantity: '-2片' }, null, ['missing_information']],
  ['high-precision', { quantity: '0.0001片' }, null, ['missing_information']], ['whitespace-name', { name: ' ' }, null, ['missing_information']],
  ['multiple-missing', { name: '', spec: '', quantity: '' }, null, ['missing_information']], ['old-expired', { expires_at: '2000-01-01' }, null, ['expired']],
  ['unknown-and-low', { expires_at: '', quantity: '1片' }, { amount: '2', unit: '片' }, ['expiry_unknown', 'low_stock']],
  ['expiry-and-low', { expires_at: '2026-10-14', quantity: '1片' }, { amount: '2', unit: '片' }, ['expired', 'low_stock']],
] as const;
describe('30 fixed manual/scheduled inspection scenarios', () => {
  it.each(scenarios)('%s', (label, changes, threshold, expected) => {
    const medicine = { ...normal, ...changes };
    db.prepare('INSERT INTO medicines(id,name,brand,spec,quantity,expires_at,location) VALUES(?,?,?,?,?,?,?)')
      .run(1, medicine.name, medicine.brand, medicine.spec, medicine.quantity, medicine.expires_at, medicine.location);
    if (threshold) db.prepare('INSERT INTO patrol_thresholds VALUES(?,?,?)').run(1, threshold.amount, threshold.unit);
    const count = (db.prepare('SELECT count(*) n FROM inventory_entries').get() as { n: number }).n;
    const report = inspect(db, scenarios.findIndex(x => x[0] === label) % 2 ? 'scheduled' : 'manual', now);
    expect(report.findings.map((x: { type: string }) => x.type)).toEqual(expected);
    expect(db.prepare('SELECT quantity FROM medicines WHERE id=1').get()).toEqual({ quantity: medicine.quantity });
    expect((db.prepare('SELECT count(*) n FROM inventory_entries').get() as { n: number }).n).toBe(count);
  });
});
describe('report and task lifecycle', () => {
  it('deduplicates three runs, resolves after repair, and creates a new occurrence', () => {
    db.exec("INSERT INTO medicines(name,spec,quantity) VALUES('测试药','1g','20片')");
    for (let i = 0; i < 3; i++) inspect(db, 'manual', now);
    expect(db.prepare('SELECT count(*) n FROM patrol_tasks').get()).toEqual({ n: 1 });
    db.exec("UPDATE medicines SET expires_at='2028-06-01'");
    reconcileTasks(db, currentFindings(db, now).findings, false, now);
    expect(db.prepare('SELECT status FROM patrol_tasks').get()).toEqual({ status: 'resolved' });
    db.exec('UPDATE medicines SET expires_at=NULL'); inspect(db, 'manual', now);
    expect(db.prepare('SELECT count(*) n FROM patrol_tasks').get()).toEqual({ n: 2 });
    expect(db.prepare('SELECT count(*) n FROM patrol_reports').get()).toEqual({ n: 4 });
  });
  it('does not merge independent batches and only flags exact duplicate identities', () => {
    const rows = [normal, { ...normal, id: 2 }, { ...normal, id: 3, expires_at: '2029-01-01' }];
    const f = scanRules(rows, [], defaultConfig, '2026-10-15');
    expect(f.map(x => x.medicineId)).toEqual([1, 2]);
    expect(f[0].relatedIds).toEqual([2]);
  });
  it('uses business timezone at midnight and preserves reports on repeated initialization', () => {
    db.exec("INSERT INTO medicines(name,spec,quantity,expires_at) VALUES('测试药','1g','20片','2026-10-14')");
    expect(inspect(db, 'manual', new Date('2026-10-14T16:01:00Z')).findings[0].type).toBe('expired');
    initializePatrol(db); expect(db.prepare('SELECT count(*) n FROM patrol_reports').get()).toEqual({ n: 1 });
  });
  it('rolls back partial tasks and records an actual failed report', () => {
    db.exec("INSERT INTO medicines(name,spec,quantity) VALUES('测试药','1g','20片')");
    db.exec("CREATE TRIGGER fail_task BEFORE INSERT ON patrol_tasks BEGIN SELECT RAISE(ABORT,'test failure'); END;");
    expect(() => inspect(db, 'manual', now)).toThrow('test failure');
    expect(db.prepare('SELECT status,error FROM patrol_reports').get()).toEqual({ status: 'failed', error: 'test failure' });
    expect(db.prepare('SELECT count(*) n FROM patrol_tasks').get()).toEqual({ n: 0 });
  });
});
