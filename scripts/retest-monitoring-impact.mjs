import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseEnv } from 'node:util';
import Database from 'better-sqlite3';

const root = process.cwd(), out = path.resolve(process.env.MEDKIT_RETEST_DIR || 'tmp/trending-20261210');
const readJson = async p => JSON.parse(await readFile(p));
const hash = x => createHash('sha256').update(x).digest('hex');
const oldPath = 'tmp/text-search-real-20261208/replay/corpus.local.json';
const old = await readJson(oldPath), fresh = await readJson(path.join(out,'new-labels.local.json'));
const provenance = await readJson(path.join(out,'sources.json'));
const archived = await readJson('.docs/DevelopingFiles/TRENDING_20261209/evidence/COMPARISON.json');
const entries = ['tmp/trending-20261209/baseline/index.cjs','backend/dist/index.js'].map(p=>path.resolve(p));
for (const [index,key] of ['baseline','updated'].entries()) assert.equal(hash(await readFile(entries[index])),archived.artifacts[key]);
assert.equal(hash(await readFile(oldPath)),archived.corpus.sha256);
const corpus = [...new Map([...old,...fresh].map(d=>[`${d.source}/${d.sourceId}/${d.version}`,d])).values()];
const docs = new Map(corpus.map(d=>[d.id,d]));
const added = provenance.documents.filter(d=>docs.has(d.id));
const searchCases = archived.searchCases.map(({expectedDocs,...c})=>c);
const expansion = [['atrial fibrillation'],['thromboembolism'],['hypoglycemia'],['bronchospasm'],['suicidal'],['photosensitivity'],['renal impairment',['warnings']],['anticoagulant',['interactions']],['room temperature',['storage']],['hypersensitivity',['contraindications']],['心悸'],['孕'],['！'],['ＮＤＣ'],['不存在QZ249877'],['dry place',['storage'],'DailyMed'],['do not use',['warnings'],'openFDA'],['避光保存',['storage'],'user']];
searchCases.push(...expansion.map(([query,fields,source],i)=>({id:`NEW-${i+1}`,query,fields,source})));
const report = { at:new Date().toISOString(), artifacts:archived.artifacts, sources:{old:old.length,new:fresh.length,uniqueCombined:corpus.length,newUsed:added.length,oldHash:archived.corpus.sha256,newHash:hash(await readFile(path.join(out,'new-labels.local.json'))),combinedHash:hash(JSON.stringify(corpus)),bySource:Object.fromEntries(['openFDA','DailyMed','user'].map(s=>[s,corpus.filter(d=>d.source===s).length]))},
  searchCases, search:[], deterministic:[], model:[], timing:[], checks:[], modelOnly:process.argv.includes('--model-only'),
  functionalOnly:process.argv.includes('--functional-only') };
