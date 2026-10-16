import { useState } from "react";
import type { FamilyOwner } from "../../types/family";
import { box, input, button } from "./styles";
export function FamilyMembers({
  owners,
  busy,
  onPropose,
}: {
  owners: FamilyOwner[];
  busy: boolean;
  onPropose: (command: unknown) => Promise<void>;
}) {
  const context = { owners };
  const [memberName, setMemberName] = useState(""),
    [duplicate, setDuplicate] = useState(false);
  return (
    <div className={box}>
      <h3 className="font-semibold">家庭成员</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        <label>
          成员称呼
          <input
            aria-label="家庭成员称呼"
            className={input}
            value={memberName}
            onChange={(e) => setMemberName(e.target.value)}
          />
        </label>
        <div className="flex items-end gap-2">
          <button
            className={button}
            disabled={busy}
            onClick={() =>
              void onPropose({
                kind: "member_create",
                name: memberName,
                allowDuplicate: duplicate,
              })
            }
          >
            预览新增成员
          </button>
          <label className="text-sm">
            <input
              type="checkbox"
              checked={duplicate}
              onChange={(e) => setDuplicate(e.target.checked)}
            />
            已核对，仍创建同名成员
          </label>
        </div>
      </div>
      <div className="space-y-2">
        {context.owners
          .filter((o) => o.kind === "member")
          .map((o) => (
            <div
              key={o.id}
              className="flex flex-wrap items-center gap-2 border-t border-border pt-2"
            >
              <span>
                {o.name} {o.archived ? "（已归档）" : ""}
                <small className="ml-2 break-all text-ink3">#{o.id}</small>
              </span>
              <button
                className={button}
                disabled={busy || !memberName.trim() || Boolean(o.archived)}
                onClick={() =>
                  void onPropose({
                    kind: "member_edit",
                    ownerId: o.id,
                    name: memberName,
                  })
                }
                aria-label={`修改成员 ${o.id}`}
              >
                用上方称呼改名
              </button>
              <button
                className={button}
                disabled={busy}
                onClick={() =>
                  void onPropose({
                    kind: "member_archive",
                    ownerId: o.id,
                    archived: !o.archived,
                  })
                }
                aria-label={`归档恢复成员 ${o.id}`}
              >
                {o.archived ? "恢复" : "归档"}
              </button>
            </div>
          ))}
      </div>
    </div>
  );
}
