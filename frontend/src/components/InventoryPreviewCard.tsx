import type { InventoryPreview } from '../types/inventory';

export function InventoryPreviewCard({ preview, busy, onConfirm, onCancel }: {
  preview: InventoryPreview; busy: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  return <section className="rounded-2xl border border-accent/30 bg-accent/5 p-4" aria-label="库存操作预览">
    <h4 className="font-semibold text-ink">核对后确认执行</h4>
    <p className="mt-2 whitespace-pre-wrap text-sm text-ink">{preview.summary}</p>
    {preview.medicineId && <p className="mt-2 text-xs text-ink2">批次 #{preview.medicineId} · {preview.spec || '规格未填'} · 有效期 {preview.expiresAtDate || '未填'}</p>}
    {(preview.before !== null || preview.after !== null) && <p className="my-3 text-lg text-ink">{preview.before || '未知'} → {preview.after || '未知'}</p>}
    {preview.warnings.map(warning => <p key={warning} className="mt-1 text-xs text-status-warn">{warning}</p>)}
    <p className="mt-2 text-xs text-ink3">预览有效期10分钟；提交时会再次校验库存。</p>
    <div className="mt-4 flex gap-3">
      <button type="button" disabled={busy} onClick={onConfirm} className="rounded-lg bg-accent px-4 py-2 text-sm text-white disabled:opacity-50">{busy ? '正在执行…' : '确认执行'}</button>
      <button type="button" disabled={busy} onClick={onCancel} className="theme-button-secondary rounded-lg border px-4 py-2 text-sm">取消操作</button>
    </div>
  </section>;
}
