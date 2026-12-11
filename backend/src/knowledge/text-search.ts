import type { SqliteDatabase } from '../db/client';
import { fieldLabels, KnowledgeError, type Document, type Field } from './types';
import { backfillTextIndex, normalizeSearchText, searchTokens } from './text-index';
import { TTL } from './repository';

type Range = { start: number; end: number };
export type TextHit = Range & { field: Field; snippet: string; highlights: Range[]; truncatedAfter: boolean };
export type TextSearchDocument = Omit<Document, 'fields' | 'identityEvidence'> & { stale: boolean };
export type TextSearchResult = {
  query: string; engine: 'fts5' | 'scan'; total: number; limit: number; offset: number;
  items: { document: TextSearchDocument; hitCount: number; hits: TextHit[] }[];
};

function validateInput(raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new KnowledgeError('检索参数无效');
  const b = raw as Record<string, unknown>;
  if (typeof b.query !== 'string' || !b.query.trim() || b.query.length > 100 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(b.query))
    throw new KnowledgeError('请输入1至100字的正文关键词，多个条件用空格分隔');
  const fields = b.fields ?? Object.keys(fieldLabels);
  if (!Array.isArray(fields) || !fields.length || fields.length > Object.keys(fieldLabels).length || fields.some(k => typeof k !== 'string' || !Object.hasOwn(fieldLabels, k)))
    throw new KnowledgeError('检索字段无效');
  const source = b.source ?? 'all';
  if (!['all', 'openFDA', 'DailyMed', 'user'].includes(source as string)) throw new KnowledgeError('资料来源无效');
  const limit = b.limit ?? 20, offset = b.offset ?? 0;
  if (!Number.isSafeInteger(limit) || Number(limit) < 1 || Number(limit) > 50 || !Number.isSafeInteger(offset) || Number(offset) < 0 || Number(offset) > 10000)
    throw new KnowledgeError('分页参数无效');
  const query = b.query.trim();
  return { query, terms: [...new Set(query.split(/\s+/u).map(normalizeSearchText))], fields: [...new Set(fields)] as Field[], source, limit: Number(limit), offset: Number(offset) };
}

function mappedText(original: string) {
  let normalized = '', pos = 0;
  const starts: number[] = [], ends: number[] = [];
  for (const c of original) {
    const n = c.normalize('NFKC').toLowerCase();
    normalized += n;
    for (let i = 0; i < n.length; i++) { starts.push(pos); ends.push(pos + c.length); }
    pos += c.length;
  }
  return { normalized, starts, ends };
}

// Count every literal occurrence for deterministic ranking, retain bounded locations.
function locate(original: string, terms: string[]) {
  const { normalized, starts, ends } = mappedText(original);
  const ranges: Range[] = [];
  let count = 0;
  for (const term of terms) {
    let position = normalized.indexOf(term);
    if (position < 0) return undefined;
    let retained = 0;
    while (position >= 0) {
      count++;
      if (retained++ < 100) ranges.push({ start: starts[position], end: ends[position + term.length - 1] });
      position = normalized.indexOf(term, position + 1);
    }
  }
  ranges.sort((a, b) => a.start - b.start || a.end - b.end);
  return { count, ranges };
}

function snippets(original: string, field: Field, ranges: Range[]): TextHit[] {
  const windows: Range[] = [];
  for (const range of ranges) {
    if (windows.some(w => range.start >= w.start && range.end <= w.end)) continue;
    if (windows.length === 3) break;
    let start = Math.max(0, range.start - 70), end = Math.min(original.length, Math.max(range.end + 70, start + 180));
    // Never cut a UTF-16 surrogate pair at either context boundary.
    if (start && /[\uDC00-\uDFFF]/.test(original[start])) start--;
    if (end < original.length && /[\uDC00-\uDFFF]/.test(original[end])) end++;
    windows.push({ start, end });
  }
  return windows.map(({ start, end }) => {
    const highlights: Range[] = [];
    for (const range of ranges) {
      if (range.start < start || range.end > end) continue;
      const last = highlights.at(-1);
      if (last && range.start - start < last.end) last.end = Math.max(last.end, range.end - start);
      else highlights.push({ start: range.start - start, end: range.end - start });
    }
    return { field, start, end, snippet: original.slice(start, end), highlights, truncatedAfter: end < original.length };
  });
}

export function textSearch(db: SqliteDatabase, raw: unknown): TextSearchResult {
  const input = validateInput(raw);
  const fts = backfillTextIndex(db);
  return db.transaction(() => {
    const useFts = fts && input.terms.every(t => /^[\p{L}\p{N}]+$/u.test(t) && Array.from(t).length > 1);
    const grams = [...new Set(input.terms.flatMap(searchTokens))];
    const params: (string | number)[] = [...input.fields];
    let where = `f.field IN (${input.fields.map(() => '?').join(',')})`;
    if (useFts) {
      where += ' AND f.id IN (SELECT rowid FROM knowledge_search_fts WHERE knowledge_search_fts MATCH ?)';
      // Only internally encoded tokens reach MATCH, never raw query operators.
      params.push(grams.map(g => `"${g}"`).join(' AND '));
    }
    for (const term of input.terms) { where += ' AND instr(f.normalized_text,?)>0'; params.push(term); }
    const rows = db.prepare(`SELECT f.document_id,f.field,d.json FROM knowledge_search_fields f
      JOIN knowledge_documents d ON d.id=f.document_id WHERE ${where} ORDER BY f.document_id,f.id`).iterate(...params) as Iterable<{ document_id: string; field: Field; json: string }>;
    const grouped = new Map<string, TextSearchResult['items'][number]>();
    const now = Date.now();
    let current: { id: string; doc: Document } | undefined;
    for (const row of rows) {
      if (current?.id !== row.document_id) current = { id: row.document_id, doc: JSON.parse(row.json) };
      const { doc } = current;
      if (input.source !== 'all' && doc.source !== input.source) continue;
      // Always verify/quote the actual field, not a stale or altered derived copy.
      const original = doc.fields[row.field];
      const located = locate(original, input.terms);
      if (!located) continue;
      let item = grouped.get(row.document_id);
      if (!item) {
        const { fields: _fields, identityEvidence: _identityEvidence, ...metadata } = doc;
        item = { document: { ...metadata, stale: now - Date.parse(doc.retrievedAt) >= TTL }, hitCount: 0, hits: [] };
        grouped.set(row.document_id, item);
      }
      item.hitCount += located.count;
      item.hits.push(...snippets(original, row.field, located.ranges));
    }
    const items = [...grouped.values()].sort((a, b) => b.hitCount - a.hitCount
      || (Date.parse(b.document.retrievedAt) || 0) - (Date.parse(a.document.retrievedAt) || 0)
      || (a.document.id < b.document.id ? -1 : a.document.id > b.document.id ? 1 : 0));
    return { query: input.query, engine: useFts ? 'fts5' : 'scan', total: items.length, limit: input.limit, offset: input.offset,
      items: items.slice(input.offset, input.offset + input.limit) };
  })();
}
