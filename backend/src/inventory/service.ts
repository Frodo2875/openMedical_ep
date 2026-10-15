import { createHash, randomUUID } from 'node:crypto';
import type { SqliteDatabase } from '../db/client';
import { initializeInventory, withInventoryContext } from './database';
import { formatQuantity, InventoryError, normalizeUnit, readQuantity, toMilli, validateLegacyQuantity } from './quantity';
import { getStoredTimezone } from '../utils/timezone';
import { initializePatrol } from '../patrol/database';
import { recheckAfterWrite } from '../patrol/reconcile';

const fields = ['name', 'brand', 'name_en', 'spec', 'quantity', 'expires_at', 'category', 'usage_desc', 'location', 'notes'] as const;
export type MedicineInput = Record<typeof fields[number], string>;
export type Command =
  | { type: 'create'; medicine: MedicineInput }
  | { type: 'edit'; medicineId: number; medicine: MedicineInput }
  | { type: 'delete'; medicineId: number; reason: string }
  | { type: 'manage'; medicineId: number; status: 'normal' | 'pending_cleanup'; reason: string }
  | { type: 'import'; medicines: MedicineInput[] }
  | { type: 'stock'; medicineId: number; mode: 'inbound' | 'outbound' | 'set' | 'correction'; amount: string; unit: string; reason: string; relatedEntryId?: string };
export interface Entry {
  id: string; medicine_id: number; medicine_name: string; brand: string | null; spec: string | null; expires_at: string | null;
  type: string; quantity_before: string | null; quantity_after: string | null;
  before_milli: number | null; after_milli: number | null; delta_milli: number | null;
  unit: string | null; reason: string; source: string; related_entry_id: string | null; created_at: string;
}
export interface Preview {
  id: string; expiresAt: number; command: Command; summary: string; before: string | null; after: string | null;
  medicineId?: number; medicineName?: string; spec?: string; expiresAtDate?: string; warnings: string[];
  originalEntry?: Entry;
}
const requireRecord = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new InventoryError('操作参数格式无效');
  return value as Record<string, unknown>;
};
const text = (value: unknown, max = 500) => {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.length > max) throw new InventoryError('文本字段格式或长度无效');
  return value.trim();
};
const positiveId = (value: unknown) => {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new InventoryError('药品批次 ID 无效');
  return id;
};

export function normalizeMedicine(value: unknown, allowEmptyName = false): MedicineInput {
  const input = requireRecord(value);
  const medicine = Object.fromEntries(fields.map(field => [field, text(input[field])])) as MedicineInput;
  if (!medicine.name && !allowEmptyName) throw new InventoryError('Medicine name is required');
  validateLegacyQuantity(medicine.quantity);
  if (medicine.expires_at && (!/^\d{4}-\d{2}-\d{2}$/.test(medicine.expires_at)
    || Number.isNaN(Date.parse(medicine.expires_at)) || new Date(`${medicine.expires_at}T00:00:00Z`).toISOString().slice(0, 10) !== medicine.expires_at)) {
    throw new InventoryError('有效期必须是有效的 YYYY-MM-DD 日期');
  }
  return medicine;
}

