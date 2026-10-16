import type { familyInspect } from "../../lib/family";
import { box, button } from "./styles";
export function FamilyPatrol({
  busy,
  report,
  onInspect,
  onMaintenance,
}: {
  busy: boolean;
  report?: Awaited<ReturnType<typeof familyInspect>>;
  onInspect: () => Promise<void>;
  onMaintenance: () => void;
}) {
  return (
    <div className={box}>
      <h3 className="font-semibold">成员与家庭巡检</h3>
      <button
        className={button}
        disabled={busy}
        onClick={() => void onInspect()}
      >
        巡检当前家庭范围
      </button>
      <button className={button} onClick={() => onMaintenance()}>
        处理维护任务
      </button>
      {report && (
        <div aria-label="家庭巡检报告">
          <p>
            已检查{report.medicines.length}批，发现{report.findings.length}
            项异常，当前范围待办{report.tasks.length}项。
          </p>
          {report.findings.map((f, i) => (
            <p key={i} className="border-t border-border py-2 text-sm">
              {f.medicine.ownerName} / {f.medicine.name} #{f.medicineId}：
              {f.message}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
