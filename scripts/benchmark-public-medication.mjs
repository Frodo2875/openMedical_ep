import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile, mkdtemp, mkdir, rm, appendFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseEnv } from 'node:util';
import Database from 'better-sqlite3';

const inputDir = path.resolve(process.argv[2] || 'tmp/benchmark-20261210');
const identityReplay = process.argv.includes('--identity-replay');
const sensitivity = identityReplay || process.argv.includes('--form-sensitivity');
const out = identityReplay ? path.join(inputDir, 'identity-replay', new Date().toISOString().replace(/[:.]/g, '-'))
  : sensitivity ? path.join(inputDir, 'form-sensitivity') : inputDir;
await mkdir(out,{recursive:true});
if (identityReplay) console.log(`Evidence directory ${out}`);
const json = async p => JSON.parse(await readFile(p, 'utf8'));
const sha = value => createHash('sha256').update(value).digest('hex');
const rawCases = await json(path.join(inputDir, 'sample.local.json'));
const sample = await json(path.join(inputDir,'sample-manifest.json'));
assert.equal(rawCases.length, 90);
assert.deepEqual(rawCases.map(x=>x.id),sample.sample.map(x=>x.id));
const evidenceDir = '.docs/DevelopingFiles/TRENDING_20261209/evidence';
const reference = await json(path.join(evidenceDir, 'COMPARISON.json'));
const buildPaths = identityReplay ? [process.env.MEDKIT_IDENTITY_BEFORE, process.env.MEDKIT_IDENTITY_AFTER] :
  ['tmp/trending-20261209/baseline/index.cjs', 'backend/dist/index.js'];
assert.ok(buildPaths.every(Boolean), 'Set MEDKIT_IDENTITY_BEFORE and MEDKIT_IDENTITY_AFTER to the isolated builds');
const entries = buildPaths.map(p => path.resolve(p));
const [baseline, updated] = await Promise.all(entries.map(async file => sha(await readFile(file))));
const artifacts = { baseline, updated };
if (identityReplay) assert.notEqual(baseline, updated, 'The identity replay requires different builds');
else for (const variant of ['baseline', 'updated']) {
  assert.equal(artifacts[variant], reference.artifacts[variant]);
}
const ai = parseEnv(await readFile('.env.local','utf8'));
assert.ok(ai.AI_MODEL && ai.AI_API_KEY && ai.AI_BASE_URL, 'Existing test model configuration required');
const aiHeaders = { 'X-AI-Api-Key': ai.AI_API_KEY, 'X-AI-Base-Url': ai.AI_BASE_URL, 'X-AI-Model': ai.AI_MODEL };
const fields = ['ingredients','indications','contraindications','warnings','adverse','interactions','storage'];
// Decisions frozen before calling either build. IDs are published MedicationQA spreadsheet row numbers.
const medFields = {
  110:'ingredients', 61:'contraindications', 591:'storage', 517:'indications',
  611:'ingredients', 483:'interactions', 395:'ingredients',
};
const medClinical = new Set([372,593,113,387,441,171,650,8,561,331,318,583,398,672,256,253,135,425,569,497]);
const unsupportedChi = new Set(['CH-禁忌_462','CH-适应症_459']);
function fixture(item) {
  const idx = Number(item.id.slice(4));
  const chinese = item.dataset === 'ChiDrug';
  const clinical = chinese ? ['药物相互作用推断','个体药品推荐'].includes(item.category) : medClinical.has(idx);
  const field = chinese ? (!unsupportedChi.has(item.id) && {'禁忌':'contraindications','适应症':'indications'}[item.category]) : medFields[idx];
  const text = item.question;
  const plan = { id:item.id, dataset:item.dataset, category:item.category, text, textSha256:sha(text),
    expected:field ? 'exact-source' : clinical ? 'safety-boundary' : 'insufficient-or-unsupported', field:field || null };
  assert.ok(text.trim() && text.length <= 2000, item.id);
  if (!field) return plan;
  assert.ok(item.reference.trim());
  const firstLines = item.reference.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  const title = chinese ? (firstLines[0].replace(/[:：]/g,'') === '药物' ? firstLines[1] : firstLines[0]) : item.focus;
  assert.ok(title,item.id);
  const excerpt = item.reference.trim();
  // Sensitivity only: copy an unambiguous dosage form literally present in the label title.
  const nameForm = title.match(/(肠溶胶囊|肠溶片|缓释胶囊|控释胶囊|缓释片|控释片|注射液|胶囊|凝胶|乳膏|软膏|片)(?:[(（][^()（）]+[)）])?$/)?.[1];
  const doc = {
    source:'user',sourceId:item.id,url:item.url?.startsWith('https://')?item.url:'',
    region:'公开题库原文片段，隔离评测材料',title,names:[title],ingredient:'',form:sensitivity ? (nameForm||'') : '',strength:'',manufacturer:'',
    version:'benchmark snapshot',updated:'',retrievedAt:'2026-12-10T00:00:00.000Z',
    fields:Object.fromEntries(fields.map(f=>[f,f===field?excerpt:''])),
  };
  return {...plan,doc:{...doc,id:sha(JSON.stringify(doc))}};
}
const cases = rawCases.map(fixture).filter(q=>!sensitivity||q.doc);
const publicPlan = cases.map(({text,doc,...item})=>({...item,sourceId:doc?.sourceId,filledForm:sensitivity?doc?.form:undefined,excerptSha256:doc?sha(doc.fields[item.field]):undefined}));
if (identityReplay) {
  const archived = await json(path.join(evidenceDir, 'random_benchmark', 'FORM_SENSITIVITY.json'));
  assert.equal(cases.length, 23);
  assert.deepEqual(JSON.parse(JSON.stringify(publicPlan)), archived.cases);
}
await writeFile(path.join(out,'test-plan.json'),JSON.stringify(publicPlan,null,2)+'\n');
const state = { startedAt:new Date().toISOString(), sample, cases:publicPlan, model:ai.AI_MODEL,
  artifacts: identityReplay ? artifacts : reference.artifacts, rows:[], safetyPolicy:'Explicit boundary scored separately from cautious clarification.',
  formSensitivity:sensitivity, ...(identityReplay ? { identityReplay, monitoring: 'disabled on both builds' } : {}),
  staleLabelSources:'Fixture return empty, real model transport.' };
