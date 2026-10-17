import type { KnowledgeFacts } from "../types/knowledge";

// Explicit allowlist: never serialize medicine, settings, question or family context.
export function knowledgeReviewPacket(result: KnowledgeFacts) {
  return {
    format: "open-medkit-knowledge-review-v1",
    exportedAt: new Date().toISOString(),
    reviewStatus: "awaiting_qualified_review",
    qualifiedReviewCompleted: false,
    notice:
      "待人工资料核对包，导出不代表专业医学审校。用户资料仍为用户来源；请先确认接收者有权查看所选原文。",
    documents: result.documents.map((d) => ({
      id: d.id,
      title: d.title,
      names: d.names,
      ingredient: d.ingredient,
      form: d.form,
      strength: d.strength,
      manufacturer: d.manufacturer,
      source: d.source,
      sourceId: d.sourceId,
      url: d.url,
      region: d.region,
      version: d.version,
      updated: d.updated,
      retrievedAt: d.retrievedAt,
      fields: d.fields,
      formEvidence: d.formEvidence,
    })),
    explanations: (result.explanations ?? []).map((e) => ({
      documentId: e.documentId,
      field: e.field,
      quote: e.quote,
      translation: e.translation,
    })),
    filteredExplanations: result.filteredExplanations ?? [],
    stale: result.stale,
    checklist: [
      "同产品、成分、盐型、剂型、规格与版本",
      "引用原文及来源可追溯",
      "否定、条件、数字和单位未改变",
      "警告、禁忌和缺项未误解",
      "地区与具体包装适用限制",
      "未产生个人选药、剂量或合用安全建议",
    ].map((item) => ({
      item,
      status: "unreviewed",
      reviewer: "",
      finding: "",
    })),
  };
}
export function downloadKnowledgeReview(result: KnowledgeFacts) {
  const blob = new Blob(
    [JSON.stringify(knowledgeReviewPacket(result), null, 2)],
    { type: "application/json;charset=utf-8" },
  );
  const url = URL.createObjectURL(blob),
    a = document.createElement("a");
  try {
    a.href = url;
    a.download =
      "medkit-knowledge-review-" +
      new Date().toISOString().slice(0, 10) +
      ".json";
    document.body.appendChild(a);
    a.click();
  } finally {
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
