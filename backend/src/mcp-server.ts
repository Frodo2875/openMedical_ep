import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

import { getDb } from './db/client';
import { inspect as inspectPatrol, getReport as getPatrolReport } from './patrol/inspection';
import { listReports as listPatrolReports, listTasks as listPatrolTasks, previewMaintenance, commitMaintenance, taskHistory } from './patrol/service';
import { interpretPatrol } from './patrol/conversation';
import { search as searchKnowledge, document as knowledgeDocument } from './knowledge/repository';
import { facts as knowledgeFacts, linkStatus as knowledgeLinkStatus, link as linkKnowledge, searchMedicine as searchMedicineKnowledge, history as knowledgeHistory } from './knowledge/service';
import { answer as knowledgeAnswer, localPlan as knowledgeLocalPlan, validateQuestion as knowledgeQuestion } from './knowledge/conversation';
import { textSearch, textSearchInputSchema } from './knowledge/text-search';
import { commitOperation, getHistory, previewOperation } from './inventory/service';
import { interpretInventory } from './inventory/conversation';
import { DEFAULT_CATEGORIES } from './db/schema';
import {
  canonicalizeTimezone,
  getDateBoundaries as getTimezoneDateBoundaries,
  getStoredTimezone,
  setStoredTimezone,
} from './utils/timezone';

import { owners as familyOwners, medicines as familyMedicines, history as familyHistory, cancel as cancelFamily, type Actor as FamilyActor } from './family/service';
import { previewFamily, commitFamily, inspectFamily } from './family/operations';
import { plans as familyPlans } from './family/plans';
import { familyAnswer } from './family/conversation';
const familyActor: FamilyActor = {role:'admin',id:'local-mcp'};

process.env.MEDKIT_ENTRY_POINT = 'mcp';

// ---------------------------------------------------------------------------
// DB helpers (mirrors logic from routes/medicines.ts & ai/medicine.ts)
// ---------------------------------------------------------------------------