export function normalizeCommand(value: unknown): Command {
  const input = requireRecord(value);
  if (input.type === 'create') return { type: 'create', medicine: normalizeMedicine(input.medicine) };
  if (input.type === 'import') {
    if (!Array.isArray(input.medicines) || !input.medicines.length || input.medicines.length > 2000) throw new InventoryError('导入需要1至2000条药品');
    return { type: 'import', medicines: input.medicines.map(item => normalizeMedicine(item || {}, true)) };
  }
  const medicineId = positiveId(input.medicineId);
  if (input.type === 'edit') return { type: 'edit', medicineId, medicine: normalizeMedicine(input.medicine) };
  const reason = text(input.reason);
  if (!reason) throw new InventoryError('请填写库存变动原因');
  if (input.type === 'delete') return { type: 'delete', medicineId, reason };
  if (input.type === 'manage') {
    if (!['normal', 'pending_cleanup'].includes(String(input.status))) throw new InventoryError('药品管理状态无效');
    return { type: 'manage', medicineId, status: input.status as 'normal', reason };
  }
  if (input.type !== 'stock' || !['inbound', 'outbound', 'set', 'correction'].includes(String(input.mode))) throw new InventoryError('库存操作类型无效');
  const amount = String(input.amount).trim();
  const milli = toMilli(amount);
  if (input.mode !== 'set' && milli === 0) throw new InventoryError('变动数量必须大于零');
  return { type: 'stock', medicineId, mode: input.mode as 'inbound', amount,
    unit: normalizeUnit(input.unit), reason,
    ...(input.mode === 'correction' ? { relatedEntryId: text(input.relatedEntryId) } : {}) };
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, val]) => `${JSON.stringify(key)}:${canonical(val)}`).join(',')}}`;
  return JSON.stringify(value);
}
const fingerprint = (command: Command) => createHash('sha256').update(canonical(command)).digest('hex');

export function getBatch(db: SqliteDatabase, id: number): MedicineInput & { id: number; version: number } {
  const row = db.prepare(`SELECT m.*, coalesce(r.version,0) version FROM medicines m
    LEFT JOIN inventory_revisions r ON r.medicine_id=m.id WHERE m.id=?`).get(id) as (MedicineInput & { id: number; version: number }) | undefined;
  if (!row) throw new InventoryError('Medicine not found', 404);
  return row;
}

function assess(db: SqliteDatabase, command: Command) {
  const warnings: string[] = [];
  if (command.type === 'create') {
    if (!readQuantity(command.medicine.quantity)) warnings.push('数量尚未结构化，后续出入库前请先盘点');
    warnings.push('创建独立批次，不与已有药品自动合并');
    return { summary: `新建批次：${command.medicine.name} ${command.medicine.quantity}`, before: null, after: command.medicine.quantity, warnings, expected: {} };
  }
  if (command.type === 'import') {
    const valid = command.medicines.filter(row => row.name);
    return { summary: `导入${valid.length}条独立批次，跳过${command.medicines.length - valid.length}条缺少名称的记录`, before: null, after: null, warnings: ['逐条新建批次，不自动合并'], expected: {} };
  }
  const medicine = getBatch(db, command.medicineId);
  const expected = { [medicine.id]: medicine.version };
  const common = { medicineId: medicine.id, medicineName: medicine.name, spec: medicine.spec || '', expiresAtDate: medicine.expires_at || '',
    before: medicine.quantity || '', warnings, expected };
  if (command.type === 'delete') return { ...common, after: null, summary: `删除批次：${medicine.name}；历史记录保留` };
  if (command.type === 'manage') {
    initializePatrol(db);
    const row = db.prepare('SELECT status FROM medicine_maintenance WHERE medicine_id=?').get(medicine.id) as { status: string } | undefined;
    const before = row?.status || 'normal';
    if (before === command.status) throw new InventoryError('管理状态没有变化');
    return { ...common, after: medicine.quantity || '', summary: `${medicine.name} 管理状态：${before === 'normal' ? '正常管理' : '待清理'} → ${command.status === 'normal' ? '正常管理' : '待清理'}；${command.reason}；库存不变` };
  }
  if (command.type === 'edit') {
    const old = readQuantity(medicine.quantity);
    const next = readQuantity(command.medicine.quantity);
    if (old && medicine.quantity !== command.medicine.quantity && (!next || old.unit !== next.unit)) {
      throw new InventoryError('不能通过编辑改变已确认的库存单位或清空库存，请使用库存盘点');
    }
    return { ...common, after: command.medicine.quantity, summary: `修改批次：${medicine.name}；数量 ${medicine.quantity || '未知'} → ${command.medicine.quantity || '未知'}` };
  }
  const current = readQuantity(medicine.quantity);
  if ((!current || !current.unit) && command.mode !== 'set') throw new InventoryError('旧数量或单位不明确，请先盘点并确认单位');
  if (current?.unit && current.unit !== command.unit) throw new InventoryError(`单位不一致：当前为${current.unit}，不自动换算为${command.unit}`);
  const amount = toMilli(command.amount);
  let next: number;
  let originalEntry: Entry | undefined;
  if (command.mode === 'set') next = amount;
  else if (command.mode === 'inbound') next = current!.milli + amount;
  else if (command.mode === 'outbound') next = current!.milli - amount;
  else {
    const original = db.prepare('SELECT * FROM inventory_entries WHERE id=? AND medicine_id=?').get(command.relatedEntryId, medicine.id) as Entry | undefined;
    if (!original || !original.delta_milli || !['inbound', 'outbound', 'adjustment'].includes(original.type) || original.unit !== command.unit) {
      throw new InventoryError('请选择同批次的一条可更正库存流水');
    }
    const corrected = db.prepare('SELECT coalesce(SUM(abs(delta_milli)),0) total FROM inventory_entries WHERE related_entry_id=?').get(original.id) as { total: number };
    if (amount + corrected.total > Math.abs(original.delta_milli)) throw new InventoryError('补偿数量超过原操作尚未更正的数量');
    next = current!.milli + (original.delta_milli < 0 ? amount : -amount);
    originalEntry = original;
  }
  if (next < 0) throw new InventoryError('库存不足，不能扣减为负数');
  if (!Number.isSafeInteger(next) || next > 1e12) throw new InventoryError('库存超出允许范围');
  if (current?.milli === next && current.unit === command.unit) throw new InventoryError('库存没有变化');
  if (!current || !current.unit) warnings.push('本次盘点将明确旧库存的数量与单位，不推测此前历史');
  const after = formatQuantity(next, command.unit);
  return { ...common, after, ...(originalEntry ? { originalEntry } : {}), summary: `${({ inbound: '入库', outbound: '出库', set: '盘点', correction: '补偿更正' })[command.mode]}：${medicine.name}，${medicine.quantity || '未知'} → ${after}；${command.reason}` };
}

export function previewOperation(db: SqliteDatabase, value: unknown, source = 'http', requestKey?: string): Preview {
  initializeInventory(db);
  const command = normalizeCommand(value);
  const hash = fingerprint(command);
  if (requestKey !== undefined && (typeof requestKey !== 'string' || !/^[a-zA-Z0-9_-]{8,128}$/.test(requestKey))) throw new InventoryError('幂等请求标识格式无效');
  return db.transaction(() => {
    if (requestKey) {
      const previous = db.prepare('SELECT * FROM inventory_proposals WHERE request_key=?').get(requestKey) as Proposal | undefined;
      if (previous) {
        if (previous.fingerprint !== hash || previous.source !== source) throw new InventoryError('同一请求标识不能绑定不同操作', 409);
        if (!previous.result_json && previous.expires_at < Date.now()) throw new InventoryError('预览已过期，请使用新请求标识', 409);
        return JSON.parse(previous.preview_json) as Preview;
      }
    }
    const { expected, ...assessment } = assess(db, command);
    const preview: Preview = { id: randomUUID(), expiresAt: Date.now() + 600_000, command, ...assessment };
    db.prepare(`INSERT INTO inventory_proposals(id,request_key,fingerprint,command_json,expected_json,preview_json,source,expires_at,created_at)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(preview.id, requestKey || null, hash, JSON.stringify(command), JSON.stringify(expected), JSON.stringify(preview), source, preview.expiresAt, Date.now());
    return preview;
  }).immediate();
}

