import { expect, it } from "vitest";
import { knowledgeReviewPacket } from "./knowledge-review";
import type { KnowledgeFacts } from "../types/knowledge";

it("exports traceable source and pending review without family, inventory, questions or credentials", () => {
  const input = {
    documents: [
      {
        id: "source-1",
        source: "user",
        sourceId: "upload-1",
        title: "合成资料",
        names: ["合成资料"],
        fields: { warnings: "核对原文" },
        version: "用户核对1",
        retrievedAt: "2026-10-17",
        form: "tablet",
        strength: "200mg",
      },
    ],
    rows: [],
    stale: false,
    explanations: [],
    medicine: {
      owner_id: "PRIVATE_OWNER",
      quantity: "PRIVATE_QUANTITY",
      location: "PRIVATE_LOCATION",
    },
    settings: { aiApiKey: "PRIVATE_KEY" },
    text: "PRIVATE_QUESTION",
  } as unknown as KnowledgeFacts;
  const packet = knowledgeReviewPacket(input),
    json = JSON.stringify(packet);
  expect(json).not.toContain("PRIVATE_");
  expect(packet.qualifiedReviewCompleted).toBe(false);
  expect(packet.documents[0].source).toBe("user");
  expect(packet.documents[0].fields.warnings).toBe("核对原文");
  expect(
    packet.checklist.every((c) => c.status === "unreviewed" && !c.reviewer),
  ).toBe(true);
});