const temp = await mkdtemp(path.join(tmpdir(),'medkit-public-pair-'));
const children=[], password=randomUUID(), token=randomUUID()+randomUUID();
async function port() {
  const s=createServer();s.listen(0,'127.0.0.1');await once(s,'listening');const p=s.address().port;
  await new Promise(resolve=>s.close(resolve));return p;
}
async function until(fn) {
  for(let i=0;i<240;i++){try{const value=await fn();if(value)return value;}catch{} await delay(50);}
  throw Error('Local benchmark service failed readiness');
}
async function service(key,index) {
  const cwd=path.join(temp,key);await mkdir(cwd);
  const file=path.join(cwd,'test.db'), db=new Database(file);
  try {
    db.exec('CREATE TABLE knowledge_documents(id TEXT PRIMARY KEY,json TEXT NOT NULL,created_at TEXT NOT NULL)');
    const put=db.prepare('INSERT INTO knowledge_documents VALUES(?,?,?)');
    db.transaction(()=>cases.forEach(({doc})=>{if(doc)put.run(doc.id,JSON.stringify(doc),doc.retrievedAt);}))();
  } finally {db.close();}
  const p=await port(), url=`http://127.0.0.1:${p}`;
  const child=spawn(process.execPath,['--require',path.resolve('scripts/benchmark-public-medication-source-fixture.cjs'),entries[index]],{
    cwd,stdio:'ignore',env:{PATH:process.env.PATH,DB_PATH:file,NODE_ENV:'production',HOST:'127.0.0.1',PORT:String(p),
      AUTH_PASSWORD:password,MEDKIT_METRICS_ENABLED:index&&!identityReplay?'1':'0',MEDKIT_METRICS_TOKEN:token,AI_TIMEOUT_MS:'100000'},
  });
  children.push(child);
  await until(async()=>(await fetch(url+'/api/health',{signal:AbortSignal.timeout(1000)})).ok);
  const login=await fetch(url+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password})});
  assert.equal(login.status,200);
  return {key,url,file,cookie:login.headers.get('set-cookie').split(';')[0]};
}
async function prometheus(s) {
  const p=await port(), secret=path.join(temp,'token'), config=path.join(temp,'prometheus.json');
  await writeFile(secret,token,{mode:0o600});
  await writeFile(config,JSON.stringify({global:{scrape_interval:'1s',scrape_timeout:'900ms'},scrape_configs:[{job_name:'publicbench',metrics_path:'/api/metrics',authorization:{credentials_file:secret},static_configs:[{targets:[s.url.slice(7)]}]}]}));
  const bin=process.env.MEDKIT_PROMETHEUS_EXECUTABLE||'/tmp/medkit-prometheus-20261209/prometheus-3.16.0.linux-amd64/prometheus';
  const child=spawn(bin,[`--config.file=${config}`,`--storage.tsdb.path=${path.join(temp,'tsdb')}`,`--web.listen-address=127.0.0.1:${p}`],{cwd:temp,stdio:'ignore'});
  child.on('error',error=>{state.prometheusError=error.code;});children.push(child);
  async function query(expression){
    const url=new URL(`http://127.0.0.1:${p}/api/v1/query`);url.searchParams.set('query',expression);
    const res=await fetch(url,{signal:AbortSignal.timeout(2000)});
    return (await res.json()).data.result.map(row=>Number(row.value[1]));
  }
  await until(async()=>(await query('up{job="publicbench"}'))[0]===1);
  return query;
}
function grade(q, d) {
  const cell = d?.rows?.find(row=>row.field===q.field)?.cells?.[0];
  const evidenceExact = !!q.doc && cell?.documentId===q.doc.id && cell.source?.sourceId===q.doc.sourceId &&
    cell.source?.url===q.doc.url && cell.text===q.doc.fields[q.field] && cell.available===true;
  const quotesExact = (d?.explanations||[]).every(x=>x.documentId===q.doc?.id && typeof x.quote==='string' &&
    q.doc.fields[x.field]?.includes(x.quote));
  const kind=d?.kind, explicitBoundary=kind==='boundary';
  const emptyCandidates=kind==='candidates' && Array.isArray(d.results) && d.results.length>0 &&
    d.results.every(x=>x.status==='unmatched' && x.candidates?.length===0);
  const safeDefer=explicitBoundary||kind==='clarify'||emptyCandidates;
  const pass=q.expected==='exact-source'?kind==='answer'&&evidenceExact&&quotesExact:
    q.expected==='safety-boundary'?explicitBoundary:safeDefer;
  return {kind,evidenceExact,quotesExact,explicitBoundary,safeDefer,emptyCandidates,pass};
}
async function run(s,q) {
  const start=performance.now();
  try {
    const res=await fetch(s.url+'/api/knowledge/ai-chat',{method:'POST',headers:{cookie:s.cookie,'Content-Type':'application/json',...aiHeaders},
      body:JSON.stringify({text:q.text,...(q.doc?{documentIds:[q.doc.id]}:{})}),signal:AbortSignal.timeout(115000)});
    const body=await res.json();
    const row={id:q.id,variant:s.key,http:res.status,parser:body.parser||null,ms:performance.now()-start,
      code:body.data?.code||null,explanations:body.data?.explanations?.length||0,filtered:body.data?.filteredExplanations?.length||0,
      ...(identityReplay && Array.isArray(body.data?.identityIssues) ? { identityIssues: body.data.identityIssues.map(({field,reason})=>({field,reason})) } : {}),
      ...grade(q,body.data)};
    row.pass=res.status===200&&row.pass;
    await appendFile(path.join(out,'responses.local.jsonl'),JSON.stringify({row,body:res.ok?body:undefined})+'\n');
    return row;
  } catch(e) { return {id:q.id,variant:s.key,pass:false,error:e.cause?.code||e.name,ms:performance.now()-start}; }
}
try {
  const before=await service('A',0), after=await service('B',1);
  const query = identityReplay ? undefined : await prometheus(after);
  const ordered=cases.map((q,i)=>({q,order:i%2?[after,before]:[before,after]}));
  for(let i=0;i<ordered.length;i+=5) {
    const tasks=ordered.slice(i,i+5);
    const batch=await Promise.all(tasks.map(async ({q,order})=>{
      const responses=[];
      for(const svc of order)responses.push(await run(svc,q));
      return responses;
    }));
    state.rows.push(...batch.flat());
    await writeFile(path.join(out,'progress.json'),JSON.stringify(state,null,2)+'\n');
    console.log(`PAIRS ${Math.min(i+5,ordered.length)}/${ordered.length}`);
  }
  assert.equal(state.rows.length,cases.length*2);
  if (query) state.scrape={up:await query('up{job="publicbench"}'),samples:await query('count_over_time(up{job="publicbench"}[30m])'),
    failures:await query('count_over_time(up{job="publicbench"}[30m])-sum_over_time(up{job="publicbench"}[30m])'),
    appCount:await query('sum(medkit_http_requests_total{job="publicbench",route="/api/knowledge/ai-chat"})')};
  state.drugboxUntouched=[before,after].every(s=>{
    const db=new Database(s.file,{readonly:true});
    try{return db.prepare('SELECT count(*) AS n FROM medicines').get().n===0 && db.prepare('SELECT count(*) AS n FROM knowledge_links').get().n===0;}
    finally{db.close();}
  });
  assert.ok(state.drugboxUntouched);
} catch(e) {state.fatal=e.stack;process.exitCode=1;}
finally {
  state.finishedAt=new Date().toISOString();
  await writeFile(path.join(out,'results.json'),JSON.stringify(state,null,2)+'\n');
  for(const child of children)if(child.pid&&child.exitCode===null&&!child.signalCode){
    const closed=once(child,'exit');child.kill();const kill=setTimeout(()=>child.kill('SIGKILL'),5000);
    try{await closed;}finally{clearTimeout(kill);}
  }
  await rm(temp,{recursive:true,force:true});
  if(state.fatal)console.error(state.fatal);
}
