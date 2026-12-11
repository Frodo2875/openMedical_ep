import { useEffect, useState } from 'react';
import type { Medicine, Settings } from '../types';
import { knowledgeFields, type KnowledgeBoundary, type KnowledgeDocument, type KnowledgeDraft, type KnowledgeFacts, type KnowledgeLink, type KnowledgeSearch } from '../types/knowledge';
import { askKnowledge, confirmKnowledgeUpload, knowledgeFacts, knowledgeHistory, knowledgeMaterials, linkKnowledge, previewKnowledgeUpload, searchKnowledge, searchMedicineKnowledge } from '../lib/knowledge';
import { ChineseKnowledgeResources } from './ChineseKnowledgeResources';
import { downloadKnowledgeReview } from '../lib/knowledge-review';
import { KnowledgeTextSearchPanel } from './KnowledgeTextSearch';
const card = 'rounded-2xl border border-border bg-surface p-4 space-y-3';
const button = 'theme-button-secondary rounded-lg border px-3 py-2 text-sm disabled:opacity-40';
const input = 'w-full rounded-lg border border-border bg-surface px-3 py-2 text-ink';
const statusNames: Record<string,string> = { unlinked: '未关联', linked: '已关联参考资料', identity_changed: '药品身份已变化，原关联失效', recheck: '资料需重新核验', candidates: '请核对候选', unmatched: '未找到可靠匹配', unavailable: '来源暂不可用', online: '在线检索', cache: '24小时内缓存', stale: '过期缓存，在线核验失败' };
export function KnowledgePanel({ settings, medicines, initialMedicineId }: { settings: Settings; medicines: Medicine[]; initialMedicineId?: number }) {
  const [name, setName] = useState(''), [form, setForm] = useState(''), [strength, setStrength] = useState(''), [manufacturer, setManufacturer] = useState('');
  const [medicineId, setMedicineId] = useState<number | undefined>(initialMedicineId), [search, setSearch] = useState<KnowledgeSearch | null>(null);
  const [selected, setSelected] = useState<KnowledgeDocument[]>([]), [result, setResult] = useState<KnowledgeFacts | null>(null), [linkage, setLinkage] = useState<KnowledgeLink | null>(null), [fp, setFp] = useState('');
  const [text, setText] = useState(''), [model, setModel] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [boundary, setBoundary] = useState<KnowledgeBoundary | null>(null);
  const [uploadText, setUploadText] = useState(''), [filename, setFilename] = useState('用户说明书.txt'), [draft, setDraft] = useState<KnowledgeDraft | null>(null);
  const [library, setLibrary] = useState<KnowledgeDocument[]>([]), [past, setPast] = useState<Awaited<ReturnType<typeof knowledgeHistory>> | null>(null), [offset, setOffset] = useState(0), [confirmLink, setConfirmLink] = useState(false);
  const run = async (work: () => Promise<void>) => { setBusy(true); setError(''); try { await work(); } catch(e) { setError(e instanceof Error ? e.message : '查询失败，请重试'); } finally { setBusy(false); } };
  async function lookup(refresh = false, id = medicineId) {
    setSelected([]); setResult(null); setConfirmLink(false); setMessage('');
    if (id) { const r = await searchMedicineKnowledge(id, refresh); setSearch(r.result); setLinkage(r.linkage); setFp(r.fingerprint); setName(r.medicine.name); setStrength(r.medicine.spec || ''); }
    else { setLinkage(null); setFp(''); setSearch(await searchKnowledge({ name, form, strength, manufacturer }, refresh)); }
  }
  useEffect(() => { if (initialMedicineId) { setMedicineId(initialMedicineId); void run(() => lookup(false, initialMedicineId)); } }, [initialMedicineId]);
  const choose = (d: KnowledgeDocument) => { setConfirmLink(false); setResult(null); setSelected(current => current.some(x => x.id === d.id) ? current.filter(x => x.id !== d.id) : current.length < 4 ? [...current, d] : current); };
  const addSearchResult = (d: KnowledgeDocument) => {
    setConfirmLink(false);
    setResult(null);
    setSelected(current => current.length < 4 && !current.some(x => x.id === d.id) ? [...current, d] : current);
  };
  const candidates = (docs: KnowledgeDocument[]) => docs.map(d => <article key={d.id} className="rounded-xl border border-border p-3 text-sm space-y-2">
    <label className="flex items-start gap-2"><input type="checkbox" aria-label={`选择资料 ${d.id}`} checked={selected.some(x => x.id === d.id)} disabled={busy || selected.length >= 4 && !selected.some(x => x.id === d.id)} onChange={() => choose(d)} /><span className="font-semibold break-words">{d.title} · {d.strength || '规格待核对'} · {d.form || '剂型待核对'}</span></label>
    <p className="break-words">成分身份：{d.ingredient || '未知'}；厂家：{d.manufacturer || '未提供'}</p>
    <p>{d.source === 'user' ? '用户提供资料（非官方）' : d.source} · {d.region}</p>
    <p className="text-ink3">资料更新：{d.updated || '来源未提供'}；版本：{d.version || '未知'}；核验：{new Date(d.retrievedAt).toLocaleString()}{d.stale ? ' · 需重新核验' : ''}</p>
    {d.url && <a className="text-accent underline" href={d.url} target="_blank" rel="noreferrer">核对原始标签</a>}
  </article>);
  async function ask() {
    setResult(null);
    setBoundary(null);
    setMessage('');
    const r = await askKnowledge(text, selected.map(d => d.id), settings, model, linkage?.status === 'linked' ? medicineId : undefined);
    if (r.kind === 'boundary') {
      setBoundary(r);
      return;
    }
    setMessage(r.message);
    if (r.kind === 'answer') setResult(r);
    if (r.kind === 'candidates') {
      setSelected([]);
      setSearch({ ...r.results[0], candidates: r.results.flatMap(x => x.candidates), errors: r.results.flatMap(x => x.errors) });
    }
  }
  return <div className="min-h-0 flex-1 overflow-y-auto rounded-2xl border border-border bg-surface p-3 md:p-5" aria-label="药品知识工作台"><div className="mx-auto max-w-5xl space-y-4">
    <header><h2 className="text-xl font-semibold">可信药品知识</h2><p className="mt-2 text-sm text-ink2">先核对身份，再查看有来源的资料。美国标签覆盖有限，不等同于国产药品说明书；不提供个人选药、处方、剂量或停换药建议。</p><p className="text-xs text-ink3 mt-1">查询会向公开数据服务发送药名及身份条件，不发送库存、有效期或位置。openFDA数据为企业提交资料，未经FDA逐条核实。</p></header>
    <ChineseKnowledgeResources />
    {result && <section className={card} aria-label="资料人工核对"><p className="text-sm text-ink2">可导出当前资料原文、版本和辅助解读供人工核对。导出不代表已完成专业医学审校；文件含所选原文，请确认接收者有权查看。</p><button type="button" className={button} onClick={() => downloadKnowledgeReview(result)}>导出资料核对包</button></section>}
    <form className={card} onSubmit={e => { e.preventDefault(); void run(() => lookup()); }}>
      <label className="block text-sm">药箱批次<select aria-label="知识查询药箱批次" className={input} value={medicineId || ''} onChange={e => { setMedicineId(Number(e.target.value) || undefined); setLinkage(null); setSelected([]); setResult(null); setSearch(null); }}><option value="">查询公开资料，不指定药箱</option>{medicines.map(m => <option key={m.id} value={m.id}>#{m.id} {m.name} · {m.spec || '规格未知'} · {m.quantity || '数量未知'}</option>)}</select></label>
      <div className="grid gap-3 sm:grid-cols-2"><label>药品名称<input aria-label="知识药品名称" className={input} value={name} onChange={e => setName(e.target.value)} disabled={!!medicineId} /></label><label>规格<input aria-label="知识规格" className={input} value={strength} onChange={e => setStrength(e.target.value)} disabled={!!medicineId} placeholder="如200mg；未知请留空" /></label><label>剂型<input aria-label="知识剂型" className={input} value={form} onChange={e => setForm(e.target.value)} disabled={!!medicineId} placeholder="如tablet或片剂" /></label><label>厂家<input aria-label="知识厂家" className={input} value={manufacturer} onChange={e => setManufacturer(e.target.value)} disabled={!!medicineId} placeholder="可选，须与资料一致" /></label></div>
      <div className="flex flex-wrap gap-2"><button className={button} disabled={busy}>检索可信资料</button><button type="button" className={button} disabled={busy} onClick={() => void run(() => lookup(true))}>在线重新核验</button></div>
    </form>
    <KnowledgeTextSearchPanel selectedIds={selected.map(d => d.id)} onChoose={addSearchResult} />
    {busy && <p role="status">正在检索并核对资料，请稍候…</p>}{error && <p role="alert" className="text-status-danger break-words">{error}</p>}{message && <p role="status" className="whitespace-pre-wrap text-sm">{message}</p>}
    {linkage && <section className={card} aria-label="药箱知识关联"><h3>{statusNames[linkage.status]}</h3><p>{linkage.medicine.name} · 库存 {linkage.medicine.quantity || '未知'} · 实际有效期 {linkage.medicine.expires_at || '未知'} · 位置 {linkage.medicine.location || '未填写'}</p><p className="text-sm text-ink2">知识资料不会替换这盒药的库存和有效期。{linkage.document && `当前参考：${linkage.document.title}`}</p></section>}
    {search && <section className={card} aria-label="知识检索候选"><h3 className="font-semibold">{statusNames[search.status]} · {statusNames[search.mode]}</h3><p className="text-xs text-ink2">检索时间：{new Date(search.retrievedAt).toLocaleString()}。{search.notice}</p>{search.errors.length > 0 && <p className="text-sm text-status-warn">来源反馈：{search.errors.join('；')}</p>}{!search.candidates.length && <p>没有可靠资料可用。请补充批准文号、厂家和规格，或上传已核对的说明书；不会用相似药品替代。</p>}{candidates(search.candidates)}</section>}
    <section className={card}><h3 className="font-semibold">已选 {selected.length}/4 份资料</h3><p className="text-sm break-words">{selected.map(d => `${d.title} ${d.strength}`).join(' / ') || '请先核对并选择具体候选。'}</p><div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={busy || !selected.length} onClick={() => void run(async () => { setResult(await knowledgeFacts(selected.map(d => d.id))); })}>{selected.length > 1 ? '比较所选药品资料' : '查看所选药品资料'}</button><button type="button" className={button} disabled={busy || selected.length !== 1 || !medicineId || !fp} onClick={() => setConfirmLink(true)}>关联到当前药箱批次</button><button type="button" className={button} onClick={() => { setSelected([]); setResult(null); setConfirmLink(false); }}>清空选择</button></div>
      {confirmLink && <div role="dialog" aria-label="核对知识关联" className="rounded-xl border border-accent p-3 space-y-2"><p>将 {linkage?.medicine.name}（{linkage?.medicine.spec}）关联到 {selected[0]?.title}（{selected[0]?.strength}、{selected[0]?.form}）。请核对地区和厂家；这是参考资料关联，不会改库存。</p><button type="button" className={button} disabled={busy} onClick={() => void run(async () => { setLinkage(await linkKnowledge(medicineId!, selected[0].id, fp)); setConfirmLink(false); setMessage('关联已保存，实际库存未改变。'); })}>确认关联资料</button><button type="button" className={button} onClick={() => setConfirmLink(false)}>取消关联</button></div>}
    </section>
    {!!result?.filteredExplanations?.length&&<p role="status" className="rounded-xl border border-border p-3 text-sm">部分中文解读因剂型、否定、条件或数字无法核实已隐藏；请核对产品身份及完整原文。</p>}
    {!!result?.explanations?.length && <section className={card} aria-label="有来源的中文辅助解读"><h3 className="font-semibold">中文辅助解读</h3><p className="text-sm text-ink2">仅翻译已引用片段，完整禁忌与限制须核对下方原文；不是完整说明书或个人用药建议。</p>{result.explanations.map((item,i) => <article key={i} className="border-t border-border pt-2 text-sm"><p>{knowledgeFields[item.field]} · {result.documents.find(d => d.id === item.documentId)?.title}</p><p className="my-2">{item.translation}</p><blockquote className="border-l-2 border-border pl-3 text-ink2">{item.quote}</blockquote></article>)}</section>}
    {result && <section className={card} aria-label="药品资料回答"><h3 className="font-semibold">{result.documents.length > 1 ? '药品资料对比' : '资料原文与来源'}</h3>{result.stale && <p className="text-status-warn">包含超过24小时的资料，请在线重新核验，不能视为最新说明书。</p>}<p className="text-sm">{result.notice} {result.conflicts}</p><div className="overflow-x-auto"><table className="w-full min-w-[280px] text-sm"><thead><tr><th className="p-2 text-left">信息栏目</th>{result.documents.map(d => <th className="p-2 text-left" key={d.id}>{d.title} · {d.strength || '规格待核对'}</th>)}</tr></thead><tbody>{result.rows.map(row => <tr key={row.field} className="border-t border-border align-top"><th className="p-2 text-left font-medium">{row.label}</th>{row.cells.map(cell => <td key={cell.documentId} className="max-w-xl p-2"><details open={result.documents.length === 1}><summary>{cell.available ? '查看资料原文（含限制条件）' : '资料不足，无法确认'}</summary><p className="whitespace-pre-wrap break-words mt-2">{cell.text}</p></details><p className="mt-2 text-xs text-ink3">{cell.source.type === 'user' ? '用户提供，非官方' : cell.source.type} · {cell.source.region}</p>{cell.source.url && <a className="underline text-accent" href={cell.source.url} target="_blank" rel="noreferrer">对应原始来源</a>}</td>)}</tr>)}</tbody></table></div></section>}
    <form className={card} onSubmit={e => { e.preventDefault(); void run(ask); }}>
      <h3 className="font-semibold">药品资料问答</h3>
      <p className="text-sm text-ink2">例如“布洛芬的成分和注意事项”。多个候选时先选资料；不根据库存或症状推测个人用药。</p>
      <textarea aria-label="药品知识问题" className={input} value={text} maxLength={2000} onChange={e => { setText(e.target.value); setBoundary(null); }} />
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={model} onChange={e => setModel(e.target.checked)} />使用已配置模型理解问题（发送问题、药品身份及资料片段）</label>
      <button className={button} disabled={busy || !text.trim()}>查询药品知识</button>
      {boundary && <p role="status" lang={boundary.language} className="rounded-xl border border-border bg-status-warn-bg p-3 text-sm">{boundary.message}</p>}
    </form>
    <section className={card}><h3 className="font-semibold">补充用户说明书</h3><p className="text-sm text-ink2">公开来源覆盖不足时上传UTF-8 TXT或粘贴文本，按【成分】【禁忌】【注意事项】等标题提取。仅作用户提供资料，不能冒充官方标签。药名/剂型/规格采用上方已核对字段。</p><input aria-label="上传说明书TXT" type="file" accept=".txt,text/plain" disabled={busy} onChange={e => { const file = e.target.files?.[0]; if (file) void run(async () => { if (file.size > 400_000) throw Error('说明书文本不能超过400KB'); if (!/\.txt$/i.test(file.name)) throw Error('请上传UTF-8 TXT说明书'); setUploadText(await file.text()); setFilename(file.name); setDraft(null); }); }} /><textarea aria-label="说明书原文" className={input} value={uploadText} maxLength={100000} onChange={e => { setUploadText(e.target.value); setDraft(null); }} /><button type="button" className={button} disabled={busy || !uploadText.trim() || !name.trim()} onClick={() => void run(async () => { setDraft(await previewKnowledgeUpload({ name, form, strength, filename, text: uploadText, brand: medicines.find(m => m.id === medicineId)?.brand || '' })); })}>提取说明书并核对</button>
      {draft && <div role="dialog" aria-label="核对用户说明书" className="space-y-3 rounded-xl border border-accent p-3"><p>{draft.notice}</p><label>资料药名<input aria-label="核对资料药名" className={input} value={draft.identity.name} onChange={e => setDraft({ ...draft, identity: { ...draft.identity, name: e.target.value } })} /></label><label>资料品牌（可选）<input aria-label="核对资料品牌" className={input} value={draft.identity.brand || ''} onChange={e => setDraft({ ...draft, identity: { ...draft.identity, brand: e.target.value } })} /></label><label>资料剂型<input aria-label="核对资料剂型" className={input} value={draft.identity.form || ''} onChange={e => setDraft({ ...draft, identity: { ...draft.identity, form: e.target.value } })} /></label><label>资料规格<input aria-label="核对资料规格" className={input} value={draft.identity.strength || ''} onChange={e => setDraft({ ...draft, identity: { ...draft.identity, strength: e.target.value } })} /></label>{Object.entries(knowledgeFields).map(([field,label]) => <label className="block" key={field}>{label}<textarea aria-label={`核对${label}`} className={input} value={draft.fields[field as keyof typeof knowledgeFields]} onChange={e => setDraft({ ...draft, fields: { ...draft.fields, [field]: e.target.value } })} /></label>)}<button type="button" className={button} disabled={busy} onClick={() => void run(async () => { const d = await confirmKnowledgeUpload(draft); setDraft(null); setSelected([d]); setResult(await knowledgeFacts([d.id])); setMessage('已保存用户核对资料，非官方数据；药箱库存未修改。'); })}>确认保存用户资料</button><button type="button" className={button} onClick={() => setDraft(null)}>取消保存资料</button></div>}
    </section>
    <section className={card}><div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={busy} onClick={() => void run(async () => { setLibrary(await knowledgeMaterials()); })}>查看已存知识资料</button><button type="button" className={button} disabled={busy} onClick={() => void run(async () => { setOffset(0); setPast(await knowledgeHistory()); })}>查看知识检索历史</button></div>{library.length > 0 && <div aria-label="知识资料管理" className="space-y-3">{candidates(library)}</div>}{past && <div aria-label="知识检索历史"><p>共{past.total}条查询及核对记录</p>{past.entries.map(h => <p key={h.id} className="text-sm py-1">{new Date(h.created_at).toLocaleString()} · {({ search: '检索资料', facts: '查看资料', compare: '资料对比', link: '确认关联', question: '资料问答', boundary: '能力边界提示', upload_confirm: '核对上传' } as Record<string,string>)[h.kind] || h.kind} · {h.summary}</p>)}<button type="button" className={button} disabled={busy || offset === 0} onClick={() => void run(async () => { const next = Math.max(0, offset-30); setOffset(next); setPast(await knowledgeHistory(next)); })}>上一页历史</button><button type="button" className={button} disabled={busy || offset+30 >= past.total} onClick={() => void run(async () => { const next=offset+30; setOffset(next); setPast(await knowledgeHistory(next)); })}>下一页历史</button></div>}</section>
  </div></div>;
}
