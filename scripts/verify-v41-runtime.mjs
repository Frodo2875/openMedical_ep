import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:net';
import {createServer as httpServer,get as httpGet} from 'node:http';
import {EnvHttpProxyAgent,fetch as proxyFetch} from 'undici';
import Database from 'better-sqlite3';
import argon2 from 'argon2';
const dir=await mkdtemp(path.join(tmpdir(),'medkit-v41-runtime-')),checks=[],children=[];
async function check(name,fn){await fn();checks.push({name,status:'passed'});console.log('PASS '+name)}
async function port(){const s=createServer();s.listen(0,'127.0.0.1');await once(s,'listening');const p=s.address().port;await new Promise(r=>s.close(r));return p}
async function launch(extra={}){const p=await port(),env={...process.env,PORT:String(p),HOST:'127.0.0.1',NODE_ENV:'production',DB_PATH:path.join(dir,randomUUID()+'.db'),AUTH_PASSWORD_HASH:'',AUTH_PASSWORD:'',...extra};for(const k of ['HTTP_PROXY','HTTPS_PROXY','http_proxy','https_proxy','ALL_PROXY','all_proxy'])delete env[k];Object.assign(env,extra);const child=spawn(process.execPath,['backend/dist/index.js'],{env,stdio:'ignore'});children.push(child);const base='http://127.0.0.1:'+p;for(let i=0;i<100;i++){try{if((await fetch(base+'/api/health')).ok)return {base,child,db:env.DB_PATH}}catch{}await new Promise(r=>setTimeout(r,50))}throw Error('startup failed')}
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
await check('parallel Argon2 password guesses reserve the rate limit before verification',async()=>{const hash=await argon2.hash(password);const x=await launch({AUTH_PASSWORD_HASH:hash,AUTH_PASSWORD:''});const replies=await Promise.all(Array.from({length:10},()=>fetch(x.base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:'wrong-parallel'})})));assert.equal(replies.filter(r=>r.status===401).length,5);assert.equal(replies.filter(r=>r.status===429).length,5)});
await check('password-free legacy local mode works; family management remains protected',async()=>{const x=await launch();assert.equal((await fetch(x.base+'/api/medicines')).status,200);assert.equal((await fetch(x.base+'/api/family/medicines')).status,409);assert.equal(await new Promise((resolve,reject)=>{httpGet(x.base+'/api/medicines',{headers:{host:'attacker.example'}},r=>{r.resume();resolve(r.statusCode)}).on('error',reject)}),403)});
await check('online backup -> distinct restored database integrity and equality',async()=>{const db=new Database(s.db);db.prepare("INSERT OR REPLACE INTO app_settings(key,value) VALUES('backup_probe','synthetic')").run();const before=db.prepare('SELECT * FROM app_settings ORDER BY key').all();const dest=path.join(dir,'backup.db'),c=spawn(process.execPath,['scripts/backup-database.mjs',s.db,dest],{stdio:'ignore'});assert.equal((await once(c,'exit'))[0],0);const backup=new Database(dest);assert.equal(backup.pragma('integrity_check',{simple:true}),'ok');assert.deepEqual(backup.prepare('SELECT * FROM app_settings ORDER BY key').all(),before);backup.close();db.close()});
await check('NO_PROXY bypasses invalid proxy for actual local request',async()=>{const target=httpServer((q,r)=>r.end('direct'));target.listen(0,'127.0.0.1');await once(target,'listening');const dispatcher=new EnvHttpProxyAgent({httpProxy:'http://127.0.0.1:1',noProxy:'127.0.0.1'});try{assert.equal(await(await proxyFetch('http://127.0.0.1:'+target.address().port,{dispatcher})).text(),'direct')}finally{await dispatcher.close();await new Promise(r=>target.close(r))}});
await check('backend global dispatcher honors NO_PROXY on actual upstream HTTP',async()=>{
 const upstream=httpServer((q,r)=>{r.setHeader('Content-Type','application/json');r.end(JSON.stringify({choices:[{message:{content:JSON.stringify({ok:true,message:'transport probe'})}}]}))});upstream.listen(0,'127.0.0.1');await once(upstream,'listening');try{const x=await launch({HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1',NO_PROXY:'127.0.0.1'});const r=await fetch(x.base+'/api/ai/test',{method:'POST',headers:{'Content-Type':'application/json','X-AI-Api-Key':'synthetic-transport-key','X-AI-Base-Url':'http://127.0.0.1:'+upstream.address().port,'X-AI-Model':'transport-probe'},body:'{}'});assert.equal(r.status,200);assert.equal((await r.json()).data.ok,true)}finally{await new Promise(r=>upstream.close(r))}
});

await check('real HTTP SSE finishes on DONE while provider socket stays open; timeouts show an error',async()=>{
 let hang=false;const sockets=new Set();const upstream=httpServer((q,r)=>{r.writeHead(200,{'Content-Type':'text/event-stream'});if(hang)r.write(': heartbeat\n\n');else r.write('data: '+JSON.stringify({choices:[{delta:{content:'按名称找到布洛芬。\n[[MEDKIT_IDS:1]]'}}]})+'\n\ndata: [DONE]\n\n')});upstream.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s))});upstream.listen(0,'127.0.0.1');await once(upstream,'listening');try{
 const x=await launch({AI_TIMEOUT_MS:'1000'});const send=async(path,body,headers={})=>fetch(x.base+'/api'+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
 const p=(await(await send('/inventory/preview',{command:{type:'create',medicine:{name:'布洛芬',quantity:'10片'}}})).json()).data;await send('/inventory/commit',{proposalId:p.id,confirmed:true});
 const headers={'X-AI-Api-Key':'synthetic-transport-key','X-AI-Base-Url':'http://127.0.0.1:'+upstream.address().port,'X-AI-Model':'transport-probe'};
 const complete=await send('/ai/query-stream',{question:'按名称查找布洛芬记录'},headers);const body=await complete.text();assert.ok(body.includes('"type":"done"'));assert.ok(body.includes('布洛芬'));
 hang=true;const failed=await send('/ai/query-stream',{question:'按名称查找布洛芬记录'},headers);const timeout=await failed.text();assert.ok(timeout.includes('"type":"error"'));assert.ok(timeout.includes('超时'));assert.ok(!timeout.includes('"type":"done"'));
 }finally{for(const s of sockets)s.destroy();await new Promise(r=>upstream.close(r))}
});

}finally{for(const c of children)if(c.exitCode===null){const done=once(c,'exit');c.kill();await done}await rm(dir,{recursive:true,force:true});await mkdir('tmp/v41-runtime',{recursive:true});await writeFile('tmp/v41-runtime/results.json',JSON.stringify({checks,realHttp:true,personalDataAccessed:false},null,2))}
