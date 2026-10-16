import type { SqliteDatabase } from "../db/client";
import { InventoryError } from "../inventory/quantity";
export interface PatrolScope {
  ownerId?: string;
  includeArchived?: boolean;
}
export function parseScope(value: Record<string, unknown>): PatrolScope {
  const ownerId = value.ownerId;
  if (ownerId !== undefined && (typeof ownerId !== "string" || !ownerId))
    throw new InventoryError("范围ID无效");
  if (
    value.includeArchived !== undefined &&
    ![true, false, "true", "false"].includes(value.includeArchived as any)
  )
    throw new InventoryError("归档范围无效");
  return {
    ...(ownerId ? { ownerId: ownerId as string } : {}),
    includeArchived:
      value.includeArchived === true || value.includeArchived === "true",
  };
}
export function scopeIds(db: SqliteDatabase, scope: PatrolScope = {}) {
  if (
    !db
      .prepare("SELECT 1 FROM sqlite_master WHERE name='family_ownership'")
      .get()
  )
    return (
      db.prepare("SELECT id FROM medicines").all() as { id: number }[]
    ).map((x) => x.id);
  if (
    scope.ownerId &&
    !db.prepare("SELECT 1 FROM family_owners WHERE id=?").get(scope.ownerId)
  )
    throw new InventoryError("范围归属不存在", 404);
  return (
    db
      .prepare(
        `SELECT m.id FROM medicines m JOIN family_ownership o ON o.medicine_id=m.id JOIN family_owners f ON f.id=o.owner_id WHERE ${scope.includeArchived ? "1" : "f.archived=0"} ${scope.ownerId ? "AND o.owner_id=?" : ""}`,
      )
      .all(...(scope.ownerId ? [scope.ownerId] : [])) as { id: number }[]
  ).map((x) => x.id);
}
export function assertScopeActions(
  db: SqliteDatabase,
  scope: PatrolScope,
  actions: unknown,
) {
  if (!Array.isArray(actions)) throw new InventoryError("维护操作格式无效");
  const ids = scopeIds(db, { ...scope, includeArchived: false });
  for (const action of actions) {
    let medicineId = action?.medicineId;
    if (action?.kind === "task_status")
      medicineId = (
        db
          .prepare("SELECT medicine_id FROM patrol_tasks WHERE id=?")
          .get(action.taskId) as { medicine_id: number } | undefined
      )?.medicine_id;
    if (medicineId !== undefined && !ids.includes(medicineId))
      throw new InventoryError(
        "药品已离开当前日常范围，请重新选择范围和预览",
        409,
      );
    if (scope.ownerId && action?.kind === "config")
      throw new InventoryError(
        "巡检规则属于全家庭，请明确切换全家庭后修改",
        409,
      );
  }
}
export function ownershipVersions(db: SqliteDatabase, actions: any[]) {
  const state: unknown[] = [];
  if (
    !db
      .prepare("SELECT 1 FROM sqlite_master WHERE name='family_ownership'")
      .get()
  )
    return state;
  for (const a of actions) {
    const id =
      a.medicineId ??
      (a.kind === "task_status"
        ? (
            db
              .prepare("SELECT medicine_id FROM patrol_tasks WHERE id=?")
              .get(a.taskId) as any
          )?.medicine_id
        : undefined);
    if (id)
      state.push(
        db
          .prepare(
            "SELECT o.*,f.version owner_version,f.archived FROM family_ownership o JOIN family_owners f ON f.id=o.owner_id WHERE o.medicine_id=?",
          )
          .get(id),
      );
  }
  return state;
}
