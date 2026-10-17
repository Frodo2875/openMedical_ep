import { expect, it } from "vitest";
import { chineseResources } from "./chinese-resources";
import { knowledgeRouter } from "../routes/knowledge";

it("returns official links without importing medical documents or asking a model", async () => {
  const response = await knowledgeRouter.request(
    "/chinese-resources?q=" + encodeURIComponent("氯雷他定"),
  );
  expect(response.status).toBe(200);
  const { data } = await response.json();
  expect(data.kind).toBe("official_link_directory");
  expect(data.medicalDocumentsImported).toBe(0);
  expect(data.entries.some((r: { id: string }) => r.id === "cn-2026-61")).toBe(
    true,
  );
  expect(
    data.entries.every((r: { url: string }) =>
      [
        "www.nmpa.gov.cn",
        "datasearch.nmpa.gov.cn",
        "www.cdr-adr.org.cn",
      ].includes(new URL(r.url).hostname),
    ),
  ).toBe(true);
  expect(JSON.stringify(data)).not.toContain("documentId");
});
it("does not treat similar ingredients and combination drugs as the indexed product", () => {
  for (const name of ["地氯雷他定", "复方感冒灵", "不存在的药"])
    expect(
      chineseResources(name).entries.every((r) => r.kind !== "announcement"),
    ).toBe(true);
  expect(
    chineseResources("感冒灵").entries.some((r) => r.id === "cn-2026-66"),
  ).toBe(true);
});
it("validates input without accepting arbitrary source URLs", async () => {
  expect(() => chineseResources("x".repeat(151))).toThrow();
  expect(() => chineseResources({ url: "http://untrusted.test" })).toThrow();
  expect(
    (await knowledgeRouter.request("/chinese-resources?q=" + "x".repeat(151)))
      .status,
  ).toBe(400);
  expect(chineseResources().entries).toHaveLength(6);
});
