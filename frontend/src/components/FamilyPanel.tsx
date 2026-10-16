import { FamilyMembers } from "./family/FamilyMembers";
import { FamilyOwnership } from "./family/FamilyOwnership";
import { FamilyMedicineTable } from "./family/FamilyMedicineTable";
import { FamilyPatrol } from "./family/FamilyPatrol";
import { FamilyPlans } from "./family/FamilyPlans";
import { FamilyWorkflow } from "./FamilyWorkflow";
import type { FamilyWorkflow as Workflow } from "../types/family";
import { useEffect, useState } from "react";
import type { Medicine, Settings } from "../types";
import type {
  FamilyContext,
  FamilyMedicine,
  FamilyPreview,
  FamilyEvent,
  FamilyPlan,
} from "../types/family";
import {
  familyContext,
  familyMedicines,
  familyHistory,
  familyPlans,
  familyPreview,
  familyCommit,
  familyCancel,
  familyInspect,
  familyAsk,
} from "../lib/family";
const box = "rounded-2xl border border-border bg-surface p-4 space-y-3";
const input =
  "w-full min-w-0 rounded-lg border border-border bg-bg px-3 py-2 text-ink";
const button =
  "theme-button-secondary rounded-lg border px-3 py-2 text-sm disabled:opacity-40";