interface MedicineRecord {
  id: number;
  name: string;
  brand: string | null;
  name_en: string | null;
  spec: string | null;
  quantity: string | null;
  expires_at: string | null;
  category: string | null;
  usage_desc: string | null;
  location: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

function rowToMedicine(row: MedicineRecord) {
  return {
    ...row,
    brand: row.brand || '',
    name_en: row.name_en || '',
    spec: row.spec || '',
    quantity: row.quantity || '',
    expires_at: row.expires_at || '',
    category: row.category || '',
    usage_desc: row.usage_desc || '',
    location: row.location || '',
    notes: row.notes || '',
  };
}

function getDateBoundaries(expiringDays = 30) {
  const db = getDb();
  const { timezone } = getStoredTimezone(db);
  return getTimezoneDateBoundaries(timezone, expiringDays);
}

function getMergedCategories() {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT DISTINCT category FROM medicines WHERE category IS NOT NULL AND category != '' ORDER BY category ASC`,
    )
    .all() as { category: string }[];
  const merged = [...DEFAULT_CATEGORIES];
  for (const { category } of rows) {
    if (!merged.includes(category)) {
      merged.push(category);
    }
  }
  return merged;
}

const CATEGORY_KEYWORDS: Record<string, string[]> = {
  '感冒发烧': [
    '布洛芬', '对乙酰氨基酚', '扑热息痛', '感冒', '退烧', '发烧', '头痛', '止痛',
    '阿司匹林', '泰诺', '美林', '连花清瘟', '板蓝根', '感康', '新康泰克', '白加黑',
    '快克', '抗病毒', '咳嗽', '止咳', '化痰', '川贝', '枇杷', '右美沙芬',
    'ibuprofen', 'paracetamol', 'acetaminophen', 'aspirin',
  ],
  '外伤处理': [
    '创可贴', '碘伏', '酒精', '消毒', '纱布', '绷带', '棉签', '红药水', '紫药水',
    '云南白药', '止血', '伤口', '碘酒', '双氧水', '医用胶带',
    'band-aid', 'bandage', 'iodine',
  ],
  '慢性病用药': [
    '降压', '降糖', '胰岛素', '二甲双胍', '高血压', '糖尿病', '心血管',
    '他汀', '阿托伐', '硝苯地平', '氨氯地平', '缬沙坦', '降脂',
    '甲状腺', '优甲乐', '左甲状腺',
  ],
  '维生素补剂': [
    '维生素', '维C', '维B', '钙片', '鱼油', 'DHA', '补铁', '叶酸', '泡腾片',
    '补锌', '多维', '善存', '钙尔奇', 'vitamin', '辅酶Q10', '褪黑素',
  ],
  '皮肤外用': [
    '药膏', '软膏', '乳膏', '凝胶', '皮炎', '湿疹', '止痒',
    '红霉素软膏', '百多邦', '派瑞松', '炉甘石', '芦荟胶', '痤疮', '脚气',
    '达克宁', '皮康王', '风油精', '花露水', '防晒',
  ],
  '消化系统': [
    '藿香正气', '健胃消食', '消化', '胃痛', '拉肚子', '腹泻', '便秘', '开塞露',
    '蒙脱石', '益生菌', '肠胃', '奥美拉唑', '吗丁啉', '胃药', '止泻',
    '乳酸菌', '整肠', '泻药',
  ],
};

function inferCategory(name: string, usageDesc?: string): string {
  const text = `${name} ${usageDesc || ''}`.toLowerCase();

  let bestCategory = '';
  let bestScore = 0;

  for (const [category, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
    let score = 0;
    for (const kw of keywords) {
      if (text.includes(kw.toLowerCase())) {
        score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestCategory = category;
    }
  }

  return bestCategory;
}

function computeStats(expiringDays = 30) {
  const db = getDb();
  const { todayStr, warningDateStr } = getDateBoundaries(expiringDays);

  const totals = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN expires_at IS NOT NULL AND expires_at != '' AND expires_at < ? THEN 1 ELSE 0 END) AS expired,
         SUM(CASE WHEN expires_at IS NOT NULL AND expires_at != '' AND expires_at >= ? AND expires_at <= ? THEN 1 ELSE 0 END) AS expiring,
         SUM(CASE WHEN expires_at IS NOT NULL AND expires_at != '' AND expires_at > ? THEN 1 ELSE 0 END) AS ok
       FROM medicines`,
    )
    .get(todayStr, todayStr, warningDateStr, warningDateStr) as {
    total: number;
    expired: number | null;
    expiring: number | null;
    ok: number | null;
  };

  const categories = db
    .prepare(
      `SELECT category, COUNT(*) AS count
       FROM medicines
       WHERE category IS NOT NULL AND category != ''
       GROUP BY category
       ORDER BY count DESC, category ASC`,
    )
    .all() as { category: string; count: number }[];

  return {
    total: totals.total || 0,
    expired: totals.expired || 0,
    expiring: totals.expiring || 0,
    ok: totals.ok || 0,
    expiring_days: expiringDays,
    categories,
    available_categories: getMergedCategories(),
  };
}

function getTimezoneMeta() {
  const db = getDb();
  const { timezone, configured } = getStoredTimezone(db);

  return {
    timezone,
    configured,
    warning: configured
      ? undefined
      : '时区尚未初始化。MedKit 当前使用 UTC 而不是服务器本地时区。请先使用 set_timezone 工具完成初始化。',
  };
}

function attachMeta(data: unknown) {
  const meta = getTimezoneMeta();

  if (data && typeof data === 'object' && !Array.isArray(data)) {
    return {
      ...data,
      _meta: meta,
    };
  }

  return {
    data,
    _meta: meta,
  };
}

function textResult(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(attachMeta(data), null, 2) }] };
}