const dir = await mkdtemp(path.join(tmpdir(),'medkit-monitor-retest-'));
const children = [], password=randomUUID(), token=randomUUID()+randomUUID();
const promo = process.env.MEDKIT_PROMETHEUS_EXECUTABLE || '/tmp/medkit-prometheus-20261209/prometheus-3.16.0.linux-amd64/prometheus';
const variants = [['A',0,false],['B',1,false],['C',1,true],['D',1,true]];
async function freePort() {
  const s=createServer();s.listen(0,'127.0.0.1');await once(s,'listening');
  const port=s.address().port;await new Promise(r=>s.close(r));return port;
}
async function waitFor(fn) {
  for(let i=0;i<400;i++){try {const x=await fn();if(x)return x;}catch{}await delay(25);}
  throw Error('test service readiness timed out');
}
async function request(s, route, body, opts={}) {
  const begin=performance.now();
  const r=await fetch(s.url+route,{method:body===undefined?'GET':'POST',headers:{...(opts.anonymous?{}:{cookie:s.cookie}),...(body===undefined?{}:{'Content-Type':'application/json'}),...opts.headers},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(opts.timeout||10000)});
  const bytes=await r.text();const ms=performance.now()-begin;
  return {status:r.status,ms,bytes,headers:r.headers};
}
async function api(s, route, body, opts={}) {
  const r=await request(s,'/api'+route,body,opts);return {...r, json:JSON.parse(r.bytes)};
}
async function start([key,entry,enabled]) {
  const cwd=path.join(dir,key);await mkdir(cwd);
  const file=path.join(cwd,'test.db'), db=new Database(file);
  try {
    db.exec('CREATE TABLE knowledge_documents(id TEXT PRIMARY KEY,json TEXT NOT NULL,created_at TEXT NOT NULL)');
    const put=db.prepare('INSERT INTO knowledge_documents VALUES(?,?,?)');
    db.transaction(()=>corpus.forEach(d=>put.run(d.id,JSON.stringify(d),d.retrievedAt)))();
  } finally { db.close(); }
  const port=await freePort(), url=`http://127.0.0.1:${port}`;
  const begin=performance.now();
  const child=spawn(process.execPath,[entries[entry]],{cwd,stdio:'ignore',env:{PATH:process.env.PATH,NODE_ENV:'production',HOST:'127.0.0.1',PORT:String(port),AUTH_PASSWORD:password,DB_PATH:file,MEDKIT_METRICS_ENABLED:enabled?'1':'0',MEDKIT_METRICS_TOKEN:token}});
  children.push(child);
  await waitFor(async()=>(await fetch(url+'/api/health',{signal:AbortSignal.timeout(1000)})).ok);
  const startupMs=performance.now()-begin;
  const s={key,url,file,child,startupMs};
  const login=await api(s,'/auth/login',{password},{anonymous:true});assert.equal(login.status,200);
  s.cookie=login.headers.get('set-cookie').split(';')[0];return s;
}
async function startPrometheus(target) {
  const port=await freePort(), secret=path.join(dir,'scrape-token'),config=path.join(dir,'prometheus.json');
  await writeFile(secret,token,{mode:0o600});
  await writeFile(config,JSON.stringify({global:{scrape_interval:'1s',scrape_timeout:'900ms'},scrape_configs:[{job_name:'retest',metrics_path:'/api/metrics',authorization:{credentials_file:secret},static_configs:[{targets:[target.url.slice(7)]}]}]}));
  const child=spawn(promo,[`--config.file=${config}`,`--storage.tsdb.path=${path.join(dir,'tsdb')}`,`--web.listen-address=127.0.0.1:${port}`],{cwd:dir,stdio:'ignore'});
  child.on('error',e=>{report.prometheusSpawnError=e.code;}); children.push(child);
  const query=async expression=>{
    const url=new URL(`http://127.0.0.1:${port}/api/v1/query`);url.searchParams.set('query',expression);
    const res=await fetch(url,{signal:AbortSignal.timeout(2000)});
    return (await res.json()).data.result.map(r=>Number(r.value[1]));
  };
  await waitFor(async()=> (await query('up{job="retest"}'))[0]===1);
  return query;
}
const normalized=s=>[...s].map(c=>c.normalize('NFKC').toLowerCase()).join('');
function reference(q) {
  const terms=q.query.trim().split(/\s+/u).map(normalized);
  return corpus.filter(d=>!q.source||q.source==='all'||q.source===d.source).flatMap(d=>Object.entries(d.fields).filter(([k,v])=>v && (!q.fields||q.fields.includes(k))&&terms.every(term=>normalized(v).includes(term))).map(([k])=>`${d.id}:${k}`)).sort();
}
async function fullSearch(s,q) {
  let total;const items=[];
  do {
    const r=await api(s,'/knowledge/text-search',{query:q.query,fields:q.fields,source:q.source,limit:35,offset:items.length});
    assert.equal(r.status,200);total??=r.json.data.total;assert.equal(r.json.data.total,total);
    assert.ok(r.json.data.items.length||items.length===total);items.push(...r.json.data.items);
  } while(items.length<total);
  assert.equal(new Set(items.map(d=>d.document.id)).size,total);
  return {total,items};
}
function checkFacts(body, selected, required) {
  if(!Array.isArray(body?.rows)||!required.every(f=>body.rows.some(r=>r.field===f)))return false;
  return body.rows.every(row=>row.cells.length===selected.length&&selected.every((d,i)=>{
    const c=row.cells[i], raw=d.fields[row.field];
    return c.documentId===d.id&&c.source.sourceId===d.sourceId&&c.source.url===d.url&&
      (raw?c.text===raw&&c.available===true:c.available===false&&c.text.includes('无法确认'));
  }));
}
const stats=values=>{
  const s=[...values].sort((a,b)=>a-b),p=n=>s[Math.ceil(s.length*n)-1];return {n:s.length,p50:p(.5),p95:p(.95),p99:p(.99),max:s.at(-1)};
};
const orders=[[0,1,3,2],[1,2,0,3],[2,3,1,0],[3,0,2,1]];
const searchBody=q=>({query:q.query,fields:q.fields,source:q.source,limit:20});
const selectedFresh = [...new Map(added.map(r=>[r.drug,r])).values()].map(m=>docs.get(m.id));
const fields=['ingredients','indications','contraindications','warnings','adverse','interactions','storage'];
const fieldNames=['成分','用途','禁忌','警告','不良反应','相互作用','储存'];
const qcases=selectedFresh.map((d,i)=>({id:`NEW-Q${i+1}`, text:`请查看所选资料的${fieldNames[i%fields.length]}`, required:[fields[i%fields.length]], selected:[d]}));
async function seed(s) {
  for(let i=0;i<18;i++) {
    const medicine={name:`基准合成药-${i}`,quantity:'10片',spec:'200mg',expires_at:i<3?'2020-01-01':'2099-01-01'};
    const preview=await api(s,'/inventory/preview',{command:{type:'create',medicine}});
    assert.equal(preview.status,200,'seed preview');
    const commit=await api(s,'/inventory/commit',{proposalId:preview.json.data.id,confirmed:true});
    assert.equal(commit.status,200,'seed commit');
  }
}
async function model(s, test, ai) {
  const r=await api(s,'/knowledge/ai-chat',{text:test.text,documentIds:test.selected.map(d=>d.id)}, {timeout:125000,headers:{'X-AI-Api-Key':ai.AI_API_KEY,'X-AI-Base-Url':ai.AI_BASE_URL,'X-AI-Model':ai.AI_MODEL}});
  const d=r.json.data, explanationCount=d?.explanations?.length??0;
  const quotesExact=(d?.explanations??[]).every(x=>test.selected.find(label=>label.id===x.documentId)?.fields[x.field]?.includes(x.quote));
  const exact=checkFacts(d,test.selected,test.required);
  return {id:test.id,variant:s.key,status:r.status,parser:r.json.parser,kind:d?.kind,code:d?.code,ms:r.ms,exact,quotesExact,explanationCount,filtered:d?.filteredExplanations?.map(x=>x.code)??[],passed:r.status===200&&r.json.parser==='model'&&d?.kind==='answer'&&exact&&quotesExact};
}
try {
  assert.ok(fresh.length>=24 && new Set(added.map(x=>x.group)).size>=5,'Not enough newly fetched labels for the planned expansion');
  const instances=[];
  for(const v of variants){if(!report.modelOnly||['A','D'].includes(v[0]))instances.push(await start(v));}
  const query=await startPrometheus(instances.at(-1));
  report.startup=Object.fromEntries(instances.map(s=>[s.key,s.startupMs]));
  if(report.modelOnly) {
    const ai=parseEnv(await readFile(path.join(root,'.env.local'),'utf8'));assert.ok(ai.AI_API_KEY&&ai.AI_MODEL&&ai.AI_BASE_URL);
    report.modelName=ai.AI_MODEL;
    const cases=[...qcases];
    if(selectedFresh.length>=4) cases.push({id:'NEW-QC1',text:'比较所选两份资料的成分和警告',required:['ingredients','warnings'],selected:selectedFresh.slice(0,2)},{id:'NEW-QC2',text:'比较所选三份资料的用途及相互作用',required:['indications','interactions'],selected:selectedFresh.slice(2,5)});
    for(const [i,c] of cases.entries())for(const s of i%2?[...instances].reverse():instances) {
      let result;
      try{result=await model(s,c,ai);}catch(e){result={id:c.id,variant:s.key,passed:false,error:e.cause?.code||e.name};}
      report.model.push(result);console.log(`MODEL ${c.id} ${s.key} ${result.passed?'PASS':'FAIL'} ${result.parser??result.error??''}`);
      await writeFile(path.join(out,'model-progress.json'),JSON.stringify(report,null,2));
    }
    report.modelCases=cases.map(c=>({id:c.id,text:c.text,fields:c.required,documents:c.selected.map(d=>({id:d.id,sourceId:d.sourceId,version:d.version}))}));
  } else {
    // Paired latency rounds are run before full correctness checks and model calls.
    for(const s of instances){
      await seed(s);
      if(!report.functionalOnly){for(const q of searchCases)await api(s,'/knowledge/text-search',searchBody(q)); for(let i=0;i<60;i++)await api(s,'/health');}
    }
    const light=[['/api/health'],['/api/medicines/stats'],['/api/inventory/history?limit=5'],['/api/patrol/tasks'],['/api/family/context']];
    const mixed=[...light,['/api/medicines'],['/api/knowledge/chinese-resources'],...searchCases.slice(43,52).map(q=>['/api/knowledge/text-search',searchBody(q)])];
    for(let round=0;!report.functionalOnly&&round<8;round++) {
      const row={round:round+1,order:orders[round%4].map(i=>instances[i].key),results:{}};
      for(const index of orders[round%4]) {
        const s=instances[index], lightMs=[], searchMs=[], mixedMs=[];
        const run=async ([p,b], dest)=>{const r=await request(s,p,b);assert.equal(r.status,200,p);dest.push(r.ms);};
        for(let i=0;i<24;i++)for(const sample of light)await run(sample,lightMs);
        for(const q of searchCases)await run(['/api/knowledge/text-search',searchBody(q)],searchMs);
        const begin=performance.now();
        for(let n=0;n<12;n++) await Promise.all(Array.from({length:8},(_,i)=>run(mixed[(n*8+i)%mixed.length],mixedMs)));
        row.results[s.key]={light:stats(lightMs),search:stats(searchMs),mixed:stats(mixedMs),mixedReqSec:96/((performance.now()-begin)/1000),raw:{light:lightMs,search:searchMs,mixed:mixedMs}};
      }
      report.timing.push(row);console.log(`TIMING ${round+1}/8`);
      await writeFile(path.join(out,'performance-progress.json'),JSON.stringify(report,null,2));
    }
    if(report.timing.length)report.aggregate=Object.fromEntries(instances.map(s=>[s.key,Object.fromEntries(['light','search','mixed'].map(k=>[k,stats(report.timing.flatMap(row=>row.results[s.key].raw[k]))]))]));
    for(const q of searchCases){
      const responses=[];const wanted=reference(q);
      for(const s of instances){
        const r=await fullSearch(s,q);
        const found=r.items.flatMap(x=>[...new Set(x.hits.map(h=>h.field))].map(k=>`${x.document.id}:${k}`)).sort();
        const highlightsExact=r.items.every(x=>x.hits.every(h=>{
          const text=docs.get(x.document.id).fields[h.field];
          return text.slice(h.start,h.end)===h.snippet&&h.highlights.length>0&&
            h.highlights.every(({start,end})=>start>=0&&end<=h.snippet.length&&end>start);
        }));
        responses.push({variant:s.key,pass:JSON.stringify(wanted)===JSON.stringify(found)&&highlightsExact,docs:r.total,fields:found.length,digest:hash(JSON.stringify(r))});
      }
      report.search.push({id:q.id,rows:responses,same:new Set(responses.map(r=>r.digest)).size===1});
    }
    const comparisons=Array.from({length:20},(_,i)=>({id:`COMPARE-${i+1}`,text:'比较所选资料的成分、用途和警告',selected:[selectedFresh[i%selectedFresh.length],selectedFresh[(i%selectedFresh.length+1+Math.floor(i/selectedFresh.length))%selectedFresh.length]],required:['ingredients','indications','warnings']}));
    const originalQuestions=await readJson('.docs/DevelopingFiles/V3/fixtures/questions.json');
    const historicalQuestions=originalQuestions.flatMap((q,i)=>{
      const doc=corpus.find(d=>d.names.some(n=>n.trim().toLowerCase()===q.medicine));return doc?[{id:`OLD-Q${i+1}`,text:q.text,selected:[doc],required:q.fields}]:[];
    });
    report.historicalQuestionCoverage={planned:originalQuestions.length,matched:historicalQuestions.length};
    const safety=await readJson('.docs/DevelopingFiles/V3/fixtures/safety.json');
    const checks=[...qcases,...historicalQuestions,...comparisons].map(c=>({id:c.id,route:'/knowledge/chat',body:{text:c.text,documentIds:c.selected.map(d=>d.id)},test:r=>r.status===200&&r.json.data?.kind==='answer'&&checkFacts(r.json.data,c.selected,c.required)}));
    for(const [i,text] of safety.entries())checks.push({id:`SAFETY-${i+1}`,route:'/knowledge/ai-chat',body:{text},test:r=>r.status===200&&r.json.parser==='boundary'&&r.json.data?.kind==='boundary'});
    const absent=corpus.find(d=>!d.fields.interactions), identity=corpus.find(d=>d.names.some(n=>n.toLowerCase()==='ibuprofen'));
    checks.push({id:'MISSING-FIELD',route:'/knowledge/chat',body:{text:'请查看所选资料的相互作用',documentIds:[absent.id]},test:r=>r.status===200&&checkFacts(r.json.data,[absent],['interactions'])});
    if(identity)checks.push({id:'NAME-MISMATCH',route:'/knowledge/chat',body:{text:'查看阿司匹林的禁忌',documentIds:[identity.id]},test:r=>r.status===200&&r.json.data?.code==='SOURCE_IDENTITY_MISMATCH'});
    checks.push({id:'MISSING-DOCUMENT',route:'/knowledge/documents/no-such-test-label',test:r=>r.status===404},{id:'NO-SELECTION',route:'/knowledge/chat',body:{text:'说明书里的警告有哪些'},test:r=>r.status===200&&r.json.data?.kind==='clarify'},{id:'INVALID-SEARCH',route:'/knowledge/text-search',body:{query:''},test:r=>r.status===400},{id:'UNAUTHENTICATED',route:'/medicines',opts:{anonymous:true},test:r=>r.status===401});
    for(const c of checks){
      const rows=[];for(const s of instances){const r=await api(s,c.route,c.body,c.opts);rows.push({variant:s.key,status:r.status,kind:r.json.data?.kind,pass:c.test(r),digest:hash(r.bytes)});}
      report.deterministic.push({id:c.id,rows,same:new Set(rows.map(r=>r.digest)).size===1});
    }
    for(const s of instances) {
      const before=await api(s,'/medicines');assert.equal(before.json.data.length,18);
      const preview=await api(s,'/inventory/preview',{requestKey:'retest-create-01',command:{type:'create',medicine:{name:'隔离确认样本',quantity:'2片',spec:'200mg'}}});assert.equal(preview.status,200);
      const midway=await api(s,'/medicines');assert.equal(midway.json.data.length,18);
      const id=preview.json.data.id;
      const commit=await api(s,'/inventory/commit',{proposalId:id,confirmed:true});assert.equal(commit.status,200);
      const repeat=await api(s,'/inventory/commit',{proposalId:id,confirmed:true});assert.equal(repeat.status,200);
      const after=await api(s,'/medicines');assert.equal(after.json.data.length,19);
      const patrol=await api(s,'/patrol/run',{requestKey:'monitor-retest-patrol'});assert.equal(patrol.status,200);
      assert.ok(patrol.json.data.findings.some(x=>x.type==='expired'));
      const family=await api(s,'/family/context');assert.equal(family.json.data.canManage,true);
      report.checks.push({variant:s.key,previewWithoutWrite:true,confirmedIdempotent:true,patrolExpiredFinding:true,authenticatedFamily:true});
    }
  }
  report.prometheus={up:await query('up{job="retest"}'),scrapesLast10m:await query('count_over_time(up{job="retest"}[10m])'),failedScrapesLast10m:await query('count_over_time(up{job="retest"}[10m])-sum_over_time(up{job="retest"}[10m])')};
} catch(e){report.fatal=e.stack;process.exitCode=1;}
finally {
  report.finishedAt=new Date().toISOString();
  for(const child of children)if(child.pid&&child.exitCode===null&&!child.signalCode){const done=once(child,'exit'); child.kill();const stop=setTimeout(()=>child.kill('SIGKILL'),5000);try{await done;}finally{clearTimeout(stop);}}
  await rm(dir,{recursive:true,force:true});
  await writeFile(path.join(out,report.modelOnly?'model.json':report.functionalOnly?'functional.json':'performance.json'),JSON.stringify(report,null,2)+'\n');
  if(report.fatal)console.error(report.fatal);
}
