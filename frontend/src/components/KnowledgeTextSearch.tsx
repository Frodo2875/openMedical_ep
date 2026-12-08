import { useEffect, useRef, useState } from 'react';
import { knowledgeDocument, searchKnowledgeText } from '../lib/knowledge';
import { knowledgeFields, type KnowledgeDocument, type KnowledgeField, type KnowledgeTextSearch } from '../types/knowledge';

const button = 'theme-button-secondary rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-40';
const input = 'w-full rounded-lg border border-border bg-surface px-3 py-2 text-ink';

function highlighted(text: string, ranges: { start: number; end: number }[]) {
  let cursor = 0;
  const parts = [];
  for (const range of ranges) {
    if (range.start < cursor || range.start < 0 || range.end > text.length || range.end <= range.start) continue;
    parts.push(text.slice(cursor, range.start), <mark key={range.start}>{text.slice(range.start, range.end)}</mark>);
    cursor = range.end;
  }
  parts.push(text.slice(cursor));
  return parts;
}

export function KnowledgeTextSearchPanel({ selectedIds, onChoose }: { selectedIds: string[]; onChoose: (doc: KnowledgeDocument) => void }) {
  const [query, setQuery] = useState(''), [source, setSource] = useState('all');
  const [result, setResult] = useState<KnowledgeTextSearch | null>(null);
  const [detail, setDetail] = useState<KnowledgeDocument | null>(null), [focusField, setFocusField] = useState<KnowledgeField>('storage');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const detailRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (detail) { detailRef.current?.focus(); detailRef.current?.scrollIntoView?.({ block: 'nearest' }); }
  }, [detail, focusField]);
  async function run(work: () => Promise<void>) {
    setBusy(true); setError('');
    try { await work(); } catch (e) { setError(e instanceof Error ? e.message : '原文检索失败，请重试'); }
    finally { setBusy(false); }
  }
  const search = (offset = 0) => run(async () => {
    setResult(null); setDetail(null);
    setResult(await searchKnowledgeText(query, source, offset));
  });
  const view = (id: string, field: KnowledgeField) => run(async () => { setDetail(null); setFocusField(field); setDetail(await knowledgeDocument(id)); });
  return <section className="rounded-2xl border border-border bg-surface p-4 space-y-3" aria-label="已存资料原文检索">
    <h3 className="font-semibold">搜索已存资料原文</h3>
    <p className="text-sm text-ink2">仅搜索最终保存的资料正文，不访问外部服务。多个关键词用空格分隔，须在同一字段中全部出现；请勿混入药名筛选条件。结果仅供核对，不代表适合使用。</p>
    <form className="space-y-3" onSubmit={e => { e.preventDefault(); void search(); }}>
      <label className="block">正文关键词<input className={input} aria-label="资料正文关键词" maxLength={100} value={query} disabled={busy}
        placeholder="按正文条件搜索，如“避光保存”“肝功能不全”；多个条件用空格分隔"
        onChange={e => { setQuery(e.target.value); setResult(null); setDetail(null); }} /></label>
      <label className="block">资料来源<select aria-label="原文检索来源" className={input} value={source} disabled={busy} onChange={e => { setSource(e.target.value); setResult(null); setDetail(null); }}>
        <option value="all">全部来源</option><option value="user">用户提供（非官方）</option><option value="openFDA">openFDA</option><option value="DailyMed">DailyMed</option>
      </select></label>
      <button className={button} disabled={busy || !query.trim()}>搜索资料正文</button>
    </form>
    {busy && <p role="status">正在读取已存资料…</p>}
    {error && <p role="alert" className="text-status-danger">{error}</p>}
    {result && <div aria-label="原文检索结果" className="space-y-3">
      <p role="status">命中 {result.total} 份资料版本。{result.total === 0 && '没有匹配正文；可尝试单个条件，药名请使用上方药品身份检索。'}</p>
      {result.items.map(item => <article key={item.document.id} className="rounded-xl border border-border p-3 space-y-2 text-sm">
        <h4 className="font-semibold break-words">{item.document.title} · {item.document.strength || '规格待核对'} · {item.document.form || '剂型待核对'}</h4>
        <p>{item.document.source === 'user' ? '用户提供（非官方）' : item.document.source} · {item.document.region} · 厂家：{item.document.manufacturer || '未提供'} · 版本：{item.document.version || '未知'}</p>
        <p>核验：{new Date(item.document.retrievedAt).toLocaleString()}{item.document.stale && ' · 超过24小时，需重新核验'}</p>
        {item.document.url && <a className="underline text-accent" href={item.document.url} target="_blank" rel="noreferrer">核对检索资料来源</a>}
        {item.hits.map((hit, i) => <div key={`${hit.field}-${i}`} className="space-y-1">
          <p>{knowledgeFields[hit.field]}</p>
          <p className="whitespace-pre-wrap break-words">{hit.start > 0 && '…'}{highlighted(hit.snippet, hit.highlights)}{hit.truncatedAfter && '…'}</p>
          <button type="button" className={button} disabled={busy} onClick={() => void view(item.document.id, hit.field)}>查看完整资料并定位{knowledgeFields[hit.field]}</button>
        </div>)}
        <button type="button" className={button} disabled={busy || selectedIds.includes(item.document.id) || selectedIds.length >= 4} onClick={() => void run(async () => onChoose(await knowledgeDocument(item.document.id)))}>
          {selectedIds.includes(item.document.id) ? '已加入选择' : '加入已选资料'}
        </button>
      </article>)}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={busy || result.offset === 0} onClick={() => void search(Math.max(0, result.offset - result.limit))}>上一页正文结果</button>
        <button type="button" className={button} disabled={busy || result.offset + result.limit >= result.total} onClick={() => void search(result.offset + result.limit)}>下一页正文结果</button>
      </div>
    </div>}
    {detail && <div ref={detailRef} tabIndex={-1} aria-label="原文检索详情" className="rounded-xl border border-border p-3 space-y-3">
      <h4 className="font-semibold">{detail.title} · {knowledgeFields[focusField]}</h4>
      <p className="text-sm">{detail.source === 'user' ? '用户提供，非官方' : detail.source} · {detail.region} · 版本：{detail.version || '未知'}</p>
      {/* Put the requested field first, leaving all other fields available for context. */}
      {([focusField, ...Object.keys(knowledgeFields).filter(f => f !== focusField)] as KnowledgeField[]).map(field => <details key={`${detail.id}-${field}-${focusField}`} open={field === focusField}>
        <summary>{knowledgeFields[field]}</summary><p className="whitespace-pre-wrap break-words text-sm">{detail.fields[field] || '资料未提供，无法确认；未提及不等于不存在。'}</p>
      </details>)}
      <button type="button" className={button} onClick={() => setDetail(null)}>关闭原文详情</button>
    </div>}
  </section>;
}
