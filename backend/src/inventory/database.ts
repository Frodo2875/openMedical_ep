import { randomUUID } from 'node:crypto';
import type { SqliteDatabase } from '../db/client';
import { readQuantity } from './quantity';
import { formatDateInTimezone } from '../utils/timezone';

export interface WriteContext { source: string; reason: string; type?: string; proposalId?: string; relatedId?: string }
const contexts = new WeakMap<SqliteDatabase, { current: WriteContext; defaultSource: string }>();

export function withInventoryContext<T>(db: SqliteDatabase, context: WriteContext, fn: () => T): T {
  initializeInventory(db);
  const state = contexts.get(db)!;
  const previous = state.current;
  state.current = context;
  try { return fn(); } finally { state.current = previous; }
}

export function initializeInventory(db: SqliteDatabase, source = 'http') {
  if (contexts.has(db)) return;
  const state = { current: { source, reason: '原有药品接口写入' } as WriteContext, defaultSource: source };
  db.function('inventory_uuid', () => randomUUID());
  db.function('inventory_milli', (value) => readQuantity(value)?.milli ?? null);
  db.function('inventory_unit', (value) => readQuantity(value)?.unit ?? null);
  db.function('inventory_business_date', (value, timezone) => formatDateInTimezone(new Date(String(value)), String(timezone)));
  db.function('inventory_source', () => state.current.source);
  db.function('inventory_reason', () => state.current.reason);
  db.function('inventory_kind', () => state.current.type || '');
  db.function('inventory_proposal', () => state.current.proposalId || null);
  db.function('inventory_related', () => state.current.relatedId || null);
  db.pragma('busy_timeout = 5000');
  db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS inventory_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS inventory_revisions (medicine_id INTEGER PRIMARY KEY, version INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS inventory_entries (
        id TEXT PRIMARY KEY, medicine_id INTEGER NOT NULL, medicine_name TEXT NOT NULL,
        brand TEXT, spec TEXT, expires_at TEXT, type TEXT NOT NULL,
        quantity_before TEXT, quantity_after TEXT, before_milli INTEGER, after_milli INTEGER,
        delta_milli INTEGER, unit TEXT, reason TEXT NOT NULL, source TEXT NOT NULL,
        proposal_id TEXT, related_entry_id TEXT, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE INDEX IF NOT EXISTS inventory_history_idx ON inventory_entries(medicine_id, created_at, id);
      CREATE INDEX IF NOT EXISTS inventory_proposal_idx ON inventory_entries(proposal_id);
      CREATE TABLE IF NOT EXISTS inventory_proposals (
        id TEXT PRIMARY KEY, request_key TEXT UNIQUE, fingerprint TEXT NOT NULL, command_json TEXT NOT NULL,
        expected_json TEXT NOT NULL, preview_json TEXT NOT NULL, source TEXT NOT NULL,
        expires_at INTEGER NOT NULL, result_json TEXT, created_at INTEGER NOT NULL
      );
    `);
    if (!db.prepare('SELECT 1 FROM inventory_migrations WHERE version=1').get()) {
      db.exec(`
        INSERT OR IGNORE INTO inventory_revisions(medicine_id) SELECT id FROM medicines;
        INSERT INTO inventory_entries(id,medicine_id,medicine_name,brand,spec,expires_at,type,
          quantity_before,quantity_after,before_milli,after_milli,delta_milli,unit,reason,source)
        SELECT inventory_uuid(),id,name,brand,spec,expires_at,'opening',NULL,quantity,NULL,
          inventory_milli(quantity),NULL,inventory_unit(quantity),'V1期初快照；不推测历史变动','migration' FROM medicines;
        INSERT INTO inventory_migrations VALUES(1,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
      `);
    }
    db.exec(`
      CREATE TRIGGER IF NOT EXISTS inventory_entries_no_update BEFORE UPDATE ON inventory_entries
      BEGIN SELECT RAISE(ABORT,'Inventory history is immutable'); END;
      CREATE TRIGGER IF NOT EXISTS inventory_entries_no_delete BEFORE DELETE ON inventory_entries
      BEGIN SELECT RAISE(ABORT,'Inventory history is immutable'); END;
      CREATE TRIGGER IF NOT EXISTS inventory_after_insert AFTER INSERT ON medicines
      BEGIN
        INSERT INTO inventory_revisions(medicine_id,version) VALUES(NEW.id,0);
        INSERT INTO inventory_entries(id,medicine_id,medicine_name,brand,spec,expires_at,type,
          quantity_before,quantity_after,before_milli,after_milli,delta_milli,unit,reason,source,proposal_id,related_entry_id)
        VALUES(inventory_uuid(),NEW.id,NEW.name,NEW.brand,NEW.spec,NEW.expires_at,
          coalesce(nullif(inventory_kind(),''),'inbound'),NULL,NEW.quantity,0,inventory_milli(NEW.quantity),
          inventory_milli(NEW.quantity),inventory_unit(NEW.quantity),inventory_reason(),inventory_source(),inventory_proposal(),inventory_related());
      END;
      CREATE TRIGGER IF NOT EXISTS inventory_after_update AFTER UPDATE ON medicines
      WHEN OLD.quantity IS NOT NEW.quantity OR OLD.name IS NOT NEW.name OR OLD.brand IS NOT NEW.brand OR OLD.name_en IS NOT NEW.name_en
        OR OLD.spec IS NOT NEW.spec OR OLD.expires_at IS NOT NEW.expires_at OR OLD.category IS NOT NEW.category
        OR OLD.notes IS NOT NEW.notes OR OLD.location IS NOT NEW.location OR OLD.usage_desc IS NOT NEW.usage_desc
      BEGIN
        UPDATE inventory_revisions SET version=version+1 WHERE medicine_id=NEW.id;
        INSERT INTO inventory_entries(id,medicine_id,medicine_name,brand,spec,expires_at,type,
          quantity_before,quantity_after,before_milli,after_milli,delta_milli,unit,reason,source,proposal_id,related_entry_id)
        VALUES(inventory_uuid(),NEW.id,NEW.name,NEW.brand,NEW.spec,NEW.expires_at,
          coalesce(nullif(inventory_kind(),''),CASE WHEN OLD.quantity IS NOT NEW.quantity THEN 'adjustment' ELSE 'metadata' END),
          OLD.quantity,NEW.quantity,inventory_milli(OLD.quantity),inventory_milli(NEW.quantity),
          inventory_milli(NEW.quantity)-inventory_milli(OLD.quantity),inventory_unit(NEW.quantity),inventory_reason(),inventory_source(),inventory_proposal(),inventory_related());
      END;
      CREATE TRIGGER IF NOT EXISTS inventory_after_delete AFTER DELETE ON medicines
      BEGIN
        UPDATE inventory_revisions SET version=version+1 WHERE medicine_id=OLD.id;
        INSERT INTO inventory_entries(id,medicine_id,medicine_name,brand,spec,expires_at,type,
          quantity_before,quantity_after,before_milli,after_milli,delta_milli,unit,reason,source,proposal_id,related_entry_id)
        VALUES(inventory_uuid(),OLD.id,OLD.name,OLD.brand,OLD.spec,OLD.expires_at,'delete',OLD.quantity,NULL,
          inventory_milli(OLD.quantity),0,-inventory_milli(OLD.quantity),inventory_unit(OLD.quantity),inventory_reason(),inventory_source(),inventory_proposal(),inventory_related());
      END;
    `);
  }).immediate();
  contexts.set(db, state);
}
