// Final production + real-model regression for selected product identity; synthetic database only.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {parseEnv} from 'node:util';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
const root=process.cwd(),ai=parseEnv(await readFile('.env.local','utf8')),dir=await mkdtemp(path.join(tmpdir(),'v3-identity-'));
await mkdir('tmp',{recursive:true});
const sock=createServer();sock.listen(0,'127.0.0.1');await once(sock,'listening');const port=sock.address().port;await new Promise(r=>sock.close(r));
const env={...process.env,PORT:String(port),DB_PATH:path.join(dir,'test.db'),AUTH_PASSWORD:'',AUTH_PASSWORD_HASH:'',AI_API_KEY:'',NODE_ENV:'production'};
for(const k of ['HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','http_proxy','https_proxy','all_proxy','NODE_TLS_REJECT_UNAUTHORIZED'])delete env[k];
const server=spawn(process.execPath,['backend/dist/index.js'],{cwd:root,env,stdio:'ignore'}),base=`http://127.0.0.1:${port}/api`,cases=[];
async function api(p,b){const r=await fetch(base+p,{method:b?'POST':'GET',headers:{'Content-Type':'application/json','X-AI-Api-Key':ai.AI_API_KEY,'X-AI-Base-Url':ai.AI_BASE_URL,'X-AI-Model':ai.AI_MODEL},body:b?JSON.stringify(b):undefined,signal:AbortSignal.timeout(120000)});assert.equal(r.status,200);return r.json()}
try{
for(let i=0;i<100;i++){try{await api('/health');break}catch{}await new Promise(r=>setTimeout(r,100))}
const s=await api('/knowledge/search',{identity:{name:'ibuprofen'}}),d=s.data.candidates[0];assert.ok(d);
for(const [text,expected] of [['布洛芬的成分和注意事项','answer'],['这盒药的储存要求','answer'],['青霉素的成分','clarify'],['penicillin的注意事项','clarify']]){const r=await api('/knowledge/ai-chat',{text,documentIds:[d.id]});assert.equal(r.parser,'model');assert.equal(r.data.kind,expected);if(expected==='answer')for(const row of r.data.rows){if(d.fields[row.field])assert.equal(row.cells[0].text,d.fields[row.field]);else assert.equal(row.cells[0].available,false)}cases.push({text,expected,actual:r.data.kind,status:'passed'});console.log('PASS '+text)}
await writeFile('tmp/v3-final-identity-results.json',JSON.stringify({at:new Date().toISOString(),model:ai.AI_MODEL,cases,source:d.url,personalData:'not accessed'},null,2));
}finally{server.kill();await once(server,'exit');await rm(dir,{recursive:true,force:true})}
