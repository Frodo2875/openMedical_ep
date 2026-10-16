import type { SqliteDatabase } from '../db/client';
export function initializeFamily(db: SqliteDatabase) {
  db.transaction(() => db.exec(`
    CREATE TABLE IF NOT EXISTS family_owners (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('member','public','legacy')),
      archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)), version INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    INSERT OR IGNORE INTO family_owners(id,name,kind) VALUES('public','家庭公共药箱','public'),('legacy','待分配（原有药箱）','legacy');
    CREATE TABLE IF NOT EXISTS family_ownership (
      medicine_id INTEGER PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES family_owners(id), version INTEGER NOT NULL DEFAULT 0
    );
    INSERT OR IGNORE INTO family_ownership(medicine_id,owner_id) SELECT id,'legacy' FROM medicines;
    CREATE TRIGGER IF NOT EXISTS family_default_ownership AFTER INSERT ON medicines BEGIN
      INSERT INTO family_ownership(medicine_id,owner_id) VALUES(NEW.id,'legacy');
    END;
    CREATE TABLE IF NOT EXISTS family_events (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, actor TEXT NOT NULL, owner_id TEXT, medicine_id INTEGER,
      json TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE TRIGGER IF NOT EXISTS family_events_no_update BEFORE UPDATE ON family_events BEGIN SELECT RAISE(ABORT,'Family history is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS family_events_no_delete BEFORE DELETE ON family_events BEGIN SELECT RAISE(ABORT,'Family history is immutable'); END;
    CREATE TABLE IF NOT EXISTS family_plans (
      id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES family_owners(id), medicine_id INTEGER NOT NULL,
      json TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, version INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE TABLE IF NOT EXISTS family_dose_events (
      id TEXT PRIMARY KEY, plan_id TEXT NOT NULL REFERENCES family_plans(id), date TEXT NOT NULL, time TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('taken','not_taken','skipped')), actor TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE TRIGGER IF NOT EXISTS family_doses_no_update BEFORE UPDATE ON family_dose_events BEGIN SELECT RAISE(ABORT,'Dose history is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS family_doses_no_delete BEFORE DELETE ON family_dose_events BEGIN SELECT RAISE(ABORT,'Dose history is immutable'); END;
    CREATE TABLE IF NOT EXISTS family_deliveries (
      id TEXT PRIMARY KEY, plan_id TEXT NOT NULL REFERENCES family_plans(id), date TEXT NOT NULL, time TEXT NOT NULL,
      channel TEXT NOT NULL, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, last_attempt TEXT, error TEXT,
      UNIQUE(plan_id,date,time,channel)
    );
    CREATE TABLE IF NOT EXISTS family_proposals (
      id TEXT PRIMARY KEY, request_key TEXT UNIQUE, command_json TEXT NOT NULL, expected TEXT NOT NULL,
      preview_json TEXT NOT NULL, expires_at INTEGER NOT NULL, result_json TEXT, cancelled INTEGER NOT NULL DEFAULT 0
    );
  `))();
}
