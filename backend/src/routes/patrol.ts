import { Hono } from 'hono';
import { getDb } from '../db/client';
import { InventoryError } from '../inventory/quantity';
import { type AiEnv, apiKeyMiddleware } from '../middleware/apiKey';
import { callAiJson } from '../ai/client';
import { inspect, getReport } from '../patrol/inspection';
import { commitMaintenance, listReports, listTasks, previewMaintenance, rulesSettings, taskHistory, type TaskFilter } from '../patrol/service';
import { interpretPatrol, modelPatrolProposal } from '../patrol/conversation';
import type { Finding } from '../patrol/rules';

export const patrolRouter = new Hono<AiEnv>();
patrolRouter.onError((e, c) => c.json({ error: e.message }, e instanceof InventoryError ? e.status : e instanceof SyntaxError ? 400 : 500));
patrolRouter.get('/settings', c => c.json({ data: rulesSettings(getDb()) }));
patrolRouter.post('/run', async c => { const body = await c.req.json().catch(() => ({}));
  if (body.requestKey !== undefined && !/^[a-zA-Z0-9_-]{8,128}$/.test(body.requestKey)) throw new InventoryError('巡检请求标识无效');
  return c.json({ data: inspect(getDb(), 'manual', new Date(), body.requestKey ? `manual:${body.requestKey}` : undefined) }); });
patrolRouter.get('/reports', c => c.json({ data: listReports(getDb(), c.req.query('limit') ? Number(c.req.query('limit')) : 50, Number(c.req.query('offset') || 0)) }));
patrolRouter.get('/reports/:id', c => c.json({ data: getReport(getDb(), c.req.param('id')) }));
patrolRouter.get('/tasks', c => c.json({ data: listTasks(getDb(), { type: c.req.query('type'), status: c.req.query('status'), ...(c.req.query('medicineId') ? { medicineId: Number(c.req.query('medicineId')) } : {}) }) }));
patrolRouter.get('/tasks/:id/events', c => c.json({ data: taskHistory(getDb(), c.req.param('id')) }));
patrolRouter.get('/deliveries', c => c.json({ data: getDb().prepare('SELECT task_id,channel,status,attempted_at,error FROM patrol_deliveries ORDER BY rowid DESC LIMIT 50').all() }));
patrolRouter.get('/reports/:id/export', c => {
  const report = getReport(getDb(), c.req.param('id'));
  const cell = (v: unknown) => { let t = String(v ?? ''); if (/^[\s]*[=+\-@]/.test(t)) t = `'${t}`; return `"${t.replace(/"/g, '""')}"`; };
  const findings = report.findings as Finding[];
  const rows = [['批次', '药品', '规格', '有效期', '数量', '位置', '异常', '说明', '巡检时间'], ...findings.map(f => [f.medicineId, f.medicine.name, f.medicine.spec, f.medicine.expires_at, f.medicine.quantity, f.medicine.location, f.type, f.message, report.createdAt]),
    ...report.medicines.filter((m: { id: number }) => !findings.some(f => f.medicineId === m.id)).map((m: Finding['medicine']) => [m.id, m.name, m.spec, m.expires_at, m.quantity, m.location, 'normal', '本次规则未发现异常', report.createdAt])];
  return c.body('\uFEFF' + rows.map(r => r.map(cell).join(',')).join('\r\n'), 200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="medkit-patrol-report.csv"' });
});
patrolRouter.post('/preview', async c => { const body = await c.req.json(); return c.json({ data: previewMaintenance(getDb(), body.actions, body.requestKey, body.followup, 'http') }); });
patrolRouter.post('/commit', async c => { const body = await c.req.json(); return c.json({ data: commitMaintenance(getDb(), body.proposalId, body.confirmed) }); });
patrolRouter.post('/chat', async c => { const b = await c.req.json(); return c.json({ data: interpretPatrol(getDb(), b.text, b.medicineId, b.requestKey), parser: 'local' }); });
patrolRouter.use('/ai-chat', apiKeyMiddleware);
patrolRouter.post('/ai-chat', async c => {
  const b = await c.req.json(), local = interpretPatrol(getDb(), b.text, b.medicineId, b.requestKey);
  if (local.kind !== 'clarify' || !local.canUseModel) return c.json({ data: local, parser: 'local' });
  const { parsed } = await callAiJson(c, [{ role: 'system', content: `你是药箱管理意图解析器，只返回JSON，不执行，不诊断或推荐药品，不购买，不删除药品，不扣库存。
intent可选inspect全面巡检、reports历史报告、tasks查询维护任务、edit补齐字段、cleanup将已过期药品标记待清理、clarify追问。
tasks返回filter，type可选expired/expiring/expiry_unknown/low_stock/missing_information/duplicate，status可选active/pending/verify/resolved/deferred；不返回数据库ID。
edit返回medicineName（原文药名，不添加剂型）和patch，仅expires_at(YYYY-MM-DD)、spec、location、notes；字段值必须原文明确，不推测日期/规格；不确定返回clarify。
严格使用上述intent枚举：用户要求将包装上的明确到期日记入已有药品台账时，intent必须为edit，不使用update、add或maintenance等其他名称。只生成待确认方案，不自行执行。
例如“阿莫西林包装写2028-12-31到期，请录进去”返回{"intent":"edit","medicineName":"阿莫西林","patch":{"expires_at":"2028-12-31"}}。
cleanup只在用户明确要求标记待清理时返回；仅查询不能修改。多步骤维护或含歧义的任务返回clarify。` }, { role: 'user', content: b.text }]);
  return c.json({ data: modelPatrolProposal(getDb(), b.text, parsed, b.medicineId, b.requestKey), parser: 'model' });
});
