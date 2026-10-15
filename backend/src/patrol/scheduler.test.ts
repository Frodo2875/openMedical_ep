import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { schema } from '../db/schema';
import { initializeInventory } from '../inventory/database';
import { defaultConfig, initializePatrol } from './database';
import { patrolTick, dueSlot, deliverReminders } from './scheduler';
import { inspect } from './inspection';
import { listTasks } from './service';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
let db: Database.Database;
const now = new Date('2026-10-15T04:00:00Z');
beforeEach(() => {
  db = new Database(':memory:'); db.exec(schema); initializeInventory(db); initializePatrol(db);
  db.exec("INSERT INTO app_settings VALUES('timezone','Asia/Shanghai'); INSERT INTO medicines(name,spec,quantity,expires_at) VALUES('测试药','1g','20片','2020-01-01')");
});
afterEach(() => db.close());
const config = (patch: object) => db.prepare('UPDATE patrol_config SET value=?').run(JSON.stringify({ ...defaultConfig, ...patch }));
describe('durable scheduler and reminders', () => {
  it('persists cycle and delivery claims across separate connections and restart', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'medkit-v2-scheduler-'));
    const open = () => { const c = new Database(path.join(dir, 'test.db')); c.exec(schema); initializeInventory(c); initializePatrol(c); return c; };
    const first = open(), second = open();
    let restarted: Database.Database | undefined;
    try {
      first.exec("INSERT INTO app_settings VALUES('timezone','Asia/Shanghai'); INSERT INTO medicines(name,spec,quantity,expires_at) VALUES('测试药','1g','20片','2020-01-01')");
      first.prepare('UPDATE patrol_config SET value=?').run(JSON.stringify({ ...defaultConfig, enabled: true, reminders: true, channels: ['feishu'] }));
      const send = vi.fn(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
      const a = await Promise.all([patrolTick(first, now, send), patrolTick(second, now, send)]);
      expect(a[0].report?.id).toBe(a[1].report?.id); expect(send).toHaveBeenCalledTimes(1);
      first.close(); second.close(); restarted = open();
      expect((await patrolTick(restarted, now, send)).report?.id).toBe(a[0].report?.id);
      expect(send).toHaveBeenCalledTimes(1); expect(listTasks(restarted)).toHaveLength(1);
    } finally { if (first.open) first.close(); if (second.open) second.close(); restarted?.close(); rmSync(dir, { recursive: true, force: true }); }
  });
  it.each(Array.from({ length: 30 }, (_, i) => [i, i % 2 ? 'weekly' : 'daily'] as const))('schedule scenario %i %s executes once across three ticks', async (i, frequency) => {
    const time = new Date(now); time.setUTCDate(time.getUTCDate() + i);
    config({ enabled: true, frequency, hour: 9, weekday: time.getUTCDay() });
    const a = await patrolTick(db, time), b = await patrolTick(db, time), c = await patrolTick(db, time);
    expect(a.report?.id).toBe(b.report?.id); expect(c.report?.id).toBe(a.report?.id);
    expect(listTasks(db)).toHaveLength(1); expect(db.prepare('SELECT count(*) n FROM patrol_reports').get()).toEqual({ n: 1 });
  });
  it('respects disabled/default, local hour and weekly cycle', () => {
    expect(dueSlot(db, now)).toBeNull(); config({ enabled: true, hour: 13 }); expect(dueSlot(db, now)).toBeNull();
    config({ enabled: true, frequency: 'weekly', weekday: 1, hour: 9 });
    expect(dueSlot(db, now)).toContain('2026-10-12');
    expect(dueSlot(db, new Date('2026-10-18T04:00:00Z'))).toBe(dueSlot(db, now));
    expect(dueSlot(db, new Date('2026-10-19T04:00:00Z'))).not.toBe(dueSlot(db, now));
  });
  it('deduplicates reminders including concurrent asynchronous send attempts', async () => {
    config({ reminders: true, channels: ['feishu'], reminderDays: 7 }); inspect(db, 'manual', now);
    const send = vi.fn(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    await Promise.all([deliverReminders(db, now, send), deliverReminders(db, now, send)]);
    await deliverReminders(db, new Date('2026-10-16T04:00:00Z'), send); expect(send).toHaveBeenCalledTimes(1);
    await deliverReminders(db, new Date('2026-10-22T04:00:00Z'), send); expect(send).toHaveBeenCalledTimes(2);
  });
  it('notification failure preserves report/tasks and is not retried within the same day', async () => {
    config({ enabled: true, reminders: true, channels: ['feishu'] });
    const send = vi.fn(async () => { throw new Error('transport unavailable'); });
    const result = await patrolTick(db, now, send); expect(result.report?.status).toBe('success'); expect(result.deliveries[0].status).toBe('failed');
    await patrolTick(db, now, send); expect(send).toHaveBeenCalledTimes(1); expect(listTasks(db)).toHaveLength(1);
  });
  it('never reminds resolved or still-deferred tasks and slows verification reminders', async () => {
    config({ reminders: true, channels: ['feishu'], reminderDays: 7 }); inspect(db, 'manual', now);
    db.prepare("UPDATE patrol_tasks SET status='deferred',deferred_until=?").run('2026-11-01T00:00:00Z');
    const send = vi.fn(async () => {}); await deliverReminders(db, now, send); expect(send).not.toHaveBeenCalled();
    db.exec("UPDATE patrol_tasks SET status='verify',deferred_until=NULL"); await deliverReminders(db, now, send);
    await deliverReminders(db, new Date('2026-10-22T04:00:00Z'), send); expect(send).toHaveBeenCalledTimes(1);
    db.exec("UPDATE medicines SET expires_at='2099-01-01'"); await deliverReminders(db, new Date('2026-10-30T04:00:00Z'), send);
    expect(send).toHaveBeenCalledTimes(1); expect(listTasks(db)[0].status).toBe('resolved');
  });
});
