import {randomUUID} from 'node:crypto';
import type {SqliteDatabase} from '../db/client';
import {getDb} from '../db/client';
import {sendPatrolMessage} from '../services/notifier';
import {localClock} from './plans';
import {hasFamilyData} from './access';
import {isAuthEnabled} from '../auth/password';
export type ReminderSender=(db:SqliteDatabase,channel:string,text:string)=>Promise<void>;
let running=false,interval:ReturnType<typeof setInterval>|undefined,startup:ReturnType<typeof setTimeout>|undefined;
export async function tickFamilyReminders(db:SqliteDatabase,now=new Date(),send:ReminderSender=(db,c,text)=>sendPatrolMessage(db,c,text,'既定服药计划提醒 — OpenMedKit')){
 const clock=localClock(db,now),outcomes:{planId:string;channel:string;status:string}[]=[];
 const rows=db.prepare(`SELECT p.*,m.name medicine_name,f.name owner_name FROM family_plans p JOIN family_owners f ON f.id=p.owner_id JOIN medicines m ON m.id=p.medicine_id JOIN family_ownership o ON o.medicine_id=m.id WHERE p.active=1 AND f.archived=0 AND o.owner_id=p.owner_id`).all() as any[];
 for(const row of rows){const p=JSON.parse(row.json);if(!p.reminders||clock.date<p.startDate||clock.date>p.endDate||!p.weekdays.includes(clock.weekday)||!p.times.includes(clock.time))continue;
  for(const channel of p.channels){
   const claimed=db.transaction(()=>{
    // A user-recorded status suppresses a reminder for the same occurrence.
    if(db.prepare('SELECT 1 FROM family_dose_events WHERE plan_id=? AND date=? AND time=?').get(row.id,clock.date,clock.time))return false;
    db.prepare("INSERT OR IGNORE INTO family_deliveries(id,plan_id,date,time,channel,status) VALUES(?,?,?,?,?,'pending')").run(randomUUID(),row.id,clock.date,clock.time,channel);
    const d=db.prepare('SELECT * FROM family_deliveries WHERE plan_id=? AND date=? AND time=? AND channel=?').get(row.id,clock.date,clock.time,channel) as any;
    if(d.status==='sent'||d.status==='sending'&&Date.parse(d.last_attempt)>now.getTime()-120000||d.last_attempt&&Date.parse(d.last_attempt)>now.getTime()-30000)return false;
    db.prepare("UPDATE family_deliveries SET status='sending',attempts=attempts+1,last_attempt=?,error=NULL WHERE id=?").run(now.toISOString(),d.id);return d.id;
   }).immediate();
   if(!claimed)continue;
   try{await send(db,channel,`既定医嘱提醒\n${row.owner_name}：${row.medicine_name}\n${clock.date} ${clock.time}\n${p.directions}\n仅提醒用户已确认计划；发送不代表服药，不扣库存，漏服请咨询医生或药师。`);db.prepare("UPDATE family_deliveries SET status='sent',error=NULL WHERE id=?").run(claimed);outcomes.push({planId:row.id,channel,status:'sent'})}
   catch{db.prepare("UPDATE family_deliveries SET status='failed',error='渠道发送失败，请核实配置；未记录实际服药' WHERE id=?").run(claimed);outcomes.push({planId:row.id,channel,status:'failed'})}
  }
 }return outcomes;
}
export function startFamilyScheduler(){if(interval)return;const tick=async()=>{if(running)return;running=true;try{const db=getDb();if(hasFamilyData(db)&&isAuthEnabled())await tickFamilyReminders(db)}catch{console.warn('[family] Reminder tick failed; inspect configured transport')}finally{running=false}};interval=setInterval(()=>void tick(),30000);interval.unref();startup=setTimeout(()=>void tick(),5000);startup.unref()}
export function stopFamilyScheduler(){if(interval)clearInterval(interval);if(startup)clearTimeout(startup);interval=undefined;startup=undefined}
