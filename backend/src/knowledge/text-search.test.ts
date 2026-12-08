import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initializeKnowledge } from './database';
import { storeDocument } from './repository';
import { confirmUpload, previewUpload } from './service';
import { fdaDocument } from './sources';
import { rebuildTextIndex } from './text-index';
import { textSearch } from './text-search';
import type { Document } from './types';

let db: Database.Database;
const base = fdaDocument({ set_id: '12345678-1234-1234-1234-123456789abc', openfda: { generic_name: ['TEST'] } })!;
const sample = (id: string, fields: Partial<Document['fields']>, extra: Partial<Document> = {}): Document =>
  ({ ...base, id, ...extra, fields: { ...base.fields, ...fields } });
const ids = (result: ReturnType<typeof textSearch>) => result.items.map(({ document }) => document.id);
const insertOld = (doc: Document) => db.prepare('INSERT INTO knowledge_documents VALUES(?,?,?)').run(doc.id, JSON.stringify(doc), doc.retrievedAt);

beforeEach(() => { db = new Database(':memory:'); db.pragma('foreign_keys = ON'); initializeKnowledge(db); });
afterEach(() => { vi.restoreAllMocks(); db.close(); });

it('backfills old versions and confirmed upload fields, never unpublished or removed draft text', () => {
  const old = sample('official', { storage: '避光保存' });
  const user = sample('confirmed', { storage: '避光保存' }, { source: 'user', sourceId: 'old-upload' });
  insertOld(old);
  insertOld(user);
  db.prepare('INSERT INTO knowledge_uploads VALUES(?,?,?,?)').run('old-upload', JSON.stringify({ originalText: '未保留的文字' }), user.id, base.retrievedAt);
  previewUpload(db, { name: '示例', text: '【储存】未确认的文字' });
  initializeKnowledge(db);
  initializeKnowledge(db);
  expect(ids(textSearch(db, { query: '避光保存' }))).toEqual(['confirmed', 'official']);
  expect(textSearch(db, { query: '未保留的文字' }).total).toBe(0);
  expect(textSearch(db, { query: '未确认的文字' }).total).toBe(0);
  expect(db.prepare('SELECT count(*) n FROM knowledge_search_fields').get()).toEqual({ n: 2 });
  expect(() => db.prepare('UPDATE knowledge_documents SET json=? WHERE id=?').run('{}', old.id)).toThrow('immutable');
  expect(() => db.prepare('DELETE FROM knowledge_documents WHERE id=?').run(old.id)).toThrow('immutable');
  rebuildTextIndex(db);
  expect(ids(textSearch(db, { query: '避光保存' }))).toEqual(['confirmed', 'official']);
  expect(db.prepare('SELECT json FROM knowledge_documents WHERE id=?').get(user.id)).toEqual({ json: JSON.stringify(user) });
});

it('indexes confirmed changes incrementally and ignores duplicate inserts with different content', () => {
  const draft = previewUpload(db, { name: '示例', text: '【储存】草稿内容\n【禁忌】演示' });
  expect(textSearch(db, { query: '草稿内容' }).total).toBe(0);
  const input = { ...draft.identity, fields: { ...draft.fields, storage: '最终内容' } };
  const doc = confirmUpload(db, draft.id, input, true);
  expect(confirmUpload(db, draft.id, input, true).id).toBe(doc.id);
  storeDocument(db, { ...doc, fields: { ...doc.fields, storage: '重复写入' } });
  expect(ids(textSearch(db, { query: '最终内容' }))).toEqual([doc.id]);
  expect(textSearch(db, { query: '草稿内容' }).total).toBe(0);
  expect(textSearch(db, { query: '重复写入' }).total).toBe(0);
  expect(db.prepare('SELECT count(*) n FROM knowledge_search_fields WHERE document_id=?').get(doc.id)).toEqual({ n: 2 });
});

it('rolls back original save and index when the index write fails', () => {
  const doc = sample('new', { storage: '避光保存' });
  db.exec("CREATE TRIGGER fail_search_insert BEFORE INSERT ON knowledge_search_fields BEGIN SELECT RAISE(ABORT,'index error'); END");
  expect(() => storeDocument(db, doc)).toThrow('index error');
  expect(db.prepare('SELECT id FROM knowledge_documents WHERE id=?').get(doc.id)).toBeUndefined();
  expect(db.prepare('SELECT * FROM knowledge_search_state').all()).toEqual([]);
  db.exec('DROP TRIGGER fail_search_insert');
  storeDocument(db, doc);
  expect(ids(textSearch(db, { query: '避光保存' }))).toEqual([doc.id]);
});

