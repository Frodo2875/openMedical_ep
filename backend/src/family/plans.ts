import {randomUUID} from 'node:crypto';
import type {SqliteDatabase} from '../db/client';
import {getBatch} from '../inventory/service';
import {InventoryError} from '../inventory/quantity';
import {validDate} from '../patrol/rules';
import {getStoredTimezone} from '../utils/timezone';
import {authorize,owner,medicineOwner,event,type Actor} from './service';
export function localClock(db:SqliteDatabase,now=new Date()){
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:getStoredTimezone(db).timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now),v=(k:string)=>parts.find(x=>x.type===k)!.value;
 const date=`${v('year')}-${v('month')}-${v('day')}`;return {date,time:`${v('hour')}:${v('minute')}`,weekday:new Date(`${date}T12:00:00Z`).getUTCDay()};
}
export function normalizePlan(c:Record<string,any>):Record<string,any>{
 if(c.kind==='plan_status'){if(typeof c.planId!=='string'||!validDate(c.date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(c.time)||!['taken','not_taken','skipped'].includes(c.status))throw new InventoryError('请明确计划、日期、时间及服药状态');return {kind:c.kind,planId:c.planId,date:c.date,time:c.time,status:c.status}}
 if(c.professionalConfirmed!==true)throw new InventoryError('只记录用户已确认的医嘱/药师指导，不自动生成用药方案');
 if(typeof c.ownerId!=='string'||!Number.isSafeInteger(c.medicineId)||typeof c.directions!=='string'||!c.directions.trim()||c.directions.length>500)throw new InventoryError('请明确成员、药品和完整医嘱安排，缺失剂量等信息不得推测');
 if(!validDate(c.startDate)||!validDate(c.endDate)||c.endDate<c.startDate)throw new InventoryError('请提供明确起止日期，不推测疗程');
 if(!Array.isArray(c.times)||!c.times.length||c.times.length>12||c.times.some((t:unknown)=>typeof t!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(t))||new Set(c.times).size!==c.times.length)throw new InventoryError('请提供不重复的明确提醒时间');
 if(!Array.isArray(c.weekdays)||!c.weekdays.length||c.weekdays.some((n:unknown)=>!Number.isInteger(n)||Number(n)<0||Number(n)>6)||new Set(c.weekdays).size!==c.weekdays.length)throw new InventoryError('请明确每周安排，不能自行推测频次');
 if(typeof c.active!=='boolean'||typeof c.reminders!=='boolean'||!Array.isArray(c.channels)||c.channels.some((s:unknown)=>!['email','telegram','discord','feishu'].includes(String(s)))||new Set(c.channels).size!==c.channels.length||c.reminders&&!c.channels.length)throw new InventoryError('请确认计划状态与提醒渠道');
 if(c.kind==='plan_edit'&&typeof c.planId!=='string')throw new InventoryError('请选择计划');
 return {kind:c.kind,...(c.kind==='plan_edit'?{planId:c.planId}:{}),ownerId:c.ownerId,medicineId:c.medicineId,directions:c.directions.trim(),startDate:c.startDate,endDate:c.endDate,times:[...c.times].sort(),weekdays:[...c.weekdays].sort(),professionalConfirmed:true,active:c.active,reminders:c.reminders,channels:c.channels};
}
export function getPlan(db:SqliteDatabase,id:unknown){if(typeof id!=='string')throw new InventoryError('计划ID无效');const row=db.prepare('SELECT * FROM family_plans WHERE id=?').get(id) as any;if(!row)throw new InventoryError('计划不存在',404);return {...row,plan:JSON.parse(row.json)}}
export function plans(db:SqliteDatabase,actor:Actor,ownerId?:string){authorize(actor);if(ownerId)owner(db,ownerId);return (db.prepare(`SELECT p.*,f.name owner_name,f.archived,m.name medicine_name,m.spec,m.quantity FROM family_plans p JOIN family_owners f ON f.id=p.owner_id LEFT JOIN medicines m ON m.id=p.medicine_id ${ownerId?'WHERE p.owner_id=?':''} ORDER BY p.rowid DESC`).all(...(ownerId?[ownerId]:[])) as any[]).map(p=>({...p,plan:JSON.parse(p.json),records:db.prepare('SELECT * FROM family_dose_events WHERE plan_id=? ORDER BY rowid DESC LIMIT 100').all(p.id),deliveries:db.prepare('SELECT * FROM family_deliveries WHERE plan_id=? ORDER BY rowid DESC LIMIT 100').all(p.id)}))}
export function assessPlan(db:SqliteDatabase,c:Record<string,any>){
 if(c.kind==='plan_status'){
  const row=getPlan(db,c.planId),p=row.plan,clock=localClock(db);owner(db,row.owner_id,true);
  if(c.date<p.startDate||c.date>p.endDate||!p.times.includes(c.time)||!p.weekdays.includes(new Date(`${c.date}T12:00:00Z`).getUTCDay())||c.date>clock.date||c.date===clock.date&&c.time>clock.time)throw new InventoryError('只能记录已到期的计划时间，不推测实际服药');
  return `记录 ${owner(db,row.owner_id).name} #${row.owner_id} ${getBatch(db,row.medicine_id).name} #${row.medicine_id} ${c.date} ${c.time}：${({taken:'已服用',not_taken:'未服用',skipped:'跳过'} as Record<string,string>)[c.status]}；不扣库存、不生成补服建议`;
 }
 const member=owner(db,c.ownerId,true);if(member.kind!=='member')throw new InventoryError('服药计划必须对应具体家庭成员');const m=getBatch(db,c.medicineId);if(medicineOwner(db,m.id).id!==member.id)throw new InventoryError('药品必须已归属于该成员，不能从公共归属推断适用人群',409);
 if(c.kind==='plan_edit')getPlan(db,c.planId);
 if(c.reminders)for(const type of c.channels)if(!db.prepare('SELECT 1 FROM notification_channels WHERE channel_type=? AND enabled=1').get(type))throw new InventoryError(`提醒渠道${type}尚未启用，请先配置`);
 return `${c.kind==='plan_edit'?'修改':'创建'}既定医嘱计划：${member.name} #${member.id}，${m.name} #${m.id} ${m.spec||''}；${c.directions}；${c.startDate}至${c.endDate}；周${c.weekdays.join('/')} ${c.times.join('、')}（已存业务时区）；${c.active?'启用':'停用'}；${c.reminders?'发送提醒至'+c.channels.join('、'):'不发送提醒'}。提醒/状态不扣库存，不生成剂量或补服方案。`;
}
export function executePlan(db:SqliteDatabase,actor:Actor,c:Record<string,any>){authorize(actor);assessPlan(db,c);
 if(c.kind==='plan_status'){const p=getPlan(db,c.planId),id=randomUUID();db.prepare('INSERT INTO family_dose_events(id,plan_id,date,time,status,actor) VALUES(?,?,?,?,?,?)').run(id,c.planId,c.date,c.time,c.status,actor.id);event(db,actor,c.kind,{...c,doseEventId:id},p.owner_id,p.medicine_id);return {recordId:id,inventoryChanged:false}}
 const id=c.kind==='plan_create'?randomUUID():c.planId,before=c.kind==='plan_edit'?getPlan(db,id).plan:null;
 if(c.kind==='plan_create')db.prepare('INSERT INTO family_plans(id,owner_id,medicine_id,json,active) VALUES(?,?,?,?,?)').run(id,c.ownerId,c.medicineId,JSON.stringify(c),Number(c.active));
 else db.prepare('UPDATE family_plans SET owner_id=?,medicine_id=?,json=?,active=?,version=version+1 WHERE id=?').run(c.ownerId,c.medicineId,JSON.stringify(c),Number(c.active),id);
 event(db,actor,c.kind,{id,before,after:c},c.ownerId,c.medicineId);return {plan:getPlan(db,id)};
}
