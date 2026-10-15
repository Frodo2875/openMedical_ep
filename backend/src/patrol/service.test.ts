import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { schema } from '../db/schema';
import { initializeInventory } from '../inventory/database';
import { commitOperation, getBatch, getHistory, previewOperation } from '../inventory/service';
import { initializePatrol } from './database';
import { inspect } from './inspection';
import { commitMaintenance, listTasks, previewMaintenance, taskHistory } from './service';
let db: Database.Database;
beforeEach(() => {
  db = new Database(':memory:'); db.exec(schema); initializeInventory(db); initializePatrol(db);
  db.exec("INSERT INTO medicines(name,spec,quantity) VALUES('测试药','100mg','20片'),('另一药','200mg','5片')");
  inspect(db);
});
afterEach(() => db.close());
describe('maintenance confirmation and V1 closure', () => {
  it('requires confirmation, updates missing expiry, closes task and replays without duplicate events', () => {
    const task = listTasks(db, { medicineId: 1 })[0];
    const p = previewMaintenance(db, [{ kind: 'edit', medicineId: 1, patch: { expires_at: '2099-06-01' } }], 'maintenance-request-01');
    expect(getBatch(db, 1).expires_at).toBeNull();
    expect(() => commitMaintenance(db, p.id, false)).toThrow('尚未确认');
    const result = commitMaintenance(db, p.id, true);
    expect(getBatch(db, 1).expires_at).toBe('2099-06-01');
    expect(listTasks(db, { medicineId: 1 })[0].status).toBe('resolved');
    expect(getHistory(db, { medicineId: 1 }).entries[0].type).toBe('metadata');
    expect(taskHistory(db, task.id)).toHaveLength(2);
    expect(commitMaintenance(db, p.id, true)).toEqual(result);
    expect(taskHistory(db, task.id)).toHaveLength(2);
  });
  it('automatically rechecks when an original V1 HTTP/MCP service writes', () => {
    const p = previewOperation(db, { type: 'edit', medicineId: 1, medicine: { ...getBatch(db, 1), expires_at: '2099-06-01' } });
    commitOperation(db, p.id, true);
    expect(listTasks(db, { medicineId: 1 })[0].status).toBe('resolved');
  });
  it('records management status through V1 without changing stock', () => {
    const p = previewMaintenance(db, [{ kind: 'mark_cleanup', medicineId: 1 }]);
    expect(db.prepare('SELECT * FROM medicine_maintenance').all()).toEqual([]);
    commitMaintenance(db, p.id, true);
    expect(getBatch(db, 1).quantity).toBe('20片');
    expect(db.prepare('SELECT status FROM medicine_maintenance WHERE medicine_id=1').get()).toEqual({ status: 'pending_cleanup' });
    const event = getHistory(db, { medicineId: 1 }).entries[0];
    expect(event.type).toBe('metadata'); expect(event.delta_milli).toBe(0); expect(event.reason).toContain('待清理');
  });
  it('rejects stale previews and request-key payload changes', () => {
    const p = previewMaintenance(db, [{ kind: 'edit', medicineId: 1, patch: { expires_at: '2099-06-01' } }], 'maintenance-stale-01');
    db.exec("UPDATE medicines SET spec='300mg' WHERE id=1");
    expect(() => commitMaintenance(db, p.id, true)).toThrow('已变化');
    expect(() => previewMaintenance(db, [{ kind: 'mark_cleanup', medicineId: 1 }], 'maintenance-stale-01')).toThrow('不同维护');
  });
  it('cannot falsely resolve an active anomaly and audits defer/verify', () => {
    const task = listTasks(db, { medicineId: 1 })[0];
    expect(() => previewMaintenance(db, [{ kind: 'task_status', taskId: task.id, status: 'resolved' }])).toThrow('尚未解决');
    const p = previewMaintenance(db, [{ kind: 'task_status', taskId: task.id, status: 'deferred', deferDays: 3 }]);
    commitMaintenance(db, p.id, true);
    expect(listTasks(db, { medicineId: 1 })[0].status).toBe('deferred');
    expect(taskHistory(db, task.id)).toHaveLength(2);
    expect(() => db.prepare("UPDATE patrol_events SET reason='hidden'").run()).toThrow('immutable');
  });
  it('rolls back all edits, task closures and child idempotency caches on a later failure', () => {
    const p = previewMaintenance(db, [1, 2].map(medicineId => ({ kind: 'edit', medicineId, patch: { expires_at: '2099-06-01' } })));
    const count = getHistory(db).total;
    db.exec("CREATE TRIGGER fail_second BEFORE UPDATE OF expires_at ON medicines WHEN OLD.id=2 BEGIN SELECT RAISE(ABORT,'second failed'); END;");
    expect(() => commitMaintenance(db, p.id, true)).toThrow('second failed');
    expect(getBatch(db, 1).expires_at).toBeNull(); expect(getHistory(db).total).toBe(count);
    expect(listTasks(db, { status: 'resolved' })).toHaveLength(0);
    db.exec('DROP TRIGGER fail_second'); commitMaintenance(db, p.id, true);
    expect(listTasks(db, { status: 'resolved' })).toHaveLength(2);
  });
  it('supports explicit stock maintenance through the exact V1 checks and ledger', () => {
    const p = previewMaintenance(db, [{ kind: 'stock', medicineId: 1, mode: 'inbound', amount: '2', unit: '片', reason: '购买' }]);
    commitMaintenance(db, p.id, true);
    expect(getBatch(db, 1).quantity).toBe('22片'); expect(getHistory(db, { medicineId: 1 }).entries[0].type).toBe('inbound');
    expect(() => previewMaintenance(db, [{ kind: 'stock', medicineId: 1, mode: 'outbound', amount: '23', unit: '片', reason: '丢弃' }])).toThrow('库存不足');
  });
});