it('verifies contiguous terms within one field, groups versions and sorts before paging', () => {
  storeDocument(db, sample('phrase', { storage: '避光、光保、保存' }));
  storeDocument(db, sample('split', { storage: '避光保存', warnings: '肝功能不全' }));
  for (const id of ['b', 'a']) storeDocument(db, sample(id, { storage: '避光保存，肝功能不全' }));
  storeDocument(db, sample('newer', { storage: '避光保存，肝功能不全' }, { retrievedAt: '2099-12-01T00:00:00.000Z' }));
  storeDocument(db, sample('more', { storage: '肝功能不全，避光保存，避光保存' }, { source: 'user' }));
  const query = '避光保存 肝功能不全 避光保存';
  expect(textSearch(db, { query: '避光保存' }).total).toBe(5);
  const firstPage = textSearch(db, { query, limit: 2 });
  expect(firstPage.total).toBe(4);
  expect(ids(firstPage)).toEqual(['more', 'newer']);
  expect(ids(textSearch(db, { query, limit: 2, offset: 2 }))).toEqual(['a', 'b']);
  expect(ids(textSearch(db, { query, fields: ['storage'], source: 'user' }))).toEqual(['more']);
  expect(textSearch(db, { query, fields: ['warnings'] }).total).toBe(0);
});

it('returns exact UTF-16 snippets, including normalization, punctuation and non-BMP text', () => {
  const original = '前'.repeat(250) + '𠮷🙂\n不可将ＡＢ拆分，需避光保存。<b>原文</b>' + '后'.repeat(250);
  storeDocument(db, sample('unicode', { storage: original }));
  const hit = textSearch(db, { query: 'ab 避光保存' }).items[0].hits[0];
  expect(hit.snippet).toBe(original.slice(hit.start, hit.end));
  expect(hit.snippet).toContain('𠮷🙂\n不可');
  expect(hit.highlights.map(({ start, end }) => hit.snippet.slice(start, end))).toEqual(['ＡＢ', '避光保存']);
  expect(hit.truncatedAfter).toBe(true);
  expect(ids(textSearch(db, { query: '<b>原文</b>' }))).toEqual(['unicode']);
  expect(ids(textSearch(db, { query: '𠮷' }))).toEqual(['unicode']);
  expect(textSearch(db, { query: '资料没有这个词' }).total).toBe(0);
});

it('uses the scan when FTS5 is unavailable and repairs an index that missed those writes', () => {
  storeDocument(db, sample('indexed', { storage: '避光保存' }));
  const available = textSearch(db, { query: '避光保存' });
  const hasFts = (db.pragma('module_list') as { name: string }[]).some(module => module.name === 'fts5');
  expect(available.engine).toBe(hasFts ? 'fts5' : 'scan');
  const pragma = db.pragma.bind(db);
  const omitFts = vi.spyOn(db, 'pragma').mockImplementation((name, options) => name === 'module_list' ? [] : pragma(name, options));
  expect(textSearch(db, { query: '避光保存' })).toEqual({ ...available, engine: 'scan' });
  storeDocument(db, sample('during-scan', { storage: '避光保存' }));
  omitFts.mockRestore();
  expect(ids(textSearch(db, { query: '避光保存' }))).toEqual(['during-scan', 'indexed']);
  if (hasFts) db.exec('DROP TABLE knowledge_search_fts');
  expect(ids(textSearch(db, { query: '避光保存' }))).toEqual(['during-scan', 'indexed']);
});

it('persists versions across reopen and finds legacy inserts beyond the materials list', () => {
  const directory = mkdtempSync(join(tmpdir(), 'medkit-text-index-'));
  const path = join(directory, 'test.db');
  try {
    const old = sample('oldest', { storage: '避光保存' }, { retrievedAt: '2000-01-01T00:00:00.000Z' });
    const writer = new Database(path);
    try {
      initializeKnowledge(writer);
      const insert = writer.prepare('INSERT INTO knowledge_documents VALUES(?,?,?)');
      insert.run(old.id, JSON.stringify(old), old.retrievedAt);
      for (let i = 0; i < 101; i++) {
        const next = sample(`later-${i}`, { storage: '仅为测试' });
        insert.run(next.id, JSON.stringify(next), next.retrievedAt);
      }
    } finally { writer.close(); }
    for (let i = 0; i < 2; i++) {
      const reader = new Database(path);
      try {
        initializeKnowledge(reader);
        const result = textSearch(reader, { query: '避光保存' });
        expect(ids(result)).toEqual([old.id]);
        expect(result.items[0].document.stale).toBe(true);
        expect(reader.prepare('SELECT count(*) n FROM knowledge_search_fields').get()).toEqual({ n: 102 });
      } finally { reader.close(); }
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

it('keeps snippets bounded with repeated adjacent matches', () => {
  storeDocument(db, sample('repeated', { storage: '避'.repeat(8000) }));
  const [item] = textSearch(db, { query: '避避' }).items;
  expect(item.hitCount).toBe(7999);
  expect(item.hits.length).toBeLessThanOrEqual(3);
  expect(item.hits[0].snippet.length).toBeLessThanOrEqual(180);
});