interface Proposal { id: string; fingerprint: string; command_json: string; expected_json: string; preview_json: string; source: string; expires_at: number; result_json: string | null }
export interface OperationResult { medicine?: MedicineInput & { id: number }; deleted?: boolean; imported?: number; skipped?: number; errors?: string[]; entries: Entry[]; proposalId: string }

export function commitOperation(db: SqliteDatabase, id: string, confirmed: unknown, expectedCommand?: unknown): OperationResult {
  initializeInventory(db);
  if (confirmed !== true) throw new InventoryError('操作尚未确认，不会修改库存', 409);
  if (!id) throw new InventoryError('请先预览并确认操作', 409);
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)) throw new InventoryError('预览ID无效');
  return db.transaction(() => {
    const proposal = db.prepare('SELECT * FROM inventory_proposals WHERE id=?').get(id) as Proposal | undefined;
    if (!proposal) throw new InventoryError('找不到待确认操作', 404);
    if (expectedCommand && fingerprint(normalizeCommand(expectedCommand)) !== proposal.fingerprint) throw new InventoryError('提交参数与预览不一致', 409);
    if (proposal.result_json) return JSON.parse(proposal.result_json) as OperationResult;
    if (proposal.expires_at < Date.now()) throw new InventoryError('预览已过期，请重新预览', 409);
    const command = JSON.parse(proposal.command_json) as Command;
    for (const [medicineId, version] of Object.entries(JSON.parse(proposal.expected_json))) {
      if (getBatch(db, Number(medicineId)).version !== version) throw new InventoryError('库存或批次资料已变化，请重新预览', 409);
    }
    const assessment = assess(db, command);
    const result = withInventoryContext(db, { source: proposal.source,
      reason: 'reason' in command ? command.reason : command.type === 'import' ? '确认导入' : '确认药品信息',
      type: command.type === 'stock' ? (command.mode === 'set' ? 'adjustment' : command.mode) : undefined,
      proposalId: id, relatedId: command.type === 'stock' ? command.relatedEntryId : undefined }, () => {
      const insert = db.prepare(`INSERT INTO medicines(${fields.join(',')}) VALUES(${fields.map(() => '?').join(',')})`);
      if (command.type === 'create') {
        const inserted = insert.run(...fields.map(field => command.medicine[field] || null));
        return { medicine: getBatch(db, Number(inserted.lastInsertRowid)) };
      }
      if (command.type === 'import') {
        let imported = 0;
        for (const medicine of command.medicines.filter(row => row.name)) {
          insert.run(...fields.map(field => medicine[field] || null)); imported++;
        }
        return { imported, skipped: command.medicines.length - imported, errors: command.medicines.filter(row => !row.name).map(() => 'missing name') };
      }
      if (command.type === 'delete') { db.prepare('DELETE FROM medicines WHERE id=?').run(command.medicineId); return { deleted: true }; }
      if (command.type === 'manage') {
        const medicine = getBatch(db, command.medicineId), quantity = readQuantity(medicine.quantity);
        db.prepare("INSERT INTO medicine_maintenance VALUES(?,?,?) ON CONFLICT(medicine_id) DO UPDATE SET status=excluded.status,updated_at=excluded.updated_at")
          .run(medicine.id, command.status, new Date().toISOString());
        db.prepare('UPDATE inventory_revisions SET version=version+1 WHERE medicine_id=?').run(medicine.id);
        db.prepare(`INSERT INTO inventory_entries(id,medicine_id,medicine_name,brand,spec,expires_at,type,quantity_before,quantity_after,before_milli,after_milli,delta_milli,unit,reason,source,proposal_id)
          VALUES(?,?,?,?,?,?,'metadata',?,?,?,?,0,?,?,?,?)`).run(randomUUID(), medicine.id, medicine.name, medicine.brand, medicine.spec, medicine.expires_at,
          medicine.quantity, medicine.quantity, quantity?.milli ?? null, quantity?.milli ?? null, quantity?.unit || null, assessment.summary, proposal.source, id);
        return { medicine };
      }
      if (command.type === 'edit') {
        db.prepare(`UPDATE medicines SET ${fields.map(field => `${field}=?`).join(',')} WHERE id=?`).run(...fields.map(field => command.medicine[field] || null), command.medicineId);
      } else db.prepare('UPDATE medicines SET quantity=? WHERE id=?').run(assessment.after, command.medicineId);
      return { medicine: getBatch(db, command.medicineId) };
    });
    recheckAfterWrite(db);
    const completed: OperationResult = { ...result, proposalId: id,
      entries: db.prepare('SELECT * FROM inventory_entries WHERE proposal_id=? ORDER BY rowid').all(id) as Entry[] };
    db.prepare('UPDATE inventory_proposals SET result_json=? WHERE id=?').run(JSON.stringify(completed), id);
    return completed;
  }).immediate();
}

