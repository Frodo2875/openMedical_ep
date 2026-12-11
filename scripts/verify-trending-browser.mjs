// Real Chromium via Chrome DevTools MCP, synthetic database and public saved labels only.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import Database from 'better-sqlite3';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const out = path.resolve(process.env.MEDKIT_DEVTOOLS_OUTPUT || 'tmp/trending-20261209/browser'); await mkdir(out, { recursive: true });
try { await writeFile(path.join(out,`attempt-${Date.now()}.json`), await readFile(path.join(out,'results.json'))); } catch(error) { if(error.code!=='ENOENT')throw error; }
const dir = await mkdtemp(path.join(tmpdir(), 'medkit-devtools-test-'));
const file = path.join(dir, 'synthetic.db'), password = randomUUID();
const corpusBytes = await readFile(process.env.MEDKIT_COMPARISON_CORPUS || 'tmp/text-search-real-20261208/replay/corpus.local.json');
const corpus = JSON.parse(corpusBytes), db = new Database(file);
try {
  db.exec('CREATE TABLE knowledge_documents(id TEXT PRIMARY KEY,json TEXT NOT NULL,created_at TEXT NOT NULL)');
  const insert = db.prepare('INSERT INTO knowledge_documents VALUES(?,?,?)');
  db.transaction(() => corpus.forEach(d => insert.run(d.id, JSON.stringify(d), d.retrievedAt)))();
} finally { db.close(); }
const reserve = createServer(); reserve.listen(0,'127.0.0.1'); await once(reserve,'listening');
const port = reserve.address().port; await new Promise(r=>reserve.close(r));
const base = `http://127.0.0.1:${port}`;
const env = { ...process.env, NODE_ENV: 'production', HOST: '127.0.0.1', PORT: String(port), DB_PATH: file,
  AUTH_PASSWORD: password, AUTH_PASSWORD_HASH: '', AI_API_KEY: '', MEDKIT_METRICS_ENABLED: '1', MEDKIT_METRICS_TOKEN: '',
  FONTCONFIG_FILE: process.env.FONTCONFIG_FILE || '/tmp/medkit-fontconfig.xml',
  CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS: '1', CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: '1' };
for (const key of ['HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','http_proxy','https_proxy','all_proxy','NODE_TLS_REJECT_UNAUTHORIZED']) delete env[key];
const server = spawn(process.execPath,['backend/dist/index.js'],{ env, stdio: 'ignore' });
const client = new Client({ name: 'medkit-real-browser-validation', version: '1.0.0' });
let transport;
const report = { at: new Date().toISOString(), checks: [], corpusDocuments: corpus.length,
  corpusSha256: createHash('sha256').update(corpusBytes).digest('hex'), realBrowser: false, tool: 'chrome-devtools-mcp@1.15.0', personalDataAccessed: false };
