import type { SqliteDatabase } from '../db/client';
import { InventoryError } from '../inventory/quantity';

export interface PatrolConfig {
  expiringDays: number; enabled: boolean; frequency: 'daily' | 'weekly'; hour: number; weekday: number;
  reminders: boolean; reminderDays: number; channels: string[];
}
export const defaultConfig: PatrolConfig = { expiringDays: 30, enabled: false, frequency: 'daily', hour: 9, weekday: 1, reminders: false, reminderDays: 7, channels: [] };
export function initializePatrol(db: SqliteDatabase) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS patrol_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS patrol_config(id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS patrol_thresholds(medicine_id INTEGER PRIMARY KEY, amount TEXT NOT NULL, unit TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS patrol_reports(id TEXT PRIMARY KEY, source TEXT NOT NULL, slot TEXT UNIQUE, status TEXT NOT NULL,
      created_at TEXT NOT NULL, completed_at TEXT, snapshot_json TEXT NOT NULL, findings_json TEXT NOT NULL, config_json TEXT NOT NULL, error TEXT);
    CREATE TABLE IF NOT EXISTS patrol_tasks(id TEXT PRIMARY KEY, signature TEXT NOT NULL, medicine_id INTEGER NOT NULL, type TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending','verify','resolved','deferred')), details_json TEXT NOT NULL,
      first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, resolved_at TEXT, deferred_until TEXT, version INTEGER NOT NULL DEFAULT 0);
    CREATE UNIQUE INDEX IF NOT EXISTS patrol_one_active ON patrol_tasks(signature) WHERE status!='resolved';
    CREATE TABLE IF NOT EXISTS patrol_events(id TEXT PRIMARY KEY, task_id TEXT NOT NULL, actor TEXT NOT NULL, previous_status TEXT,
      status TEXT NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS medicine_maintenance(medicine_id INTEGER PRIMARY KEY, status TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS patrol_proposals(id TEXT PRIMARY KEY, request_key TEXT UNIQUE, fingerprint TEXT NOT NULL,
      preview_json TEXT NOT NULL, expires_at INTEGER NOT NULL, result_json TEXT);
    CREATE TABLE IF NOT EXISTS patrol_deliveries(id TEXT PRIMARY KEY, task_id TEXT NOT NULL, channel TEXT NOT NULL, period TEXT NOT NULL,
      status TEXT NOT NULL, attempted_at TEXT NOT NULL, error TEXT, UNIQUE(task_id,channel,period));
    CREATE TRIGGER IF NOT EXISTS patrol_events_no_update BEFORE UPDATE ON patrol_events BEGIN SELECT RAISE(ABORT,'Patrol audit is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS patrol_events_no_delete BEFORE DELETE ON patrol_events BEGIN SELECT RAISE(ABORT,'Patrol audit is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS patrol_reports_no_update BEFORE UPDATE ON patrol_reports BEGIN SELECT RAISE(ABORT,'Patrol report is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS patrol_reports_no_delete BEFORE DELETE ON patrol_reports BEGIN SELECT RAISE(ABORT,'Patrol report is immutable'); END;
    INSERT OR IGNORE INTO patrol_migrations VALUES(1,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
  `);
  db.prepare('INSERT OR IGNORE INTO patrol_config(id,value) VALUES(1,?)').run(JSON.stringify(defaultConfig));
}
export function getPatrolConfig(db: SqliteDatabase): PatrolConfig {
  const row = db.prepare('SELECT value FROM patrol_config WHERE id=1').get() as { value: string };
  return { ...defaultConfig, ...JSON.parse(row.value) };
}
export function normalizeConfig(value: unknown): PatrolConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new InventoryError('巡检配置格式无效');
  const v = { ...defaultConfig, ...value } as PatrolConfig;
  for (const [key, min, max] of [['expiringDays', 0, 3650], ['hour', 0, 23], ['weekday', 0, 6], ['reminderDays', 1, 365]] as const) {
    if (!Number.isInteger(v[key]) || v[key] < min || v[key] > max) throw new InventoryError(`巡检配置${key}超出范围`);
  }
  if (typeof v.enabled !== 'boolean' || typeof v.reminders !== 'boolean' || !['daily', 'weekly'].includes(v.frequency)
    || !Array.isArray(v.channels) || v.channels.some(x => !['telegram', 'discord', 'feishu', 'email'].includes(x))) throw new InventoryError('巡检周期或提醒渠道无效');
  return { expiringDays: v.expiringDays, enabled: v.enabled, frequency: v.frequency, hour: v.hour, weekday: v.weekday,
    reminders: v.reminders, reminderDays: v.reminderDays, channels: [...new Set(v.channels)] };
}