export interface HistoryFilter { medicineId?: number; from?: string; to?: string; type?: string; limit?: number; offset?: number }
export function getHistory(db: SqliteDatabase, filter: HistoryFilter = {}) {
  initializeInventory(db);
  const clauses: string[] = [];
  const args: (string | number)[] = [];
  if (filter.medicineId !== undefined) { clauses.push('medicine_id=?'); args.push(positiveId(filter.medicineId)); }
  for (const [key, operator] of [['from', '>='], ['to', '<=']] as const) {
    const value = filter[key];
    if (value) {
      if (!/^\d{4}-\d{2}-\d{2}(?:T.*Z)?$/.test(value) || Number.isNaN(Date.parse(value))) throw new InventoryError('日期筛选格式无效');
      if (value.length === 10) {
        if (new Date(value).toISOString().slice(0, 10) !== value) throw new InventoryError('日期筛选格式无效');
        clauses.push(`inventory_business_date(created_at,?) ${operator} ?`);
        args.push(getStoredTimezone(db).timezone, value);
      } else { clauses.push(`created_at ${operator} ?`); args.push(value); }
    }
  }
  if (filter.type) {
    if (!['opening', 'inbound', 'outbound', 'adjustment', 'correction', 'delete', 'metadata'].includes(filter.type)) throw new InventoryError('历史类型无效');
    clauses.push('type=?'); args.push(filter.type);
  }
  const limit = filter.limit ?? 50, offset = filter.offset ?? 0;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000 || !Number.isSafeInteger(offset) || offset < 0) throw new InventoryError('分页参数无效');
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const total = (db.prepare(`SELECT COUNT(*) total FROM inventory_entries ${where}`).get(...args) as { total: number }).total;
  const entries = db.prepare(`SELECT * FROM inventory_entries ${where} ORDER BY created_at DESC,rowid DESC LIMIT ? OFFSET ?`).all(...args, limit, offset) as Entry[];
  return { entries, total, limit, offset };
}

export function historyCsv(entries: Entry[]) {
  const cell = (value: unknown) => {
    let text = value === null || value === undefined ? '' : String(value);
    if (/^[\s]*[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  };
  return '\uFEFF' + [['记录ID', '批次ID', '药品', '规格', '有效期', '操作', '变动前', '变动量', '变动后', '单位', '原因', '来源', '关联流水', '时间'],
    ...entries.map(row => [row.id, row.medicine_id, row.medicine_name, row.spec, row.expires_at, row.type, row.quantity_before,
      row.delta_milli === null ? '' : row.delta_milli / 1000, row.quantity_after, row.unit, row.reason, row.source, row.related_entry_id, row.created_at])]
    .map(row => row.map(cell).join(',')).join('\r\n');
}
