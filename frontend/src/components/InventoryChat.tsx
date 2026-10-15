import { useState } from 'react';
import { commitInventory, exportInventory, inventoryConversation } from '../lib/inventory';
import { newRequestKey } from '../lib/api';
import { useTimezone } from '../hooks/useTimezone';
import type { Settings } from '../types';
import type { InventoryConversation } from '../types/inventory';
import { InventoryPreviewCard } from './InventoryPreviewCard';
import { inventoryTypes } from './InventoryPanel';
import { inventoryDelta } from '../lib/inventory-display';

export function InventoryChat({ settings, onChanged }: { settings: Settings; onChanged: () => void | Promise<void> }) {
  const { timezone } = useTimezone();
  const [text, setText] = useState(''); const [useModel, setUseModel] = useState(false);
  const [response, setResponse] = useState<InventoryConversation | null>(null);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [status, setStatus] = useState('');
  const [request, setRequest] = useState<{ text: string; key: string } | null>(null);
  const run = async (task: () => Promise<void>) => {
    if (busy) return; setBusy(true); setError(''); setStatus('');
    try { await task(); } catch (error) { setError(error instanceof Error ? error.message : '库存操作失败'); }
    finally { setBusy(false); }
  };
  const send = (medicineId?: number) => run(async () => {
    const key = request?.text === `${text}:${medicineId ?? ''}` ? request.key : newRequestKey();
    setRequest({ text: `${text}:${medicineId ?? ''}`, key });
    setResponse(await inventoryConversation(text, medicineId, settings, useModel, key));
  });
  const confirm = () => run(async () => {
    if (response?.kind !== 'preview') return;
    const result = await commitInventory(response.preview.id);
    setResponse(null); setRequest(null);
    setStatus(result.deleted ? '批次已删除，原历史保留。' : `操作已完成，已保存 ${result.entries.length} 条流水。${result.medicine ? `本次操作后库存：${result.medicine.quantity || '待盘点'}` : ''}`);
    await onChanged();
  });
  return <section className="min-h-0 flex-1 overflow-y-auto rounded-2xl border border-border bg-surface p-5 sm:p-7" aria-label="库存对话">
    <div className="mx-auto max-w-3xl space-y-5">
      <div><h2 className="text-2xl font-semibold text-ink">库存对话与操作追溯</h2><p className="mt-2 text-sm text-ink2">入库、出库、盘点和更正均先预览，点击确认后执行。常见明确指令无需 API Key。</p></div>
      <div className="rounded-xl bg-surface2 p-4 text-xs leading-6 text-ink2">
        <p>“布洛芬出库两片，原因是使用” · “布洛芬最近一个月的库存变化”</p>
        <p>“刚才布洛芬多扣了一片，帮我改回来” · “查看所有药箱历史”</p>
        <p>新批次示例：“新建批次布洛芬，规格300mg，数量20片，有效期2028-06-01”</p>
      </div>
      <form onSubmit={event => { event.preventDefault(); void send(); }} className="space-y-3">
        <label className="block text-sm text-ink">库存指令<textarea aria-label="库存指令" maxLength={3000} required rows={3} disabled={busy} value={text}
          onChange={event => { setText(event.target.value); setResponse(null); setRequest(null); setStatus(''); }}
          className="mt-2 w-full rounded-xl border border-border bg-bg p-3 text-base text-ink" placeholder="说清药品、数量、单位和原因…" /></label>
        <label className="flex items-center gap-2 text-xs text-ink2"><input type="checkbox" checked={useModel} disabled={busy} onChange={event => setUseModel(event.target.checked)} />
          可选：对未识别指令使用已配置模型辅助理解（会向接口发送指令文本）</label>
        <button disabled={busy || !text.trim() || response?.kind === 'preview'} className="rounded-lg bg-accent px-5 py-2.5 text-sm text-white disabled:opacity-50">{busy ? '处理中…' : '解析库存指令'}</button>
      </form>
      {error && <p role="alert" className="text-sm text-status-danger">{error}</p>}
      {status && <p role="status" className="rounded-xl bg-status-ok-bg p-4 text-sm text-status-ok">{status}</p>}
      {response && <p className="text-sm text-ink2">{response.message}</p>}
      {response?.kind === 'preview' && <InventoryPreviewCard preview={response.preview} busy={busy} onConfirm={confirm} onCancel={() => { setResponse(null); setRequest(null); setError(''); setStatus('已取消，库存未变更。'); }} />}
      {response?.kind === 'clarify' && response.candidates.length > 0 && <div className="grid gap-3 sm:grid-cols-2">
        {response.candidates.map(batch => <button key={batch.id} disabled={busy} onClick={() => void send(batch.id)} className="rounded-xl border border-border bg-bg p-4 text-left text-sm text-ink hover:border-accent">
          <strong>{batch.name} · 批次 #{batch.id}</strong><p className="mt-2 text-xs text-ink2">{batch.spec || '规格未填'} · 到期 {batch.expires_at || '未填'} · {batch.quantity || '待盘点'}{batch.archived ? ' · 已删除' : ''}</p>
          <span className="mt-2 block text-xs text-accent">选择此批次</span>
        </button>)}
      </div>}
      {response?.kind === 'history' && <section className="space-y-3" aria-label="对话历史结果">
        <div className="flex justify-between text-sm text-ink2"><span>共{response.history.total}条，展示最近{response.history.entries.length}条</span>
          <button disabled={busy} className="text-accent" onClick={() => void run(async () => { await exportInventory(response.filter); })}>导出完整筛选结果 CSV</button></div>
        {response.history.entries.map(entry => <article key={entry.id} className="rounded-xl border border-border p-4 text-sm text-ink">
          <strong>{entry.medicine_name} · #{entry.medicine_id} · {inventoryTypes[entry.type] || entry.type}</strong>
          <p className="mt-2">{entry.quantity_before || '未知'} → {entry.quantity_after || '未知'} · {entry.reason}</p>
          <p className="mt-1 text-xs text-ink2">{inventoryDelta(entry)}</p>
          <p className="mt-1 text-xs text-ink2">{new Date(entry.created_at).toLocaleString('zh-CN', { timeZone: timezone })} · {entry.source}</p>
          {entry.related_entry_id && <p className="break-all text-xs text-ink3">关联原流水：{entry.related_entry_id}</p>}
        </article>)}
        {!response.history.entries.length && <p className="text-sm text-ink2">该范围没有记录。</p>}
      </section>}
    </div>
  </section>;
}
