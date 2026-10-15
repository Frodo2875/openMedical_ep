import Database from 'better-sqlite3';
import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import cases from '../../../.docs/DevelopingFiles/V2/fixtures/nl-cases.json';
import { schema } from '../db/schema';
import { initializeInventory } from '../inventory/database';
import { initializePatrol } from './database';
import { inspect } from './inspection';
import { interpretPatrol, modelPatrolProposal } from './conversation';
import { commitMaintenance, listTasks } from './service';
import { getHistory } from '../inventory/service';
let db: Database.Database;
beforeEach(() => {
  db = new Database(':memory:'); db.exec(schema); initializeInventory(db); initializePatrol(db);
  db.exec("INSERT INTO medicines(name,spec,quantity,expires_at) VALUES('布洛芬','300mg','2片','2000-01-01'),('阿莫西林','250mg','10粒',NULL),('维生素C','100mg','20片','2099-01-01')");
  db.exec("INSERT INTO patrol_thresholds VALUES(1,'5','片')"); inspect(db);
});
afterEach(() => db.close());
describe('30 predeclared V2 conversation tasks', () => {
  it.each(cases)('$text -> $kind', fixture => {
    if (fixture.duplicate) db.exec("INSERT INTO medicines(name,spec,quantity,expires_at) VALUES('布洛芬','300mg','10片','2099-01-01')");
    const task = listTasks(db, { type: 'expired' })[0];
    const text = fixture.text.replace('<TASK_EXPIRED>', task.id);
    const before = JSON.stringify(db.prepare('SELECT * FROM medicines').all()), events = getHistory(db).total;
    if (fixture.kind === 'error') { expect(() => interpretPatrol(db, text)).toThrow(); return; }
    const r = interpretPatrol(db, text); expect(r.kind).toBe(fixture.kind);
    expect(JSON.stringify(db.prepare('SELECT * FROM medicines').all())).toBe(before); expect(getHistory(db).total).toBe(events);
    if (r.kind === 'preview') {
      if (fixture.expiry) expect(r.preview.actions[0]).toMatchObject({ kind: 'edit', patch: { expires_at: fixture.expiry } });
      if (fixture.followup) expect(r.preview.followup).toMatchObject({ type: 'expiry_unknown' });
      const result = commitMaintenance(db, r.preview.id, true); expect(result.outcomes.length).toBeGreaterThan(0);
    }
  });
});
it('returns both data-quality and low-stock issues for the combined requirement query', () => {
  const r = interpretPatrol(db, '检查一下哪些药品需要补充信息或者库存不足');
  expect(r.kind).toBe('tasks'); if (r.kind === 'tasks') expect(new Set(r.tasks.map(t => t.type))).toEqual(new Set(['low_stock', 'expiry_unknown']));
});
it('does not accept invented fields or database IDs from a model', () => {
  expect(modelPatrolProposal(db, '阿莫西林需要核实', { intent: 'edit', medicineName: '阿莫西林', patch: { expires_at: '2099-01-01' } }).kind).toBe('clarify');
  const r = modelPatrolProposal(db, '所有药箱问题', { intent: 'tasks', filter: { medicineId: 999, status: 'active' } });
  expect(r.kind).toBe('tasks'); if (r.kind === 'tasks') expect(r.tasks.length).toBeGreaterThan(0);
});
it('closes a low-stock issue through confirmed conversational replenishment', () => {
  const r = interpretPatrol(db, '布洛芬入库5片，原因是购买');
  expect(r.kind).toBe('preview'); if (r.kind !== 'preview') return;
  expect(listTasks(db, { type: 'low_stock', status: 'active' })).toHaveLength(1);
  commitMaintenance(db, r.preview.id, true);
  expect(listTasks(db, { type: 'low_stock', status: 'active' })).toHaveLength(0);
});
it('previews automatic schedule configuration rather than just running an inspection', () => {
  const r = interpretPatrol(db, '开启自动巡检，设置为每天9点');
  expect(r.kind).toBe('preview'); if (r.kind === 'preview') expect(r.preview.actions[0]).toMatchObject({ kind: 'config', config: { enabled: true, frequency: 'daily', hour: 9 } });
});
it('replays the same conversational inspection without duplicating reports', () => {
  const a = interpretPatrol(db, '帮我巡检药箱', undefined, 'chat-inspection-retry-01');
  const b = interpretPatrol(db, '帮我巡检药箱', undefined, 'chat-inspection-retry-01');
  expect(a.kind).toBe('report'); expect(b.kind).toBe('report');
  if (a.kind === 'report' && b.kind === 'report') expect(a.report.id).toBe(b.report.id);
});
