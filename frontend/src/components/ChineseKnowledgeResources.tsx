import { useState } from "react";
import { request } from "../lib/api";
type Directory = {
  notice: string;
  curatedAt: string;
  entries: {
    id: string;
    title: string;
    kind: string;
    url: string;
    scope: string;
    reference: string;
  }[];
};
export function ChineseKnowledgeResources() {
  const [query, setQuery] = useState(""),
    [data, setData] = useState<Directory | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function search() {
    setBusy(true);
    setError("");
    try {
      setData(
        (
          await request<{ data: Directory }>(
            "/knowledge/chinese-resources?q=" + encodeURIComponent(query),
          )
        ).data,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "目录暂不可用，请重试");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="rounded-2xl border border-border bg-surface p-4"
      aria-label="中文官方资料入口"
    >
      <summary className="cursor-pointer font-semibold">
        中文官方资料入口（原站核对）
      </summary>
      <p className="my-3 text-sm text-ink2">
        按批准文号在官方原站核对注册信息、说明书修订与安全公告。此处只提供入口，不会自动导入或关联；核对后的个人说明书可在下方上传。
      </p>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
      >
        <label className="min-w-0 flex-1 text-sm">
          目录药品名称
          <input
            aria-label="中文官方目录药品名称"
            maxLength={150}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="可留空查看全部入口"
            className="mt-1 w-full rounded-lg border border-border bg-surface px-3 py-2 text-ink"
          />
        </label>
        <button
          className="theme-button-secondary rounded-lg border px-3 py-2 text-sm disabled:opacity-40"
          disabled={busy}
        >
          {busy ? "正在读取目录…" : "查找官方入口"}
        </button>
      </form>
      {error && (
        <p role="alert" className="my-2 text-sm text-status-danger">
          {error}
        </p>
      )}
      {data && (
        <div className="mt-3 space-y-3" aria-label="中文官方目录结果">
          <p className="text-sm text-ink2">
            {data.notice} 目录整理日期：{data.curatedAt}。
          </p>
          {data.entries.map((r) => (
            <article
              key={r.id}
              className="rounded-xl border border-border p-3 text-sm"
            >
              <a
                href={r.url}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
                className="text-accent underline"
              >
                {r.title}
              </a>
              <p className="mt-2">{r.scope}</p>
              <p className="mt-1 text-xs text-ink3">
                目录依据：{r.reference}。请以原站最新内容为准。
              </p>
            </article>
          ))}
        </div>
      )}
    </details>
  );
}
