import { useState } from "react";
import type { Medicine } from "../../types";
import type { FamilyOwner, FamilyMedicine } from "../../types/family";
import { FamilyMedicineTable } from "./FamilyMedicineTable";
import { box, input, button } from "./styles";
interface Props {
  includeArchived: boolean;
  onIncludeArchived: (value: boolean) => void;
  owners: FamilyOwner[];
  rows: FamilyMedicine[];
  scope: string;
  selected: number[];
  setSelected: (ids: number[]) => void;
  busy: boolean;
  onScopeChange: (id: string) => void;
  onExport: () => Promise<void>;
  onRefresh: () => Promise<void>;
  onPropose: (command: unknown) => Promise<void>;
  onKnowledge: (m: Medicine) => void;
  onInventory?: (m: Medicine) => void;
}
export function FamilyOwnership({
  includeArchived,
  onIncludeArchived,
  owners,
  rows,
  scope,
  selected,
  setSelected,
  busy,
  onScopeChange,
  onExport,
  onRefresh,
  onPropose,
  onKnowledge,
  onInventory,
}: Props) {
  const context = { owners };
  const [target, setTarget] = useState("public"),
    [reason, setReason] = useState("家庭管理员核对归属"),
    [amount, setAmount] = useState(""),
    [unit, setUnit] = useState("片");
  const ownerOptions = owners.map((o) => (
    <option key={o.id} value={o.id}>
      {o.name}
      {o.archived ? "（已归档）" : ""} #{o.id}
    </option>
  ));
  return (
    <div className={box}>
      <h3 className="font-semibold">个人与公共药品清单</h3>
      <label className="block text-sm">
        <input
          aria-label="家庭包含归档历史"
          type="checkbox"
          checked={
            includeArchived ||
            Boolean(owners.find((o) => o.id === scope)?.archived)
          }
          disabled={
            busy || Boolean(owners.find((o) => o.id === scope)?.archived)
          }
          onChange={(e) => onIncludeArchived(e.target.checked)}
        />
        包含归档历史（归档不表示异常已解决）
      </label>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
        <label className="min-w-0">
          药箱归属筛选
          <select
            aria-label="家庭归属筛选"
            disabled={busy}
            className={input}
            value={scope}
            onChange={(e) => {
              onScopeChange(e.target.value);
            }}
          >
            <option value="">整个家庭（管理员有权范围）</option>
            {ownerOptions}
          </select>
        </label>
        <button
          className={button}
          disabled={busy}
          onClick={() => void onExport()}
        >
          导出当前家庭清单
        </button>
        <button
          className={button}
          disabled={busy}
          onClick={() => void onRefresh()}
        >
          刷新家庭药箱
        </button>
      </div>
      <FamilyMedicineTable
        items={rows}
        selected={selected}
        setSelected={setSelected}
        onKnowledge={onKnowledge}
        onInventory={onInventory}
        busy={busy}
        onAssignPublic={(m) =>
          void onPropose({
            kind: "assign",
            ownerId: "public",
            medicineIds: [m.id],
            reason: "用户核对快捷归属调整",
          })
        }
      />
      {!rows.length && <p>当前范围没有药品。</p>}
      <div className="grid gap-2 sm:grid-cols-3">
        <label>
          目标归属
          <select
            aria-label="归属调整目标"
            className={input}
            value={target}
            onChange={(e) => setTarget(e.target.value)}
          >
            {context.owners
              .filter((o) => !o.archived)
              .map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name} #{o.id}
                </option>
              ))}
          </select>
        </label>
        <label>
          调整原因
          <input
            aria-label="家庭调整原因"
            className={input}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        <button
          className={button}
          disabled={busy || !selected.length}
          onClick={() =>
            void onPropose({
              kind: "assign",
              ownerId: target,
              medicineIds: selected,
              reason,
            })
          }
        >
          预览整批归属调整（{selected.length}批）
        </button>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <label>
          部分转移数量
          <input
            aria-label="部分转移数量"
            className={input}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        <label>
          原单位
          <input
            aria-label="部分转移单位"
            className={input}
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
          />
        </label>
        <button
          className={button}
          disabled={busy || selected.length !== 1}
          onClick={() =>
            void onPropose({
              kind: "transfer",
              medicineId: selected[0],
              ownerId: target,
              amount,
              unit,
              reason,
            })
          }
        >
          预览部分库存转移
        </button>
      </div>
      <p className="text-sm text-ink3">
        整批调整不改库存；部分转移新建目标批次，不换算、不合并、不表示服药。
      </p>
    </div>
  );
}
