import { randomUUID } from 'node:crypto';
import type { SqliteDatabase } from '../db/client';
import { getStoredTimezone } from '../utils/timezone';
import { getPatrolConfig } from './database';
import { scanRules, type Finding, type PatrolMedicine, type Threshold } from './rules';

export interface PatrolTask { id: string; signature: string; medicine_id: number; type: string; status: string; details_json: string; first_seen: string; last_seen: string; resolved_at: string | null; deferred_until: string | null; version: number }
export function currentFindings(db: SqliteDatabase, now = new Date()): { medicines: PatrolMedicine[]; findings: Finding[] } {
  const hasOwners = !!db.prepare("SELECT 1 FROM sqlite_master WHERE name='family_ownership'").get();
  const medicines = db.prepare(hasOwners ? 'SELECT m.id,m.name,m.brand,m.spec,m.expires_at,m.quantity,m.location,o.owner_id ownerId,f.name ownerName FROM medicines m JOIN family_ownership o ON o.medicine_id=m.id JOIN family_owners f ON f.id=o.owner_id WHERE f.archived=0 ORDER BY m.id' : 'SELECT id,name,brand,spec,expires_at,quantity,location FROM medicines ORDER BY id').all() as PatrolMedicine[];
  const thresholds = db.prepare('SELECT * FROM patrol_thresholds').all() as Threshold[];
  const groups = new Map<string, PatrolMedicine[]>();
  for (const medicine of medicines) { const key = medicine.ownerId || 'legacy'; groups.set(key, [...(groups.get(key) || []), medicine]); }
  return { medicines, findings: [...groups.values()].flatMap(rows => scanRules(rows, thresholds, getPatrolConfig(db), getTodayStrAt(db, now))) };
}
export function getTodayStrAt(db: SqliteDatabase, now: Date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: getStoredTimezone(db).timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
export function taskEvent(db: SqliteDatabase, task: PatrolTask, status: string, reason: string, actor = 'system', now = new Date().toISOString()) {
  db.prepare('INSERT INTO patrol_events VALUES(?,?,?,?,?,?,?)').run(randomUUID(), task.id, actor, task.status, status, reason, now);
}
export function reconcileTasks(db: SqliteDatabase, findings: Finding[], create = false, now = new Date(), scopeIds?: number[]) {
  if(!scopeIds && db.prepare("SELECT 1 FROM sqlite_master WHERE name='family_ownership'").get())scopeIds=(db.prepare("SELECT t.medicine_id id FROM patrol_tasks t LEFT JOIN family_ownership o ON o.medicine_id=t.medicine_id LEFT JOIN family_owners f ON f.id=o.owner_id WHERE coalesce(f.archived,0)=0 UNION SELECT m.id FROM medicines m JOIN family_ownership o ON o.medicine_id=m.id JOIN family_owners f ON f.id=o.owner_id WHERE f.archived=0").all() as {id:number}[]).map(x=>x.id);
  const time = now.toISOString(), active = db.prepare("SELECT * FROM patrol_tasks WHERE status!='resolved'").all() as PatrolTask[];
  for (const task of active) {
    if (scopeIds && !scopeIds.includes(task.medicine_id)) continue;
    const found = findings.find(x => x.signature === task.signature);
    if (!found) {
      db.prepare("UPDATE patrol_tasks SET status='resolved',resolved_at=?,last_seen=?,version=version+1 WHERE id=?").run(time, time, task.id);
      taskEvent(db, task, 'resolved', '实际数据重新核验：原异常已消失', 'system', time);
    } else {
      const wake = task.status === 'deferred' && !!task.deferred_until && task.deferred_until <= time;
      db.prepare('UPDATE patrol_tasks SET details_json=?,last_seen=?,status=?,version=version+? WHERE id=?')
        .run(JSON.stringify(found), time, wake ? 'pending' : task.status, wake ? 1 : 0, task.id);
      if (wake) taskEvent(db, task, 'pending', '暂不处理期限已到，重新待处理', 'system', time);
    }
  }
  if (create) for (const finding of findings) if (!active.some(x => x.signature === finding.signature)) {
    const id = randomUUID(), status = ['expiry_unknown', 'missing_information', 'duplicate'].includes(finding.type) ? 'verify' : 'pending';
    db.prepare('INSERT INTO patrol_tasks(id,signature,medicine_id,type,status,details_json,first_seen,last_seen) VALUES(?,?,?,?,?,?,?,?)')
      .run(id, finding.signature, finding.medicineId, finding.type, status, JSON.stringify(finding), time, time);
    db.prepare('INSERT INTO patrol_events VALUES(?,?,?,?,?,?,?)').run(randomUUID(), id, 'system', null, status, '巡检发现新一轮异常', time);
  }
}
export function recheckAfterWrite(db: SqliteDatabase) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='patrol_tasks'").get()) return;
  reconcileTasks(db, currentFindings(db).findings);
}