const calls = [];
async function call(name, args) {
  const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 60000 });
  const text = result.content?.filter(x=>x.type==='text').map(x=>x.text).join('\n') || '';
  // Never persist tool input; login credentials are not evidence.
  calls.push({ name, output: text });
  await writeFile(path.join(out,'tool-output.local.json'),JSON.stringify(calls,null,2));
  assert.ok(!result.isError, name + ': ' + text); return text;
}
try {
  for(let n=0;n<150;n++) { try { if((await fetch(base+'/api/health')).ok)break; } catch{} await new Promise(r=>setTimeout(r,50)); }
  transport = new StdioClientTransport({ command: process.execPath,
    args: [process.env.MEDKIT_DEVTOOLS_MCP_ENTRY || '/tmp/medkit-devtools-20261209/node_modules/chrome-devtools-mcp/out/Default/gen/src/bin/chrome-devtools-mcp.js',
      '--headless','--isolated','--executablePath',process.env.MEDKIT_BROWSER_EXECUTABLE || '/tmp/medkit-browser-cache/chromium-1255/chrome-linux64/chrome',
      '--chromeArg=--no-sandbox','--no-usage-statistics','--no-performance-crux','--no-file-navigations','--redact-network-headers'],
    env, stderr: 'pipe' });
  await client.connect(transport);
  const tools = (await client.listTools()).tools;
  await writeFile(path.join(out,'schemas.json'),JSON.stringify(tools,null,2));
  if(process.argv.includes('--schemas-only')) { report.schemasOnly=true; }
  else {
    const text = await call('new_page',{url:base});
    const pageId = Number(text.split('\n').find(line => line.includes('[selected]'))?.match(/^(\d+):/)?.[1]);
    assert.ok(pageId, 'new page ID is present');
    report.pageId=pageId; report.realBrowser=true;
    await call('wait_for',{pageId,text:['访问密码'],timeout:25000});
    let snapshot = await call('take_snapshot',{pageId});
    await writeFile(path.join(out,'initial-snapshot.txt'),snapshot);
    const uid = (snapshot, role, name) => {
      const line = snapshot.split('\n').find(line => line.includes(`${role} "${name}"`));
      assert.ok(line, `visible ${role}: ${name}`); return line.match(/uid=(\S+)/)[1];
    };
    const click = async name => {
      const snapshot = await call('take_snapshot',{pageId});
      await call('click',{pageId,uid:uid(snapshot,'button',name)});
    };
    await call('evaluate_script',{pageId,function:"() => { localStorage.setItem('medkit_ai_setup_prompt_seen','1'); return true; }"});
    await call('fill',{pageId,uid:uid(snapshot,'textbox','访问密码'),value:password});
    await call('press_key',{pageId,key:'Enter'});
    await call('wait_for',{pageId,text:['药品知识'],timeout:25000});
    await click('药品知识');
    await call('wait_for',{pageId,text:['搜索已存资料原文'],timeout:25000});
    report.checks.push({name:'real MCP login and knowledge navigation',passed:true});
    const prior = JSON.parse(await readFile(process.env.MEDKIT_SEARCH_CASES || 'tmp/text-search-real-20261208/replay/results.json'));
    for (const query of ['warfarin','LIVER DiSeAsE','肝功能不全']) {
      const fixture = prior.cases.find(x => x.query===query && !x.fields && (!x.source || x.source==='all'));
      assert.ok(fixture, 'historical case exists: '+query);
      snapshot=await call('take_snapshot',{pageId});
      await call('fill',{pageId,uid:uid(snapshot,'textbox','资料正文关键词'),value:query});
      await click('搜索资料正文');
      await call('wait_for',{pageId,text:[`命中 ${fixture.actualDocs} 份资料版本`],timeout:25000});
      snapshot=await call('take_snapshot',{pageId});
      // Accessibility snapshots may split the count into separate text nodes.
      const visibleStatus=await call('evaluate_script',{pageId,function:'() => document.querySelector(\'[aria-label="原文检索结果"] [role="status"]\').textContent'});
      assert.ok(visibleStatus.includes(`命中 ${fixture.actualDocs} 份资料版本`));
      report.checks.push({name:'historical browser query '+query,expected:fixture.actualDocs,passed:true});
    }
    const openLine=snapshot.split('\n').find(line=>line.includes('button "查看完整资料并定位'));
    assert.ok(openLine);
    await call('click',{pageId,uid:openLine.match(/uid=(\S+)/)[1]});
    await call('wait_for',{pageId,text:['关闭原文详情'],timeout:25000});
    const desktop = path.join(tmpdir(), `medkit-devtools-desktop-${randomUUID()}.png`);
    await call('take_screenshot',{pageId,filePath:desktop,fullPage:true});
    await writeFile(path.join(out,'desktop.png'),await readFile(desktop)); await rm(desktop);
    await call('resize_page',{pageId,width:390,height:844});
    await call('evaluate_script',{pageId,function:'() => { document.querySelector(\'[aria-label="原文检索结果"]\').scrollIntoView({block:"start"}); return true; }'});
    const mobile = path.join(tmpdir(), `medkit-devtools-mobile-${randomUUID()}.png`);
    await call('take_screenshot',{pageId,filePath:mobile,fullPage:true});
    await writeFile(path.join(out,'mobile.png'),await readFile(mobile)); await rm(mobile);
    const layout=await call('evaluate_script',{pageId,function:"() => ({ width:innerWidth, scrollWidth:document.documentElement.scrollWidth, highlighted:document.querySelectorAll('mark').length, selected:document.querySelectorAll('[aria-label^=\"选择资料 \" ]:checked').length })"});
    report.layout=layout;
    assert.match(layout,/"width":\s*390/); assert.match(layout,/"scrollWidth":\s*390/); assert.match(layout,/"selected":\s*0/);
    report.checks.push({name:'open exact field; mobile viewport; no unintended selection',passed:true});
    const network=await call('list_network_requests',{pageId,resourceTypes:['fetch','xhr'],pageSize:100});
    const consoleErrors=await call('list_console_messages',{pageId,types:['error','assert'],pageSize:100});
    await writeFile(path.join(out,'network.txt'),network); await writeFile(path.join(out,'console.txt'),consoleErrors);
    assert.match(network,/POST .*\/api\/knowledge\/text-search.*200/);
    report.checks.push({name:'MCP observed actual search HTTP 200',passed:true});
    report.consoleErrors=consoleErrors;
    const metricResult=await call('evaluate_script',{pageId,function:"async () => { const r=await fetch('/api/metrics'); const t=await r.text(); return {status:r.status,hasSearchMetric:t.includes('route=\"/api/knowledge/text-search\",status=\"200\"'),noDrugNames:!t.includes('肝功能不全')&&!t.includes('warfarin')}; }"});
    assert.match(metricResult,/"status":\s*200/);assert.match(metricResult,/"hasSearchMetric":\s*true/);assert.match(metricResult,/"noDrugNames":\s*true/);
    report.checks.push({name:'logged-in browser can read metrics without drug names',passed:true});
    report.passed=true;
  }
} catch(error) { report.failure=error.stack; process.exitCode=1; }
finally {
  await client.close().catch(()=>{}); await transport?.close().catch(()=>{});
  if(server.exitCode===null&&!server.signalCode) { const done=once(server,'exit');server.kill();await done; }
  await writeFile(path.join(out,'results.json'),JSON.stringify(report,null,2));
  await rm(dir,{recursive:true,force:true});
}
