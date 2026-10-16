import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:net';
import {createServer as httpServer} from 'node:http';
import {EnvHttpProxyAgent,fetch as proxyFetch} from 'undici';
import Database from 'better-sqlite3';
const dir=await mkdtemp(path.join(tmpdir(),'medkit-v41-runtime-')),checks=[],children=[];
async function check(name,fn){await fn();checks.push({name,status:'passed'});console.log('PASS '+name)}
async function port(){const s=createServer();s.listen(0,'127.0.0.1');await once(s,'listening');const p=s.address().port;await new Promise(r=>s.close(r));return p}
async function launch(extra={}){const p=await port(),env={...process.env,PORT:String(p),HOST:'127.0.0.1',NODE_ENV:'production',DB_PATH:path.join(dir,randomUUID()+'.db'),AUTH_PASSWORD_HASH:'',AUTH_PASSWORD:'',...extra};for(const k of ['HTTP_PROXY','HTTPS_PROXY','http_proxy','https_proxy','ALL_PROXY','all_proxy'])delete env[k];const child=spawn(process.execPath,['backend/dist/index.js'],{env,stdio:'ignore'});children.push(child);const base='http://127.0.0.1:'+p;for(let i=0;i<100;i++){try{if((await fetch(base+'/api/health')).ok)return {base,child,db:env.DB_PATH}}catch{}await new Promise(r=>setTimeout(r,50))}throw Error('startup failed')}
try{
const password=randomUUID(),s=await launch({AUTH_PASSWORD:password});
await check('anonymous, origin and private static boundaries',async()=>{
assert.equal((await fetch(s.base+'/api/medicines')).status,401);
for(const p of ['/.env','/.git/config','/%2eenv','/assets/%2e%2e/.env'])assert.notEqual((await fetch(s.base+p)).status,200,p);
assert.equal((await fetch(s.base+'/api/auth/login',{method:'POST',headers:{origin:'https://evil.example','Content-Type':'application/json'},body:JSON.stringify({password})})).status,403);
});
await check('login -> logout immediately revokes API access; forwarded identity cannot bypass',async()=>{
const r=await fetch(s.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password})});assert.equal(r.status,200);const cookie=r.headers.get('set-cookie').split(';')[0];assert.equal((await fetch(s.base+'/api/medicines',{headers:{cookie}})).status,200);await fetch(s.base+'/api/auth/logout',{method:'POST',headers:{cookie}});assert.equal((await fetch(s.base+'/api/medicines',{headers:{cookie,'X-Forwarded-For':'127.0.0.1'}})).status,401);
});
await check('real HTTP login throttling cannot be bypassed with forwarded IP',async()=>{for(let n=0;n<5;n++)assert.equal((await fetch(s.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json','X-Forwarded-For':'10.0.0.'+n},body:'{"password":"wrong"}'})).status,401);assert.equal((await fetch(s.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password})})).status,429)});
await check('password-free legacy local mode works; family management remains protected',async()=>{const x=await launch();assert.equal((await fetch(x.base+'/api/medicines')).status,200);assert.equal((await fetch(x.base+'/api/family/medicines')).status,409)});
await check('online backup -> distinct restored database integrity and equality',async()=>{const db=new Database(s.db);db.prepare("INSERT OR REPLACE INTO app_settings(key,value) VALUES('backup_probe','synthetic')").run();const before=db.prepare('SELECT * FROM app_settings ORDER BY key').all();const dest=path.join(dir,'backup.db'),c=spawn(process.execPath,['scripts/backup-database.mjs',s.db,dest],{stdio:'ignore'});assert.equal((await once(c,'exit'))[0],0);const backup=new Database(dest);assert.equal(backup.pragma('integrity_check',{simple:true}),'ok');assert.deepEqual(backup.prepare('SELECT * FROM app_settings ORDER BY key').all(),before);backup.close();db.close()});
await check('NO_PROXY bypasses invalid proxy for actual local request',async()=>{const target=httpServer((q,r)=>r.end('direct'));target.listen(0,'127.0.0.1');await once(target,'listening');const dispatcher=new EnvHttpProxyAgent({httpProxy:'http://127.0.0.1:1',noProxy:'127.0.0.1'});try{assert.equal(await(await proxyFetch('http://127.0.0.1:'+target.address().port,{dispatcher})).text(),'direct')}finally{await dispatcher.close();await new Promise(r=>target.close(r))}});
}finally{for(const c of children)if(c.exitCode===null){const done=once(c,'exit');c.kill();await done}await rm(dir,{recursive:true,force:true});await mkdir('tmp/v41-runtime',{recursive:true});await writeFile('tmp/v41-runtime/results.json',JSON.stringify({checks,realHttp:true,personalDataAccessed:false},null,2))}
