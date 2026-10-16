import {it,expect} from 'vitest';
import Database from 'better-sqlite3';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fixture,run} from './test-fixtures';
import {initializeInventory} from '../inventory/database';
import {initializeFamily} from './database';
import {admin,medicines,history} from './service';
import {getHistory,getBatch} from '../inventory/service';
it('real file restart and online backup restore keep all five members forty records ownership and both audit ledgers',async()=>{const dir=await mkdtemp(path.join(tmpdir(),'medkit-family-'));const {db,members}=fixture();let disk:Database.Database|undefined;
 try{run(db,{kind:'transfer',medicineId:1,ownerId:'public',amount:'3',unit:'片',reason:'确认转移'});const before=history(db,admin),ledger=getHistory(db).total;await db.backup(path.join(dir,'backup.db'));db.close();disk=new Database(path.join(dir,'backup.db'));initializeInventory(disk);initializeFamily(disk);initializeFamily(disk);expect(medicines(disk,admin)).toHaveLength(41);expect(medicines(disk,admin,members[0].id)).toHaveLength(6);expect(getBatch(disk,1).quantity).toBe('17片');expect(history(disk,admin)).toEqual(before);expect(getHistory(disk).total).toBe(ledger);expect(disk.pragma('integrity_check',{simple:true})).toBe('ok');await disk.backup(path.join(dir,'restore.db'));disk.close();disk=new Database(path.join(dir,'restore.db'));initializeInventory(disk);initializeFamily(disk);expect(getBatch(disk,1).quantity).toBe('17片');expect(medicines(disk,admin,'public')).toHaveLength(11)}finally{if(db.open)db.close();disk?.close();await rm(dir,{recursive:true,force:true})}
});