function errorResult(message: string) {
  return { content: [{ type: 'text' as const, text: JSON.stringify({ error: message }) }], isError: true as const };
}

function proposeOrCommit(command: unknown, proposalId?: string, confirmed?: boolean) {
  if (proposalId) return textResult(commitOperation(getDb(), proposalId, confirmed, command));
  return textResult({ requiresConfirmation: true, preview: previewOperation(getDb(), command, 'mcp') });
}

// ---------------------------------------------------------------------------
// Server setup
// ---------------------------------------------------------------------------

const server = new McpServer({
  name: 'open-medkit',
  version: '1.0.0',
});

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

server.tool(
  'get_settings',
  '获取当前与 MCP 使用相关的 MedKit 设置，包括业务时区是否已经初始化。',
  {},
  async () => {
    try {
      const meta = getTimezoneMeta();
      return textResult({
        timezone: meta.timezone,
        configured: meta.configured,
        guidance: meta.configured
          ? '时区已配置，后续的过期判断、AI 中的“今天”以及通知调度都会使用这个时区。'
          : '时区尚未初始化，OpenMedKit 当前使用 UTC 而不是服务器本地时区。请运行 set_timezone，并传入 IANA 时区，例如 "Asia/Shanghai"。',
      });
    } catch (err) {
      return errorResult(err instanceof Error ? err.message : '获取设置失败');
    }
  },
);

server.tool(
  'set_timezone',
  '初始化或更新 OpenMedKit 的业务时区。这个时区会用于过期判断、AI 中的“今天”以及通知调度。',
  {
    timezone: z
      .string()
      .trim()
      .min(1, '时区不能为空')
      .describe('IANA 时区，例如 Asia/Shanghai 或 America/New_York'),
  },
  async ({ timezone }) => {
    try {
      const canonicalTimezone = canonicalizeTimezone(timezone);

      if (!canonicalTimezone) {
        return errorResult(`无效的时区：${timezone}`);
      }

      const db = getDb();
      const transaction = db.transaction(() => {
        setStoredTimezone(db, canonicalTimezone);
        db.prepare('UPDATE notification_channels SET last_notified_date = NULL').run();
      });

      transaction();

      return textResult({
        timezone: canonicalTimezone,
        configured: true,
        message:
          '时区已保存。后续的过期判断、AI 日期上下文和通知调度都会使用这个时区。',
      });
    } catch (err) {
      return errorResult(err instanceof Error ? err.message : '设置时区失败');
    }
  },
);

server.tool(
  'list_medicines',
  'List all medicines in the medkit. Supports filtering by category, expiry status, or name search.',
  {
    category: z.string().optional().describe('Filter by category name'),
    status: z.enum(['expired', 'expiring', 'ok']).optional().describe('Filter by expiry status'),
    search: z.string().optional().describe('Fuzzy search on name'),
    expiring_days: z.number().positive().optional().describe('Days threshold for "expiring" status (default: 30)'),
  },
  async ({ category, status, search, expiring_days }) => {
    try {
      const db = getDb();
      const { todayStr, warningDateStr } = getDateBoundaries(expiring_days);
      const conditions: string[] = [];
      const params: (string | number)[] = [];

      if (category) {
        conditions.push('category = ?');
        params.push(category);
      }

      if (status === 'expired') {
        conditions.push("expires_at IS NOT NULL AND expires_at != '' AND expires_at < ?");
        params.push(todayStr);
      } else if (status === 'expiring') {
        conditions.push("expires_at IS NOT NULL AND expires_at != '' AND expires_at >= ? AND expires_at <= ?");
        params.push(todayStr, warningDateStr);
      } else if (status === 'ok') {
        conditions.push("expires_at IS NOT NULL AND expires_at != '' AND expires_at > ?");
        params.push(warningDateStr);
      }

      if (search) {
        conditions.push('(name LIKE ? OR brand LIKE ? OR name_en LIKE ?)');
        params.push(`%${search}%`, `%${search}%`, `%${search}%`);
      }

      const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = db
        .prepare(`SELECT * FROM medicines ${where} ORDER BY expires_at IS NULL ASC, expires_at ASC, id ASC`)
        .all(...params) as MedicineRecord[];

      return textResult({ count: rows.length, medicines: rows.map(rowToMedicine) });
    } catch (err) {
      return errorResult(err instanceof Error ? err.message : 'Failed to list medicines');
    }
  },
);

