import { randomUUID } from 'node:crypto';
import type { SqliteDatabase } from '../db/client';
import { initializeKnowledge } from './database';
import { compatible, normalizeIdentity } from './identity';
import { fromDailyMed, fromFda, type Fetcher, officialFetch } from './sources';
import { KnowledgeError, notice, type Document, type SearchResult } from './types';
import { indexSavedDocument } from './text-index';
export const TTL = 24 * 60 * 60 * 1000;
export function record(db: SqliteDatabase, kind: string, query: unknown, result: unknown) {
  db.prepare('INSERT INTO knowledge_history VALUES(?,?,?,?,?)').run(randomUUID(), kind, JSON.stringify(query), JSON.stringify(result), new Date().toISOString());
}
export function storeDocument(db: SqliteDatabase, doc: Document) {
  db.transaction(() => {
    db.prepare('INSERT OR IGNORE INTO knowledge_documents VALUES(?,?,?)').run(doc.id, JSON.stringify(doc), doc.retrievedAt);
    indexSavedDocument(db, doc.id);
  })();
}
export function document(db: SqliteDatabase, id: string): Document {
  const row = db.prepare('SELECT json FROM knowledge_documents WHERE id=?').get(id) as { json: string } | undefined;
  if (!row) throw new KnowledgeError('资料不存在，请先检索并选择来源', 404);
  return JSON.parse(row.json);
}
export async function search(db: SqliteDatabase, input: unknown, refresh = false, fetcher: Fetcher = officialFetch): Promise<SearchResult> {
  initializeKnowledge(db); const query = normalizeIdentity(input), key = JSON.stringify(query), now = new Date().toISOString();
  const cached = db.prepare('SELECT json,checked_at FROM knowledge_cache WHERE query=?').get(key) as { json: string; checked_at: string } | undefined;
  if (!refresh && cached && Date.now() - Date.parse(cached.checked_at) < TTL) {
    const result = { ...JSON.parse(cached.json), mode: 'cache' } as SearchResult; record(db, 'search', query, result); return result;
  }
  const errors: string[] = []; let docs: Document[] = [];
  for (const [name, provider] of [['openFDA', fromFda], ['DailyMed', fromDailyMed]] as const) {
    try { docs = (await provider(query, fetcher)).filter(d => compatible(query, d)); if (docs.length) break; }
    catch (error) { errors.push(`${name}: ${error instanceof Error ? error.message : '来源异常'}`); }
  }
  let result: SearchResult = { status: docs.length ? 'candidates' : errors.length ? 'unavailable' : 'unmatched', candidates: docs,
    errors, mode: 'online', retrievedAt: now, query, notice };
  if (!docs.length && errors.length && cached) result = { ...JSON.parse(cached.json), mode: 'stale', errors,
    notice: `${notice} 在线核验失败，以下为旧缓存，不能视为最新说明书。` };
  if (docs.length || !errors.length) db.transaction(() => {
    docs.forEach(d => storeDocument(db, d));
    db.prepare('INSERT INTO knowledge_cache VALUES(?,?,?) ON CONFLICT(query) DO UPDATE SET json=excluded.json,checked_at=excluded.checked_at').run(key, JSON.stringify(result), now);
  })();
  record(db, 'search', query, result); return result;
}
