import { createHash, randomUUID } from 'node:crypto';
import type { SqliteDatabase } from '../db/client';
import { fieldLabels, KnowledgeError, notice, type Document, type Field, type Identity } from './types';
import { compatible, declaredManufacturers, labelForm, norm, normalizeIdentity, statedForms } from './identity';
import { document, record, search, storeDocument, TTL } from './repository';
import { versionDocument } from './sources';
export function medicine(db: SqliteDatabase, id: number) {
  if (!Number.isSafeInteger(id) || id < 1) throw new KnowledgeError('药箱批次ID无效');
  const row = db.prepare('SELECT * FROM medicines WHERE id=?').get(id) as Record<string, any> | undefined;
  if (!row) throw new KnowledgeError('药箱记录不存在', 404); return row;
}
export const fingerprint = (m: Record<string, any>) => createHash('sha256').update(JSON.stringify([m.name, m.name_en || '', m.brand || '', m.spec || ''])).digest('hex');
export function medicineIdentity(m: Record<string, any>): Identity {
  return { name: m.name, ...(m.spec ? { strength: m.spec } : {}), ...(m.brand ? {brand:m.brand} : {}) };
}
export function linkStatus(db: SqliteDatabase, id: number) {
  const m = medicine(db, id), row = db.prepare('SELECT * FROM knowledge_links WHERE medicine_id=?').get(id) as { document_id: string; fingerprint: string; checked_at: string } | undefined;
  if (!row) return { status: 'unlinked', medicine: m };
  const d = document(db, row.document_id);
  return { status: fingerprint(m) !== row.fingerprint ? 'identity_changed' : Date.now() - Date.parse(row.checked_at) >= TTL ? 'recheck' : 'linked',
    medicine: m, document: d, checkedAt: row.checked_at, fingerprint: row.fingerprint };
}
export function link(db: SqliteDatabase, id: number, documentId: string, expectedFingerprint: string, confirmed: unknown) {
  if (confirmed !== true) throw new KnowledgeError('须核对药箱身份、地区和资料后明确确认关联');
  return db.transaction(() => {
    const m = medicine(db, id), d = document(db, documentId), current = fingerprint(m);
    if (current !== expectedFingerprint) throw new KnowledgeError('药品身份已变化，请重新查询和核对', 409);
    const forms = d.identityEvidence?.forms?.map(labelForm) ?? [];
    const batchForms = statedForms(m.name).map(labelForm);
    if (new Set(forms).size > 1) throw new KnowledgeError('说明书列出多个剂型，无法确定适用的剂型，请核对包装');
    if (forms.length && batchForms.some(form => !forms.includes(form))) throw new KnowledgeError('药箱剂型与说明书明确标注的剂型冲突，请核对包装');
    if (new Set(declaredManufacturers(d).map(norm)).size > 1) throw new KnowledgeError('说明书列出多个厂家，无法确定适用的厂家，请核对包装');
    if (!compatible(medicineIdentity(m), d, true) || m.brand && !d.names.some(n => norm(n) === norm(m.brand))) throw new KnowledgeError('药箱名称、品牌、剂型或规格与资料不一致/不完整，不能关联');
    if (!m.spec || !d.strength || !d.form) throw new KnowledgeError('关联需要明确的规格和剂型，请补充身份或使用准确的用户说明书');
    if (Date.now() - Date.parse(d.retrievedAt) >= TTL) throw new KnowledgeError('资料过旧，请先在线重新核验或重新核对用户资料');
    db.prepare('INSERT INTO knowledge_links VALUES(?,?,?,?) ON CONFLICT(medicine_id) DO UPDATE SET document_id=excluded.document_id,fingerprint=excluded.fingerprint,checked_at=excluded.checked_at').run(id, d.id, current, new Date().toISOString());
    record(db, 'link', { medicineId: id, documentId: d.id }, { fingerprint: current }); return linkStatus(db, id);
  })();
}
export async function searchMedicine(db: SqliteDatabase, id: number, refresh = false) {
  const m = medicine(db, id); return { medicine: m, fingerprint: fingerprint(m), linkage: linkStatus(db, id), result: await search(db, medicineIdentity(m), refresh) };
}
export function facts(db: SqliteDatabase, ids: string[], selected: Field[] = Object.keys(fieldLabels) as Field[]) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 4 || new Set(ids).size !== ids.length || ids.some(id => typeof id !== 'string')) throw new KnowledgeError('请选择1至4份不同的具体药品资料');
  if (!Array.isArray(selected) || !selected.length || selected.some(k => !Object.hasOwn(fieldLabels, k))) throw new KnowledgeError('查询字段无效');
  const docs = ids.map(id => document(db, id));
  const rows = selected.map(field => ({ field, label: fieldLabels[field], cells: docs.map(d => ({ documentId: d.id,
    text: d.fields[field] || '资料未提供，无法确认；未提及不等于不存在。', available: !!d.fields[field], source: { type: d.source, url: d.url, sourceId: d.sourceId, region: d.region, updated: d.updated, retrievedAt: d.retrievedAt } })) }));
  const result = { documents: docs, rows, notice, conflicts: docs.length > 1 ? '不同标签信息分别展示，存在差异或缺项时不作自动裁决，不能据此判断哪种药更适合个人。' : '',
    stale: docs.some(d => Date.now() - Date.parse(d.retrievedAt) >= TTL) };
  record(db, docs.length > 1 ? 'compare' : 'facts', { ids, fields: selected }, { documentIds: ids }); return result;
}
export function history(db: SqliteDatabase, offset = 0) {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new KnowledgeError('分页无效');
  return { total: (db.prepare('SELECT count(*) n FROM knowledge_history').get() as { n: number }).n,
    entries: (db.prepare('SELECT id,kind,query,result,created_at FROM knowledge_history ORDER BY rowid DESC LIMIT 30 OFFSET ?').all(offset) as {id:string;kind:string;query:string;result:string;created_at:string}[]).map(row => {
      const q=JSON.parse(row.query), ids=q.ids || q.documentIds || (q.documentId ? [q.documentId] : []);
      return {...row, summary:q.name || q.text || q.identity?.name || ids.map((id:string) => {try{return document(db,id).title}catch{return '历史资料'}}).join(' / ') || (q.medicineId ? `药箱批次 #${q.medicineId}` : '资料核对')};
    }) };
}
export function materials(db: SqliteDatabase) {
  return (db.prepare('SELECT json FROM knowledge_documents ORDER BY rowid DESC LIMIT 100').all() as { json: string }[]).map(row => {
    const d: Document = JSON.parse(row.json); return { ...d, stale: Date.now() - Date.parse(d.retrievedAt) >= TTL };
  });
}
const uploadLabels: Record<Field, string[]> = {
  ingredients: ['成份', '成分', '活性成分'], indications: ['适应症', '适应证', '功能主治', '用途'], contraindications: ['禁忌'],
  warnings: ['注意事项', '警告'], adverse: ['不良反应'], interactions: ['药物相互作用', '相互作用'], storage: ['贮藏', '储存'],
};
export function extractUpload(raw: unknown) {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 100_000) throw new KnowledgeError('请输入1至100000字的说明书文本');
  const fields = Object.fromEntries(Object.keys(fieldLabels).map(k => [k, ''])) as Record<Field, string>;
  let current: Field | undefined;
  for (const line of raw.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:【|\[)?([^】\]:：]{2,12})(?:】|\]|[:：])\s*(.*)$/);
    if (match) { current = (Object.keys(uploadLabels) as Field[]).find(k => uploadLabels[k].includes(match[1].trim())); if (current) fields[current] += match[2]; }
    else if (current) fields[current] += '\n' + line;
  }
  return fields;
}
export function previewUpload(db: SqliteDatabase, input: unknown) {
  const b = input as { name?: unknown; form?: unknown; strength?: unknown; filename?: unknown; text?: unknown; fields?: unknown };
  const identity = normalizeIdentity(b), fields = extractUpload(b.text);
  const id = randomUUID(), filename = typeof b.filename === 'string' ? b.filename.slice(0,180) : '用户说明书.txt';
  const draft = { identity, fields, filename, originalText: b.text, notice: '用户提供资料，尚未核对，非官方数据。请逐字段核对后保存。' };
  db.prepare('INSERT INTO knowledge_uploads VALUES(?,?,NULL,?)').run(id, JSON.stringify(draft), new Date().toISOString());
  return { id, ...draft };
}
export function confirmUpload(db: SqliteDatabase, id: string, input: unknown, confirmed: unknown) {
  if (confirmed !== true) throw new KnowledgeError('请先核对说明书原文和提取字段，再确认保存');
  return db.transaction(() => {
    const row = db.prepare('SELECT * FROM knowledge_uploads WHERE id=?').get(id) as { json: string; confirmed_id: string | null; created_at: string } | undefined;
    if (!row) throw new KnowledgeError('上传草稿不存在', 404); if (row.confirmed_id) return document(db, row.confirmed_id);
    if (Date.now() - Date.parse(row.created_at) > 30 * 60 * 1000) throw new KnowledgeError('核对草稿已过期，请重新上传');
    const draft = JSON.parse(row.json), b = input as Record<string, unknown>, identity = normalizeIdentity(b), fields = b.fields as Record<Field, string>;
    if (!fields || Object.keys(fields).some(k => !Object.hasOwn(fieldLabels, k)) || Object.keys(fieldLabels).some(k => typeof fields[k as Field] !== 'string' || fields[k as Field].length > 100_000)) throw new KnowledgeError('请核对完整字段，未知项保留空白');
    if (!Object.values(fields).some(x => x.trim())) throw new KnowledgeError('说明书未包含可用字段，不保存空资料');
    const doc = versionDocument({ source: 'user', sourceId: id, url: '', region: '用户提供，按包装核对；非官方数据，不代表医学核验', title: identity.name,
      names: [identity.name, ...(identity.brand ? [identity.brand] : [])], ingredient: identity.ingredient || identity.name, form: identity.form || '', strength: identity.strength || '', manufacturer: identity.manufacturer || '',
      updated: '', version: '用户核对1', retrievedAt: new Date().toISOString(), fields });
    storeDocument(db, doc); db.prepare('UPDATE knowledge_uploads SET confirmed_id=? WHERE id=?').run(doc.id, id);
    record(db, 'upload_confirm', { filename: draft.filename, identity }, { documentId: doc.id }); return doc;
  })();
}
