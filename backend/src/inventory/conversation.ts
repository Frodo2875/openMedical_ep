import type { SqliteDatabase } from '../db/client';
import { addDays, getStoredTimezone, getTodayStr } from '../utils/timezone';
import { initializeInventory } from './database';
import { getHistory, previewOperation, type HistoryFilter } from './service';
import { InventoryError, normalizeUnit, readQuantity } from './quantity';

export interface BatchCandidate { id: number; name: string; spec: string | null; expires_at: string | null; quantity: string | null; archived?: boolean }
export type ConversationResult =
  | { kind: 'clarify'; message: string; candidates: BatchCandidate[]; canUseModel?: boolean }
  | { kind: 'preview'; message: string; preview: ReturnType<typeof previewOperation> }
  | { kind: 'history'; message: string; history: ReturnType<typeof getHistory>; filter: HistoryFilter };

export function chineseNumber(value: string): number {
  if (/^\d+(?:\.\d+)?$/.test(value)) return Number(value);
  if (value === '半') return 0.5;
  const digits: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const units: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };
  let result = 0, digit = 0;
  for (const char of value) {
    if (char in digits) digit = digits[char];
    else if (char in units) { result += (digit || 1) * units[char]; digit = 0; }
    else return NaN;
  }
  return result + digit;
}
const numberPattern = '(?:\\d+(?:\\.\\d+)?|[零〇一二两三四五六七八九十百千半]+)';
const quantityPattern = new RegExp(`(${numberPattern})\\s*(片|粒|盒|瓶|支|袋|包|板|枚|ml|mL|毫升|克|g)`, 'g');
const clarify = (message: string, candidates: BatchCandidate[] = [], canUseModel = false): ConversationResult => ({ kind: 'clarify', message, candidates, canUseModel });
const explicitReason = (text: string) => text.match(/(?:原因(?:是|为)?|事由|因为)[：:\s]*([^，,。；;\n]+)/)?.[1]?.trim();

export function batchCandidates(db: SqliteDatabase, text: string, includeArchived = false): BatchCandidate[] {
  const rows = db.prepare('SELECT id,name,brand,spec,expires_at,quantity FROM medicines ORDER BY id').all() as (BatchCandidate & { brand?: string })[];
  if (includeArchived) {
    const archived = db.prepare(`SELECT medicine_id id,medicine_name name,spec,expires_at,quantity_after quantity FROM inventory_entries
      WHERE rowid IN (SELECT MAX(rowid) FROM inventory_entries GROUP BY medicine_id)
      AND medicine_id NOT IN (SELECT id FROM medicines)`).all() as BatchCandidate[];
    rows.push(...archived.map(row => ({ ...row, archived: true })));
  }
  const normalized = text.toLowerCase();
  return rows.filter(row => [row.name, row.name.replace(/(缓释胶囊|缓释片|胶囊|颗粒|口服液|软膏|片)$/, ''), row.brand]
    .some(name => name && normalized.includes(name.toLowerCase())));
}

function dateFilter(db: SqliteDatabase, text: string): HistoryFilter {
  const today = getTodayStr(getStoredTimezone(db).timezone);
  const dates = text.match(/\d{4}-\d{2}-\d{2}/g);
  if (dates?.length) return { from: dates[0], to: dates[1] || dates[0] };
  if (/昨天/.test(text)) return { from: addDays(today, -1), to: addDays(today, -1) };
  if (/今天|今日/.test(text)) return { from: today, to: today };
  if (/本月/.test(text)) return { from: `${today.slice(0, 7)}-01`, to: today };
  if (/最近一个月|近一个月|最近一月/.test(text)) return { from: addDays(today, -30), to: today };
  const match = text.match(new RegExp(`(?:最近|近)\\s*(${numberPattern})\\s*天`));
  if (match) return { from: addDays(today, -chineseNumber(match[1])), to: today };
  return {};
}

