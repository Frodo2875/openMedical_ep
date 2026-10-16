import { createHash, randomUUID } from 'node:crypto';
import type { SqliteDatabase } from '../db/client';
import { commitOperation, getBatch, previewOperation, type Preview, type Command } from '../inventory/service';
import { InventoryError, normalizeUnit, toMilli } from '../inventory/quantity';
import { getPatrolConfig, initializePatrol, normalizeConfig, type PatrolConfig } from './database';
import { currentFindings, recheckAfterWrite, taskEvent, type PatrolTask } from './reconcile';
import { inspect } from './inspection';
import {scopeIds,assertScopeActions,ownershipVersions,type PatrolScope} from './scope';

export type MaintenanceAction =
  | { kind: 'edit'; medicineId: number; patch: Record<string, string> }
  | { kind: 'mark_cleanup' | 'clear_cleanup'; medicineId: number }
  | { kind: 'stock'; medicineId: number; mode: 'inbound' | 'outbound' | 'set'; amount: string; unit: string; reason: string }
  | { kind: 'task_status'; taskId: string; status: 'pending' | 'verify' | 'resolved' | 'deferred'; deferDays?: number }
  | { kind: 'config'; config: PatrolConfig }
  | { kind: 'threshold'; medicineId: number; amount: string | null; unit: string };
