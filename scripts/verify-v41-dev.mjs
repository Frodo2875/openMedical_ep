import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
const dir=await mkdtemp(path.join(tmpdir(),'medkit-dev-')),children=[];
async function port(){const s=createServer();s.listen(0,'127.0.0.1');await once(s,'listening');const p=s.address().port;await new Promise(r=>s.close(r));return p}
const be=await port(),fe=await port(),url='http://127.0.0.1:'+fe,env={...process.env,HOST:'127.0.0.1',PORT:String(be),NODE_ENV:'development',AUTH_PASSWORD:'',AUTH_PASSWORD_HASH:'',DB_PATH:path.join(dir,'dev.db'),AI_API_KEY:'',CORS_ORIGINS:url,MEDKIT_BACKEND_URL:'http://127.0.0.1:'+be};
for(const k of ['HTTP_PROXY','HTTPS_PROXY','http_proxy','https_proxy','ALL_PROXY','all_proxy','NODE_TLS_REJECT_UNAUTHORIZED'])delete env[k];
try{
 children.push(spawn(process.execPath,['node_modules/tsx/dist/cli.mjs','backend/src/index.ts'],{env,stdio:'ignore'}));children.push(spawn(process.execPath,['node_modules/vite/bin/vite.js','frontend','--host','127.0.0.1','--port',String(fe),'--config','frontend/vite.config.ts'],{env,stdio:'ignore'}));
 for(let i=0;i<100;i++){try{if((await fetch(url+'/api/health')).ok)break}catch{}await new Promise(r=>setTimeout(r,100))}
 const page=await fetch(url);assert.equal(page.status,200);assert.ok((await page.text()).includes('OpenMedKit'));
 assert.deepEqual(await(await fetch(url+'/api/health')).json(),{status:'ok'});
 const r=await fetch(url+'/api/inventory/preview',{method:'POST',headers:{origin:url,'Content-Type':'application/json'},body:JSON.stringify({command:{type:'create',medicine:{name:'隔离开发代理药',quantity:'3片'}}})});assert.equal(r.status,200);const p=(await r.json()).data;
 const saved=await fetch(url+'/api/inventory/commit',{method:'POST',headers:{origin:url,'Content-Type':'application/json'},body:JSON.stringify({proposalId:p.id,confirmed:true})});assert.equal(saved.status,200);assert.equal((await(await fetch(url+'/api/medicines')).json()).data.length,1);
 await mkdir('tmp/v41-dev',{recursive:true});await writeFile('tmp/v41-dev/results.json',JSON.stringify({passed:true,actualViteAndTsx:true,frontendProxy:true,customPort:true,originChecked:true,syntheticOnly:true},null,2));console.log('PASS real Vite/tsx development proxy and confirmed inventory');
}finally{for(const c of children)if(c.exitCode===null){const done=once(c,'exit');c.kill();await done}await rm(dir,{recursive:true,force:true})}
