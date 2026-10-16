import type { KnowledgeFacts } from "../types/knowledge";
import { useEffect, useState } from "react";
import type { Settings, Medicine } from "../types";
import type { FamilyWorkflow as Workflow } from "../types/family";
import { familyGet, familyPost } from "../lib/family";
import { buildAiHeaders } from "../lib/api";
const button =
  "theme-button-secondary rounded-lg border px-3 py-2 text-sm disabled:opacity-40";
const labels = {
  pending: "尚未执行",
  awaiting_confirmation: "等待本步确认",
  succeeded: "已完成",
  needs_input: "需要补充选择",
  failed: "失败，可恢复",
  cancelled: "已取消",
};
export function FamilyWorkflow({
  created,
  settings,
  ownerId,
  medicineId,
  onChanged,
  onKnowledge,
}: {
  created?: Workflow;
  settings: Settings;
  ownerId?: string;
  medicineId?: number;
  onChanged: () => Promise<void>;
  onKnowledge: (m: Medicine) => void;
}) {
  const [workflow, setWorkflow] = useState<Workflow>(),
    [recent, setRecent] = useState<Workflow[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    if (created) {
      setWorkflow(created);
      setRecent((rows) =>
        [created, ...rows.filter((w) => w.id !== created.id)].slice(0, 30),
      );
    }
  }, [created]);
  useEffect(() => {
    let live = true;
    void familyGet<Workflow[]>(
      "/workflows" + (ownerId ? "?ownerId=" + encodeURIComponent(ownerId) : ""),
    )
      .then((rows) => {
        if (live) {
          setRecent(rows);
          setWorkflow(rows.find((w) => w.state === "active"));
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [ownerId]);
  async function act(action: () => Promise<Workflow>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      setWorkflow(await action());
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "任务未确认成功");
      if (workflow)
        try {
          setWorkflow(await familyGet<Workflow>("/workflows/" + workflow.id));
          await onChanged();
        } catch {}
    } finally {
      setBusy(false);
    }
  }
  const unfinished =
    workflow?.steps.filter(
      (s) => s.state !== "succeeded" && s.state !== "cancelled",
    ) || [];
  return (
    <section
      aria-label="分步管理任务"
      className="rounded-2xl border border-border bg-surface p-4 space-y-3"
    >
      <h3 className="font-semibold">分步管理任务</h3>
      <p className="text-sm text-ink2">
        复合指令会在此完整列出。每步单独准备；写入须单独核对确认。刷新后可恢复进度，取消保留已完成历史并停止后续步骤。
      </p>
      {error && (
        <p role="alert">
          {error}；网络失败时先刷新实际进度，重试仍绑定原步骤，不重复执行。
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {recent.slice(0, 5).map((w) => (
          <button
            key={w.id}
            disabled={busy}
            className={button}
            onClick={() => void act(() => familyGet("/workflows/" + w.id))}
          >
            恢复任务 {w.text.slice(0, 20)} · {w.state}
          </button>
        ))}
      </div>
      {!!recent.length && (
        <label className="block text-sm">
          已保存分步任务
          <select
            aria-label="已保存分步任务"
            className="mt-2 w-full rounded-lg border border-border bg-bg p-2"
            value={workflow?.id || ""}
            disabled={busy}
            onChange={(e) => {
              const id = e.target.value;
              if (id) void act(() => familyGet("/workflows/" + id));
            }}
          >
            <option value="">选择最近30个任务</option>
            {recent.map((w) => (
              <option key={w.id} value={w.id}>
                {w.text} ·{" "}
                {
                  {
                    active: "进行中",
                    completed: "已完成",
                    cancelled: "已取消",
                  }[w.state]
                }
              </option>
            ))}
          </select>
        </label>
      )}
      {workflow && (
        <>
          <p className="whitespace-pre-wrap text-sm">
            原始请求：{workflow.text}
          </p>
          <p role="status">
            {workflow.state === "completed"
              ? "全部步骤已完成"
              : workflow.state === "cancelled"
                ? "任务已取消，后续不执行"
                : `剩余${unfinished.length}步，尚未完成的请求列在下方`}
          </p>
          <ol className="space-y-3">
            {workflow.steps.map((s, index) => (
              <li
                key={s.id}
                className="rounded-xl border border-border p-3 space-y-2"
                aria-label={`任务步骤 ${index + 1}`}
              >
                <strong>
                  {index + 1}. {s.text}
                </strong>
                <p className="text-sm">
                  {labels[s.state]}
                  {index > 0 ? " · 依赖前一步成功" : ""}
                </p>
                {s.error && <p role="alert">{s.error}</p>}
                {s.preview && s.state !== "succeeded" && (
                  <p className="whitespace-pre-wrap text-sm">
                    {s.preview.summary}
                  </p>
                )}
                {s.result?.kind === "knowledge" && (
                  <div className="text-sm">
                    <p>
                      已查询资料关联状态；
                      {String(
                        (s.result.linkage as { status?: string })?.status ||
                          "未知",
                      )}
                      。未关联不代表没有风险，不能用相似药替代。
                    </p>
                    <button
                      className={button}
                      onClick={() =>
                        onKnowledge(s.result!.medicine as Medicine)
                      }
                    >
                      打开本步药品知识资料
                    </button>
                  </div>
                )}
                {!!s.result?.knowledgeFacts && (
                  <details className="rounded-lg border border-border p-3 text-sm">
                    <summary>本步说明书原文与来源</summary>
                    <p>{(s.result.knowledgeFacts as KnowledgeFacts).notice}</p>
                    {(s.result.knowledgeFacts as KnowledgeFacts).rows.map(
                      (row) => (
                        <div key={row.field} className="mt-2">
                          <strong>{row.label}</strong>
                          {row.cells.map((cell) => (
                            <div key={cell.documentId}>
                              <p className="whitespace-pre-wrap break-words">
                                {cell.text}
                              </p>
                              <p>
                                {cell.source.type === "user"
                                  ? "用户核对资料，非官方"
                                  : cell.source.type}
                              </p>
                              {cell.source.url && (
                                <a
                                  href={cell.source.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="underline"
                                >
                                  本步资料来源
                                </a>
                              )}
                            </div>
                          ))}
                        </div>
                      ),
                    )}
                  </details>
                )}
                {s.result?.kind === "inspection" && (
                  <p className="text-sm">
                    巡检完成：
                    {
                      (
                        (s.result.report as { findings?: unknown[] })
                          ?.findings || []
                      ).length
                    }
                    项异常；报告和维护任务已保存。
                  </p>
                )}
                {s.result?.kind === "medicines" && (
                  <p className="text-sm">
                    查询到{(s.result.medicines as unknown[])?.length || 0}
                    个批次。
                  </p>
                )}
                {workflow.state === "active" &&
                  s.state !== "succeeded" &&
                  workflow.steps
                    .slice(0, index)
                    .every((x) => x.state === "succeeded") && (
                    <div className="flex flex-wrap gap-2">
                      {s.state !== "awaiting_confirmation" && (
                        <button
                          disabled={busy}
                          className={button}
                          onClick={() =>
                            void act(() =>
                              familyPost(
                                "/workflows/" + workflow.id + "/prepare",
                                {
                                  stepId: s.id,
                                  selection: { ownerId, medicineId },
                                  retry:
                                    s.state === "failed" ||
                                    s.state === "needs_input",
                                },
                                buildAiHeaders(settings),
                              ),
                            )
                          }
                        >
                          {busy
                            ? "处理中…"
                            : s.state === "pending"
                              ? "准备本步"
                              : "按当前选择重新准备本步"}
                        </button>
                      )}
                      {s.preview && (
                        <button
                          disabled={busy}
                          className={button}
                          onClick={() =>
                            void act(() =>
                              familyPost(
                                "/workflows/" + workflow.id + "/confirm",
                                { stepId: s.id, confirmed: true },
                              ),
                            )
                          }
                        >
                          核对后确认本步
                        </button>
                      )}
                    </div>
                  )}
              </li>
            ))}
          </ol>
          <div className="flex gap-2">
            <button
              disabled={busy}
              className={button}
              onClick={() =>
                void act(() => familyGet("/workflows/" + workflow.id))
              }
            >
              刷新实际任务进度
            </button>
            {workflow.state === "active" && (
              <button
                disabled={busy}
                className={button}
                onClick={() =>
                  void act(() =>
                    familyPost("/workflows/" + workflow.id + "/cancel", {}),
                  )
                }
              >
                取消剩余步骤
              </button>
            )}
          </div>
        </>
      )}
      {!workflow && (
        <p className="text-sm text-ink2">
          在上方家庭管理对话提交“先…，再…”指令即可建立分步任务。
        </p>
      )}
    </section>
  );
}
