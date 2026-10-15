import Database from 'better-sqlite3';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { schema } from '../db/schema';
import { initializeInventory } from '../inventory/database';
import { initializePatrol } from './database';
import { inspect, getReport } from './inspection';
import { commitMaintenance, listTasks, previewMaintenance } from './service';
it('migrates an old file database without changing legacy quantities and restores V2 reports/tasks from online backup', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'medkit-v2-migration-'));
  let db: Database.Database | undefined;
  try {
    const file = path.join(dir, 'old.db'); db = new Database(file); db.exec(schema);
    db.exec("INSERT INTO medicines(name,spec,quantity) VALUES('旧药','100mg','大概半盒')");
    await db.backup(path.join(dir, 'before.db'));
    initializeInventory(db); initializePatrol(db); initializePatrol(db);
    const report = inspect(db); const taskCount = listTasks(db).length;
    const plan = previewMaintenance(db, [{ kind: 'edit', medicineId: 1, patch: { expires_at: '2099-01-01' } }]);
    const result = commitMaintenance(db, plan.id, true);
    await db.backup(path.join(dir, 'after.db')); db.close();
    db = new Database(file); initializeInventory(db); initializePatrol(db);
    expect(getReport(db, report.id).findings).toHaveLength(taskCount);
    expect(commitMaintenance(db, plan.id, true)).toEqual(result);
    expect(db.prepare('SELECT quantity FROM medicines').get()).toEqual({ quantity: '大概半盒' });
    const restored = new Database(path.join(dir, 'after.db')); initializeInventory(restored); initializePatrol(restored);
    try {
      expect(restored.pragma('integrity_check', { simple: true })).toBe('ok');
      expect(listTasks(restored)).toHaveLength(taskCount);
      expect(listTasks(restored, { status: 'resolved' })).toHaveLength(1);
      expect(getReport(restored, report.id).status).toBe('success');
    } finally { restored.close(); }
    const old = new Database(path.join(dir, 'before.db'), { readonly: true });
    try { expect(old.prepare('SELECT quantity FROM medicines').get()).toEqual({ quantity: '大概半盒' }); expect(old.prepare("SELECT 1 FROM sqlite_master WHERE name='patrol_tasks'").get()).toBeUndefined(); }
    finally { old.close(); }
  } finally { if (db?.open) db.close(); await rm(dir, { recursive: true, force: true }); }
});
