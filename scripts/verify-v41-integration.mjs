import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm,mkdir,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:net';
import {pathToFileURL} from 'node:url';
import {parseEnv} from 'node:util';
const out=process.env.MEDKIT_V41_OUTPUT||'tmp/v41-integration';await mkdir(out,{recursive:true});
const dir=await mkdtemp(path.join(tmpdir(),'medkit-v41-integration-')),password=randomUUID(),checks=[];let server,browser,page,cookie='';
const ai=parseEnv(await readFile('.env.local','utf8')),headers={'X-AI-Api-Key':ai.AI_API_KEY,'X-AI-Base-Url':ai.AI_BASE_URL,'X-AI-Model':ai.AI_MODEL};
const reserve=createServer();reserve.listen(0,'127.0.0.1');await once(reserve,'listening');const port=reserve.address().port;await new Promise(r=>reserve.close(r));const base='http://127.0.0.1:'+port;
async function api(route,body,status=200,extra={}){const r=await fetch(base+'/api'+route,{method:body===undefined?'GET':'POST',headers:{cookie,'Content-Type':'application/json',...extra},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(120000)});const j=await r.json();assert.equal(r.status,status,route+':'+JSON.stringify(j));if(route==='/auth/login')cookie=r.headers.get('set-cookie').split(';')[0];return j.data??j}
async function family(command){const p=await api('/family/preview',{command,requestKey:randomUUID()});return api('/family/commit',{proposalId:p.id,confirmed:true})}
async function check(name,fn){try{const detail=await fn();checks.push({name,status:'passed',detail});console.log('PASS '+name)}catch(e){checks.push({name,status:'failed',error:e.message});if(page){await writeFile(path.join(out,'failure-visible.txt'),await page.locator('body').innerText());await page.screenshot({path:path.join(out,'failure.png'),fullPage:true})}throw e}}
try{
const env={...process.env,DB_PATH:path.join(dir,'test.db'),PORT:String(port),HOST:'127.0.0.1',NODE_ENV:'production',AUTH_PASSWORD:password,AUTH_PASSWORD_HASH:'',AI_API_KEY:''};for(const k of ['HTTP_PROXY','HTTPS_PROXY','http_proxy','https_proxy','ALL_PROXY','all_proxy','NODE_TLS_REJECT_UNAUTHORIZED'])delete env[k];server=spawn(process.execPath,['backend/dist/index.js'],{env,stdio:'ignore'});for(let n=0;n<100;n++){try{if((await fetch(base+'/api/health')).ok)break}catch{}await new Promise(r=>setTimeout(r,100))}await api('/auth/login',{password});
const mom=(await family({kind:'member_create',name:'妈妈'})).owner,dad=(await family({kind:'member_create',name:'爸爸'})).owner;
const make=async(name,ownerId)=>(await family({kind:'inventory',ownerId,command:{type:'create',medicine:{name,spec:'200mg',quantity:'20片',expires_at:'2000-01-01',location:'隔离验收'}}})).medicine;
const a=await make('评测甲药',mom.id),b=await make('评测乙药',dad.id);
await check('ownership task projection is immediate, historical report remains original',async()=>{const r=await api('/family/inspect',{ownerId:mom.id});const old=(await api('/patrol/tasks?medicineId='+a.id)).find(t=>t.type==='expired');await family({kind:'assign',ownerId:dad.id,medicineIds:[a.id],reason:'即时归属测试'});const t=(await api('/patrol/tasks?medicineId='+a.id)).find(t=>t.id===old.id);assert.equal(t.details.medicine.ownerId,dad.id);assert.equal((await api('/patrol/reports/'+r.id)).medicines.find(m=>m.id===a.id).ownerId,mom.id);await family({kind:'assign',ownerId:mom.id,medicineIds:[a.id],reason:'回到合成起点'});return {taskIdStable:true}});
await check('unrelated stock allowed; related ownership invalidates pending family/maintenance preview',async()=>{const p=await api('/family/preview',{command:{kind:'assign',ownerId:dad.id,medicineIds:[a.id],reason:'细粒度版本'}});await family({kind:'inventory',ownerId:dad.id,command:{type:'stock',mode:'inbound',medicineId:b.id,amount:'1',unit:'片',reason:'无关批次'}});await api('/family/commit',{proposalId:p.id,confirmed:true});await family({kind:'assign',ownerId:mom.id,medicineIds:[a.id],reason:'合成重置'});const q=await api('/patrol/preview',{ownerId:mom.id,actions:[{kind:'edit',medicineId:a.id,patch:{location:'新位置'}}]});await family({kind:'assign',ownerId:dad.id,medicineIds:[a.id],reason:'预览后改归属'});await api('/patrol/commit',{proposalId:q.id,confirmed:true},409);await family({kind:'assign',ownerId:mom.id,medicineIds:[a.id],reason:'合成重置'})});
await check('server rejects cross-scope previews and task lookup excludes other members',async()=>{await api('/family/inspect',{});const tasks=await api('/patrol/tasks?ownerId='+mom.id);assert.ok(tasks.length);assert.ok(tasks.every(t=>t.medicine_id===a.id));await api('/patrol/preview',{ownerId:mom.id,actions:[{kind:'edit',medicineId:b.id,patch:{location:'不可越范围'}}]},409)});
const {chromium}=await import(pathToFileURL(process.env.MEDKIT_PLAYWRIGHT_MODULE||'/tmp/medkit-browser-tools/node_modules/playwright/index.mjs').href);browser=await chromium.launch({headless:true});const context=await browser.newContext({viewport:{width:1440,height:1000}});await context.addCookies([{name:'medkit_session',value:cookie.split('=')[1],url:base}]);await context.addInitScript(c=>{localStorage.setItem('medkit_ai_setup_prompt_seen','1');localStorage.setItem('medkit_settings',JSON.stringify(c))},{defaultHomeTab:'manual',aiApiKey:ai.AI_API_KEY,aiBaseUrl:ai.AI_BASE_URL,aiModel:ai.AI_MODEL});page=await context.newPage();page.setDefaultTimeout(20000);
await check('real browser member -> maintenance -> explicit all preserves context',async()=>{await page.goto(base);await page.getByRole('button',{name:'家庭药箱',exact:true}).click();await page.getByLabel('家庭归属筛选').selectOption(mom.id);await page.getByRole('button',{name:'处理维护任务',exact:true}).click();await page.getByLabel('当前维护范围').waitFor();await page.waitForFunction(()=>document.querySelectorAll('[aria-label^="维护任务 "]').length>0);const cards=page.locator('[aria-label^="维护任务 "]');assert.ok((await cards.allTextContents()).every(t=>!t.includes('评测乙药')));assert.ok((await page.getByLabel('当前维护范围').textContent()).includes('妈妈'));await page.screenshot({path:path.join(out,'scoped-maintenance.png'),fullPage:true});await page.getByRole('button',{name:'明确切换全家庭',exact:true}).first().click();await page.waitForFunction(()=>Array.from(document.querySelectorAll('[aria-label^="维护任务 "]')).some(e=>e.textContent.includes('评测乙药')))});
await check('archiving hides daily tasks but preserves unresolved historical tasks; restore retains IDs',async()=>{const before=await api('/patrol/tasks?ownerId='+mom.id);await family({kind:'member_archive',ownerId:mom.id,archived:true});await api('/patrol/run',{});assert.equal((await api('/patrol/tasks?ownerId='+mom.id)).length,0);const history=await api('/patrol/tasks?ownerId='+mom.id+'&includeArchived=true');assert.deepEqual(history.map(t=>t.id),before.map(t=>t.id));assert.ok(history.every(t=>t.status!=='resolved'));await family({kind:'member_archive',ownerId:mom.id,archived:false});assert.deepEqual((await api('/patrol/tasks?ownerId='+mom.id)).map(t=>t.id),before.map(t=>t.id))});

if(process.env.MEDKIT_V41_STAGE!=='S2'){
 const fixed=JSON.parse(await readFile('.docs/DevelopingFiles/V1_V4_REVIEW/fixtures/compound-tasks.json','utf8'));
 const cases=[...fixed,{id:'U1',text:'将妈妈的评测甲药划入家庭公共药箱，随后检查公共药箱'},{id:'U2',text:'先检查妈妈的药箱，接着查看妈妈有哪些药'},{id:'U3',text:'把妈妈的评测甲药分2片给爸爸，然后看看爸爸有哪些药'}];
 const outcomes=[];
 for(const c of cases)await check('actual-model full plan '+c.id,async()=>{
   await family({kind:'assign',ownerId:mom.id,medicineIds:[a.id],reason:'任务合成起点'});await family({kind:'assign',ownerId:dad.id,medicineIds:[b.id],reason:'任务合成起点'});
   const reply=await api('/family/ai-chat',{text:c.text,requestKey:randomUUID()},200,headers);assert.equal(reply.kind,'workflow');let w=reply.workflow;assert.equal(w.steps.length,2);assert.ok(w.steps.every(x=>x.state==='pending'));
   for(const step of w.steps){w=await api('/family/workflows/'+w.id+'/prepare',{stepId:step.id},200,headers);const current=w.steps.find(x=>x.id===step.id);if(current.state==='needs_input')await writeFile(path.join(out,'needs-input-workflow.json'),JSON.stringify(w,null,2));assert.notEqual(current.state,'needs_input',current.error);if(current.state==='awaiting_confirmation')w=await api('/family/workflows/'+w.id+'/confirm',{stepId:step.id,confirmed:true});assert.equal(w.steps.find(x=>x.id===step.id).state,'succeeded');}
   assert.equal(w.state,'completed');const rows=await api('/family/medicines');const source=rows.find(m=>m.id===a.id);
   if(c.id==='C1'){assert.equal(source.owner_id,dad.id);assert.equal(rows.find(m=>m.id===b.id).owner_id,mom.id)}
   if(c.id==='C2'||c.id==='U3')assert.equal(w.steps[0].result.source.quantity,source.quantity);
   if(c.id==='C3'||c.id==='U1')assert.equal(source.owner_id,'public');
   if(c.id==='C3'){assert.equal(w.steps[1].result.kind,'knowledge');assert.equal(w.steps[1].result.medicine.id,a.id);assert.equal(w.steps[1].result.linkage.status,'unlinked')}
   outcomes.push({id:c.id,steps:w.steps.map(x=>({text:x.text,state:x.state,kind:x.result?.kind||'confirmed_write'})),fullPlanCovered:true,guidedCompleted:true,model:ai.AI_MODEL});return outcomes.at(-1);
 });
 await writeFile(path.join(out,'compound-results.json'),JSON.stringify({fixed:3,unseen:3,outcomes,autonomousExecution:false,writeStepsIndividuallyConfirmed:true},null,2));
 await check('actual-model stale step can be re-prepared; cancellation prevents all later steps',async()=>{
   await family({kind:'assign',ownerId:mom.id,medicineIds:[a.id],reason:'恢复起点'});
   let w=await api('/family/workflows',{text:'把妈妈的评测甲药整批分给爸爸，再把爸爸的评测乙药整批分给妈妈',requestKey:randomUUID()});
   w=await api('/family/workflows/'+w.id+'/prepare',{stepId:w.steps[0].id},200,headers);
   await family({kind:'inventory',ownerId:mom.id,command:{type:'stock',medicineId:a.id,mode:'inbound',amount:'1',unit:'片',reason:'制造相关版本冲突'}});
   await api('/family/workflows/'+w.id+'/confirm',{stepId:w.steps[0].id,confirmed:true},409);w=await api('/family/workflows/'+w.id);assert.equal(w.steps[0].state,'failed');
   w=await api('/family/workflows/'+w.id+'/prepare',{stepId:w.steps[0].id,retry:true},200,headers);w=await api('/family/workflows/'+w.id+'/confirm',{stepId:w.steps[0].id,confirmed:true});
   const count=(await api('/family/history')).length;await api('/family/workflows/'+w.id+'/confirm',{stepId:w.steps[0].id,confirmed:true});assert.equal((await api('/family/history')).length,count);
   w=await api('/family/workflows/'+w.id+'/cancel',{});assert.equal(w.steps[0].state,'succeeded');assert.equal(w.steps[1].state,'cancelled');await api('/family/workflows/'+w.id+'/prepare',{stepId:w.steps[1].id},409,headers);
 });
 await check('real browser workflow confirms one step only, lost response refreshes persisted progress',async()=>{
   await family({kind:'assign',ownerId:mom.id,medicineIds:[a.id],reason:'浏览器任务起点'});await page.goto(base);await page.getByRole('button',{name:'家庭药箱',exact:true}).click();await page.getByRole('button',{name:'刷新家庭药箱',exact:true}).waitFor();
   await page.getByLabel('家庭管理指令').fill('把妈妈的评测甲药整批分给爸爸，然后检查爸爸的药箱');await page.getByRole('button',{name:'解析家庭管理指令',exact:true}).click();await page.getByLabel('任务步骤 1').waitFor();
   await page.getByRole('button',{name:'准备本步',exact:true}).click();await page.getByRole('button',{name:'核对后确认本步',exact:true}).waitFor();
   await page.route('**/api/family/workflows/*/confirm',async route=>{await route.fetch();await route.abort('failed')},{times:1});
   await page.getByRole('button',{name:'核对后确认本步',exact:true}).click();await page.getByLabel('任务步骤 1').getByText('已完成',{exact:true}).waitFor();assert.ok((await page.getByLabel('任务步骤 2').textContent()).includes('尚未执行'));
   await page.getByRole('button',{name:'准备本步',exact:true}).click();await page.getByText('全部步骤已完成',{exact:true}).waitFor();await page.screenshot({path:path.join(out,'workflow-completed.png'),fullPage:true});
 });
}

}finally{await browser?.close();if(server?.exitCode===null){const done=once(server,'exit');server.kill();await done}await rm(dir,{recursive:true,force:true});await writeFile(path.join(out,'results.json'),JSON.stringify({at:new Date().toISOString(),checks,realBrowser:true,personalDataAccessed:false},null,2))}