server.tool(
  'get_medicine',
  'Get a single medicine by its ID.',
  { id: z.number().describe('Medicine ID') },
  async ({ id }) => {
    try {
      const db = getDb();
      const row = db.prepare('SELECT * FROM medicines WHERE id = ?').get(id) as MedicineRecord | undefined;

      if (!row) {
        return errorResult(`Medicine with id ${id} not found`);
      }

      return textResult(rowToMedicine(row));
    } catch (err) {
      return errorResult(err instanceof Error ? err.message : 'Failed to get medicine');
    }
  },
);

server.tool(
  'add_medicine',
  `Add a new medicine to the medkit. Only "name" is required; all other fields are optional.
IMPORTANT: Always provide "category" when possible. Available categories: ${DEFAULT_CATEGORIES.join('、')}.
If category is omitted, the system will attempt to auto-classify based on the medicine name and usage description.
Also try to fill in brand, name_en, spec, usage_desc, and other fields for better data quality.`,
  {
    name: z.string().trim().min(1, 'Medicine name is required').describe('Medicine name (required)'),
    proposalId: z.string().optional().describe('先展示预览并取得用户确认，再提交该预览ID'),
    confirmed: z.boolean().optional(),
    brand: z.string().optional().describe('Brand or product name'),
    name_en: z.string().optional().describe('English name'),
    spec: z.string().optional().describe('Specification, e.g. 300mg/粒'),
    quantity: z.string().optional().describe('Remaining quantity, e.g. 20粒'),
    expires_at: z.string().optional().describe('Expiry date in YYYY-MM-DD format'),
    category: z.string().optional().describe(`Category. Choose from: ${DEFAULT_CATEGORIES.join(', ')}. Or create a new reasonable category if none fits.`),
    usage_desc: z.string().optional().describe('Usage description / indications'),
    location: z.string().optional().describe('Storage location, e.g. 药箱 A层'),
    notes: z.string().optional().describe('Additional notes'),
  },
  async (params) => {
    try {
      const db = getDb();
      let category = params.category?.trim() || null;

      if (!category) {
        const inferred = inferCategory(params.name, params.usage_desc);
        if (inferred) {
          category = inferred;
        }
      }

      const { proposalId, confirmed, ...medicine } = params;
      return proposeOrCommit({ type: 'create', medicine: { ...medicine, category: category || '' } }, proposalId, confirmed);
    } catch (err) {
      return errorResult(err instanceof Error ? err.message : 'Failed to add medicine');
    }
  },
);

server.tool(
  'update_medicine',
  'Update an existing medicine by ID. Only provided fields will be changed.',
  {
    id: z.number().describe('Medicine ID (required)'),
    proposalId: z.string().optional(),
    confirmed: z.boolean().optional(),
    name: z.string().optional().describe('Medicine name'),
    brand: z.string().optional().describe('Brand or product name'),
    name_en: z.string().optional().describe('English name'),
    spec: z.string().optional().describe('Specification'),
    quantity: z.string().optional().describe('Remaining quantity'),
    expires_at: z.string().optional().describe('Expiry date in YYYY-MM-DD format'),
    category: z.string().optional().describe('Category'),
    usage_desc: z.string().optional().describe('Usage description'),
    location: z.string().optional().describe('Storage location'),
    notes: z.string().optional().describe('Additional notes'),
  },
  async ({ id, proposalId, confirmed, ...fields }) => {
    try {
      const db = getDb();
      const existing = db.prepare('SELECT * FROM medicines WHERE id = ?').get(id) as MedicineRecord | undefined;

      if (!existing) {
        return errorResult(`Medicine with id ${id} not found`);
      }

      if (fields.name !== undefined && !fields.name.trim()) {
        return errorResult('Medicine name cannot be empty');
      }

      return proposeOrCommit({ type: 'edit', medicineId: id, medicine: { ...existing, ...fields } }, proposalId, confirmed);
    } catch (err) {
      return errorResult(err instanceof Error ? err.message : 'Failed to update medicine');
    }
  },
);

