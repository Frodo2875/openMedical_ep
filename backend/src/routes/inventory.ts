import { Hono } from 'hono';
import { getDb } from '../db/client';
import { commitOperation, getHistory, historyCsv, previewOperation, type HistoryFilter } from '../inventory/service';
import { InventoryError } from '../inventory/quantity';

export const inventoryRouter = new Hono();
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
  const body = await c.req.json();
  return c.json({ data: previewOperation(getDb(), body.command, 'http', body.requestKey) });
});
inventoryRouter.post('/commit', async (c) => {
  const body = await c.req.json();
  return c.json({ data: commitOperation(getDb(), body.proposalId, body.confirmed) });
});
