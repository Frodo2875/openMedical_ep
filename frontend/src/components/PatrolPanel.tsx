import { useEffect, useState } from 'react';
import type { Settings } from '../types';
import type { MaintenancePreview, PatrolConfig, PatrolConversation, PatrolReport, PatrolReportList, PatrolSettings, PatrolTask } from '../types/patrol';
import { commitPatrolMaintenance, downloadPatrolReport, getPatrolDeliveries, getPatrolReport, getPatrolReports, getPatrolSettings, getPatrolTaskEvents, getPatrolTasks, patrolConversation, previewPatrolMaintenance, runPatrol } from '../lib/patrol';
import { newRequestKey } from '../lib/api';
import { useTimezone } from '../hooks/useTimezone';

export const patrolTypeLabels: Record<string, string> = { expired: '已过期', expiring: '临期', expiry_unknown: '有效期待核实', low_stock: '低库存', missing_information: '信息不完整', duplicate: '疑似重复' };
const stateLabels: Record<string, string> = { pending: '待处理', verify: '待核实', resolved: '已解决', deferred: '暂不处理' };
const fieldLabels: Record<string, string> = { name: '名称', spec: '规格', quantity: '数量或单位', threshold_unit: '库存阈值单位' };
const input = 'w-full rounded-lg border border-border bg-bg p-2 text-sm text-ink';
const button = 'theme-button-secondary rounded-lg border px-3 py-2 text-sm disabled:opacity-50';

