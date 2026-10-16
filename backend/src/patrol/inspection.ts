import { randomUUID } from 'node:crypto';
import type { SqliteDatabase } from '../db/client';
import { initializePatrol, getPatrolConfig } from './database';
import { currentFindings, reconcileTasks } from './reconcile';
import { InventoryError } from '../inventory/quantity';

export function inspect(db: SqliteDatabase, source = 'manual', now = new Date(), slot?: string, scopeIds?: number[]) {
  initializePatrol(db);
  if (!['manual', 'scheduled', 'agent', 'mcp'].includes(source)) throw new InventoryError('巡检来源无效');
  const id = randomUUID(), created = now.toISOString();
  try {
    return db.transaction(() => {
      if (slot) {
        const existing = db.prepare("SELECT id FROM patrol_reports WHERE slot=? AND status='success'").get(slot) as { id: string } | undefined;
        if (existing) return getReport(db, existing.id);
      }
      const current = currentFindings(db, now);
      const medicines = scopeIds ? current.medicines.filter(m => scopeIds.includes(m.id)) : current.medicines;
      const findings = scopeIds ? current.findings.filter(f => scopeIds.includes(f.medicineId)) : current.findings;
      db.prepare('INSERT INTO patrol_reports VALUES(?,?,?,?,?,?,?,?,?,?)').run(id, source, slot || null, 'success', created, created,
        JSON.stringify(medicines), JSON.stringify(findings), JSON.stringify(getPatrolConfig(db)), null);
      reconcileTasks(db, findings, true, now, scopeIds);
      return getReport(db, id);
    }).immediate();
  } catch (error) {
    db.prepare('INSERT INTO patrol_reports VALUES(?,?,?,?,?,?,?,?,?,?)').run(id, source, null, 'failed', created, new Date().toISOString(),
      '[]', '[]', '{}', error instanceof Error ? error.message : '巡检失败');
    throw error;
  }
}
export function getReport(db: SqliteDatabase, id: string) {
  const row = db.prepare('SELECT * FROM patrol_reports WHERE id=?').get(id) as Record<string, string> | undefined;
  if (!row) throw new InventoryError('巡检报告不存在', 404);
  return { id: row.id, source: row.source, status: row.status, createdAt: row.created_at, completedAt: row.completed_at, error: row.error,
    medicines: JSON.parse(row.snapshot_json), findings: JSON.parse(row.findings_json), config: JSON.parse(row.config_json) };
}