const kinds: Record<string, string> = {
  member_create: "新增成员",
  member_edit: "修改称呼",
  member_archive: "归档/恢复",
  assign: "整批归属",
  transfer: "部分库存转移",
  inventory: "库存管理",
  plan_create: "创建既定计划",
  plan_edit: "修改计划",
  plan_status: "服药状态",
};
export function FamilyPanel({
  settings,
  onChanged,
  onKnowledge,
  onMaintenance,
  scopeValue,
  onScopeChange,
  onInventory,
}: {
  settings: Settings;
  onChanged: () => Promise<void>;
  onKnowledge: (m: Medicine) => void;
  onMaintenance: (scope: string) => void;
  scopeValue?: string;
  onScopeChange?: (scope: string) => void;
  onInventory?: (m: Medicine) => void;
}) {
  const [includeArchived, setIncludeArchived] = useState(false);
  const [createdWorkflow, setCreatedWorkflow] = useState<Workflow>();
  const [context, setContext] = useState<FamilyContext>(),
    [scope, setScope] = useState(scopeValue || ""),
    [rows, setRows] = useState<FamilyMedicine[]>([]),
    [events, setEvents] = useState<FamilyEvent[]>([]),
    [plans, setPlans] = useState<FamilyPlan[]>([]);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [pending, setPending] = useState<FamilyPreview>(),
    [selected, setSelected] = useState<number[]>([]);
  const [text, setText] = useState(""),
    [answer, setAnswer] = useState<Record<string, unknown>>(),
    [report, setReport] = useState<Awaited<ReturnType<typeof familyInspect>>>();
  async function load() {
    const c = await familyContext();
    setContext(c);
    if (c.canManage) {
      const [ms, es, ps] = await Promise.all([
        familyMedicines(scope || undefined, includeArchived),
        familyHistory(scope || undefined),
        familyPlans(scope || undefined),
      ]);
      setRows(ms);
      setEvents(es);
      setPlans(ps.filter((p) => scope || includeArchived || !p.archived));
    }
    setSelected([]);
  }
  async function task(fn: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "家庭操作失败，请核对");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void task(load);
  }, [scope, includeArchived]);
  async function propose(command: unknown) {
    setPending(await familyPreview(command));
  }
  async function save() {
    if (!pending) return;
    await familyCommit(pending.id);
    setPending(undefined);
    setMessage("家庭操作已确认完成");
    await load();
    await onChanged();
  }
  async function stop() {
    if (pending) await familyCancel(pending.id);
    setPending(undefined);
    setMessage("已取消，不执行家庭操作");
  }
  async function ask() {
    setAnswer(undefined);
    const r = await familyAsk(text, settings, {
      ownerId: scope || undefined,
      medicineId: selected.length === 1 ? selected[0] : undefined,
    });
    if (r.kind === "preview") setPending(r.preview as FamilyPreview);
    else if (r.kind === "workflow") {
      setCreatedWorkflow(r.workflow as Workflow);
      setMessage("已列出完整分步任务，请逐步核对");
    } else setAnswer(r);
  }
  async function download() {
    const r = await fetch(
      `/api/family/export${scope ? "?ownerId=" + encodeURIComponent(scope)+"&" : "?"}includeArchived=${includeArchived}`,
      { credentials: "include" },
    );
    if (!r.ok) throw Error("导出失败或权限已撤销");
    const u = URL.createObjectURL(await r.blob()),
      a = document.createElement("a");
    a.href = u;
    a.download = "family-medkit.csv";
    a.click();
    URL.revokeObjectURL(u);
  }
  const renderMedicines = (items: FamilyMedicine[]) => (
    <FamilyMedicineTable
      items={items}
      selected={selected}
      setSelected={setSelected}
      onKnowledge={onKnowledge}
      onInventory={onInventory}
    />
  );
  return (
    <section
      className="min-h-0 flex-1 overflow-y-auto space-y-4 pb-6"
      aria-label="家庭药箱工作台"
    >
      <h2 className="text-2xl font-semibold">家庭药箱</h2>
      <p className="text-sm text-ink2">
        家庭管理员模式：登录管理员可管理全部成员、公共及待分配药箱；成员称呼不授予权限。药品归属不表示适合该成员服用。
      </p>
      {error && (
        <p role="alert" className="text-accent">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {context && !context.canManage ? (
        <div className={box}>
          请先在服务端配置登录密码 AUTH_PASSWORD_HASH
          并重启、登录，再管理家庭数据。原单用户药箱可继续使用；已有家庭数据时移除密码会关闭数据访问。
        </div>
      ) : (
        context && (
          <>
            <FamilyMembers
              owners={context.owners}
              busy={busy}
              onPropose={(c) => task(() => propose(c))}
            />
            <FamilyOwnership
              includeArchived={includeArchived}
              onIncludeArchived={setIncludeArchived}
              owners={context.owners}
              rows={rows}
              scope={scope}
              selected={selected}
              setSelected={setSelected}
              busy={busy}
              onScopeChange={(id) => {
                setScope(id);
                onScopeChange?.(id);
                setReport(undefined);
                setAnswer(undefined);
              }}
              onExport={() => task(download)}
              onRefresh={() => task(load)}
              onPropose={(c) => task(() => propose(c))}
              onKnowledge={onKnowledge}
              onInventory={onInventory}
            />
            <div className={box}>
              <h3 className="font-semibold">家庭管理对话</h3>
              <label>
                管理指令
                <textarea
                  aria-label="家庭管理指令"
                  className={input}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="例如：检查妈妈的药箱；把妈妈的布洛芬整批归入公共药箱"
                />
              </label>
              <p className="text-sm text-ink3">
                只将你提交的指令发送至已配置模型，不发送成员档案或完整药箱。原文含私人信息时请先核对。
              </p>
              <button
                className={button}
                disabled={busy || !text.trim()}
                onClick={() => void task(ask)}
              >
                解析家庭管理指令
              </button>
              {answer && (
                <div aria-label="家庭对话结果">
                  <p role="status">
                    {String(answer.message || `已查询：${answer.kind}`)}
                  </p>
                  {Array.isArray(answer.medicines) &&
                    renderMedicines(answer.medicines as FamilyMedicine[])}
                  {Array.isArray(answer.members) &&
                    (answer.members as { id: string; name: string }[]).map(
                      (m) => (
                        <p key={m.id}>
                          {m.name} #{m.id}
                        </p>
                      ),
                    )}
                  {answer.kind === "inspection" && (
                    <button
                      className={button}
                      onClick={() =>
                        setReport(
                          answer.report as Awaited<
                            ReturnType<typeof familyInspect>
                          >,
                        )
                      }
                    >
                      查看对话巡检报告
                    </button>
                  )}
                  {answer.kind === "history" && (
                    <p>
                      已查到
                      {Array.isArray(answer.events) ? answer.events.length : 0}
                      条归属记录，可在下方审计查看。
                    </p>
                  )}
                  {answer.kind === "knowledge" && (
                    <button
                      className={button}
                      onClick={() => onKnowledge(answer.medicine as Medicine)}
                    >
                      打开该批次知识资料
                    </button>
                  )}
                </div>
              )}
            </div>
            <FamilyWorkflow
              created={createdWorkflow}
              settings={settings}
              ownerId={scope || undefined}
              medicineId={selected.length === 1 ? selected[0] : undefined}
              onChanged={async () => {
                await load();
                await onChanged();
              }}
              onKnowledge={onKnowledge}
            />
            <FamilyPatrol
              busy={busy}
              report={report}
              onInspect={() =>
                task(async () =>
                  setReport(await familyInspect(scope || undefined)),
                )
              }
              onMaintenance={() => onMaintenance(scope)}
            />
            <FamilyPlans
              onOwnerChange={(id) => {
                setScope(id);
                onScopeChange?.(id);
                setReport(undefined);
                setAnswer(undefined);
              }}
              owners={context.owners}
              plans={plans}
              busy={busy}
              onPropose={(c) => task(() => propose(c))}
            />
            <div className={box} aria-label="家庭操作历史">
              <h3 className="font-semibold">归属与成员操作历史</h3>
              {events.map((e) => (
                <p key={e.id} className="border-t border-border py-2 text-sm">
                  {e.created_at} · {kinds[e.kind] || e.kind} ·{" "}
                  {context.owners.find((o) => o.id === e.owner_id)?.name ||
                    "家庭"}
                  {e.medicine_id ? ` / 批次#${e.medicine_id}` : ""}
                  {typeof e.details.reason === "string"
                    ? ` · ${e.details.reason}`
                    : ""}
                </p>
              ))}
            </div>
          </>
        )
      )}
      {pending && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="核对家庭操作"
            className="max-h-[85dvh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-surface p-5 space-y-4"
          >
            <h3 className="text-lg font-semibold">核对家庭操作</h3>
            <p className="whitespace-pre-wrap break-words">{pending.summary}</p>
            {pending.warnings.map((w) => (
              <p key={w} className="text-sm text-ink3">
                {w}
              </p>
            ))}
            {error && (
              <p role="alert" className="text-accent">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-3">
              <button
                className={button}
                disabled={busy}
                onClick={() => void task(stop)}
              >
                取消家庭操作
              </button>
              <button
                className="rounded-lg bg-accent px-4 py-2 text-white disabled:opacity-40"
                disabled={busy}
                onClick={() => void task(save)}
              >
                确认家庭操作
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
