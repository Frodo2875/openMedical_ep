import type { SqliteDatabase } from '../db/client';
import { backfillTextIndex } from './text-index';
export function initializeKnowledge(db: SqliteDatabase) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS knowledge_documents(id TEXT PRIMARY KEY, json TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TRIGGER IF NOT EXISTS knowledge_documents_no_update BEFORE UPDATE ON knowledge_documents BEGIN SELECT RAISE(ABORT,'knowledge versions are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS knowledge_documents_no_delete BEFORE DELETE ON knowledge_documents BEGIN SELECT RAISE(ABORT,'knowledge versions are immutable'); END;
    CREATE TABLE IF NOT EXISTS knowledge_cache(query TEXT PRIMARY KEY, json TEXT NOT NULL, checked_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS knowledge_links(medicine_id INTEGER PRIMARY KEY, document_id TEXT NOT NULL REFERENCES knowledge_documents(id), fingerprint TEXT NOT NULL, checked_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS knowledge_uploads(id TEXT PRIMARY KEY, json TEXT NOT NULL, confirmed_id TEXT, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS knowledge_history(id TEXT PRIMARY KEY, kind TEXT NOT NULL, query TEXT NOT NULL, result TEXT NOT NULL, created_at TEXT NOT NULL);
  `);
  backfillTextIndex(db);
}
