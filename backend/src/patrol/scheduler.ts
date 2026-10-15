import { randomUUID } from 'node:crypto';
import type { SqliteDatabase } from '../db/client';
import { getDb } from '../db/client';
import { getStoredTimezone } from '../utils/timezone';
import { getPatrolConfig } from './database';
import { currentFindings, getTodayStrAt, reconcileTasks } from './reconcile';
import { inspect } from './inspection';
import { listTasks } from './service';
import { sendPatrolMessage } from '../services/notifier';

export function dueSlot(db: SqliteDatabase, now: Date): string | null {
  const config = getPatrolConfig(db);
  if (!config.enabled) return null;
  const timezone = getStoredTimezone(db).timezone, today = getTodayStrAt(db, now);
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour: '2-digit', hourCycle: 'h23' }).format(now));
  const day = new Date(`${today}T00:00:00Z`).getUTCDay();
  if (config.frequency === 'daily' && hour < config.hour) return null;
  if (config.frequency === 'weekly' && day === config.weekday && hour < config.hour) return null;
  const date = new Date(`${today}T00:00:00Z`);
  if (config.frequency === 'weekly') date.setUTCDate(date.getUTCDate() - (day - config.weekday + 7) % 7);
  const version = (db.prepare('SELECT version FROM patrol_config WHERE id=1').get() as { version: number }).version;
  return `${version}:${timezone}:${config.frequency}:${date.toISOString().slice(0, 10)}`;
}
type Sender = (db: SqliteDatabase, channel: string, body: string) => Promise<void>;
export async function deliverReminders(db: SqliteDatabase, now = new Date(), send: Sender = sendPatrolMessage) {
  const config = getPatrolConfig(db), today = getTodayStrAt(db, now);
  if (!config.reminders) return [];
  reconcileTasks(db, currentFindings(db, now).findings, false, now);
  const results: { taskId: string; channel: string; status: string; error?: string }[] = [];
  for (const task of listTasks(db, { status: 'active' })) {
    if (task.status === 'deferred' && task.deferred_until && task.deferred_until > now.toISOString()) continue;
    const interval = config.reminderDays * (task.status === 'verify' ? 2 : 1);
    for (const channel of config.channels) {
      const deliveryId = randomUUID();
      const claimed = db.transaction(() => {
        const current = db.prepare('SELECT status FROM patrol_tasks WHERE id=?').get(task.id) as { status: string };
        if (current.status === 'resolved') return false;
        const last = db.prepare("SELECT attempted_at FROM patrol_deliveries WHERE task_id=? AND channel=? AND status IN ('sent','sending') ORDER BY attempted_at DESC LIMIT 1")
          .get(task.id, channel) as { attempted_at: string } | undefined;
        if (last && (Date.parse(today) - Date.parse(getTodayStrAt(db, new Date(last.attempted_at)))) / 86400000 < interval) return false;
        return db.prepare("INSERT OR IGNORE INTO patrol_deliveries VALUES(?,?,?,?,'sending',?,NULL)").run(deliveryId, task.id, channel, today, now.toISOString()).changes > 0;
      }).immediate();
      if (!claimed) continue;
      try {
        // Recheck after the durable claim, before contacting a transport.
        if ((db.prepare('SELECT status FROM patrol_tasks WHERE id=?').get(task.id) as { status: string }).status === 'resolved') {
          db.prepare("UPDATE patrol_deliveries SET status='cancelled' WHERE id=?").run(deliveryId); continue;
        }
        await send(db, channel, `药箱巡检维护提醒\n${task.details.medicine.name} · 批次#${task.medicine_id}\n${task.details.message}\n状态：${task.status}\n这是药箱管理提醒，不是用药或购买建议。`);
        db.prepare("UPDATE patrol_deliveries SET status='sent' WHERE id=?").run(deliveryId);
        results.push({ taskId: task.id, channel, status: 'sent' });
      } catch (error) {
        const message = error instanceof Error ? error.message : '发送失败';
        db.prepare("UPDATE patrol_deliveries SET status='failed',error=? WHERE id=?").run(message, deliveryId);
        results.push({ taskId: task.id, channel, status: 'failed', error: message });
      }
    }
  }
  return results;
}
export async function patrolTick(db: SqliteDatabase, now = new Date(), send: Sender = sendPatrolMessage) {
  const slot = dueSlot(db, now);
  const report = slot ? inspect(db, 'scheduled', now, slot) : null;
  const deliveries = await deliverReminders(db, now, send);
  return { report, deliveries };
}
let timer: ReturnType<typeof setInterval> | undefined;
let starting: ReturnType<typeof setTimeout> | undefined;
let busy = false;
export function startPatrolScheduler() {
  if (timer) return;
  const tick = async () => {
    if (busy) return; busy = true;
    try { await patrolTick(getDb()); } catch (error) { console.error('[patrol] Scheduled inspection failed:', error instanceof Error ? error.message : 'unknown'); }
    finally { busy = false; }
  };
  timer = setInterval(() => void tick(), 60000); timer.unref();
  starting = setTimeout(() => void tick(), 1500); starting.unref();
}
export function stopPatrolScheduler() { if (timer) clearInterval(timer); if (starting) clearTimeout(starting); timer = undefined; starting = undefined; }
