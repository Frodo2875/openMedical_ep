// Online SQLite backup; never restore over the running user's database.
import Database from 'better-sqlite3';
import {chmod, mkdir, stat} from 'node:fs/promises';
import path from 'node:path';
const [source, destination] = process.argv.slice(2);
if (!source || !destination || path.resolve(source) === path.resolve(destination)) throw Error('Usage: node scripts/backup-database.mjs SOURCE_DB NEW_BACKUP_PATH');
try { await stat(destination); throw Error('Backup destination exists; choose a new path'); } catch(e) { if(e.code!=='ENOENT')throw e; }
await mkdir(path.dirname(path.resolve(destination)),{recursive:true,mode:0o700});
const db = new Database(source,{readonly:true,fileMustExist:true});
try { await db.backup(destination); await chmod(destination,0o600); const backup=new Database(destination,{readonly:true});try { if(backup.pragma('integrity_check',{simple:true})!=='ok')throw Error('Backup integrity check failed'); }finally{backup.close()} console.log('Consistent backup created and verified'); } finally {db.close()}
