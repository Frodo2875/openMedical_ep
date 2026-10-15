import type { SqliteDatabase } from '../db/client';
import { batchCandidates, chineseNumber } from '../inventory/conversation';
import { InventoryError } from '../inventory/quantity';
import { inspect } from './inspection';
import { currentFindings } from './reconcile';
import { getPatrolConfig } from './database';
import { listReports, listTasks, previewMaintenance, type MaintenanceAction, type TaskFilter } from './service';

export type PatrolConversation =
  | { kind: 'report'; message: string; report: ReturnType<typeof inspect> }
  | { kind: 'tasks'; message: string; tasks: ReturnType<typeof listTasks> }
  | { kind: 'reports'; message: string; reports: ReturnType<typeof listReports> }
  | { kind: 'preview'; message: string; preview: ReturnType<typeof previewMaintenance> }
  | { kind: 'clarify'; message: string; candidates: ReturnType<typeof batchCandidates>; canUseModel?: boolean };
const clarify = (message: string, candidates: ReturnType<typeof batchCandidates> = [], canUseModel = false): PatrolConversation => ({ kind: 'clarify', message, candidates, canUseModel });
function inspectAgent(db: SqliteDatabase, key?: string) {
  if (key !== undefined && (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{8,128}$/.test(key))) throw new InventoryError('巡检请求标识无效');
  return inspect(db, 'agent', new Date(), key ? `agent:${key}` : undefined);
}
const proposed = (db: SqliteDatabase, actions: MaintenanceAction[], key?: string, followup?: TaskFilter): PatrolConversation => ({ kind: 'preview', message: '尚未执行维护，请核对完整计划并确认。', preview: previewMaintenance(db, actions, key, followup) });
function taskFilter(text: string): TaskFilter {
  const type = /缺少有效期|缺有效期|有效期未知|有效期缺失/.test(text) ? 'expiry_unknown' : /临期|快过期|即将过期/.test(text) ? 'expiring'
    : /过期/.test(text) ? 'expired' : /库存不足|低库存/.test(text) ? 'low_stock' : /信息|资料|字段/.test(text) ? 'missing_information' : /重复/.test(text) ? 'duplicate' : undefined;
  return { ...(type ? { type } : {}), status: /已解决/.test(text) ? 'resolved' : /暂不处理|暂缓/.test(text) ? 'deferred' : /待核实/.test(text) ? 'verify' : 'active' };
}
function cleanup(db: SqliteDatabase, key?: string, followup?: TaskFilter, medicineId?: number): PatrolConversation {
  const findings = currentFindings(db).findings.filter(x => x.type === 'expired' && (!medicineId || x.medicineId === medicineId));
  const actions: MaintenanceAction[] = findings.filter(x => (db.prepare('SELECT status FROM medicine_maintenance WHERE medicine_id=?').get(x.medicineId) as { status: string } | undefined)?.status !== 'pending_cleanup')
    .map(x => ({ kind: 'mark_cleanup', medicineId: x.medicineId }));
  return actions.length ? proposed(db, actions, key, followup) : { kind: 'tasks', message: '没有需要新标记待清理的过期批次，库存未修改。', tasks: listTasks(db, followup || { type: 'expired', status: 'active' }) };
}
export function interpretPatrol(db: SqliteDatabase, raw: unknown, medicineId?: number, requestKey?: string): PatrolConversation {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 3000) throw new InventoryError('请输入1至3000字的巡检指令');
  if (medicineId !== undefined && (!Number.isSafeInteger(medicineId) || medicineId < 1)) throw new InventoryError('批次ID无效');
  const text = raw.trim();
  if (/取消|先不|不要执行|不执行/.test(text)) return clarify('已取消，不会继续维护。');
  if (/诊断|推荐.*药|应该吃|自动购买|直接购买/.test(text)) return clarify('巡检仅管理药箱记录，不提供诊断、用药推荐或自动购买。');
  if (/巡检历史|历史巡检|过去.*报告|历史报告/.test(text)) return { kind: 'reports', message: '已读取实际巡检历史。', reports: listReports(db) };
  const named = batchCandidates(db, text);
  const explicit = text.match(/批次\s*#?\s*(\d+)/)?.[1];
  const chosen = medicineId ?? (explicit ? Number(explicit) : undefined);
  const candidates = chosen ? (db.prepare('SELECT id,name,spec,expires_at,quantity FROM medicines WHERE id=?').all(chosen) as ReturnType<typeof batchCandidates>) : named;
  if (chosen && (!candidates.length || named.length && !named.some(x => x.id === chosen))) return clarify('选择的批次不存在或与原文药品不一致。', named);
  if (/待清理|待整理/.test(text) && /标记|标为|设为/.test(text)) {
    if (!/过期/.test(text) && candidates.length !== 1) return clarify('请明确具体批次或“已过期药品”，不会自动删除或扣减。', candidates);
    if (named.length > 1 && !chosen) return clarify('同名药品有多个批次，请选择。', named);
    inspectAgent(db, requestKey);
    const followup = /再|然后/.test(text) && /缺.*有效期/.test(text) ? { type: 'expiry_unknown', status: 'active' } : undefined;
    return cleanup(db, requestKey, followup, candidates.length === 1 ? candidates[0].id : undefined);
  }
  const taskId = text.match(/任务\s*#?\s*([a-f0-9-]{36})/i)?.[1];
  if (taskId && /暂不处理|暂缓|待核实|已解决|待处理/.test(text)) {
    const status = /已解决/.test(text) ? 'resolved' : /暂不处理|暂缓/.test(text) ? 'deferred' : /待核实/.test(text) ? 'verify' : 'pending';
    return proposed(db, [{ kind: 'task_status', taskId, status }], requestKey);
  }
  const querying = /哪些|找出|找一下|挑出|列出|筛|查询|查看/.test(text);
  const field = !querying && /有效期|到期/.test(text) && /更新|补充|填|改为|改成|设为|有效期是/.test(text) ? 'expires_at'
    : /规格/.test(text) && /更新|补充|填|改为|改成|设为/.test(text) ? 'spec' : /位置/.test(text) && /更新|改为|改成|设为/.test(text) ? 'location' : undefined;
  if (field) {
    if (candidates.length !== 1) return clarify('请明确要补充信息的药品批次。', candidates);
    let value = field === 'expires_at' ? text.match(/\d{4}-\d{2}-\d{2}/)?.[0] : text.match(new RegExp(`${field === 'spec' ? '规格' : '(?:存放)?位置'}(?:更新|补充)?(?:为|是|改为|改成|设为|填为|填上|：|:|\\s)*([^，,。；;]+)`))?.[1];
    if (field === 'expires_at' && !value) { const d = text.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?/); if (d) value = `${d[1]}-${d[2].padStart(2, '0')}-${d[3].padStart(2, '0')}`; }
    if (!value?.trim()) return clarify('请补充明确字段值。', candidates);
    return proposed(db, [{ kind: 'edit', medicineId: candidates[0].id, patch: { [field]: value.trim() } }], requestKey);
  }
  if (/入库|出库|补货|增加|扣减|盘点为/.test(text)) {
    if (candidates.length !== 1) return clarify('请明确库存维护的药品批次。', candidates);
    const command = text.split(/原因|事由/)[0];
    if (/[-−]\s*\d/.test(command)) return clarify('请使用正数并明确增加或减少。', candidates);
    const amount = command.match(/(\d+(?:\.\d+)?|[零一二两三四五六七八九十百千半]+)\s*(片|粒|盒|瓶|支|袋|包|ml|毫升|克)/);
    if (!amount) return clarify('请明确变动数量和单位。', candidates);
    const reason = text.match(/(?:原因(?:是|为)?|事由)[：:\s]*([^，,。；;]+)/)?.[1]?.trim();
    if (!reason) return clarify('请说明库存变动原因。', candidates);
    return proposed(db, [{ kind: 'stock', medicineId: candidates[0].id, mode: /盘点为/.test(command) ? 'set' : /出库|扣减/.test(command) ? 'outbound' : 'inbound', amount: String(chineseNumber(amount[1])), unit: amount[2], reason }], requestKey);
  }
  if (/设置|开启|关闭|启用|停用/.test(text) && /自动巡检|巡检周期|定时巡检/.test(text)) {
    const config = getPatrolConfig(db);
    if (/每天|每日/.test(text)) config.frequency = 'daily';
    if (/每周/.test(text)) config.frequency = 'weekly';
    const hour = text.match(/(\d{1,2})\s*(?:点|时)/); if (hour) config.hour = Number(hour[1]);
    config.enabled = !/关闭|停用/.test(text);
    return proposed(db, [{ kind: 'config', config }], requestKey);
  }
  if (/全面|巡检|检查.*药箱|药箱.*检查|体检/.test(text)) return { kind: 'report', message: '已按确定性规则完成巡检，药品及库存未修改。', report: inspectAgent(db, requestKey) };
  if (/哪些|查看|查询|列出|列一下|检查一下/.test(text) && /过期|临期|信息|库存不足|低库存|重复|有效期|任务|问题/.test(text)) {
    if (candidates.length > 1) return clarify('请明确要查询的同名批次。', candidates);
    inspectAgent(db, requestKey);
    const mixed = /库存不足|低库存/.test(text) && /信息|资料|字段/.test(text);
    const filter = { ...taskFilter(text), ...(mixed ? { type: undefined } : {}), ...(candidates.length === 1 ? { medicineId: candidates[0].id } : {}) };
    const tasks = listTasks(db, filter).filter(t => !mixed || ['low_stock', 'missing_information', 'expiry_unknown'].includes(t.type));
    return { kind: 'tasks', message: '已查询实际巡检任务。', tasks };
  }
  if (candidates.length > 1) return clarify('请先选择具体规格和有效期的药品批次。', candidates);
  return clarify('请说明巡检、查询问题、补齐信息或维护任务；需要时可启用模型辅助理解。', candidates, true);
}