export function interpretInventory(db: SqliteDatabase, raw: unknown, medicineId?: number, requestKey?: string): ConversationResult {
  initializeInventory(db);
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 3000) throw new InventoryError('请输入1至3000字的库存指令');
  if (medicineId !== undefined && (!Number.isSafeInteger(medicineId) || medicineId <= 0)) throw new InventoryError('批次ID无效');
  const text = raw.trim();
  const intent = text.split(/(?:原因(?:是|为)?|事由|因为)/)[0];
  if (/取消|先不|不要|别执行|不执行/.test(text)) return clarify('已取消，不会执行库存变更。');
  const isHistory = /历史|流水|库存变化|变动记录|出库记录|入库记录|更正记录/.test(intent);
  const named = batchCandidates(db, text, isHistory);
  const explicitId = text.match(/(?:批次\s*#?|#)\s*(\d+)/)?.[1];
  const chosenId = medicineId ?? (explicitId ? Number(explicitId) : undefined);
  let selected = chosenId === undefined ? named : (db.prepare('SELECT id,name,spec,expires_at,quantity FROM medicines WHERE id=?').all(chosenId) as BatchCandidate[]);
  if (chosenId !== undefined && isHistory && !selected.length) selected = db.prepare(`SELECT medicine_id id,medicine_name name,spec,expires_at,quantity_after quantity FROM inventory_entries WHERE medicine_id=? ORDER BY rowid DESC LIMIT 1`).all(chosenId) as BatchCandidate[];
  if (chosenId !== undefined && !selected.length) return clarify('指定批次不存在，或已被删除。');
  if (chosenId !== undefined && named.length && !named.some(row => row.id === chosenId)) return clarify('指令中的药品与选择的批次不一致，请重新核对。', named);

  const isNew = /新建|新增(?:药品|批次)|全新(?:的)?(?:一)?批|单独建一批/.test(text);
  if (isNew) {
    const name = text.match(/(?:新建|新增)(?:药品|批次)?[：:\s]*([^，,；;\n]+)/)?.[1]?.trim();
    const spec = text.match(/规格[：:\s]*([^，,；;\n]+)/)?.[1]?.trim();
    const expiry = text.match(/(?:有效期|到期)[至：:\s]*(\d{4}-\d{2}-\d{2})/)?.[1];
    const amountMatch = [...text.replace(/规格[：:\s]*[^，,；;\n]+/g, '').matchAll(quantityPattern)];
    if (!name || !spec || !expiry || amountMatch.length !== 1) return clarify('请补充新批次信息，例如：新建批次布洛芬，规格300mg，数量20片，有效期2028-06-01。', [], true);
    const quantity = `${chineseNumber(amountMatch[0][1])}${normalizeUnit(amountMatch[0][2])}`;
    return { kind: 'preview', message: '将创建独立批次，核对名称、规格和有效期后确认。',
      preview: previewOperation(db, { type: 'create', medicine: { name, spec, quantity, expires_at: expiry } }, 'agent', requestKey) };
  }
  if (isHistory && chosenId === undefined && named.length === 0 && /全部|所有|药箱/.test(text)) {
    const filter = dateFilter(db, text);
    return { kind: 'history', message: '已查询药箱库存历史（包含已删除批次）。', history: getHistory(db, filter), filter };
  }
  if (selected.length !== 1) return clarify(selected.length > 1 ? '找到多个批次，请选择具体规格和有效期，不会自动合并。' : '请明确药品名称或批次ID；也可按示例新建批次。', selected, selected.length === 0);
  const medicine = selected[0];
  if (isHistory) {
    const type = /出库记录/.test(text) ? 'outbound' : /入库记录/.test(text) ? 'inbound' : /更正记录/.test(text) ? 'correction' : undefined;
    const filter = { ...dateFilter(db, text), medicineId: medicine.id, type };
    return { kind: 'history', message: `已查询${medicine.name}批次 #${medicine.id} 的库存历史。`, history: getHistory(db, filter), filter };
  }
  if (/删除|移除|清理(?:这个|该)?批次/.test(intent)) return { kind: 'preview', message: '删除批次需要明确确认，历史记录会保留。',
    preview: previewOperation(db, { type: 'delete', medicineId: medicine.id, reason: '对话确认删除批次' }, 'agent', requestKey) };
  const correction = /多扣|多加|更正|改回来|撤销/.test(intent);
  const inbound = /入库|增加|加上|买了|购买|补充|补货|加进/.test(intent);
  const outbound = /出库|减少|扣除|扣减|用掉|用了|丢弃|转移|扔掉/.test(intent);
  const stocktake = /盘点|设为|改为|调整为|实际有|剩余/.test(intent);
  if (!correction && !inbound && !outbound && !stocktake) return clarify('暂未识别库存操作，请说明入库、出库、盘点、历史或更正。', selected, true);
  if (!correction && inbound && outbound) return clarify('请一次提交一个库存操作，分别预览确认。', selected);
  if (/少扣|少加/.test(text)) return clarify('请明确实际应增加或减少的数量，再单独提交调整。', selected);
  if (inbound && /买了|购买/.test(text) && chosenId === undefined) return clarify('购买药品可能是新批次：请选择已有批次入库，或用“新建批次…”提供规格和有效期。', selected);
  if (new RegExp(`[-−]\\s*\\d+(?:\\.\\d+)?\\s*(片|粒|盒|瓶|支|袋|包|ml)`).test(text)) return clarify('变动量请使用正数，并明确入库或出库。', selected);
  const amounts = [...intent.matchAll(quantityPattern)];
  let amount = amounts.length ? String(chineseNumber(amounts[amounts.length - 1][1])) : '';
  let unit = amounts.length ? normalizeUnit(amounts[amounts.length - 1][2]) : '';
  let relatedEntryId: string | undefined;
  if (correction) {
    const original = getHistory(db, { medicineId: medicine.id, limit: 1000 }).entries.find(row =>
      !!row.delta_milli && ['inbound', 'outbound', 'adjustment'].includes(row.type)
      && (!/多扣|出库/.test(text) || row.delta_milli! < 0) && (!/多加|入库/.test(text) || row.delta_milli! > 0));
    if (!original || !/刚才|最近|上一笔|最后|多扣|多加/.test(text)) return clarify('请在药品详情中选择具体原流水进行更正，或明确“刚才/上一笔”。', selected);
    relatedEntryId = original.id;
    if (!amount && /撤销|改回来/.test(text)) { amount = String(Math.abs(original.delta_milli!) / 1000); unit = original.unit || ''; }
  }
  if (!amount || !unit) return clarify('请补充明确数量与单位，例如“出库2片”或“盘点为18片”。', selected);
  const reason = explicitReason(text) || (/丢弃|扔掉/.test(text) ? '丢弃' : /转移/.test(text) ? '转移' : correction ? '对话纠错' : stocktake ? '盘点调整' : inbound ? (/买了|购买/.test(text) ? '购买入库' : '入库（未说明原因）') : /用掉|用了|使用/.test(text) ? '使用' : '出库（未说明用途）');
  const mode = correction ? 'correction' : stocktake ? 'set' : inbound ? 'inbound' : 'outbound';
  return { kind: 'preview', message: '尚未修改库存，请核对后确认。', preview: previewOperation(db,
    { type: 'stock', medicineId: medicine.id, mode, amount, unit, reason, relatedEntryId }, 'agent', requestKey) };
}

export function modelInventoryProposal(db: SqliteDatabase, value: unknown, medicineId?: number, requestKey?: string, raw = ''): ConversationResult {
  initializeInventory(db);
  if (!value || typeof value !== 'object') return clarify('模型未返回有效指令，请补充药品、操作、数量和单位。');
  const proposal = value as Record<string, unknown>;
  const name = typeof proposal.medicineName === 'string' ? proposal.medicineName.trim() : '';
  if (raw && name && !raw.toLowerCase().includes(name.toLowerCase())) return clarify('请明确药品名称，模型不能补造用户未提供的药品。');
  if (proposal.mode === 'create') {
    const spec = typeof proposal.spec === 'string' ? proposal.spec.trim() : '';
    const expiry = typeof proposal.expiresAt === 'string' ? proposal.expiresAt : '';
    if (!/新建|新增|新批|全新|单独/.test(raw) || !name || !spec || !expiry || !raw.includes(spec) || !raw.includes(expiry)) {
      return clarify('新批次请明确名称、规格、数量单位和有效期（YYYY-MM-DD），不与已有批次自动合并。');
    }
    const quantity = explicitModelQuantity(proposal, raw);
    if (!quantity) return clarify('请补充明确数量与单位，模型不能推测。');
    return { kind: 'preview', message: '模型提议新建独立批次，请核对后确认。', preview: previewOperation(db, {
      type: 'create', medicine: { name, spec, quantity, expires_at: expiry },
    }, 'agent', requestKey) };
  }
  if (proposal.mode === 'history' && proposal.scope === 'all' && /所有|全部|整个药箱/.test(raw)) {
    const filter = modelHistoryFilter(proposal, db, raw);
    return { kind: 'history', message: '已查询药箱实际库存流水。', history: getHistory(db, filter), filter };
  }
  // Model-supplied IDs are never trusted; user selection or an unambiguous actual name is required.
  const candidates = medicineId === undefined ? batchCandidates(db, name, proposal.mode === 'history')
    : db.prepare('SELECT id,name,spec,expires_at,quantity FROM medicines WHERE id=?').all(medicineId) as BatchCandidate[];
  if (candidates.length !== 1) return clarify('请先选择实际药品批次，模型不能自行选择或合并批次。', candidates);
  const selected = candidates[0];
  if (proposal.mode === 'history') {
    const filter = { ...modelHistoryFilter(proposal, db, raw), medicineId: selected.id };
    return { kind: 'history', message: '已查询实际库存流水。', history: getHistory(db, filter), filter };
  }
  if (!['inbound', 'outbound', 'set', 'correction', 'delete'].includes(String(proposal.mode))) return clarify('模型提议不属于支持的库存操作，请使用明确指令。', candidates);
  const reason = explicitReason(raw) || (typeof proposal.reason === 'string' ? proposal.reason.trim() : '');
  if (!reason || (raw && !explicitReason(raw) && !/购置|购买|送人|转赠|丢弃|扔掉|转移|使用|服用|清点|核对实物|错误|重复登记/.test(raw))) return clarify('请补充库存变动原因（例如购买、丢弃、转移或盘点），不会自动认定已经服药。', candidates);
  if (proposal.mode === 'delete') return { kind: 'preview', message: '删除批次需要明确确认，历史将保留。', preview: previewOperation(db, {
    type: 'delete', medicineId: selected.id, reason,
  }, 'agent', requestKey) };
  if (!explicitModelQuantity(proposal, raw)) return clarify('请补充明确数量与单位，模型不能推测。', candidates);
  let relatedEntryId: string | undefined;
  if (proposal.mode === 'correction') {
    if (!/刚才|最近|上一笔|上一次|最后/.test(raw)) return clarify('请明确最近的原操作，或在详情中选择具体流水进行更正。', candidates);
    if (!['inbound', 'outbound', 'adjustment'].includes(String(proposal.originalType))) return clarify('请明确要更正的原操作类型（入库、出库或盘点）。', candidates);
    const original = getHistory(db, { medicineId: selected.id, limit: 1000 }).entries.find(row => row.type === proposal.originalType && !!row.delta_milli);
    if (!original) return clarify('没有找到可更正的原操作。', candidates);
    relatedEntryId = original.id;
  }
  return { kind: 'preview', message: '模型仅生成提议，核对实际批次和数量后确认。', preview: previewOperation(db, {
    type: 'stock', medicineId: selected.id, mode: proposal.mode, amount: proposal.amount, unit: proposal.unit,
    reason, relatedEntryId,
  }, 'agent', requestKey) };
}

function explicitModelQuantity(proposal: Record<string, unknown>, raw: string): string | null {
  const value = `${proposal.amount}${proposal.unit}`;
  const quantity = readQuantity(value);
  if (!quantity?.unit) return null;
  const quantityText = raw.split(/(?:原因(?:是|为)?|事由|因为)/)[0].replace(/规格[：:\s]*[^，,；;\n]+/g, '');
  if (raw && ![...quantityText.matchAll(quantityPattern)].some(match => {
    if (/[-−]\s*$/.test(quantityText.slice(0, match.index))) return false;
    const explicit = readQuantity(`${chineseNumber(match[1])}${match[2]}`);
    return explicit?.milli === quantity.milli && explicit.unit === quantity.unit;
  })) return null;
  return value;
}

function modelHistoryFilter(proposal: Record<string, unknown>, db: SqliteDatabase, raw: string): HistoryFilter {
  const filter: HistoryFilter = {};
  for (const key of ['from', 'to', 'type'] as const) {
    const value = key === 'type' ? proposal.historyType : proposal[key];
    if (value !== undefined && value !== null && value !== '') {
      if (typeof value !== 'string') throw new InventoryError('模型返回的历史筛选格式无效');
      filter[key] = value;
    }
  }
  // Explicit dates and common relative periods share the exact local-parser convention.
  return { ...filter, ...dateFilter(db, raw) };
}