server.tool(
  'delete_medicine',
  'Delete a medicine by ID.',
  { id: z.number().describe('Medicine ID'), proposalId: z.string().optional(), confirmed: z.boolean().optional() },
  async ({ id, proposalId, confirmed }) => {
    try {
      const db = getDb();
      return proposeOrCommit({ type: 'delete', medicineId: id, reason: '确认删除药品批次' }, proposalId, confirmed);
    } catch (err) {
      return errorResult(err instanceof Error ? err.message : 'Failed to delete medicine');
    }
  },
);

server.tool(
  'get_stats',
  'Get summary statistics of the medkit: total count, expired, expiring, ok, and category breakdown.',
  {
    expiring_days: z.number().positive().optional().describe('Days threshold for "expiring" status (default: 30)'),
  },
  async ({ expiring_days }) => {
    try {
      return textResult(computeStats(expiring_days));
    } catch (err) {
      return errorResult(err instanceof Error ? err.message : 'Failed to get stats');
    }
  },
);

server.tool(
  'search_medicines',
  'Search medicines by keyword across name, brand, English name, usage description, and notes fields.',
  { query: z.string().describe('Search keyword') },
  async ({ query }) => {
    try {
      const db = getDb();
      const pattern = `%${query}%`;
      const rows = db
        .prepare(
          `SELECT * FROM medicines
           WHERE name LIKE ? OR brand LIKE ? OR name_en LIKE ? OR usage_desc LIKE ? OR notes LIKE ?
           ORDER BY expires_at IS NULL ASC, expires_at ASC, id ASC`,
        )
        .all(pattern, pattern, pattern, pattern, pattern) as MedicineRecord[];

      return textResult({ count: rows.length, medicines: rows.map(rowToMedicine) });
    } catch (err) {
      return errorResult(err instanceof Error ? err.message : 'Failed to search medicines');
    }
  },
);

// ---------------------------------------------------------------------------
// Resources and inspection tools
// ---------------------------------------------------------------------------

