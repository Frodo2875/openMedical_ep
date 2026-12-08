import type { SqliteDatabase } from '../db/client';
import { fieldLabels, type Document, type Field } from './types';

const INDEX_VERSION = 1;
export const normalizeSearchText = (text: string) => Array.from(text, c => c.normalize('NFKC').toLowerCase()).join('');

// ASCII encoding keeps SQLite's tokenizer independent of Unicode/CJK versions.
// Bigrams also support literal substrings within English words, without stemming.
export function searchTokens(normalized: string): string[] {
  const tokens = new Set<string>();
  for (const run of normalized.match(/[\p{L}\p{N}]+/gu) || []) {
    const chars = Array.from(run);
    for (let i = 0; i + 1 < chars.length; i++)
      tokens.add(`t${chars[i].codePointAt(0)!.toString(16)}x${chars[i + 1].codePointAt(0)!.toString(16)}`);
  }
  return [...tokens];
}

function initializeTextIndex(db: SqliteDatabase): boolean {
  db.exec(`
    CREATE TABLE IF NOT EXISTS knowledge_search_fields(
      id INTEGER PRIMARY KEY AUTOINCREMENT, document_id TEXT NOT NULL REFERENCES knowledge_documents(id),
      field TEXT NOT NULL, original_text TEXT NOT NULL, normalized_text TEXT NOT NULL, tokens TEXT NOT NULL,
      UNIQUE(document_id,field));
    CREATE TABLE IF NOT EXISTS knowledge_search_state(
      document_id TEXT PRIMARY KEY REFERENCES knowledge_documents(id), version INTEGER NOT NULL);
  `);
  const modules = db.pragma('module_list') as { name: string }[];
  const fts = modules.some(module => module.name === 'fts5');
  if (fts) db.exec('CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_search_fts USING fts5(tokens)');
  return fts;
}

// Only the stored immutable document is authoritative, never a duplicate caller's payload.
function indexDocument(db: SqliteDatabase, id: string, fts: boolean) {
  const state = db.prepare('SELECT version FROM knowledge_search_state WHERE document_id=?').get(id) as { version: number } | undefined;
  if (state?.version === INDEX_VERSION) return;
  const row = db.prepare('SELECT json FROM knowledge_documents WHERE id=?').get(id) as { json: string } | undefined;
  if (!row) throw Error('Cannot index a missing knowledge document');
  const doc: Document = JSON.parse(row.json);
  if (fts) db.prepare('DELETE FROM knowledge_search_fts WHERE rowid IN (SELECT id FROM knowledge_search_fields WHERE document_id=?)').run(id);
  db.prepare('DELETE FROM knowledge_search_fields WHERE document_id=?').run(id);
  for (const field of Object.keys(fieldLabels) as Field[]) {
    const original = doc.fields[field];
    if (!original?.trim()) continue;
    const normalized = normalizeSearchText(original);
    const tokens = searchTokens(normalized).join(' ');
    const inserted = db.prepare('INSERT INTO knowledge_search_fields(document_id,field,original_text,normalized_text,tokens) VALUES(?,?,?,?,?)')
      .run(id, field, original, normalized, tokens);
    if (fts) db.prepare('INSERT INTO knowledge_search_fts(rowid,tokens) VALUES(?,?)').run(inserted.lastInsertRowid, tokens);
  }
  db.prepare('INSERT INTO knowledge_search_state VALUES(?,?) ON CONFLICT(document_id) DO UPDATE SET version=excluded.version').run(id, INDEX_VERSION);
}

export function indexSavedDocument(db: SqliteDatabase, id: string) {
  indexDocument(db, id, initializeTextIndex(db));
}

export function backfillTextIndex(db: SqliteDatabase) {
  return db.transaction(() => {
    const fts = initializeTextIndex(db);
    const missing = db.prepare(`SELECT d.id FROM knowledge_documents d LEFT JOIN knowledge_search_state s ON s.document_id=d.id
      WHERE s.version IS NULL OR s.version!=? ORDER BY d.id`).all(INDEX_VERSION) as { id: string }[];
    for (const { id } of missing) indexDocument(db, id, fts);
    if (fts) {
      // Recover when the FTS table was removed or rows were saved on a build without it.
      db.exec(`INSERT INTO knowledge_search_fts(rowid,tokens)
        SELECT f.id,f.tokens FROM knowledge_search_fields f
        LEFT JOIN knowledge_search_fts s ON s.rowid=f.id WHERE s.rowid IS NULL`);
    }
    return fts;
  }).immediate();
}

// Safe to discard/rebuild only these derived tables; never rewrites documents or uploads.
export function rebuildTextIndex(db: SqliteDatabase) {
  db.transaction(() => {
    const fts = initializeTextIndex(db);
    if (fts) db.exec('DELETE FROM knowledge_search_fts');
    db.exec('DELETE FROM knowledge_search_fields; DELETE FROM knowledge_search_state;');
    backfillTextIndex(db);
  }).immediate();
}