export function PatrolPanel({ settings, onChanged, ownerId,scopeLabel,onClearScope }: { settings: Settings; onChanged: () => void | Promise<void>;ownerId?:string;scopeLabel?:string;onClearScope?:()=>void }) {
  const [includeArchived,setIncludeArchived]=useState(false);
  const scope={ownerId,includeArchived};
  const { timezone } = useTimezone();
  const [data, setData] = useState<PatrolSettings | null>(null), [config, setConfig] = useState<PatrolConfig | null>(null);
  const [tasks, setTasks] = useState<PatrolTask[]>([]), [reports, setReports] = useState<PatrolReportList>({ entries: [], total: 0 });
  const [report, setReport] = useState<PatrolReport | null>(null), [preview, setPreview] = useState<MaintenancePreview | null>(null);
  const [section, setSection] = useState('tasks'), [type, setType] = useState(''), [status, setStatus] = useState('active'), [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [text, setText] = useState(''), [model, setModel] = useState(false), [reply, setReply] = useState<PatrolConversation | null>(null);
  const [chatKey, setChatKey] = useState<{ input: string; key: string } | null>(null);
  const [editing, setEditing] = useState<PatrolTask | null>(null), [expiry, setExpiry] = useState(''), [spec, setSpec] = useState(''), [location, setLocation] = useState('');
  const [batchId, setBatchId] = useState(''), [threshold, setThreshold] = useState(''), [unit, setUnit] = useState('');
  const [events, setEvents] = useState<Awaited<ReturnType<typeof getPatrolTaskEvents>> | null>(null);
  const [deliveries, setDeliveries] = useState<Awaited<ReturnType<typeof getPatrolDeliveries>> | null>(null);
  const formatTime = (value: string) => new Date(value).toLocaleString('zh-CN', { timeZone: timezone });
  const refresh = async () => {
    const [s, t, r] = await Promise.all([getPatrolSettings(scope), getPatrolTasks({ type, status,...scope }), getPatrolReports(offset,scope)]);
    setData(s); setConfig(s.config); setTasks(t); setReports(r);
  };
  useEffect(() => { let active = true; void Promise.all([getPatrolSettings(scope), getPatrolTasks({ type, status,...scope }), getPatrolReports(offset,scope)])
    .then(([s, t, r]) => { if (active) { setData(s); setConfig(s.config); setTasks(t); setReports(r); } })
    .catch(e => { if (active) setError(e.message); }); return () => { active = false; }; }, [type, status, offset,ownerId,includeArchived]);
  const run = async (action: () => Promise<void>) => { if (busy) return; setBusy(true); setError(''); setNotice('');
    try { await action(); } catch (e) { setError(e instanceof Error ? e.message : '巡检操作失败'); } finally { setBusy(false); } };
  const prepare = (actions: Record<string, unknown>[]) => run(async () => { setPreview(await previewPatrolMaintenance(actions,undefined,scope)); });
  const confirm = () => run(async () => {
    if (!preview) return; const result = await commitPatrolMaintenance(preview.id);
    setPreview(null); setEditing(null); setReply(null); setChatKey(null);
    setNotice(`维护已提交，${result.outcomes.length}项结果已保存并重新核验。`); await refresh(); await onChanged();
    if (result.tasks.length) setReply({ kind: 'tasks', message: '维护后的实际任务结果', tasks: result.tasks });
  });
  const send = (medicineId?: number) => run(async () => {
    const keyText = `${text}:${medicineId || ''}:${model}`, key = chatKey?.input === keyText ? chatKey.key : newRequestKey(); setChatKey({ input: keyText, key });
    const result = await patrolConversation(text, settings, model, medicineId, key,scope); setReply(result);
    if (result.kind === 'preview') setPreview(result.preview);
    if (result.kind === 'report') setReport(result.report);
    await refresh();
  });
  const renderTasks = (list: PatrolTask[]) => <div className="space-y-3">{list.map(task => <article key={task.id} className="rounded-xl border border-border bg-surface p-4 text-sm" aria-label={`维护任务 ${task.id}`}>
    <div className="flex flex-wrap justify-between gap-2"><strong>{task.details.medicine.name || '名称待核实'} · 批次 #{task.medicine_id} · {patrolTypeLabels[task.type]}</strong><span>{stateLabels[task.status]}</span></div>
    <p className="mt-1 text-ink2">归属：{task.details.medicine.ownerName||'待分配'}{task.owner_archived?'（已归档，保留未解决状态）':''}</p><p className="mt-2 text-ink2">{task.details.medicine.spec || '规格未填'} · 到期 {task.details.medicine.expires_at || '未知'} · 数量 {task.details.medicine.quantity || '未知'} · {task.details.medicine.location || '位置未填'}</p>
    <p className="mt-2">{task.details.message}</p>
    {task.details.fields && <p className="mt-1 text-xs text-ink2">需核实：{task.details.fields.map(x => fieldLabels[x] || x).join('、')}</p>}
    {task.details.relatedIds && <p className="mt-1 text-xs text-ink2">相关独立批次：{task.details.relatedIds.map(x => `#${x}`).join('、')}</p>}
    <p className="mt-2 text-xs text-ink3">首次 {formatTime(task.first_seen)} · 最近核验 {formatTime(task.last_seen)}{task.management_status === 'pending_cleanup' && ' · 已标记待清理（库存未扣减）'}</p>
    {task.deferred_until && task.status === 'deferred' && <p className="text-xs text-ink2">暂缓至 {formatTime(task.deferred_until)}</p>}
    <div className="mt-3 flex flex-wrap gap-2">
      {task.status !== 'resolved' && !task.owner_archived && <>
        <button disabled={busy || !!preview} className={button} onClick={() => { setEditing(task); setExpiry(task.details.medicine.expires_at || ''); setSpec(task.details.medicine.spec || ''); setLocation(task.details.medicine.location || ''); }}>补齐或修改信息</button>
        {task.type === 'expired' && task.management_status !== 'pending_cleanup' && <button disabled={busy || !!preview} className={button} onClick={() => void prepare([{ kind: 'mark_cleanup', medicineId: task.medicine_id }])}>标记待清理</button>}
        <button disabled={busy || !!preview} className={button} onClick={() => void prepare([{ kind: 'task_status', taskId: task.id, status: 'deferred', deferDays: 7 }])}>暂不处理7天</button>
        <button disabled={busy || !!preview} className={button} onClick={() => void prepare([{ kind: 'task_status', taskId: task.id, status: 'verify' }])}>设为待核实</button>
        <button disabled={busy || !!preview} className={button} onClick={() => void prepare([{ kind: 'task_status', taskId: task.id, status: 'resolved' }])}>核验解决</button>
      </>}
      <button disabled={busy} className={button} onClick={() => void run(async () => { setEvents(await getPatrolTaskEvents(task.id)); })}>处理历史</button>
    </div>
  </article>)}{!list.length && <p className="rounded-xl bg-surface2 p-4 text-sm text-ink2">当前筛选没有任务。可发起巡检获取最新药箱状态。</p>}</div>;
  return <section aria-label="药箱巡检工作台" className="min-h-0 flex-1 overflow-y-auto rounded-2xl border border-border bg-surface p-4 text-ink sm:p-6">
    <div className="mx-auto max-w-5xl space-y-5">
      <div aria-label="当前维护范围" className="rounded-xl border border-border p-3 text-sm">当前范围：{scopeLabel||'整个家庭'} · {includeArchived?'含归档历史（归档成员不可日常维护）':'日常范围（不含归档成员）'}{ownerId&&<button className={button} onClick={onClearScope}>明确切换全家庭</button>}<label className="ml-3"><input aria-label="包含归档任务历史" type="checkbox" checked={includeArchived} onChange={e=>setIncludeArchived(e.target.checked)}/>包含归档历史</label></div>
      <header className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-2xl font-semibold">主动药箱巡检</h2><p className="mt-2 text-sm text-ink2">发现异常、维护记录、重新核验。巡检不会扣库存、自动删除或购买药品。</p></div>
        <button disabled={busy || !!preview} className="rounded-lg bg-accent px-4 py-2 text-sm text-white disabled:opacity-50" onClick={() => void run(async () => { const r = await runPatrol(undefined,scope); setReport(r); setNotice(`巡检完成：${r.medicines.length}个批次，${r.findings.length}项问题`); await refresh(); })}>{busy ? '处理中…' : '立即全面巡检'}</button></header>
      {error && <p role="alert" className="rounded-lg bg-status-danger-bg p-3 text-sm text-status-danger">{error}</p>}
      {notice && <p role="status" className="rounded-lg bg-status-ok-bg p-3 text-sm text-status-ok">{notice}</p>}
      <nav className="flex flex-wrap gap-2" aria-label="巡检功能">{[['tasks', '维护任务'], ['reports', '巡检报告'], ['chat', '巡检对话'], ['settings', '巡检规则']].map(([key, label]) => <button key={key} className={`${button} ${section === key ? 'border-accent text-accent' : ''}`} onClick={() => setSection(key)}>{label}</button>)}</nav>
      {preview && <section aria-label="巡检维护预览" className="space-y-3 rounded-xl border border-accent/40 bg-accent/5 p-4">
        <h3 className="font-semibold">核对全部维护步骤后确认</h3><p className="whitespace-pre-wrap break-words text-sm">{preview.summary}</p>
        {preview.warnings.map(w => <p className="text-xs text-ink2" key={w}>{w}</p>)}<p className="text-xs text-ink2">预览10分钟有效，提交时重新检查数据版本；取消不执行。</p>
        <div className="flex gap-2"><button disabled={busy} className="rounded-lg bg-accent px-4 py-2 text-sm text-white" onClick={() => void confirm()}>确认执行维护</button><button disabled={busy} className={button} onClick={() => { setPreview(null); setReply(null); setChatKey(null); setError(''); setNotice('已取消维护，药品未修改。'); }}>取消维护</button></div>
      </section>}
      {editing && !preview && <form aria-label="补齐药品信息" className="space-y-3 rounded-xl border border-border p-4" onSubmit={e => { e.preventDefault(); void prepare([{ kind: 'edit', medicineId: editing.medicine_id, patch: { expires_at: expiry, spec, location } }]); }}>
        <strong>批次 #{editing.medicine_id} · {editing.details.medicine.name}</strong><div className="grid gap-3 sm:grid-cols-3">
          <label className="text-xs">有效期<input aria-label="维护有效期" type="date" className={input} value={expiry} onChange={e => setExpiry(e.target.value)} /></label>
          <label className="text-xs">规格<input aria-label="维护规格" className={input} value={spec} onChange={e => setSpec(e.target.value)} /></label>
          <label className="text-xs">位置<input aria-label="维护位置" className={input} value={location} onChange={e => setLocation(e.target.value)} /></label></div>
        <button disabled={busy} className={button}>预览信息维护</button><button type="button" className={`${button} ml-2`} onClick={() => setEditing(null)}>关闭编辑</button>
      </form>}
      {section === 'tasks' && <><div className="grid gap-3 sm:grid-cols-2"><select aria-label="巡检问题类型" className={input} value={type} onChange={e => setType(e.target.value)}><option value="">全部问题类型</option>{Object.entries(patrolTypeLabels).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select aria-label="维护状态筛选" className={input} value={status} onChange={e => setStatus(e.target.value)}><option value="active">未解决任务</option><option value="">全部状态</option>{Object.entries(stateLabels).map(([k, v]) => <option value={k} key={k}>{v}</option>)}</select></div>{renderTasks(tasks)}</>}
      {section === 'reports' && <section className="space-y-3"><p className="text-sm text-ink2">共{reports.total}份巡检记录；报告是当时快照，当前任务可能已发生变化。</p>
        {reports.entries.map(r => <button key={r.id} className={`${button} block w-full text-left`} onClick={() => void run(async () => { setReport(await getPatrolReport(r.id,scope)); })}>{formatTime(r.created_at)} · {r.source === 'scheduled' ? '自动巡检' : r.source === 'manual' ? '手动巡检' : 'Agent巡检'} · {r.status === 'success' ? '成功' : `失败：${r.error}`}</button>)}
        <div className="flex justify-between"><button className={button} disabled={offset === 0 || busy} onClick={() => setOffset(x => x - 50)}>上一页报告</button><button className={button} disabled={offset + 50 >= reports.total || busy} onClick={() => setOffset(x => x + 50)}>下一页报告</button></div>
      </section>}
      {(section === 'reports' || !report && section === 'tasks') && !reports.total && <p className="text-sm text-ink2">还没有巡检报告，请先发起一次巡检。</p>}
      {report && section !== 'settings' && <section aria-label="当前巡检报告" className="space-y-3 rounded-xl border border-border p-4"><div className="flex flex-wrap justify-between gap-2"><h3 className="font-semibold">巡检报告 · {formatTime(report.createdAt)}</h3><button className={button} disabled={busy} onClick={() => void run(async () => { await downloadPatrolReport(report.id,scope); })}>导出巡检 CSV</button></div>
        <p className="text-sm text-ink2">{report.status === 'success' ? `共检查${report.medicines.length}个批次，发现${report.findings.length}项问题` : `巡检失败：${report.error}`}</p>
        <div className="flex flex-wrap gap-2">{Object.entries(patrolTypeLabels).map(([t, label]) => <span className="rounded-lg bg-surface2 px-3 py-2 text-xs" key={t}>{label} {report.findings.filter(f => f.type === t).length}</span>)}</div>
        {report.findings.map(f => <p className="rounded-lg bg-surface2 p-3 text-sm" key={`${f.medicineId}:${f.type}`}><strong>{f.medicine.name || '未填名称'} · #{f.medicineId} · {patrolTypeLabels[f.type]}</strong><span className="mt-1 block text-ink2">{f.message}</span></p>)}
        <details className="text-sm"><summary className="cursor-pointer text-accent">查看全部批次快照</summary>{report.medicines.map(m => <p className="mt-2 break-words text-xs text-ink2" key={m.id}>#{m.id} {m.name || '名称未填'} · {m.spec || '规格未填'} · 到期 {m.expires_at || '待核实'} · {m.quantity || '数量待核实'} · {m.location || '位置未填'}</p>)}</details>
      </section>}
      {section === 'chat' && <section className="space-y-3" aria-label="巡检对话区域"><p className="text-sm text-ink2">例如：“帮我全面检查一下家里的药箱”“把已过期药品标记为待清理，再看哪些记录缺少有效期”“批次2补充有效期为2028-08-31”。</p>
        <form onSubmit={e => { e.preventDefault(); void send(); }} className="space-y-3"><label className="block text-sm">巡检维护指令<textarea aria-label="巡检维护指令" className={input} rows={3} maxLength={3000} required disabled={busy || !!preview} value={text} onChange={e => { setText(e.target.value); setReply(null); setChatKey(null); }} /></label>
          <label className="flex items-center gap-2 text-xs text-ink2"><input type="checkbox" checked={model} disabled={busy || !!preview} onChange={e => { setModel(e.target.checked); setChatKey(null); }} />对未识别指令启用已配置模型辅助（仅外发指令文本）</label>
          <button disabled={busy || !!preview || !text.trim()} className={button}>发送巡检指令</button></form>
        {reply && <p className="text-sm text-ink2">{reply.message}</p>}
        {reply?.kind === 'clarify' && <div className="grid gap-2 sm:grid-cols-2">{reply.candidates.map(m => <button disabled={busy} className={`${button} text-left`} key={m.id} onClick={() => void send(m.id)}>{m.name} · 批次 #{m.id} · {m.spec || '规格未填'} · {m.expires_at || '有效期未知'} · 选择此批次</button>)}</div>}
        {reply?.kind === 'tasks' && renderTasks(reply.tasks)}
        {reply?.kind === 'reports' && reply.reports.entries.map(r => <button className={`${button} block`} key={r.id} onClick={() => void run(async () => { setReport(await getPatrolReport(r.id,scope)); })}>{formatTime(r.created_at)} · 查看报告</button>)}
      </section>}
      {section === 'settings' && config && data && <section className="space-y-5" aria-label="巡检配置">
        <form onSubmit={e => { e.preventDefault(); void prepare([{ kind: 'config', config }]); }} className="space-y-3 rounded-xl border border-border p-4">
          <h3 className="font-semibold">规则与定时巡检</h3><p className="text-xs text-ink2">按{timezone}执行；服务运行期间定时检查，重启会核对当前周期。当天到期记临期，次日记过期。</p>
          <label className="flex items-center gap-2 text-sm"><input aria-label="启用自动巡检" type="checkbox" checked={config.enabled} onChange={e => setConfig({ ...config, enabled: e.target.checked })} />启用自动巡检</label>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4"><label className="text-xs">临期天数<input aria-label="巡检临期天数" className={input} type="number" min={0} max={3650} value={config.expiringDays} onChange={e => setConfig({ ...config, expiringDays: Number(e.target.value) })} /></label>
            <label className="text-xs">频率<select aria-label="巡检频率" className={input} value={config.frequency} onChange={e => setConfig({ ...config, frequency: e.target.value as 'daily' })}><option value="daily">每天</option><option value="weekly">每周</option></select></label>
            <label className="text-xs">小时<input aria-label="巡检小时" className={input} type="number" min={0} max={23} value={config.hour} onChange={e => setConfig({ ...config, hour: Number(e.target.value) })} /></label>
            {config.frequency === 'weekly' && <label className="text-xs">星期<select aria-label="巡检星期" className={input} value={config.weekday} onChange={e => setConfig({ ...config, weekday: Number(e.target.value) })}>{['日', '一', '二', '三', '四', '五', '六'].map((d, i) => <option key={i} value={i}>周{d}</option>)}</select></label>}</div>
          <label className="flex items-center gap-2 text-sm"><input aria-label="启用巡检提醒" type="checkbox" checked={config.reminders} onChange={e => setConfig({ ...config, reminders: e.target.checked })} />启用巡检提醒（复用设置中的通知渠道）</label>
          <label className="block max-w-xs text-xs">未解决任务提醒间隔（天）<input aria-label="巡检提醒间隔" className={input} type="number" min={1} max={365} value={config.reminderDays} onChange={e => setConfig({ ...config, reminderDays: Number(e.target.value) })} /></label>
          <p className="text-xs text-ink2">待核实任务按两倍间隔提醒；暂缓期间和已解决任务不提醒。渠道须先在系统设置中配置并启用。</p>
          <div className="flex flex-wrap gap-4">{['telegram', 'discord', 'feishu', 'email'].map(channel => <label className="flex items-center gap-2 text-xs" key={channel}><input type="checkbox" checked={config.channels.includes(channel)} onChange={e => setConfig({ ...config, channels: e.target.checked ? [...config.channels, channel] : config.channels.filter(x => x !== channel) })} />{channel === 'feishu' ? '飞书' : channel === 'email' ? '邮箱' : channel}</label>)}</div>
          <button disabled={busy || !!preview} className={button}>预览规则变更</button>
          <button type="button" disabled={busy} className={`${button} ml-2`} onClick={() => void run(async () => { setDeliveries(await getPatrolDeliveries()); })}>查看巡检投递记录</button>
        </form>
        <form onSubmit={e => { e.preventDefault(); void prepare([{ kind: 'threshold', medicineId: Number(batchId), amount: threshold === '' ? null : threshold, unit }]); }} className="space-y-3 rounded-xl border border-border p-4">
          <h3 className="font-semibold">逐批次低库存阈值</h3><p className="text-xs text-ink2">未设置则不判断低库存；单位必须与库存一致，不换算。数量留空可取消阈值。</p>
          <label className="block text-xs">药品批次<select aria-label="阈值药品批次" className={input} required value={batchId} onChange={e => { const id = e.target.value; setBatchId(id); const t = data.thresholds.find(x => x.medicine_id === Number(id)); setThreshold(t?.amount || ''); setUnit(t?.unit || ''); }}><option value="">请选择批次</option>{data.medicines.map(m => <option key={m.id} value={m.id}>#{m.id} {m.name} · {m.spec || '规格未填'} · 到期{m.expires_at || '未知'} · {m.quantity || '数量未知'}</option>)}</select></label>
          <div className="grid grid-cols-2 gap-3"><label className="text-xs">阈值数量<input aria-label="低库存阈值" className={input} value={threshold} onChange={e => setThreshold(e.target.value)} /></label><label className="text-xs">单位<input aria-label="低库存单位" className={input} value={unit} onChange={e => setUnit(e.target.value)} /></label></div><button disabled={busy || !!preview} className={button}>预览阈值变更</button>
        </form>
      </section>}
      {events && <section aria-label="维护处理历史" className="space-y-2 rounded-xl border border-border p-4"><h3 className="font-semibold">任务处理历史</h3>{events.map((e, i) => <p key={i} className="text-xs text-ink2">{formatTime(e.created_at)} · {e.previous_status ? stateLabels[e.previous_status] : '新发现'} → {stateLabels[e.status]} · {e.reason}</p>)}<button className={button} onClick={() => setEvents(null)}>收起处理历史</button></section>}
      {deliveries && <section aria-label="巡检投递记录" className="space-y-2 rounded-xl border border-border p-4"><h3 className="font-semibold">最近50条投递记录</h3>{deliveries.map((d, i) => <p key={i} className="text-xs text-ink2">{formatTime(d.attempted_at)} · {d.channel} · {({ sent: '已发送', failed: '失败', sending: '已领取待完成', cancelled: '已取消' } as Record<string, string>)[d.status] || d.status}{d.error ? ` · ${d.error}` : ''}</p>)}{!deliveries.length && <p className="text-sm text-ink2">还没有投递记录。</p>}<button className={button} onClick={() => setDeliveries(null)}>收起投递记录</button></section>}
    </div>
  </section>;
}
