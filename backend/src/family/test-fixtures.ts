import Database from 'better-sqlite3';
import {schema} from '../db/schema';
import {initializeInventory} from '../inventory/database';
import {initializePatrol} from '../patrol/database';
import {initializeKnowledge} from '../knowledge/database';
import {initializeFamily} from './database';
import {preview,commit,admin} from './service';
import {previewFamily,commitFamily} from './operations';
export function fixture(){const db=new Database(':memory:');db.pragma('foreign_keys=ON');db.exec(schema);initializeInventory(db);initializePatrol(db);initializeKnowledge(db);initializeFamily(db);const members=['妈妈','爸爸','孩子','奶奶','爷爷'].map(name=>commit(db,admin,preview(db,admin,{kind:'member_create',name}).id,true).owner);
 for(let i=0;i<40;i++){const ownerId=i<30?members[Math.floor(i/6)].id:'public';const p=previewFamily(db,admin,{kind:'inventory',ownerId,command:{type:'create',medicine:{name:`演示药${i%6}`,spec:'200mg',quantity:'20片',expires_at:i%6===0?'2000-01-01':'2099-12-31',location:'演示抽屉'}}});commitFamily(db,admin,p.id,true)}return {db,members}}
export const run=(db:Database.Database,c:unknown)=>commitFamily(db,admin,previewFamily(db,admin,c).id,true);