server.tool('inspect_medkit', '执行确定性药箱巡检，生成报告和去重任务，不修改药品或库存。', { requestKey: z.string().optional() }, async ({ requestKey }) => {
  try { return textResult(inspectPatrol(getDb(), 'mcp', new Date(), requestKey ? `mcp:${requestKey}` : undefined)); }
  catch (error) { return errorResult(error instanceof Error ? error.message : '巡检失败'); }
});
server.tool('search_drug_knowledge', '从免费官方来源检索具体候选，不默认选择；注明美国地区和缓存状态。', { name: z.string(), ingredient: z.string().optional(), form: z.string().optional(), strength: z.string().optional(), manufacturer: z.string().optional(), refresh: z.boolean().optional() }, async ({ refresh, ...identity }) => {
  try { return textResult(await searchKnowledge(getDb(), identity, refresh)); } catch (e) { return errorResult(e instanceof Error ? e.message : '检索失败'); }
});
server.registerTool('search_drug_label_text', {
  description: '按关键词跨文档检索已保存的说明书原文，返回资料标识、来源、版本、核验时效及命中片段。片段偏移按 UTF-16 代码单元从零计数，end 不含终点。空格分隔的关键词须同时出现在同一字段。只查本地资料，不调用模型、不自动选择或关联药箱药品。',
  inputSchema: textSearchInputSchema,
  annotations: { readOnlyHint: true, openWorldHint: false },
}, args => {
  try { return textResult(textSearch(getDb(), args)); }
  catch (error) { return errorResult(error instanceof Error ? error.message : '资料正文检索失败'); }
});
server.tool('drug_knowledge_facts', '查看所选资料原始字段及来源，1份查询、2至4份比较，不判断个人用药。', { documentIds: z.array(z.string()).min(1).max(4) }, async ({ documentIds }) => {
  try { return textResult(knowledgeFacts(getDb(), documentIds)); } catch (e) { return errorResult(e instanceof Error ? e.message : '资料失败'); }
});
server.tool('drug_knowledge_source', '查询具体保存资料的版本、核验时间及来源，或知识检索历史。', { id: z.string().optional() }, async ({ id }) => {
  try { return textResult(id ? knowledgeDocument(getDb(), id) : knowledgeHistory(getDb())); } catch (e) { return errorResult(e instanceof Error ? e.message : '来源查询失败'); }
});
server.tool('medicine_knowledge', '查看药箱具体批次的真实库存及关联状态，或以实际身份查候选；不改库存。', { medicineId: z.number(), search: z.boolean().optional() }, async ({ medicineId, search }) => {
  try { return textResult(search ? await searchMedicineKnowledge(getDb(), medicineId) : knowledgeLinkStatus(getDb(), medicineId)); } catch (e) { return errorResult(e instanceof Error ? e.message : '药箱查询失败'); }
});
server.tool('link_drug_knowledge', '须先向用户展示身份、地区、来源并确认，再关联资料；指纹不一致拒绝。', { medicineId: z.number(), documentId: z.string(), fingerprint: z.string(), confirmed: z.boolean() }, async b => {
  try { return textResult(linkKnowledge(getDb(), b.medicineId, b.documentId, b.fingerprint, b.confirmed)); } catch (e) { return errorResult(e instanceof Error ? e.message : '关联失败'); }
});
server.tool('drug_knowledge_question', '已选具体资料后按问题读取有来源的原文，不能生成个人处方或用量；先检索明确资料ID。', { text: z.string(), documentIds: z.array(z.string()).optional(), medicineId: z.number().optional() }, async b => {
  try { const text = knowledgeQuestion(b.text); return textResult(await knowledgeAnswer(getDb(), text, knowledgeLocalPlan(text), b.documentIds, b.medicineId)); } catch (e) { return errorResult(e instanceof Error ? e.message : '问答失败'); }
});

server.tool('patrol_reports', '查询保留的巡检报告历史或某份实际报告。', { id: z.string().optional(), offset: z.number().optional() }, async ({ id, offset }) => {
  try { return textResult(id ? getPatrolReport(getDb(), id) : listPatrolReports(getDb(), 50, offset)); }
  catch (error) { return errorResult(error instanceof Error ? error.message : '报告查询失败'); }
});
server.tool('maintenance_tasks', '查询实际维护任务及状态事件，已解决历史保留。', { type: z.string().optional(), status: z.string().optional(), medicineId: z.number().optional(), taskId: z.string().optional() }, async ({ taskId, ...filter }) => {
  try { return textResult(taskId ? taskHistory(getDb(), taskId) : listPatrolTasks(getDb(), filter)); }
  catch (error) { return errorResult(error instanceof Error ? error.message : '任务查询失败'); }
});
server.tool('preview_maintenance', '只生成维护计划。向用户展示所有步骤并获得明确确认，再提交。', { actions: z.array(z.record(z.string(), z.unknown())), requestKey: z.string().optional() }, async ({ actions, requestKey }) => {
  try { return textResult(previewMaintenance(getDb(), actions, requestKey, undefined, 'mcp')); }
  catch (error) { return errorResult(error instanceof Error ? error.message : '维护预览失败'); }
});
server.tool('commit_maintenance', '仅在用户明确确认后执行持久化维护计划，重复ID不会重复写。', { proposalId: z.string(), confirmed: z.boolean() }, async ({ proposalId, confirmed }) => {
  try { return textResult(commitMaintenance(getDb(), proposalId, confirmed)); }
  catch (error) { return errorResult(error instanceof Error ? error.message : '维护失败'); }
});
server.tool('patrol_conversation', '理解巡检与维护指令，查询实际状态或生成预览，绝不直接修改药品。', { text: z.string(), medicineId: z.number().optional(), requestKey: z.string().optional() }, async ({ text, medicineId, requestKey }) => {
  try { return textResult(interpretPatrol(getDb(), text, medicineId, requestKey)); }
  catch (error) { return errorResult(error instanceof Error ? error.message : '指令处理失败'); }
});

