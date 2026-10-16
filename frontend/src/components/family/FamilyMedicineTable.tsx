import type { Medicine } from "../../types";
import type { FamilyMedicine } from "../../types/family";
import { button } from "./styles";
export function FamilyMedicineTable({
  items,
  selected,
  setSelected,
  onKnowledge,
  onInventory,
  onAssignPublic,
  busy = false,
}: {
  items: FamilyMedicine[];
  selected: number[];
  setSelected: (ids: number[]) => void;
  onKnowledge: (m: Medicine) => void;
  onInventory?: (m: Medicine) => void;
  onAssignPublic?: (m: Medicine) => void;
  busy?: boolean;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[620px] text-left text-sm">
        <thead>
          <tr>
            <th>选择</th>
            <th>药品/归属</th>
            <th>规格/库存</th>
            <th>有效期/位置</th>
            <th>资料</th>
          </tr>
        </thead>
        <tbody>
          {items.map((m) => (
            <tr key={m.id} className="border-t border-border">
              <td className="p-2">
                <input
                  aria-label={`选择家庭批次 ${m.id}`}
                  type="checkbox"
                  checked={selected.includes(m.id)}
                  onChange={(e) =>
                    setSelected(
                      e.target.checked
                        ? [...selected, m.id]
                        : selected.filter((id) => id !== m.id),
                    )
                  }
                />
              </td>
              <td className="p-2">
                {m.name} #{m.id}
                <div className="text-ink3">
                  {m.owner_name}{m.owner_archived?"（已归档）":""}
                  {m.owner_archived ? "（已归档）" : ""}
                </div>
              </td>
              <td className="p-2">
                {m.spec || "未填写"} / {m.quantity || "待核实"}
              </td>
              <td className="p-2">
                {m.expires_at || "未知"}
                <div>{m.location || "未填写位置"}</div>
              </td>
              <td>
                <div className="flex flex-wrap gap-2">
                  <button className={button} onClick={() => onKnowledge(m)}>
                    查看知识
                  </button>
                  {onInventory && (
                    <button className={button} onClick={() => onInventory(m)}>
                      库存与流水
                    </button>
                  )}
                  {onAssignPublic &&
                    m.owner_id !== "public" &&
                    !m.owner_archived && (
                      <button
                        className={button}
                        disabled={busy}
                        onClick={() => onAssignPublic(m)}
                      >
                        快速归入公共药箱
                      </button>
                    )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