export function modelPatrolProposal(db: SqliteDatabase, raw: string, value: unknown, medicineId?: number, key?: string): PatrolConversation {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return clarify('模型没有返回可核验的巡检意图，请补充说明。');
  const p = value as Record<string, unknown>;
  if (p.intent === 'inspect') return { kind: 'report', message: '已执行实际规则巡检，库存未修改。', report: inspectAgent(db, key) };
  if (p.intent === 'reports') return { kind: 'reports', message: '已读取实际报告。', reports: listReports(db) };
  if (p.intent === 'tasks') {
    inspectAgent(db, key); const input = p.filter && typeof p.filter === 'object' ? p.filter as TaskFilter : {};
    const named = batchCandidates(db, raw);
    if (named.length > 1 && !medicineId) return clarify('请先选择要查询的药品批次。', named);
    const filter = { type: input.type, status: input.status || 'active', ...(medicineId || named.length === 1 ? { medicineId: medicineId || named[0].id } : {}) };
    return { kind: 'tasks', message: '已读取实际维护任务。', tasks: listTasks(db, filter) };
  }
  if (p.intent === 'cleanup') {
    if (!/过期/.test(raw) || !/待清理|待整理/.test(raw) || !/标|设|置|放入|归入|列入|登记为/.test(raw)) return clarify('请明确要标记待清理的已过期批次，不会自动删除。');
    const named = batchCandidates(db, raw);
    if (named.length > 1 && !medicineId) return clarify('请先选择要标记的药品批次。', named);
    inspectAgent(db, key); return cleanup(db, key, /缺.*有效期/.test(raw) ? { type: 'expiry_unknown', status: 'active' } : undefined, medicineId || (named.length === 1 ? named[0].id : undefined));
  }
  const name = typeof p.medicineName === 'string' ? p.medicineName : '';
  if (name && !raw.includes(name)) return clarify('模型药品名称不在原文，请明确批次。');
  const candidates = medicineId ? db.prepare('SELECT id,name,spec,expires_at,quantity FROM medicines WHERE id=?').all(medicineId) as ReturnType<typeof batchCandidates> : batchCandidates(db, name);
  if (candidates.length !== 1) return clarify('请先选择实际药品批次。', candidates);
  if (p.intent === 'edit') {
    const patch = p.patch as Record<string, unknown> | undefined;
    if (!patch || Object.keys(patch).some(k => !['expires_at', 'spec', 'location', 'notes'].includes(k) || typeof patch[k] !== 'string')) return clarify('请明确要补充的管理字段。', candidates);
    const normalizedRaw = raw.replace(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?/g, (_, y, m, d) => `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`);
    if (Object.values(patch).some(v => !String(v).trim() || !normalizedRaw.includes(String(v)))) return clarify('字段值必须由用户明确提供，不能由模型补造。', candidates);
    return proposed(db, [{ kind: 'edit', medicineId: candidates[0].id, patch: patch as Record<string, string> }], key);
  }
  return clarify('暂不能安全解析该维护操作，请使用页面任务操作或补充明确字段。', candidates);
}