// Local stdio/database access is the household administrator capability, never a public member API.
server.tool('family_members', '本地家庭管理员列出成员和固定公共/待分配归属，称呼相同以UUID区分。', {}, async()=>{try{return textResult(familyOwners(getDb(),familyActor))}catch(e){return errorResult(e instanceof Error?e.message:'查询失败')}});
server.tool('family_medicines', '管理员按明确归属ID查询实际库存；不因成员称呼授予权限。', {ownerId:z.string().optional()}, async b=>{try{return textResult(familyMedicines(getDb(),familyActor,b.ownerId))}catch(e){return errorResult(e instanceof Error?e.message:'查询失败')}});
server.tool('preview_family', '仅预览成员、归属、部分转移或用户已确认医嘱计划，不执行；必须向用户展示并取得确认。', {command:z.record(z.string(),z.unknown()),requestKey:z.string().optional()}, async b=>{try{return textResult(previewFamily(getDb(),familyActor,b.command,b.requestKey))}catch(e){return errorResult(e instanceof Error?e.message:'预览失败')}});
server.tool('commit_family', '用户明确确认后提交家庭预览；幂等，原子复用V1库存，不自行决定剂量。', {proposalId:z.string(),confirmed:z.boolean()}, async b=>{try{return textResult(commitFamily(getDb(),familyActor,b.proposalId,b.confirmed))}catch(e){return errorResult(e instanceof Error?e.message:'提交失败')}});
server.tool('cancel_family', '取消待确认家庭预览，取消后不可提交。', {proposalId:z.string()}, async b=>{try{return textResult(cancelFamily(getDb(),familyActor,b.proposalId))}catch(e){return errorResult(e instanceof Error?e.message:'取消失败')}});
server.tool('inspect_family', '按成员或整个家庭范围复用V2规则巡检，保留归属、去重任务，不改库存。', {ownerId:z.string().optional()}, async b=>{try{return textResult(inspectFamily(getDb(),familyActor,b.ownerId))}catch(e){return errorResult(e instanceof Error?e.message:'巡检失败')}});
server.tool('family_history', '查询保留的成员和归属审计，原/目标成员皆可追溯。', {ownerId:z.string().optional()}, async b=>{try{return textResult(familyHistory(getDb(),familyActor,b.ownerId))}catch(e){return errorResult(e instanceof Error?e.message:'历史失败')}});
server.tool('family_plans', '查询用户明确的既定医嘱计划、独立提醒和服药状态；不代表库存扣减。', {ownerId:z.string().optional()}, async b=>{try{return textResult(familyPlans(getDb(),familyActor,b.ownerId))}catch(e){return errorResult(e instanceof Error?e.message:'计划查询失败')}});
server.tool('family_conversation', '由调用模型仅提取原文意图；服务端核对实际成员和批次，歧义追问，写入先预览。', {text:z.string(),plan:z.record(z.string(),z.unknown()),ownerId:z.string().optional(),medicineId:z.number().optional()}, async b=>{try{return textResult(familyAnswer(getDb(),familyActor,b.text,b.plan,{ownerId:b.ownerId,medicineId:b.medicineId}))}catch(e){return errorResult(e instanceof Error?e.message:'对话失败')}});

