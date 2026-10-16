import { Component, type ReactNode } from "react";
export class WorkbenchBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <section role="alert" className="rounded-xl border border-border p-4">
        <p>
          工作台未能加载，请重新加载页面。已确认的操作保留在服务器；分步任务可从实际进度恢复。
        </p>
        <button
          className="theme-button-secondary mt-3 rounded-lg border px-3 py-2"
          onClick={() => window.location.reload()}
        >
          重新加载工作台
        </button>
      </section>
    ) : (
      this.props.children
    );
  }
}
