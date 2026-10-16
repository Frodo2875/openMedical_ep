// Real isolated HTTP service, mixed business I/O, restart and online backup/restore.
// Never reads the user's database or sends notifications/models.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir,writeFile,readFile,rm,chmod} from 'node:fs/promises';
import {createServer} from 'node:net';
import {randomUUID,createHash} from 'node:crypto';
import path from 'node:path';
import Database from 'better-sqlite3';
const hours=Number(process.env.MEDKIT_SOAK_HOURS||24),interval=Number(process.env.MEDKIT_SOAK_INTERVAL_MS||60000),out=path.resolve(process.env.MEDKIT_SOAK_OUTPUT||'tmp/v41-soak');
if(!Number.isFinite(hours)||hours<=0||!Number.isFinite(interval)||interval<1000)throw Error('Invalid soak duration or interval');
await mkdir(out,{recursive:true,mode:0o700});await chmod(out,0o700);const file=path.join(out,'synthetic-'+randomUUID()+'.db'),password=randomUUID(),started=Date.now(),end=started+hours*3600000,checks=[],samples=[];let server,base,cookie='',requests=0,restarted=false,restored=false,interrupted=false;const artifactSha256=createHash('sha256').update(await readFile('backend/dist/index.js')).digest('hex');process.once('SIGTERM',()=>{interrupted=true});process.once('SIGINT',()=>{interrupted=true});
const env={...process.env,NODE_ENV:'production',HOST:'127.0.0.1',AUTH_PASSWORD:password,AUTH_PASSWORD_HASH:'',DB_PATH:file,AI_API_KEY:''};for(const k of ['HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','http_proxy','https_proxy','all_proxy','NODE_TLS_REJECT_UNAUTHORIZED'])delete env[k];
async function start(db=file){const s=createServer();s.listen(0,'127.0.0.1');await once(s,'listening');const port=s.address().port;await new Promise(r=>s.close(r));base='http://127.0.0.1:'+port;server=spawn(process.execPath,['backend/dist/index.js'],{env:{...env,DB_PATH:db,PORT:String(port)},stdio:'ignore'});for(let n=0;n<100;n++){try{if((await fetch(base+'/api/health')).ok)return}catch{}await new Promise(r=>setTimeout(r,50))}throw Error('service failed to start')}
async function stop(){if(server?.exitCode===null){const done=once(server,'exit');server.kill();await done}}
async function api(route,body,method){const t=performance.now(),r=await fetch(base+'/api'+route,{method:method||(body===undefined?'GET':'POST'),headers:{cookie,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(10000)});requests++;assert.equal(r.status,200,route+' '+r.status);const j=await r.json();if(route==='/auth/login')cookie=r.headers.get('set-cookie').split(';')[0];samples.push({path:route,status:r.status,milliseconds:performance.now()-t});return j.data??j}
async function family(command){const p=await api('/family/preview',{command});return api('/family/commit',{proposalId:p.id,confirmed:true})}
async function status(state,error){await writeFile(path.join(out,'status.json'),JSON.stringify({state,artifactSha256,startedAt:new Date(started).toISOString(),plannedEnd:new Date(end).toISOString(),updatedAt:new Date().toISOString(),hoursRequested:hours,elapsedSeconds:(Date.now()-started)/1000,requests,checks,error,syntheticOnly:true,externalNotifications:false,modelCalls:0},null,2));await writeFile(path.join(out,'STATUS.md'),`# V4.1 隔离运行观察\n\n状态：${state}。开始${new Date(started).toISOString()}；计划结束${new Date(end).toISOString()}。\n\n已运行${Math.round((Date.now()-started)/1000)}秒，请求${requests}次。${error?'错误：'+error:'未记录错误。'}\n\n本报告由真实进程自动写入，不是24小时完成声明。详细见status.json。\n`)}
try{
 await start();await api('/auth/login',{password});await api('/settings/timezone',{timezone:'Asia/Shanghai'},'PUT');const member=(await family({kind:'member_create',name:'隔离观察成员'})).owner;
 const med=(await family({kind:'inventory',ownerId:member.id,command:{type:'create',medicine:{name:'隔离观察药',spec:'200mg',quantity:'20片',expires_at:'2000-01-01',location:'合成观察'}}})).medicine;
 const workflow=await api('/family/workflows',{text:'检查隔离观察成员的药箱，再查看隔离观察成员有哪些药',ownerId:member.id});
 const settings=await api('/patrol/settings'),p=await api('/patrol/preview',{actions:[{kind:'config',config:{...settings.config,enabled:true,frequency:'daily',hour:0,reminders:false,channels:[]}}]});await api('/patrol/commit',{proposalId:p.id,confirmed:true});
 await api('/patrol/run',{});let tick=0;await status('running');
 do{
  const t=Date.now();for(let round=0;round<20;round++)await Promise.all(Array.from({length:20},(_,i)=>api(['/medicines','/inventory/history','/family/medicines','/patrol/tasks','/family/workflows'][i%5])));
  for(let n=0;n<20;n++)for(const mode of ['inbound','outbound'])await family({kind:'inventory',ownerId:member.id,command:{type:'stock',medicineId:med.id,mode,amount:'1',unit:'片',reason:'合成稳定性观察'}});
  const db=new Database(file,{readonly:true});try{
   assert.equal(db.pragma('integrity_check',{simple:true}),'ok');assert.deepEqual(db.prepare('SELECT m.id FROM medicines m WHERE m.quantity IS NOT (SELECT e.quantity_after FROM inventory_entries e WHERE e.medicine_id=m.id ORDER BY rowid DESC LIMIT 1)').all(),[]);assert.deepEqual(db.prepare('SELECT signature,count(*) n FROM patrol_tasks WHERE status!=\'resolved\' GROUP BY signature HAVING count(*)>1').all(),[]);
   const times=samples.splice(0).map(x=>x.milliseconds).sort((a,b)=>a-b);let rss;try{rss=Number((await readFile(`/proc/${server.pid}/status`,'utf8')).match(/VmRSS:\s+(\d+)/)?.[1])}catch{}
   checks.push({tick,at:new Date().toISOString(),milliseconds:Date.now()-t,requests,p95:times[Math.ceil(times.length*.95)-1],rssKiB:rss,integrity:'ok',ledgerMismatches:0,quantity:db.prepare('SELECT quantity FROM medicines WHERE id=?').get(med.id).quantity,patrolReports:db.prepare('SELECT count(*) n FROM patrol_reports').get().n});
   if(!restored){const backup=path.join(out,'backup.db');await db.backup(backup);await chmod(backup,0o600);const backupDb=new Database(backup,{readonly:true});try{assert.equal(backupDb.pragma('integrity_check',{simple:true}),'ok')}finally{backupDb.close()}}
  }finally{db.close()}
  if(!restored){const before={meds:await api('/family/medicines'),workflows:await api('/family/workflows'),ledger:await api('/inventory/history')};await stop();await start(path.join(out,'backup.db'));await api('/auth/login',{password});assert.deepEqual(await api('/family/medicines'),before.meds);assert.deepEqual(await api('/family/workflows'),before.workflows);assert.deepEqual(await api('/inventory/history'),before.ledger);assert.equal((await api('/family/workflows/'+workflow.id)).state,'active');await stop();await start();await api('/auth/login',{password});restored=true;restarted=true;checks.push({at:new Date().toISOString(),backupRestoredThroughRealHttp:true,restartPreserved:true});}
  tick++;await status('running');if(Date.now()<end)await new Promise(r=>setTimeout(r,Math.min(interval,Math.max(0,end-Date.now()))));
 }while(Date.now()<end&&!interrupted);
 if(hours>=24&&!interrupted){const db=new Database(file,{readonly:true});try{const dates=new Set(db.prepare("SELECT slot FROM patrol_reports WHERE source='scheduled' AND status='success'").all().map(r=>r.slot?.slice(-10)));assert.ok(dates.size>=2,'24h observation did not record scheduled inspections across business dates');checks.push({scheduledBusinessDates:[...dates]})}finally{db.close()}}
 await status(interrupted?'interrupted':'passed');console.log(interrupted?'INTERRUPTED isolated observation; inspect status.json':'PASS isolated soak, mixed requests, ledger consistency, backup restore and restart');
}catch(e){await status('failed',e.message);throw e}finally{await stop();if(process.env.MEDKIT_SOAK_KEEP_DB!=='1'){for(const name of [file,file+'-wal',file+'-shm',path.join(out,'backup.db'),path.join(out,'backup.db-wal'),path.join(out,'backup.db-shm')])await rm(name,{force:true}).catch(()=>{})}}
