import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { ChineseKnowledgeResources } from "./ChineseKnowledgeResources";
import { request } from "../lib/api";
vi.mock("../lib/api", () => ({ request: vi.fn() }));
beforeEach(() => vi.clearAllMocks());
it("loads on explicit request and opens only the fixed official URL without adding the search term", async () => {
  vi.mocked(request).mockResolvedValue({
    data: {
      notice: "入口目录，不是说明书",
      curatedAt: "2026-10-17",
      entries: [
        {
          id: "official",
          title: "官方原站",
          url: "https://datasearch.nmpa.gov.cn/",
          scope: "核对批准文号",
          reference: "官方目录",
        },
      ],
    },
  });
  render(<ChineseKnowledgeResources />);
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("中文官方资料入口（原站核对）"));
  fireEvent.change(screen.getByLabelText("中文官方目录药品名称"), {
    target: { value: "氯雷他定" },
  });
  fireEvent.click(screen.getByRole("button", { name: "查找官方入口" }));
  await screen.findByLabelText("中文官方目录结果");
  expect(request).toHaveBeenCalledWith(
    "/knowledge/chinese-resources?q=" + encodeURIComponent("氯雷他定"),
  );
  expect(screen.getByRole("link", { name: "官方原站" })).toHaveAttribute(
    "href",
    "https://datasearch.nmpa.gov.cn/",
  );
  expect(screen.getByRole("link", { name: "官方原站" })).toHaveAttribute(
    "rel",
    "noopener noreferrer",
  );
});
it("reports a failed directory request without pretending medical data were retrieved", async () => {
  vi.mocked(request).mockRejectedValue(new Error("目录加载失败"));
  render(<ChineseKnowledgeResources />);
  fireEvent.click(screen.getByText("中文官方资料入口（原站核对）"));
  fireEvent.click(screen.getByRole("button", { name: "查找官方入口" }));
  await waitFor(() =>
    expect(screen.getByRole("alert")).toHaveTextContent("目录加载失败"),
  );
  expect(screen.queryByLabelText("中文官方目录结果")).toBeNull();
});
