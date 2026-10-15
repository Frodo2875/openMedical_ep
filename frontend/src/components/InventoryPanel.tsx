import { useEffect, useState } from 'react';
import { commitInventory, exportInventory, getInventoryHistory, previewInventory } from '../lib/inventory';
import { useTimezone } from '../hooks/useTimezone';
import type { Medicine } from '../types';
import type { InventoryHistory, InventoryPreview } from '../types/inventory';
import { InventoryPreviewCard } from './InventoryPreviewCard';
import { inventoryDelta } from '../lib/inventory-display';

export const inventoryTypes: Record<string, string> = { opening: '期初', inbound: '入库', outbound: '出库', adjustment: '盘点调整', correction: '补偿更正', delete: '删除批次', metadata: '资料修改' };
const sourceLabels: Record<string, string> = { http: '页面', mcp: 'MCP', agent: '库存对话', migration: '迁移期初' };
const inputClass = 'w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-ink';

export function InventoryPanel({ medicine, onChanged }: { medicine: Medicine; onChanged?: (medicine: Medicine) => void | Promise<void> }) {
  const { timezone } = useTimezone();
  const [history, setHistory] = useState<InventoryHistory>({ entries: [], total: 0, offset: 0, limit: 20 });
  const [mode, setMode] = useState('outbound');
  const [amount, setAmount] = useState('');
  const [unit, setUnit] = useState(medicine.quantity?.match(/^\s*\d+(?:\.\d{1,3})?\s*([\p{L}]+)\s*$/u)?.[1] || '');
  const [reason, setReason] = useState('使用');
  const [relatedEntryId, setRelatedEntryId] = useState('');
  const [type, setType] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const [page, setPage] = useState(0); const [revision, setRevision] = useState(0);
  const [preview, setPreview] = useState<InventoryPreview | null>(null);
  const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(true);
  const [error, setError] = useState(''); const [status, setStatus] = useState('');
  const filter = { medicineId: medicine.id, type, from, to };
  useEffect(() => {
    let active = true; setLoading(true); setError('');
    getInventoryHistory({ medicineId: medicine.id, type, from, to, offset: page * 20, limit: 20 })
      .then(data => { if (active) setHistory(data); })
      .catch(error => { if (active) setError(error instanceof Error ? error.message : '历史加载失败'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [medicine.id, type, from, to, page, revision]);
  const run = async (task: () => Promise<void>) => {
    if (busy) return; setBusy(true); setError(''); setStatus('');
    try { await task(); } catch (error) { setError(error instanceof Error ? error.message : '操作失败'); }
    finally { setBusy(false); }
  };
  const prepare = () => run(async () => {
    setPreview(await previewInventory({ type: 'stock', medicineId: medicine.id, mode, amount, unit, reason,
      ...(mode === 'correction' ? { relatedEntryId } : {}) }));
  });
  const confirm = () => run(async () => {
    if (!preview) return;
    const result = await commitInventory(preview.id);
    setPreview(null); setAmount(''); setStatus('库存变更已提交，流水已保存');
    setRevision(value => value + 1); setPage(0);
    if (result.medicine) await onChanged?.(result.medicine);
  });

  return <section className="space-y-4 rounded-2xl border border-border p-4" aria-label="库存历史与调整">
    <div><h3 className="font-semibold text-ink">库存历史与调整 · 批次 #{medicine.id}</h3>
      <p className="mt-1 text-xs text-ink2">当前 {medicine.quantity || '数量待盘点'}。同名不同批次单独管理，单位不自动换算。</p></div>
    {error && <p role="alert" className="text-sm text-status-danger">{error}</p>}
    {status && <p role="status" className="text-sm text-status-ok">{status}</p>}
    {preview ? <InventoryPreviewCard preview={preview} busy={busy} onConfirm={confirm} onCancel={() => { setPreview(null); setError(''); }} />
      : <form onSubmit={event => { event.preventDefault(); void prepare(); }} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs text-ink2">操作类型<select aria-label="操作类型" className={inputClass} value={mode} onChange={event => setMode(event.target.value)}>
            <option value="inbound">入库</option><option value="outbound">出库</option><option value="set">盘点为</option><option value="correction">补偿更正</option>
          </select></label>
          <label className="text-xs text-ink2">数量<input aria-label="调整数量" className={inputClass} value={amount} onChange={event => setAmount(event.target.value)} inputMode="decimal" placeholder="最多三位小数" required /></label>
          <label className="text-xs text-ink2">单位<input aria-label="库存单位" className={inputClass} value={unit} onChange={event => setUnit(event.target.value)} required /></label>
          <label className="text-xs text-ink2">原因<input aria-label="变动原因" className={inputClass} value={reason} onChange={event => setReason(event.target.value)} list="inventory-reasons" required /></label>
        </div>
        <datalist id="inventory-reasons">{['购买', '使用', '丢弃', '转移', '盘点调整', '录入错误更正'].map(value => <option key={value}>{value}</option>)}</datalist>
        {mode === 'correction' && <label className="block text-xs text-ink2">关联原流水
          <input aria-label="关联原流水ID" className={inputClass} value={relatedEntryId} onChange={event => setRelatedEntryId(event.target.value)} required placeholder="从下方原流水复制ID，或点击更正" />
        </label>}
        <button disabled={busy} className="theme-button-secondary rounded-lg border px-4 py-2 text-sm">预览库存变更</button>
      </form>}
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
      <select aria-label="历史操作筛选" className={inputClass} value={type} onChange={event => { setType(event.target.value); setPage(0); }}>
        <option value="">全部操作</option>{Object.entries(inventoryTypes).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
      </select>
      <label className="text-xs text-ink2">从<input aria-label="历史开始日期" type="date" className={inputClass} value={from} onChange={event => { setFrom(event.target.value); setPage(0); }} /></label>
      <label className="text-xs text-ink2">至<input aria-label="历史结束日期" type="date" className={inputClass} value={to} onChange={event => { setTo(event.target.value); setPage(0); }} /></label>
    </div>
    <div className="flex items-center justify-between text-xs text-ink2"><span>共 {history.total} 条记录</span>
      <button disabled={busy} onClick={() => void run(async () => { await exportInventory(filter); })} className="text-accent">导出筛选结果 CSV</button></div>
    {loading ? <p className="text-sm text-ink2">正在加载历史…</p> : <ol className="space-y-3">
      {history.entries.map(entry => <li key={entry.id} className="rounded-xl border border-border bg-surface p-3 text-sm text-ink">
        <div className="flex justify-between gap-2"><strong>{inventoryTypes[entry.type] || entry.type}</strong><time className="text-xs text-ink2">{new Date(entry.created_at).toLocaleString('zh-CN', { timeZone: timezone })}</time></div>
        <p className="mt-1">{entry.quantity_before || '未知'} → {entry.quantity_after || (entry.type === 'delete' ? '批次已删除' : '未知')}</p>
        <p className="mt-1 text-xs text-ink2">{inventoryDelta(entry)}</p>
        <p className="mt-1 text-xs text-ink2">{entry.reason} · {sourceLabels[entry.source] || entry.source}</p>
        <p className="mt-1 break-all text-[10px] text-ink3">流水 {entry.id}{entry.related_entry_id && ` · 更正原流水 ${entry.related_entry_id}`}</p>
        {!preview && !!entry.delta_milli && ['inbound', 'outbound', 'adjustment'].includes(entry.type) && <button className="mt-2 text-xs text-accent" onClick={() => { setMode('correction'); setRelatedEntryId(entry.id); setReason('录入错误更正'); setAmount(''); }}>更正此记录</button>}
      </li>)}
      {!history.entries.length && <li className="text-sm text-ink2">没有符合条件的记录</li>}
    </ol>}
    <div className="flex justify-between text-xs text-ink2">
      <button disabled={page === 0 || loading} onClick={() => setPage(value => value - 1)}>上一页</button>
      <span>第 {page + 1} 页</span><button disabled={(page + 1) * 20 >= history.total || loading} onClick={() => setPage(value => value + 1)}>下一页</button>
    </div>
  </section>;
}
