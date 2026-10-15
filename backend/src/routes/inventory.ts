import { Hono } from 'hono';
import { getDb } from '../db/client';
import { commitOperation, getHistory, historyCsv, previewOperation, type HistoryFilter } from '../inventory/service';
import { InventoryError } from '../inventory/quantity';
import { interpretInventory, modelInventoryProposal } from '../inventory/conversation';
import { type AiEnv, apiKeyMiddleware } from '../middleware/apiKey';
import { callAiJson } from '../ai/client';

export const inventoryRouter = new Hono<AiEnv>();
inventoryRouter.onError((error, c) => c.json({ error: error.message }, error instanceof InventoryError ? error.status : error instanceof SyntaxError ? 400 : 500));

function filter(query: Record<string, string>): HistoryFilter {
  return { ...(query.medicineId ? { medicineId: Number(query.medicineId) } : {}),
    from: query.from, to: query.to, type: query.type,
    ...(query.limit ? { limit: Number(query.limit) } : {}), ...(query.offset ? { offset: Number(query.offset) } : {}) };
}

inventoryRouter.get('/history', (c) => c.json({ data: getHistory(getDb(), filter(c.req.query())) }));
inventoryRouter.get('/export', (c) => {
  const db = getDb();
  const entries = db.transaction(() => {
    const first = getHistory(db, { ...filter(c.req.query()), limit: 1000, offset: 0 });
    const result = [...first.entries];
    for (let offset = 1000; offset < first.total; offset += 1000) {
      result.push(...getHistory(db, { ...filter(c.req.query()), limit: 1000, offset }).entries);
    }
    return result;
  })();
  return c.body(historyCsv(entries), 200, { 'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="medkit-inventory-history.csv"' });
});
inventoryRouter.post('/preview', async (c) => {
  const body = await c.req.json() || {};
  return c.json({ data: previewOperation(getDb(), body.command, 'http', body.requestKey) });
});
inventoryRouter.post('/commit', async (c) => {
  const body = await c.req.json() || {};
  return c.json({ data: commitOperation(getDb(), body.proposalId, body.confirmed) });
});

inventoryRouter.post('/chat', async (c) => {
  const body = await c.req.json() || {};
  return c.json({ data: interpretInventory(getDb(), body.text, body.medicineId, body.requestKey) });
});
inventoryRouter.use('/ai-chat', apiKeyMiddleware);
inventoryRouter.post('/ai-chat', async (c) => {
  const body = await c.req.json() || {};
  if (typeof body.text !== 'string' || !body.text.trim() || body.text.length > 3000) throw new InventoryError('请输入1至3000字的库存指令');
  const local = interpretInventory(getDb(), body.text, body.medicineId, body.requestKey);
  if (local.kind !== 'clarify' || !local.canUseModel) return c.json({ data: local, parser: 'local' });
  const { parsed } = await callAiJson<Record<string, unknown>>(c, [
    { role: 'system', content: `你是库存意图解析器，只提议，不执行。返回JSON：{"medicineName":"用户明确提到的药品","mode":"inbound|outbound|set|history","amount":"明确数字","unit":"明确单位","reason":"原因"}。不推测缺失数字、单位或药品，不提供用药建议。不确定则返回{}。` },
    { role: 'user', content: body.text },
  ]);
  return c.json({ data: modelInventoryProposal(getDb(), parsed, body.medicineId, body.requestKey), parser: 'model' });
});