export interface TaskFilter { type?: string; status?: string; medicineId?: number; ownerId?: string; includeArchived?: boolean }
export interface MaintenancePreview {
  id: string; expiresAt: number; summary: string; actions: MaintenanceAction[]; inventory: Preview[];
  taskVersions: Record<string, number>; configVersion: number; medicineVersions: Record<string, number>;
  scope?: PatrolScope; ownership?: unknown[];
  followup?: TaskFilter; warnings: string[]; source: string;
}
const id = (v: unknown) => { if (!Number.isSafeInteger(v) || Number(v) < 1) throw new InventoryError('请明确药品批次ID'); return Number(v); };
const patchFields = ['name', 'brand', 'name_en', 'spec', 'expires_at', 'category', 'location', 'notes'];
export function listTasks(db: SqliteDatabase, filter: TaskFilter = {}) {
  initializePatrol(db);
  if (filter.status && !['active', 'pending', 'verify', 'resolved', 'deferred'].includes(filter.status)) throw new InventoryError('任务状态筛选无效');
  if (filter.type && !['expired', 'expiring', 'expiry_unknown', 'low_stock', 'missing_information', 'duplicate'].includes(filter.type)) throw new InventoryError('问题类型筛选无效');
  const clauses: string[] = [], args: (string | number)[] = [];
  if (filter.type) { clauses.push('t.type=?'); args.push(filter.type); }
  if (filter.status === 'active') clauses.push("t.status!='resolved'");
  else if (filter.status) { clauses.push('t.status=?'); args.push(filter.status); }
  if (filter.medicineId !== undefined) { clauses.push('t.medicine_id=?'); args.push(id(filter.medicineId)); }
  const allowed = scopeIds(db,filter);
  const rows = db.prepare(`SELECT t.*,coalesce(m.status,'normal') management_status FROM patrol_tasks t LEFT JOIN medicine_maintenance m ON m.medicine_id=t.medicine_id
    ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''} ORDER BY t.first_seen DESC,t.id`).all(...args) as (PatrolTask & { management_status: string })[];
  return rows.filter(row=>allowed.includes(row.medicine_id)||(!filter.ownerId&&filter.includeArchived&&!db.prepare('SELECT 1 FROM medicines WHERE id=?').get(row.medicine_id))).map(row => {
    const details=JSON.parse(row.details_json);
    if(row.status!=='resolved'&&db.prepare("SELECT 1 FROM sqlite_master WHERE name='family_ownership'").get()){
      const current=db.prepare('SELECT o.owner_id ownerId,f.name ownerName FROM family_ownership o JOIN family_owners f ON f.id=o.owner_id WHERE o.medicine_id=?').get(row.medicine_id);
      if(current)details.medicine={...details.medicine,...current};
    }
    const ownership=db.prepare("SELECT 1 FROM sqlite_master WHERE name='family_ownership'").get()?db.prepare('SELECT f.archived FROM family_ownership o JOIN family_owners f ON f.id=o.owner_id WHERE o.medicine_id=?').get(row.medicine_id) as {archived:number}|undefined:undefined;
    return {...row,details,owner_archived:ownership?.archived||0};
  });
}
export function taskHistory(db: SqliteDatabase, taskId: string) { return db.prepare('SELECT * FROM patrol_events WHERE task_id=? ORDER BY rowid').all(taskId); }
export function listReports(db: SqliteDatabase, limit = 50, offset = 0) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) throw new InventoryError('报告分页无效');
  return { entries: db.prepare('SELECT id,source,status,created_at,error FROM patrol_reports ORDER BY rowid DESC LIMIT ? OFFSET ?').all(limit, offset),
    total: (db.prepare('SELECT count(*) n FROM patrol_reports').get() as { n: number }).n };
}
export function rulesSettings(db: SqliteDatabase) {
  return { config: getPatrolConfig(db), thresholds: db.prepare('SELECT * FROM patrol_thresholds').all(),
    medicines: db.prepare('SELECT id,name,spec,quantity,expires_at FROM medicines ORDER BY id').all() };
}
function normalizeAction(raw: unknown): MaintenanceAction {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new InventoryError('维护操作格式无效');
  const a = raw as Record<string, unknown>;
  if (a.kind === 'config') return { kind: 'config', config: normalizeConfig(a.config) };
  if (a.kind === 'task_status') {
    if (typeof a.taskId !== 'string' || !['pending', 'verify', 'resolved', 'deferred'].includes(String(a.status))) throw new InventoryError('任务状态操作无效');
    const days = a.deferDays ?? 7;
    if (!Number.isInteger(days) || Number(days) < 1 || Number(days) > 365) throw new InventoryError('暂缓天数需要1至365天');
    return { kind: 'task_status', taskId: a.taskId, status: a.status as 'pending', deferDays: Number(days) };
  }
  const medicineId = id(a.medicineId);
  if (a.kind === 'mark_cleanup' || a.kind === 'clear_cleanup') return { kind: a.kind, medicineId };
  if (a.kind === 'threshold') {
    if (a.amount === null) return { kind: 'threshold', medicineId, amount: null, unit: '' };
    const amount = String(a.amount); toMilli(amount);
    return { kind: 'threshold', medicineId, amount, unit: normalizeUnit(a.unit) };
  }
  if (a.kind === 'edit') {
    if (!a.patch || typeof a.patch !== 'object' || Array.isArray(a.patch)) throw new InventoryError('待更新字段无效');
    const patch = a.patch as Record<string, unknown>;
    if (!Object.keys(patch).length || Object.keys(patch).some(key => !patchFields.includes(key) || typeof patch[key] !== 'string')) throw new InventoryError('维护仅允许补齐药品管理字段；数量请使用库存操作');
    return { kind: 'edit', medicineId, patch: Object.fromEntries(Object.entries(patch).sort().map(([k, v]) => [k, String(v).trim()])) };
  }
  if (a.kind === 'stock' && ['inbound', 'outbound', 'set'].includes(String(a.mode))) return { kind: 'stock', medicineId, mode: a.mode as 'inbound', amount: String(a.amount), unit: normalizeUnit(a.unit), reason: typeof a.reason === 'string' ? a.reason : '' };
  throw new InventoryError('不支持的维护操作');
}
export function previewMaintenance(db: SqliteDatabase, input: unknown, requestKey?: string, followup?: TaskFilter, source = 'agent', scope:PatrolScope = {}): MaintenancePreview {
  initializePatrol(db);
  if (!Array.isArray(input) || input.length < 1 || input.length > 200) throw new InventoryError('维护计划需要1至200项操作');
  if (requestKey !== undefined && !/^[a-zA-Z0-9_-]{8,128}$/.test(requestKey)) throw new InventoryError('幂等请求标识无效');
  const actions = input.map(normalizeAction);
  assertScopeActions(db,scope,actions);
  // A single batch cannot be edited twice using two conflicting before-snapshots.
  const medicines = actions.filter(a => 'medicineId' in a && a.kind !== 'threshold').map(a => (a as { medicineId: number }).medicineId);
  if (new Set(medicines).size !== medicines.length) throw new InventoryError('同一批次请分步维护，避免相互覆盖');
  if (followup) listTasks(db, followup);
  const hash = createHash('sha256').update(JSON.stringify({ actions, followup, source, scope })).digest('hex');
  return db.transaction(() => {
    const cached = requestKey ? db.prepare('SELECT * FROM patrol_proposals WHERE request_key=?').get(requestKey) as { fingerprint: string; preview_json: string; expires_at: number; result_json: string | null } | undefined : undefined;
    if (cached) {
      if (cached.fingerprint !== hash) throw new InventoryError('同一请求标识不能绑定不同维护计划', 409);
      if (!cached.result_json && cached.expires_at < Date.now()) throw new InventoryError('维护预览已过期', 409);
      return JSON.parse(cached.preview_json);
    }
    const p: MaintenancePreview = { id: randomUUID(), expiresAt: Date.now() + 600000, actions, inventory: [], taskVersions: {},
      medicineVersions: {}, configVersion: (db.prepare('SELECT version FROM patrol_config WHERE id=1').get() as { version: number }).version,
      summary: '', source, scope, ownership:ownershipVersions(db,actions), warnings: ['确认后执行；巡检和待清理标记不扣减库存。'], ...(followup ? { followup } : {}) };
    const summaries: string[] = [];
    for (const action of actions) {
      if ('medicineId' in action) {
        const medicine = getBatch(db, action.medicineId); p.medicineVersions[medicine.id] = medicine.version;
        let command: Command | undefined;
        if (action.kind === 'edit') command = { type: 'edit', medicineId: medicine.id, medicine: { ...medicine, ...action.patch } };
        if (action.kind === 'mark_cleanup' || action.kind === 'clear_cleanup') command = { type: 'manage', medicineId: medicine.id,
          status: action.kind === 'mark_cleanup' ? 'pending_cleanup' : 'normal', reason: '巡检维护用户确认管理标记' };
        if (action.kind === 'stock') command = { type: 'stock', medicineId: medicine.id, mode: action.mode, amount: action.amount, unit: action.unit, reason: action.reason };
        if (command) {
          const child = previewOperation(db, command, source); p.inventory.push(child);
          const labels: Record<string, string> = { name: '名称', brand: '品牌', name_en: '英文名', spec: '规格', expires_at: '有效期', category: '分类', location: '位置', notes: '备注' };
          summaries.push(`${child.summary}${action.kind === 'edit' ? `；${Object.entries(action.patch).map(([field, value]) => `${labels[field]}：${String(medicine[field as keyof typeof medicine] || '未填写')} → ${value || '留空'}`).join('；')}` : ''}`);
        }
        if (action.kind === 'threshold') summaries.push(`${medicine.name} 批次#${medicine.id}低库存阈值：${action.amount === null ? '取消' : action.amount + action.unit}`);
      } else if (action.kind === 'task_status') {
        const task = db.prepare('SELECT * FROM patrol_tasks WHERE id=?').get(action.taskId) as PatrolTask | undefined;
        if (!task) throw new InventoryError('维护任务不存在', 404);
        if (task.status === 'resolved' && action.status !== 'resolved') throw new InventoryError('已解决任务保留历史；异常重现由巡检生成新轮次');
        if (action.status === 'resolved' && currentFindings(db).findings.some(x => x.signature === task.signature)) throw new InventoryError('实际异常尚未解决，不能仅修改状态绕过核验', 409);
        const labels: Record<string, string> = { pending: '待处理', verify: '待核实', resolved: '已解决', deferred: '暂不处理' };
        p.taskVersions[task.id] = task.version; summaries.push(`${JSON.parse(task.details_json).medicine.name} 批次#${task.medicine_id}：${labels[task.status]} → ${labels[action.status]}${action.status === 'deferred' ? `（${action.deferDays}天）` : ''}`);
      } else summaries.push(`巡检规则：临期${action.config.expiringDays}天；${action.config.enabled ? '开启' : '关闭'}自动巡检；${action.config.frequency === 'daily' ? '每天' : `每周${['日', '一', '二', '三', '四', '五', '六'][action.config.weekday]}`} ${action.config.hour}点；${action.config.reminders ? `开启提醒，间隔${action.config.reminderDays}天，渠道${action.config.channels.join('、') || '未选择'}` : '关闭提醒'}`);
    }
    p.summary = summaries.join('\n');
    db.prepare('INSERT INTO patrol_proposals VALUES(?,?,?,?,?,NULL)').run(p.id, requestKey || null, hash, JSON.stringify(p), p.expiresAt);
    return p;
  }).immediate();
}
export function commitMaintenance(db: SqliteDatabase, proposalId: string, confirmed: unknown) {
  if (confirmed !== true) throw new InventoryError('维护尚未确认，不会执行', 409);
  return db.transaction(() => {
    const row = db.prepare('SELECT * FROM patrol_proposals WHERE id=?').get(proposalId) as { preview_json: string; expires_at: number; result_json: string | null } | undefined;
    if (!row) throw new InventoryError('维护预览不存在', 404);
    if (row.result_json) return JSON.parse(row.result_json);
    if (row.expires_at < Date.now()) throw new InventoryError('维护预览已过期', 409);
    const p = JSON.parse(row.preview_json) as MaintenancePreview;
    assertScopeActions(db,p.scope||{},p.actions);
    if(p.ownership&&JSON.stringify(p.ownership)!==JSON.stringify(ownershipVersions(db,p.actions)))throw new InventoryError('药品归属已变化，请重新核对维护范围',409);
    if ((db.prepare('SELECT version FROM patrol_config WHERE id=1').get() as { version: number }).version !== p.configVersion) throw new InventoryError('巡检配置已变化，请重新预览', 409);
    for (const [medicineId, version] of Object.entries(p.medicineVersions)) if (getBatch(db, Number(medicineId)).version !== version) throw new InventoryError('药品已变化，请重新预览', 409);
    for (const [taskId, version] of Object.entries(p.taskVersions)) if ((db.prepare('SELECT version FROM patrol_tasks WHERE id=?').get(taskId) as { version: number })?.version !== version) throw new InventoryError('任务已变化，请重新预览', 409);
    const outcomes: unknown[] = [];
    for (let i = 0; i < p.actions.length; i++) {
      const action = p.actions[i];
      try {
        if (action.kind === 'task_status') {
          const task = db.prepare('SELECT * FROM patrol_tasks WHERE id=?').get(action.taskId) as PatrolTask;
          if (action.status === 'resolved' && currentFindings(db).findings.some(x => x.signature === task.signature)) throw new InventoryError('实际异常尚未解决');
          const deferred = action.status === 'deferred' ? new Date(Date.now() + (action.deferDays || 7) * 86400000).toISOString() : null;
          db.prepare('UPDATE patrol_tasks SET status=?,deferred_until=?,version=version+1 WHERE id=?').run(action.status, deferred, task.id);
          taskEvent(db, task, action.status, '用户确认任务状态', 'user'); outcomes.push({ taskId: task.id, status: action.status });
        } else if (action.kind === 'config') {
          db.prepare('UPDATE patrol_config SET value=?,version=version+1 WHERE id=1').run(JSON.stringify(action.config)); outcomes.push({ config: action.config });
        } else if (action.kind === 'threshold') {
          if (action.amount === null) db.prepare('DELETE FROM patrol_thresholds WHERE medicine_id=?').run(action.medicineId);
          else db.prepare('INSERT INTO patrol_thresholds VALUES(?,?,?) ON CONFLICT(medicine_id) DO UPDATE SET amount=excluded.amount,unit=excluded.unit').run(action.medicineId, action.amount, action.unit);
          db.prepare('UPDATE patrol_config SET version=version+1 WHERE id=1').run(); outcomes.push(action);
        }
      } catch (error) { throw new InventoryError(`第${i + 1}项维护失败，全部未提交：${error instanceof Error ? error.message : '失败'}`, 409); }
    }
    for (const child of p.inventory) outcomes.push(commitOperation(db, child.id, true));
    recheckAfterWrite(db);
    const result = { proposalId, outcomes, tasks: listTasks(db, {...(p.followup || { status: 'active' }),...p.scope}) };
    db.prepare('UPDATE patrol_proposals SET result_json=? WHERE id=?').run(JSON.stringify(result), proposalId);
    return result;
  }).immediate();
}
