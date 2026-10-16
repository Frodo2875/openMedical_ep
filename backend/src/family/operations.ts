import {getBatch,normalizeCommand,previewOperation,commitOperation,type MedicineInput} from '../inventory/service';
import {readQuantity,toMilli,normalizeUnit,formatQuantity,InventoryError} from '../inventory/quantity';
import type {SqliteDatabase} from '../db/client';
import {inspect} from '../patrol/inspection';
import {listTasks} from '../patrol/service';
import {admin,authorize,owner,medicineOwner,medicines,event,normalize,assess,execute,makePreview,commit as baseCommit, type Actor,type FamilyCommand} from './service';
import {normalizePlan,assessPlan,executePlan} from './plans';
export function previewFamily(db:SqliteDatabase,actor:Actor,raw:unknown,key?:string){
 authorize(actor);if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new InventoryError('家庭操作格式无效');const c=raw as Record<string,any>;
 if(c.kind==='transfer'){
  if(!Number.isSafeInteger(c.medicineId)||c.medicineId<1||typeof c.reason!=='string'||!c.reason.trim()||c.reason.length>500)throw new InventoryError('请明确转移批次和原因');
  const command={kind:'transfer',medicineId:c.medicineId,ownerId:String(c.ownerId),amount:String(c.amount),unit:normalizeUnit(c.unit),reason:c.reason.trim()};
  if(toMilli(command.amount)<=0)throw new InventoryError('转移数量必须大于零');
  return makePreview(db,command,()=>{
   const source=medicineOwner(db,c.medicineId),target=owner(db,command.ownerId,true),m=getBatch(db,c.medicineId);owner(db,source.id,true);
   if(source.id===target.id)throw new InventoryError('目标与来源相同');
   const outbound=previewOperation(db,{type:'stock',mode:'outbound',medicineId:m.id,amount:command.amount,unit:command.unit,reason:`家庭部分转移：${command.reason}`},'family');
   const inbound=previewOperation(db,{type:'create',medicine:{...m,quantity:formatQuantity(toMilli(command.amount),command.unit)}},'family');
   return {summary:`部分库存转移：${source.name} #${source.id} → ${target.name} #${target.id}\n${m.name} #${m.id} ${m.spec||''} ${m.expires_at||''}；转移${command.amount}${command.unit}，原库存${m.quantity} → ${outbound.after}；新建目标批次，不合并，不表示服药。`,inventory:[outbound,inbound]};
  },key);
 }
 if(c.kind==='inventory'){
  const command={kind:'inventory',command:normalizeCommand(c.command),ownerId:String(c.ownerId||'legacy')};
  return makePreview(db,command,()=>{owner(db,command.ownerId,true);const child=previewOperation(db,command.command,'family');if('medicineId'in child.command){const o=medicineOwner(db,child.command.medicineId);owner(db,o.id,true);if(o.id!==command.ownerId)throw new InventoryError('药品归属与当前选择不一致',409)}return {summary:`${owner(db,command.ownerId).name}：${child.summary}`,inventory:[child]}},key);
 }
 if(['plan_create','plan_edit','plan_status'].includes(c.kind)){const command=normalizePlan(c);return makePreview(db,command,()=>({summary:assessPlan(db,command)}),key)}
 const command=normalize(c);return makePreview(db,command,()=>({summary:assess(db,command)}),key);
}
export function commitFamily(db:SqliteDatabase,actor:Actor,id:string,confirmed:unknown){return baseCommit(db,actor,id,confirmed,((database:SqliteDatabase,who:Actor,c:Record<string,any>)=>{
 authorize(who);
 if(c.kind==='transfer'){
  const source=medicineOwner(database,c.medicineId),target=owner(database,c.ownerId,true);owner(database,source.id,true);if(source.id===target.id)throw new InventoryError('归属已变化',409);
  const p=JSON.parse((database.prepare('SELECT preview_json FROM family_proposals WHERE id=?').get(id) as any).preview_json);
  const out=commitOperation(database,p.inventory[0].id,true),incoming=commitOperation(database,p.inventory[1].id,true),newId=incoming.medicine!.id;
  database.prepare('UPDATE family_ownership SET owner_id=?,version=version+1 WHERE medicine_id=?').run(target.id,newId);
  event(database,who,'transfer',{sourceMedicineId:c.medicineId,targetMedicineId:newId,ownerIds:[source.id,target.id],amount:c.amount,unit:c.unit,reason:c.reason,inventoryEntries:[...out.entries,...incoming.entries].map(e=>e.id)},target.id,c.medicineId);
  return {source:out.medicine,target:incoming.medicine,targetOwnerId:target.id};
 }
 if(c.kind==='inventory'){
  owner(database,c.ownerId,true);if('medicineId'in c.command&&medicineOwner(database,c.command.medicineId).id!==c.ownerId)throw new InventoryError('药品归属已变化',409);
  const p=JSON.parse((database.prepare('SELECT preview_json FROM family_proposals WHERE id=?').get(id) as any).preview_json);
  const r=commitOperation(database,p.inventory[0].id,true);if(c.command.type==='create'||c.command.type==='import')for(const medicineId of c.command.type==='create'?[r.medicine!.id]:r.entries.map(e=>e.medicine_id))database.prepare('UPDATE family_ownership SET owner_id=?,version=version+1 WHERE medicine_id=?').run(c.ownerId,medicineId);
  event(database,who,'inventory',{command:c.command,inventoryEntries:r.entries.map(e=>e.id),ownerIds:[c.ownerId]},c.ownerId,r.medicine?.id||c.command.medicineId);return r;
 }
 if(['plan_create','plan_edit','plan_status'].includes(c.kind))return executePlan(database,who,c);
 return execute(database,who,c as FamilyCommand);
 }) as typeof execute)}
export function inspectFamily(db:SqliteDatabase,actor:Actor,ownerId?:string,now=new Date()){
 authorize(actor);if(ownerId)owner(db,ownerId,true);const list=medicines(db,actor,ownerId).filter(m=>!m.owner_archived);
 const report=inspect(db,'manual',now,undefined,list.map(m=>m.id));
 return {...report,scope:ownerId||'all',tasks:listTasks(db,{status:'active'}).filter(t=>list.some(m=>m.id===t.medicine_id))};
}
export function familyCsv(db:SqliteDatabase,actor:Actor,ownerId?:string,includeArchived=true){const rows=medicines(db,actor,ownerId).filter(m=>ownerId||includeArchived||!m.owner_archived),fields=['owner_id','owner_name','id','name','brand','spec','quantity','expires_at','location'];const cell=(v:unknown)=>`"${String(v??'').replace(/^[=+@-]/,"'$&").replace(/"/g,'""')}"`;return '\uFEFF'+[fields.map(cell).join(','),...rows.map(m=>fields.map(k=>cell(m[k])).join(','))].join('\r\n')}
