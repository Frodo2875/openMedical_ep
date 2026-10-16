import { facts } from "../knowledge/service";
import { localPlan } from "../knowledge/conversation";
import type { Field } from "../knowledge/types";
import { randomUUID } from "node:crypto";
import type { SqliteDatabase } from "../db/client";
import { InventoryError } from "../inventory/quantity";
import { admin, authorize, cancel, medicineOwner, type Actor } from "./service";
import { familyAnswer, familyBoundary, validateText } from "./conversation";
import { commitFamily } from "./operations";
export type StepState =
  | "pending"
  | "awaiting_confirmation"
  | "succeeded"
  | "needs_input"
  | "failed"
  | "cancelled";
export interface WorkflowStep {
  id: string;
  text: string;
  dependsOn: string[];
  state: StepState;
  attempt: number;
  preview?: { id: string; summary: string; warnings: string[] };
  result?: Record<string, any>;
  error?: string;
  parserIntent?: string;
  parsedFields?: Record<string, string>;
  resolution?: string;
}
export interface Workflow {
  id: string;
  text: string;
  state: "active" | "completed" | "cancelled";
  ownerId?: string;
  steps: WorkflowStep[];
  lastMedicineId?: number;
  lastOwnerId?: string;
  createdAt: string;
}
export function initializeWorkflows(db: SqliteDatabase) {
  db.exec(
    `CREATE TABLE IF NOT EXISTS family_workflows(id TEXT PRIMARY KEY,request_key TEXT UNIQUE,json TEXT NOT NULL,updated_at TEXT NOT NULL)`,
  );
}
// Every character stays in the original text. Each nonempty clause is a visible step;
// unrecognized clauses stop for clarification rather than silently disappearing.
export function splitSteps(raw: unknown) {
  const text = validateText(raw);
  return text
    .split(
      /(?:[，,]\s*(?:再|然后|接着|随后|最后|并且)|(?:然后|接着|随后|最后|并且|并(?=查询|检查|查看|查|把|将)|再(?=查询|检查|查看|看看|把|将|从|添加|创建|新建|帮))|[；;])/,
    )
    .map((x) => x.trim().replace(/^[，,。\s]+|[，,。\s]+$/g, ""))
    .filter(Boolean);
}
export function getWorkflow(
  db: SqliteDatabase,
  actor: Actor,
  id: string,
): Workflow {
  authorize(actor);
  initializeWorkflows(db);
  const r = db
    .prepare("SELECT json FROM family_workflows WHERE id=?")
    .get(id) as { json: string } | undefined;
  if (!r) throw new InventoryError("分步任务不存在", 404);
  return JSON.parse(r.json);
}
function save(db: SqliteDatabase, w: Workflow) {
  db.prepare("UPDATE family_workflows SET json=?,updated_at=? WHERE id=?").run(
    JSON.stringify(w),
    new Date().toISOString(),
    w.id,
  );
  return w;
}
export function listWorkflows(
  db: SqliteDatabase,
  actor: Actor,
  ownerId?: string,
) {
  authorize(actor);
  initializeWorkflows(db);
  return (
    db
      .prepare(
        "SELECT json FROM family_workflows ORDER BY updated_at DESC LIMIT 30",
      )
      .all() as { json: string }[]
  )
    .map((r) => JSON.parse(r.json) as Workflow)
    .filter((w) => !ownerId || w.ownerId === ownerId);
}
export function createWorkflow(
  db: SqliteDatabase,
  actor: Actor,
  raw: unknown,
  ownerId?: string,
  key?: string,
) {
  authorize(actor);
  initializeWorkflows(db);
  const text = validateText(raw),
    clauses = splitSteps(text);
  if (familyBoundary(text))
    throw new InventoryError("已停止，不生成用药、越权或取消指令的执行计划");
  if (clauses.length > 12) throw new InventoryError("一次最多12步，请分批核对");
  if (key !== undefined && !/^[\w-]{8,128}$/.test(key))
    throw new InventoryError("请求标识无效");
  if (
    ownerId &&
    !db.prepare("SELECT 1 FROM family_owners WHERE id=?").get(ownerId)
  )
    throw new InventoryError("范围不存在", 404);
  return db
    .transaction(() => {
      const existing = key
        ? (db
            .prepare("SELECT json FROM family_workflows WHERE request_key=?")
            .get(key) as { json: string } | undefined)
        : undefined;
      if (existing) {
        const old = JSON.parse(existing.json);
        if (old.text !== text || old.ownerId !== ownerId)
          throw new InventoryError("请求标识已绑定其他任务", 409);
        return old as Workflow;
      }
      const ids = clauses.map(() => randomUUID());
      const w: Workflow = {
        id: randomUUID(),
        text,
        state: "active",
        ownerId,
        createdAt: new Date().toISOString(),
        steps: clauses.map((t, i) => ({
          id: ids[i],
          text: t,
          dependsOn: i ? [ids[i - 1]] : [],
          state: "pending",
          attempt: 0,
        })),
      };
      db.prepare("INSERT INTO family_workflows VALUES(?,?,?,?)").run(
        w.id,
        key || null,
        JSON.stringify(w),
        w.createdAt,
      );
      return w;
    })
    .immediate();
}
function next(w: Workflow, stepId: string) {
  if (w.state === "cancelled")
    throw new InventoryError("任务已取消，后续不再执行", 409);
  const index = w.steps.findIndex((s) => s.id === stepId);
  if (index < 0) throw new InventoryError("步骤不存在", 404);
  if (w.steps.slice(0, index).some((s) => s.state !== "succeeded"))
    throw new InventoryError("请先完成前置步骤，不能越步执行", 409);
  return w.steps[index];
}
export function prepareStep(
  db: SqliteDatabase,
  actor: Actor,
  id: string,
  stepId: string,
  parsed: unknown,
  selection: { ownerId?: string; medicineId?: number } = {},
  retry = false,
) {
  authorize(actor);
  return db
    .transaction(() => {
      const w = getWorkflow(db, actor, id),
        s = next(w, stepId);
      if (s.state === "succeeded") return w;
      if (s.state === "awaiting_confirmation" && !retry) return w;
      if (s.preview && retry) {
        cancel(db, actor, s.preview.id);
        delete s.preview;
      }
      s.attempt++;
      const p = { ...(parsed as any) },
        pronoun = /(?:它|该药|这盒|这瓶|此药)/.test(s.text);
      s.parsedFields = Object.fromEntries(
        [
          "memberName",
          "targetMemberName",
          "medicineName",
          "spec",
          "scope",
          "targetScope",
          "amount",
          "unit",
        ]
          .filter((k) => typeof p[k] === "string" && s.text.includes(p[k]))
          .map((k) => [k, p[k]]),
      );
      s.parserIntent =
        typeof p.intent === "string" && /^[a-z_]{1,32}$/.test(p.intent)
          ? p.intent
          : "invalid";
      if (
        pronoun &&
        w.lastMedicineId &&
        /^(?:查询|查看|看看|查一下)(?:它|该药|这盒药|这瓶药|此药)的(?:说明书|成分|资料|知识)[。！!？?]*$/.test(
          s.text,
        )
      ) {
        p.intent = "knowledge";
        s.resolution = "confirmed-step-context";
      }
      const selected = { ...selection };
      if (!selected.ownerId && w.ownerId && !p.memberName && !p.scope)
        selected.ownerId = w.ownerId;
      if (p.memberName && selected.ownerId) {
        const chosen = db
          .prepare("SELECT name FROM family_owners WHERE id=?")
          .get(selected.ownerId) as { name: string } | undefined;
        if (chosen?.name !== p.memberName) delete selected.ownerId;
      }
      if (pronoun && w.lastMedicineId) {
        selected.medicineId = w.lastMedicineId;
        selected.ownerId = medicineOwner(db, w.lastMedicineId).id;
        delete p.medicineName;
        delete p.memberName;
        delete p.scope;
      }
      const r = familyAnswer(
        db,
        actor,
        s.text,
        p,
        selected,
        `${w.id}_${s.id}_${s.attempt}`,
      );
      if (r.kind === "knowledge") {
        if (r.linkage?.status !== "linked" || !r.linkage.document) {
          s.state = "needs_input";
          s.error =
            "说明书未有效关联或身份需重新核对；请打开知识资料核对关联后重新准备本步。此步骤尚未完成。";
          s.result = r;
          return save(db, w);
        }
        r.knowledgeFacts = facts(
          db,
          [r.linkage.document.id],
          localPlan(s.text).fields as Field[],
        );
        r.message =
          "已读取有效关联说明书的原文字段与来源；资料缺项仍标记未知，不提供个人用药结论。";
      }
      if (r.kind === "preview") {
        s.preview = r.preview;
        s.state = "awaiting_confirmation";
        delete s.error;
      } else if (r.kind === "clarify") {
        s.state = "needs_input";
        s.error = String(r.message);
        s.result = r;
      } else {
        s.state = "succeeded";
        s.result = r;
        delete s.error;
        if (r.kind === "knowledge" && r.medicine) {
          w.lastMedicineId = r.medicine.id;
          w.lastOwnerId = r.medicine.owner_id;
        }
      }
      if (w.steps.every((x) => x.state === "succeeded")) w.state = "completed";
      return save(db, w);
    })
    .immediate();
}
export function confirmStep(
  db: SqliteDatabase,
  actor: Actor,
  id: string,
  stepId: string,
  confirmed: unknown,
) {
  authorize(actor);
  try {
    return db
      .transaction(() => {
        const w = getWorkflow(db, actor, id),
          s = next(w, stepId);
        if (s.state === "succeeded") return w;
        if (
          confirmed !== true ||
          !s.preview ||
          !["awaiting_confirmation", "failed"].includes(s.state)
        )
          throw new InventoryError("本步骤尚未核对确认", 409);
        const r = commitFamily(db, actor, s.preview.id, true);
        s.state = "succeeded";
        s.result = r;
        delete s.error;
        const proposal = db
          .prepare("SELECT command_json FROM family_proposals WHERE id=?")
          .get(s.preview.id) as { command_json: string };
        const c = JSON.parse(proposal.command_json);
        w.lastMedicineId =
          c.kind === "transfer"
            ? r.target.id
            : c.medicineIds?.length === 1
              ? c.medicineIds[0]
              : c.medicineId;
        if (w.lastMedicineId)
          w.lastOwnerId = (
            db
              .prepare(
                "SELECT owner_id FROM family_ownership WHERE medicine_id=?",
              )
              .get(w.lastMedicineId) as any
          )?.owner_id;
        if (w.steps.every((x) => x.state === "succeeded"))
          w.state = "completed";
        return save(db, w);
      })
      .immediate();
  } catch (e) {
    const w = getWorkflow(db, actor, id),
      s = w.steps.find((x) => x.id === stepId);
    if (s && s.state !== "succeeded" && w.state === "active") {
      s.state = "failed";
      s.error =
        e instanceof InventoryError
          ? e.message
          : "本步骤未确认成功，请检查实际结果后重试原步骤";
      save(db, w);
    }
    throw e;
  }
}
export function cancelWorkflow(db: SqliteDatabase, actor: Actor, id: string) {
  authorize(actor);
  return db
    .transaction(() => {
      const w = getWorkflow(db, actor, id);
      if (w.state === "completed")
        throw new InventoryError(
          "任务已完成，请通过原业务更正，不能取消历史",
          409,
        );
      for (const s of w.steps)
        if (s.state !== "succeeded") {
          if (s.preview) cancel(db, actor, s.preview.id);
          s.state = "cancelled";
        }
      w.state = "cancelled";
      return save(db, w);
    })
    .immediate();
}

export function recordWorkflowFailure(
  db: SqliteDatabase,
  actor: Actor,
  id: string,
  stepId: string,
) {
  const w = getWorkflow(db, actor, id),
    s = next(w, stepId);
  if (s.state === "pending" || s.state === "needs_input") {
    s.state = "failed";
    s.error = "MODEL_PARSE_UNAVAILABLE：模型解析未完成，未执行本步；可重新准备";
    save(db, w);
  }
  return w;
}
