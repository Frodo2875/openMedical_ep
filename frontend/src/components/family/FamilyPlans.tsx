import { useState, useEffect } from "react";
import type {
  FamilyOwner,
  FamilyPlan,
  FamilyMedicine,
} from "../../types/family";
import { familyMedicines } from "../../lib/family";
import { box, input, button } from "./styles";
export function FamilyPlans({
  owners,
  plans,
  busy,
  onPropose,
  onOwnerChange,
}: {
  onOwnerChange?: (id: string) => void;
  owners: FamilyOwner[];
  plans: FamilyPlan[];
  busy: boolean;
  onPropose: (command: unknown) => Promise<void>;
}) {
  const [planOwner, setPlanOwner] = useState(""),
    [planMedicine, setPlanMedicine] = useState(""),
    [planRows, setPlanRows] = useState<FamilyMedicine[]>([]),
    [editPlan, setEditPlan] = useState("");
  const [directions, setDirections] = useState(""),
    [startDate, setStartDate] = useState(""),
    [endDate, setEndDate] = useState(""),
    [times, setTimes] = useState(""),
    [weekdays, setWeekdays] = useState("daily"),
    [professional, setProfessional] = useState(false),
    [active, setActive] = useState(true),
    [reminders, setReminders] = useState(false),
    [channel, setChannel] = useState("email");
  const [statusPlan, setStatusPlan] = useState(""),
    [statusDate, setStatusDate] = useState(""),
    [statusTime, setStatusTime] = useState(""),
    [doseStatus, setDoseStatus] = useState("taken");
  useEffect(() => {
    let cancelled = false;
    const old = plans.find(
      (p) => p.id === editPlan && p.owner_id === planOwner,
    );
    setPlanMedicine(old ? String(old.medicine_id) : "");
    if (planOwner)
      void familyMedicines(planOwner)
        .then((rows) => {
          if (!cancelled) setPlanRows(rows);
        })
        .catch(() => {
          if (!cancelled) setPlanRows([]);
        });
    else setPlanRows([]);
    return () => {
      cancelled = true;
    };
  }, [planOwner, editPlan]);
  function edit(p: FamilyPlan) {
    setEditPlan(p.id);
    setPlanOwner(p.owner_id);
    setPlanMedicine(String(p.medicine_id));
    setDirections(p.plan.directions);
    setStartDate(p.plan.startDate);
    setEndDate(p.plan.endDate);
    setTimes(p.plan.times.join(","));
    setWeekdays(p.plan.weekdays.join(","));
    setProfessional(false);
    setActive(Boolean(p.active));
    setReminders(p.plan.reminders);
    setChannel(p.plan.channels[0] || "email");
  }
  const members = owners.filter((o) => o.kind === "member" && !o.archived);
  return (
    <div className={box}>
      <h3 className="font-semibold">既定医嘱计划</h3>
      <p className="text-sm text-ink3">
        只记录已经明确的医嘱/药师安排。选择计划成员会同步当前药箱范围；空缺不推测，服药记录不自动扣库存。
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          计划成员
          <select
            aria-label="计划成员"
            className={input}
            value={planOwner}
            disabled={busy}
            onChange={(e) => {
              setPlanOwner(e.target.value);
              if (e.target.value) onOwnerChange?.(e.target.value);
            }}
          >
            <option value="">请选择</option>
            {members.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name} #{o.id}
              </option>
            ))}
          </select>
        </label>
        <label>
          计划药品
          <select
            aria-label="计划药品"
            className={input}
            value={planMedicine}
            onChange={(e) => setPlanMedicine(e.target.value)}
          >
            <option value="">请选择已归属批次</option>
            {planRows.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} #{m.id} {m.spec}
              </option>
            ))}
          </select>
        </label>
        <label>
          开始日期
          <input
            aria-label="计划开始日期"
            className={input}
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
          />
        </label>
        <label>
          结束日期
          <input
            aria-label="计划结束日期"
            className={input}
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
          />
        </label>
        <label>
          明确时间（HH:mm，逗号分隔）
          <input
            aria-label="计划时间"
            className={input}
            value={times}
            onChange={(e) => setTimes(e.target.value)}
            placeholder="08:00,20:00"
          />
        </label>
        <label>
          星期安排
          <select
            aria-label="计划星期"
            className={input}
            value={weekdays}
            onChange={(e) => setWeekdays(e.target.value)}
          >
            <option value="daily">每天</option>
            <option value="1,2,3,4,5">周一至周五</option>
            <option value="0,6">周末</option>
            {weekdays !== "daily" &&
              weekdays !== "1,2,3,4,5" &&
              weekdays !== "0,6" && (
                <option value={weekdays}>原计划：{weekdays}</option>
              )}
          </select>
        </label>
      </div>
      <label>
        已确认的医嘱原文
        <textarea
          aria-label="既定医嘱原文"
          className={input}
          value={directions}
          onChange={(e) => setDirections(e.target.value)}
        />
      </label>
      <div className="flex flex-wrap gap-3">
        <label>
          <input
            aria-label="已确认专业指导"
            type="checkbox"
            checked={professional}
            onChange={(e) => setProfessional(e.target.checked)}
          />
          已核对医嘱/药师安排及所有计划字段
        </label>
        <label>
          <input
            type="checkbox"
            checked={active}
            onChange={(e) => setActive(e.target.checked)}
          />
          计划启用
        </label>
        <label>
          <input
            aria-label="启用计划提醒"
            type="checkbox"
            checked={reminders}
            onChange={(e) => setReminders(e.target.checked)}
          />
          发送定时提醒
        </label>
        <select
          aria-label="计划提醒渠道"
          className={input + " max-w-44"}
          value={channel}
          onChange={(e) => setChannel(e.target.value)}
        >
          {["email", "telegram", "discord", "feishu"].map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </div>
      <button
        className={button}
        disabled={busy}
        onClick={() =>
          void onPropose({
            kind: editPlan ? "plan_edit" : "plan_create",
            ...(editPlan ? { planId: editPlan } : {}),
            ownerId: planOwner,
            medicineId: Number(planMedicine),
            directions,
            startDate,
            endDate,
            times: times
              .split(/[,，]/)
              .map((t) => t.trim())
              .filter(Boolean),
            weekdays:
              weekdays === "daily"
                ? [0, 1, 2, 3, 4, 5, 6]
                : weekdays.split(",").map(Number),
            professionalConfirmed: professional,
            active,
            reminders,
            channels: reminders ? [channel] : [],
          })
        }
      >
        {editPlan ? "预览计划修改" : "预览既定计划"}
      </button>
      {editPlan && (
        <button
          className={button}
          onClick={() => {
            setEditPlan("");
            setProfessional(false);
          }}
        >
          取消编辑，改为新建
        </button>
      )}
      <div aria-label="已保存服药计划">
        {plans.map((p) => (
          <article key={p.id} className="border-t border-border pt-3 text-sm">
            <p>
              {p.owner_name} / {p.medicine_name} #{p.medicine_id}：
              {p.plan.directions}
            </p>
            <p>
              {p.plan.startDate}至{p.plan.endDate} {p.plan.times.join("、")}；
              {p.archived
                ? "成员已归档，停止提醒"
                : p.active
                  ? "计划启用"
                  : "计划停用"}
            </p>
            <button
              className={button}
              disabled={Boolean(p.archived)}
              onClick={() => edit(p)}
            >
              编辑既定计划
            </button>
            <p>
              服药记录{p.records.length}条；提醒记录{p.deliveries.length}条
            </p>
            {p.records.map((r) => (
              <p key={r.id}>
                {r.date} {r.time}：
                {{ taken: "已服用", not_taken: "未服用", skipped: "跳过" }[
                  r.status
                ] || r.status}
              </p>
            ))}
            {p.deliveries.map((d) => (
              <p key={d.id}>
                {d.date} {d.time} {d.channel}：
                {{
                  sent: "已发送",
                  failed: "发送失败",
                  sending: "发送中",
                  pending: "待发送",
                }[d.status] || d.status}
                {d.error ? "；" + d.error : ""}
              </p>
            ))}
          </article>
        ))}
      </div>
      <h4 className="font-semibold">明确记录服药状态</h4>
      <div className="grid gap-2 sm:grid-cols-2">
        <select
          aria-label="服药记录计划"
          className={input}
          value={statusPlan}
          onChange={(e) => setStatusPlan(e.target.value)}
        >
          <option value="">请选择</option>
          {plans
            .filter((p) => !p.archived)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.owner_name} / {p.medicine_name}
              </option>
            ))}
        </select>
        <input
          aria-label="服药记录日期"
          className={input}
          type="date"
          value={statusDate}
          onChange={(e) => setStatusDate(e.target.value)}
        />
        <input
          aria-label="服药记录时间"
          className={input}
          type="time"
          value={statusTime}
          onChange={(e) => setStatusTime(e.target.value)}
        />
        <select
          aria-label="服药记录状态"
          className={input}
          value={doseStatus}
          onChange={(e) => setDoseStatus(e.target.value)}
        >
          <option value="taken">已服用</option>
          <option value="not_taken">未服用</option>
          <option value="skipped">跳过</option>
        </select>
      </div>
      <button
        className={button}
        disabled={busy}
        onClick={() =>
          void onPropose({
            kind: "plan_status",
            planId: statusPlan,
            date: statusDate,
            time: statusTime,
            status: doseStatus,
          })
        }
      >
        预览服药状态记录
      </button>
    </div>
  );
}