server.tool('inventory_history', '查询保留的库存流水，删除药品后仍可按原批次ID查询。', {
  medicineId: z.number().optional(), from: z.string().optional(), to: z.string().optional(),
  type: z.string().optional(), limit: z.number().optional(), offset: z.number().optional(),
}, async (filter) => {
  try { return textResult(getHistory(getDb(), filter)); }
  catch (error) { return errorResult(error instanceof Error ? error.message : '查询失败'); }
});

server.tool('inventory_conversation', '理解明确库存指令并查询历史或生成待确认预览，绝不直接执行。歧义时向用户追问。', {
  text: z.string(), medicineId: z.number().optional(), requestKey: z.string().optional(),
}, async ({ text, medicineId, requestKey }) => {
  try { return textResult(interpretInventory(getDb(), text, medicineId, requestKey)); }
  catch (error) { return errorResult(error instanceof Error ? error.message : '指令处理失败'); }
});

server.tool('preview_inventory_operation', '创建库存变动预览，不修改库存。向用户展示预览并获得明确确认后才能commit。', {
  command: z.record(z.string(), z.unknown()), requestKey: z.string().optional(),
}, async ({ command, requestKey }) => {
  try { return textResult({ requiresConfirmation: true, preview: previewOperation(getDb(), command, 'mcp', requestKey) }); }
  catch (error) { return errorResult(error instanceof Error ? error.message : '预览失败'); }
});

server.tool('commit_inventory_operation', '仅在用户明确确认预览后提交；相同proposalId重复提交不会再次扣减。', {
  proposalId: z.string(), confirmed: z.boolean(),
}, async ({ proposalId, confirmed }) => {
  try { return textResult(commitOperation(getDb(), proposalId, confirmed)); }
  catch (error) { return errorResult(error instanceof Error ? error.message : '执行失败'); }
});

server.resource(
  'settings',
  'medkit://settings',
  { description: '当前与 MedKit MCP 使用相关的设置，包括业务时区状态。', mimeType: 'application/json' },
  async () => {
    const meta = getTimezoneMeta();

    return {
      contents: [
        {
          uri: 'medkit://settings',
          text: JSON.stringify(
            {
              timezone: meta.timezone,
              configured: meta.configured,
              warning: meta.warning,
            },
            null,
            2,
          ),
        },
      ],
    };
  },
);

server.resource(
  'medicines',
  'medkit://medicines',
  { description: 'Full list of all medicines in the medkit as JSON', mimeType: 'application/json' },
  async () => {
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM medicines ORDER BY expires_at IS NULL ASC, expires_at ASC, id ASC')
      .all() as MedicineRecord[];
    return { contents: [{ uri: 'medkit://medicines', text: JSON.stringify(rows.map(rowToMedicine), null, 2) }] };
  },
);

server.resource(
  'stats',
  new ResourceTemplate('medkit://stats{?expiring_days}', { list: undefined }),
  { description: 'Summary statistics of the medkit. Use ?expiring_days=N to customize the "expiring" threshold (default: 30).', mimeType: 'application/json' },
  async (uri, params) => {
    const days = Number(params.expiring_days) || 30;
    return { contents: [{ uri: uri.href, text: JSON.stringify(computeStats(days), null, 2) }] };
  },
);

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

async function main() {
  const meta = getTimezoneMeta();
  if (!meta.configured) {
    console.error(
      `[mcp] 时区尚未初始化，当前为 ${meta.timezone}。请使用 "set_timezone" 工具完成初始化。`,
    );
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('MedKit MCP server running on stdio');
}

main().catch((err) => {
  console.error('MCP server failed to start:', err);
  process.exit(1);
});
