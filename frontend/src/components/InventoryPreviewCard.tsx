import type { InventoryPreview } from '../types/inventory';
import { inventoryDelta } from '../lib/inventory-display';
import { useTimezone } from '../hooks/useTimezone';

export function InventoryPreviewCard({ preview, busy, onConfirm, onCancel }: {
  preview: InventoryPreview; busy: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  const { timezone } = useTimezone();
  const original = preview.originalEntry;
  return <section className="rounded-2xl border border-accent/30 bg-accent/5 p-4" aria-label="库存操作预览">
    <h4 className="font-semibold text-ink">核对后确认执行</h4>
    <p className="mt-2 whitespace-pre-wrap text-sm text-ink">{preview.summary}</p>
    {preview.medicineId && <p className="mt-2 text-xs text-ink2">批次 #{preview.medicineId} · {preview.spec || '规格未填'} · 有效期 {preview.expiresAtDate || '未填'}</p>}
    {(preview.before !== null || preview.after !== null) && <p className="my-3 text-lg text-ink">{preview.before || '未知'} → {preview.after || '未知'}</p>}
    {original && <div aria-label="更正关联的原操作" className="my-3 rounded-lg border border-border bg-surface p-3 text-sm text-ink">
      <strong>原操作（保留不覆盖）</strong>
      <p className="mt-1">{original.quantity_before || '未知'} → {original.quantity_after || '未知'} · {inventoryDelta(original)}</p>
      <p>{original.reason} · {original.source} · {new Date(original.created_at).toLocaleString('zh-CN', { timeZone: timezone })}</p>
      <p className="break-all text-xs text-ink2">原流水：{original.id}</p>
    </div>}
    {preview.warnings.map(warning => <p key={warning} className="mt-1 text-xs text-status-warn">{warning}</p>)}
    <p className="mt-2 text-xs text-ink3">预览有效期10分钟；提交时会再次校验库存。</p>
    <div className="mt-4 flex gap-3">
      <button type="button" disabled={busy} onClick={onConfirm} className="rounded-lg bg-accent px-4 py-2 text-sm text-white disabled:opacity-50">{busy ? '正在执行…' : '确认执行'}</button>
      <button type="button" disabled={busy} onClick={onCancel} className="theme-button-secondary rounded-lg border px-4 py-2 text-sm">取消操作</button>
    </div>
  </section>;
}
