import {createHash, randomUUID} from 'node:crypto';
import type {SqliteDatabase} from '../db/client';
import {InventoryError} from '../inventory/quantity';
import {getBatch} from '../inventory/service';
export type Actor = {role:'admin'; id:'household-admin'|'local-mcp'} | {role:'anonymous'; id?:string};
export const admin: Actor={role:'admin',id:'household-admin'};
export interface Owner {id:string;name:string;kind:'member'|'public'|'legacy';archived:number;version:number}
export function authorize(actor:Actor){if(actor?.role!=='admin')throw new InventoryError('没有家庭管理员权限',403)}
export function event(db:SqliteDatabase, actor:Actor,kind:string, json:unknown,ownerId?:string,medicineId?:number){authorize(actor);db.prepare('INSERT INTO family_events(id,kind,actor,owner_id,medicine_id,json) VALUES(?,?,?,?,?,?)').run(randomUUID(),kind,actor.id,ownerId||null,medicineId||null,JSON.stringify(json))}
export function owners(db:SqliteDatabase,actor:Actor){authorize(actor);return db.prepare('SELECT * FROM family_owners ORDER BY kind,id').all() as Owner[]}
export function owner(db:SqliteDatabase,id:unknown,active=false):Owner{
 if(typeof id!=='string')throw new InventoryError('请选择明确归属ID');const r=db.prepare('SELECT * FROM family_owners WHERE id=?').get(id) as Owner|undefined;
 if(!r)throw new InventoryError('归属不存在',404);if(active&&r.archived)throw new InventoryError('成员已归档，不能继续日常操作',409);return r;
}
export function medicines(db:SqliteDatabase,actor:Actor,ownerId?:string){authorize(actor);if(ownerId)owner(db,ownerId);return db.prepare(`SELECT m.*,o.owner_id,f.name owner_name,f.archived owner_archived FROM medicines m JOIN family_ownership o ON o.medicine_id=m.id JOIN family_owners f ON f.id=o.owner_id ${ownerId?'WHERE o.owner_id=?':''} ORDER BY m.id`).all(...(ownerId?[ownerId]:[])) as Array<Record<string,any>>}
export function medicineOwner(db:SqliteDatabase,id:number){getBatch(db,id);const row=db.prepare('SELECT owner_id FROM family_ownership WHERE medicine_id=?').get(id) as {owner_id:string}|undefined;if(!row)throw new InventoryError('药品归属缺失，请重新初始化',409);return owner(db,row.owner_id)}
export function history(db:SqliteDatabase,actor:Actor,ownerId?:string){authorize(actor);if(ownerId)owner(db,ownerId);const rows=db.prepare(`SELECT * FROM family_events ${ownerId?'WHERE owner_id=? OR EXISTS(SELECT 1 FROM json_each(json_extract(family_events.json,\'$.ownerIds\')) WHERE value=?)':''} ORDER BY rowid DESC LIMIT 300`).all(...(ownerId?[ownerId,ownerId]:[])) as Array<{id:string;kind:string;actor:string;owner_id:string|null;medicine_id:number|null;json:string;created_at:string}>;return rows.map(r=>({...r,details:JSON.parse(r.json)}))}
export function snapshot(db:SqliteDatabase){const state=[db.prepare('SELECT id,version,archived FROM family_owners ORDER BY id').all(),db.prepare('SELECT * FROM family_ownership ORDER BY medicine_id').all(),db.prepare('SELECT * FROM inventory_revisions ORDER BY medicine_id').all(), db.prepare('SELECT id,version FROM family_plans ORDER BY id').all(), db.prepare('SELECT id FROM family_dose_events ORDER BY rowid').all()];return createHash('sha256').update(JSON.stringify(state)).digest('hex')}
// Version only the entities this operation depends on; old proposal hashes remain supported.
export function commandSnapshot(db:SqliteDatabase,c:Record<string,any>) {
 const state:unknown[]=[];
 const member=(id:string)=>state.push(db.prepare('SELECT id,name,version,archived FROM family_owners WHERE id=?').get(id)||null);
 const batch=(id:number)=>{state.push(getBatch(db,id));const o=db.prepare('SELECT * FROM family_ownership WHERE medicine_id=?').get(id) as any;state.push(o);if(o)member(o.owner_id)};
 if(c.kind==='member_create')state.push(db.prepare("SELECT id,version FROM family_owners WHERE kind='member' AND name=? COLLATE NOCASE ORDER BY id").all(c.name));
 if(c.ownerId)member(c.ownerId);
 for(const id of c.medicineIds||[])batch(id);
 if(c.medicineId)batch(c.medicineId);
 if(c.kind==='inventory'&&c.command?.medicineId)batch(c.command.medicineId);
 if(c.planId){const p=db.prepare('SELECT * FROM family_plans WHERE id=?').get(c.planId) as any;state.push(p);if(p){member(p.owner_id);batch(p.medicine_id)}if(c.kind==='plan_status')state.push(db.prepare('SELECT id FROM family_dose_events WHERE plan_id=? AND date=? AND time=? ORDER BY rowid').all(c.planId,c.date,c.time));}
 if(c.kind==='member_archive'){state.push(db.prepare('SELECT * FROM family_ownership WHERE owner_id=? ORDER BY medicine_id').all(c.ownerId));state.push(db.prepare('SELECT id,version FROM family_plans WHERE owner_id=? ORDER BY id').all(c.ownerId));}
 return 'deps:'+createHash('sha256').update(JSON.stringify(state)).digest('hex');
}
const str=(v:unknown,max=80)=>{if(typeof v!=='string'||!v.trim()||v.length>max)throw new InventoryError('名称或文本无效');return v.trim()};
export type FamilyCommand={kind:'member_create';name:string;allowDuplicate:boolean}|{kind:'member_edit';ownerId:string;name:string}|{kind:'member_archive';ownerId:string;archived:boolean}|{kind:'assign';ownerId:string;medicineIds:number[];reason:string};
export interface FamilyPreview {id:string;command:Record<string,any>;summary:string;warnings:string[];expiresAt:number;inventory?:unknown[]}
export function normalize(raw:unknown):FamilyCommand {
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new InventoryError('家庭操作格式无效');const x=raw as Record<string,any>;
 if(x.kind==='member_create')return {kind:x.kind,name:str(x.name),allowDuplicate:x.allowDuplicate===true};
 if(x.kind==='member_edit')return {kind:x.kind,ownerId:str(x.ownerId),name:str(x.name)};
 if(x.kind==='member_archive'){if(typeof x.archived!=='boolean')throw new InventoryError('请明确归档状态');return {kind:x.kind,ownerId:str(x.ownerId),archived:x.archived}}
 if(x.kind==='assign'){if(!Array.isArray(x.medicineIds)||x.medicineIds.length<1||x.medicineIds.length>200||x.medicineIds.some((id:unknown)=>!Number.isSafeInteger(id)||Number(id)<1)||new Set(x.medicineIds).size!==x.medicineIds.length)throw new InventoryError('请选择1至200个不重复批次');return {kind:x.kind,ownerId:str(x.ownerId),medicineIds:x.medicineIds,reason:str(x.reason,500)}}
 throw new InventoryError('不支持的家庭操作');
}
export function assess(db:SqliteDatabase,c:FamilyCommand){
 if(c.kind==='member_create'){const duplicates=db.prepare("SELECT id,name,archived FROM family_owners WHERE kind='member' AND name=? COLLATE NOCASE").all(c.name);if(duplicates.length&&!c.allowDuplicate)throw new InventoryError('成员称呼重复，请核对已有ID并明确确认仍创建同名成员',409);return `新建成员：${c.name}（独立系统ID${duplicates.length?'；已明确允许同名':''}）`}
 const target=owner(db,c.ownerId,c.kind!=='member_archive');
 if(c.kind==='member_edit'||c.kind==='member_archive'){if(target.kind!=='member')throw new InventoryError('公共/待分配归属不可改名或归档');return c.kind==='member_edit'?`成员 ${target.name} #${target.id} → ${c.name}`:`${c.archived?'归档':'恢复'}成员 ${target.name} #${target.id}；保留所有药品和历史${c.archived?'，停止提醒':''}`}
 const list=c.medicineIds.map(id=>{const m=getBatch(db,id),o=medicineOwner(db,id);return `${m.name} #${id} ${m.spec||''} ${m.quantity||''} ${m.expires_at||''}：${o.name} #${o.id} → ${target.name} #${target.id}`});return `整批归属调整（不扣库存，不表示服药）：\n${list.join('\n')}`;
}
export function preview(db:SqliteDatabase,actor:Actor,raw:unknown,requestKey?:string):FamilyPreview{authorize(actor);const command=normalize(raw);return makePreview(db,command,()=>({summary:assess(db,command)}),requestKey)}
export function makePreview(db:SqliteDatabase,command:Record<string,any>,assessment:()=>{summary:string;inventory?:unknown[]},requestKey?:string):FamilyPreview{
 if(requestKey!==undefined&&!/^[a-zA-Z0-9_-]{8,128}$/.test(requestKey))throw new InventoryError('幂等标识无效');return db.transaction(()=>{
 const previous=requestKey?db.prepare('SELECT * FROM family_proposals WHERE request_key=?').get(requestKey) as any:undefined;
 if(previous){if(previous.command_json!==JSON.stringify(command))throw new InventoryError('请求标识已绑定其他操作',409);if(previous.cancelled||(!previous.result_json&&previous.expires_at<Date.now()))throw new InventoryError('预览已取消或过期',409);return JSON.parse(previous.preview_json)}
 const a=assessment(),p={id:randomUUID(),command,...a,warnings:['药品归属不表示医学适用人群；确认后执行，取消不执行。'],expiresAt:Date.now()+600000};
 db.prepare('INSERT INTO family_proposals(id,request_key,command_json,expected,preview_json,expires_at) VALUES(?,?,?,?,?,?)').run(p.id,requestKey||null,JSON.stringify(command),commandSnapshot(db,command),JSON.stringify(p),p.expiresAt);return p;
 }).immediate();
}
export function execute(db:SqliteDatabase,actor:Actor,c:FamilyCommand){authorize(actor);assess(db,c);if(c.kind==='member_create'){const id=randomUUID();db.prepare("INSERT INTO family_owners(id,name,kind) VALUES(?,?,'member')").run(id,c.name);event(db,actor,c.kind,{...c,id},id);return {owner:owner(db,id)}}
 if(c.kind==='member_edit'){db.prepare('UPDATE family_owners SET name=?,version=version+1 WHERE id=?').run(c.name,c.ownerId);event(db,actor,c.kind,c,c.ownerId);return {owner:owner(db,c.ownerId)}}
 if(c.kind==='member_archive'){db.prepare('UPDATE family_owners SET archived=?,version=version+1 WHERE id=?').run(Number(c.archived),c.ownerId);event(db,actor,c.kind,c,c.ownerId);return {owner:owner(db,c.ownerId)}}
 for(const id of c.medicineIds){const before=medicineOwner(db,id);db.prepare('UPDATE family_ownership SET owner_id=?,version=version+1 WHERE medicine_id=?').run(c.ownerId,id);event(db,actor,'assign',{before:before.id,after:c.ownerId,ownerIds:[before.id,c.ownerId],reason:c.reason,quantity:getBatch(db,id).quantity},c.ownerId,id)}return {medicines:medicines(db,actor,c.ownerId)};
}
export function commit(db:SqliteDatabase,actor:Actor,id:string,confirmed:unknown,executor=execute){authorize(actor);if(confirmed!==true)throw new InventoryError('未确认，不执行家庭操作',409);return db.transaction(()=>{
 const r=db.prepare('SELECT * FROM family_proposals WHERE id=?').get(id) as any;if(!r)throw new InventoryError('预览不存在',404);if(r.cancelled)throw new InventoryError('预览已取消',409);if(r.result_json)return JSON.parse(r.result_json);if(r.expires_at<Date.now()||r.expected!==(r.expected.startsWith('deps:')?commandSnapshot(db,JSON.parse(r.command_json)):snapshot(db)))throw new InventoryError('数据已变化或预览过期，请重新核对',409);
 const result={...executor(db,actor,JSON.parse(r.command_json)),proposalId:id};db.prepare('UPDATE family_proposals SET result_json=? WHERE id=?').run(JSON.stringify(result),id);return result;
 }).immediate()}
export function cancel(db:SqliteDatabase,actor:Actor,id:string){authorize(actor);const r=db.prepare('SELECT result_json FROM family_proposals WHERE id=?').get(id) as any;if(!r)throw new InventoryError('预览不存在',404);if(r.result_json)throw new InventoryError('已提交，不能取消，请建立更正操作',409);db.prepare('UPDATE family_proposals SET cancelled=1 WHERE id=?').run(id);return {cancelled:true}}
