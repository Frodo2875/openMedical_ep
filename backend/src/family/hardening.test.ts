import {it,expect} from 'vitest';
import {fixture,run} from './test-fixtures';
import {admin,preview,commit} from './service';
import {inspectFamily} from './operations';
import {inspect,getReport} from '../patrol/inspection';
import {listTasks,previewMaintenance,commitMaintenance} from '../patrol/service';
it('unrelated changes no longer invalidate a preview, related ownership still does',()=>{const {db,members}=fixture();try{
 const command={kind:'assign',ownerId:members[1].id,medicineIds:[1],reason:'细粒度校验'};
 const p=preview(db,admin,command);run(db,{kind:'member_create',name:'无关成员'});run(db,{kind:'inventory',ownerId:members[1].id,command:{type:'stock',mode:'inbound',medicineId:7,amount:'1',unit:'片',reason:'无关批次'}});expect(()=>commit(db,admin,p.id,true)).not.toThrow();
 const q=preview(db,admin,{...command,ownerId:members[0].id});run(db,{kind:'assign',ownerId:'public',medicineIds:[1],reason:'相关归属变化'});expect(()=>commit(db,admin,q.id,true)).toThrow(/变化/);
}finally{db.close()}});
it('current tasks project ownership/rename immediately but original report stays unchanged',()=>{const {db,members}=fixture();try{
 const r=inspectFamily(db,admin,members[0].id);const task=listTasks(db,{medicineId:1}).find(t=>t.type==='expired')!;
 run(db,{kind:'assign',ownerId:members[1].id,medicineIds:[1],reason:'移交'});run(db,{kind:'member_edit',ownerId:members[1].id,name:'父亲'});
 const current=listTasks(db,{medicineId:1}).find(t=>t.id===task.id)!;expect(current.details.medicine).toMatchObject({ownerId:members[1].id,ownerName:'父亲'});
 expect(getReport(db,r.id).medicines.find((m:any)=>m.id===1).ownerId).toBe(members[0].id);
}finally{db.close()}});
it('scoped maintenance rejects other owner and ownership changes after preview',()=>{const {db,members}=fixture();try{
 expect(()=>previewMaintenance(db,[{kind:'edit',medicineId:7,patch:{location:'x'}}],undefined,undefined,'http',{ownerId:members[0].id})).toThrow(/范围/);
 const p=previewMaintenance(db,[{kind:'edit',medicineId:1,patch:{location:'x'}}],undefined,undefined,'http',{ownerId:members[0].id});run(db,{kind:'assign',ownerId:members[1].id,medicineIds:[1],reason:'移交'});expect(()=>commitMaintenance(db,p.id,true)).toThrow(/范围|归属/);
}finally{db.close()}});
it('archive hides daily tasks without resolving them; explicit history and restoring retain IDs',()=>{const {db,members}=fixture();try{
 inspect(db);const old=listTasks(db,{ownerId:members[0].id});run(db,{kind:'member_archive',ownerId:members[0].id,archived:true});inspect(db);
 expect(listTasks(db,{ownerId:members[0].id})).toHaveLength(0);const history=listTasks(db,{ownerId:members[0].id,includeArchived:true});expect(history.map(x=>x.id)).toEqual(old.map(x=>x.id));expect(history.every(x=>x.status!=='resolved')).toBe(true);
 expect(()=>previewMaintenance(db,[{kind:'edit',medicineId:1,patch:{location:'x'}}])).toThrow(/范围/);
 run(db,{kind:'member_archive',ownerId:members[0].id,archived:false});expect(listTasks(db,{ownerId:members[0].id}).map(x=>x.id)).toEqual(old.map(x=>x.id));
}finally{db.close()}});
