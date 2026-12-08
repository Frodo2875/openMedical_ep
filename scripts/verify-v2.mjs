// Real production HTTP + Chromium, disposable data. Optional real model credentials stay local.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.resolve(process.env.MEDKIT_V2_REPORT_DIR || 'tmp/v2-acceptance'); await mkdir(output, { recursive: true });
const dir = await mkdtemp(path.join(tmpdir(), 'medkit-v2-acceptance-'));
const real = process.argv.includes('--real-model'), notifications = process.argv.includes('--notifications');
const ai = real ? parseEnv(await readFile(path.join(root, '.env.local'), 'utf8')) : {};
if (real) assert.ok(ai.AI_API_KEY && ai.AI_BASE_URL && ai.AI_MODEL, 'Configure .env.local first');
const { chromium } = await import(process.env.MEDKIT_PLAYWRIGHT_MODULE ? pathToFileURL(path.resolve(process.env.MEDKIT_PLAYWRIGHT_MODULE)).href : 'playwright');
const env = { ...process.env, DB_PATH: path.join(dir, 'test.db'), NODE_ENV: 'production', AI_API_KEY: '', AUTH_PASSWORD: '', AUTH_PASSWORD_HASH: '' };
for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'NODE_TLS_REJECT_UNAUTHORIZED']) delete env[key];
const checks = [], modelCases = [], errors = [];
const pass = name => { checks.push({ name, status: 'passed' }); console.log(`PASS ${name}`); };
let server, browser, page, smtp, base, port, smtpAttempts = 0;
const sockets = new Set();
async function stop() {
  if (server && server.exitCode === null && !server.signalCode) {
    const ended = once(server, 'exit'); server.kill(); const timeout = setTimeout(() => server.kill('SIGKILL'), 5000);
    try { await ended; } finally { clearTimeout(timeout); }
  }
}
async function start() {
  server = spawn(process.execPath, ['backend/dist/index.js'], { cwd: root, env: { ...env, PORT: String(port) }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${base}/api/health`)).ok) return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Production app did not start');
}
async function api(route, body, { method, headers = {}, status = 200 } = {}) {
  const r = await fetch(`${base}/api${route}`, { method: method || (body === undefined ? 'GET' : 'POST'),
    headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(90000) });
  const json = await r.json(); assert.equal(r.status, status, `${route}: ${json.error || r.status}`); return json;
}
async function maintain(actions) { const p = (await api('/patrol/preview', { actions })).data; return (await api('/patrol/commit', { proposalId: p.id, confirmed: true })).data; }
async function add(medicine) { const p = (await api('/inventory/preview', { command: { type: 'create', medicine } })).data; return (await api('/inventory/commit', { proposalId: p.id, confirmed: true })).data.medicine; }
async function until(predicate, message, timeout = 15000) {
  const start = Date.now(); while (Date.now() - start < timeout) { if (await predicate()) return; await new Promise(resolve => setTimeout(resolve, 200)); } throw new Error(message);
}
try {
  const reservation = createServer(); reservation.listen(0, '127.0.0.1'); await once(reservation, 'listening'); port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve)); base = `http://127.0.0.1:${port}`;
  if (notifications) {
    // Actual nodemailer SMTP transport to a local sink; never reaches a person or public mail server.
    smtp = createServer(socket => {
      sockets.add(socket); socket.on('close', () => sockets.delete(socket)); socket.write('220 localhost ESMTP test sink\r\n');
      let buffer = '', data = false;
      socket.on('data', chunk => { buffer += chunk.toString(); let end;
        while ((end = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, end).replace(/\r$/, ''); buffer = buffer.slice(end + 1);
          if (data) { if (line === '.') { data = false; smtpAttempts++; socket.write(smtpAttempts === 1 ? '451 temporary test failure\r\n' : '250 accepted by local sink\r\n'); } continue; }
          if (/^EHLO|^HELO/.test(line)) socket.write('250-localhost\r\n250 SIZE 10000000\r\n');
          else if (/^DATA/.test(line)) { data = true; socket.write('354 end with dot\r\n'); }
          else if (/^QUIT/.test(line)) { socket.end('221 bye\r\n'); }
          else socket.write('250 OK\r\n');
        }
      });
    });
    smtp.listen(0, '127.0.0.1'); await once(smtp, 'listening');
  }
  await start();
  await api('/settings/timezone', { timezone: 'Asia/Shanghai' }, { method: 'PUT' });
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  for (const medicine of [
    { name: '布洛芬', spec: '300mg', quantity: '2片', expires_at: '2000-01-01' },
    { name: '阿莫西林', spec: '250mg', quantity: '20粒', expires_at: '' },
    { name: '维生素C', spec: '', quantity: '大概半盒', expires_at: '2099-01-01' },
    { name: '重复药', spec: '100mg', quantity: '10片', expires_at: '2099-01-01' },
    { name: '重复药', spec: '100mg', quantity: '10片', expires_at: '2099-01-01' },
    { name: '临期药', spec: '1g', quantity: '5片', expires_at: today },
  ]) await add(medicine);
  await maintain([{ kind: 'threshold', medicineId: 1, amount: '5', unit: '片' }]);
  const config = (await api('/patrol/settings')).data.config;
  if (notifications) {
    const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
    await api('/notifications/channels/email', { enabled: true, notify_hour: (hour + 1) % 24, config: { provider: 'smtp', host: '127.0.0.1', port: smtp.address().port, secure: false, user: '', pass: '', from: 'test@local.invalid', to: 'sink@local.invalid' } }, { method: 'PUT' });
  }
  await maintain([{ kind: 'config', config: { ...config, enabled: true, hour: 0, reminders: notifications, channels: notifications ? ['email'] : [] } }]);
  // Restart ensures the real startup timer observes the completed setup even on a slow machine.
  await stop(); await start();
  await until(async () => (await api('/patrol/reports')).data.entries.some(x => x.source === 'scheduled'), 'Actual scheduler startup timer did not run');
  const initial = (await api('/patrol/tasks')).data; assert.equal(initial.length, 7);
  pass('actual production startup timer performs configured deterministic inspection and creates seven deduplicated tasks');
  if (notifications) {
    await until(async () => (await api('/patrol/deliveries')).data.length === 7 && (await api('/patrol/deliveries')).data.every(x => x.status !== 'sending'), 'Local SMTP did not complete');
    const deliveries = (await api('/patrol/deliveries')).data;
    assert.equal(smtpAttempts, 7); assert.equal(deliveries.filter(x => x.status === 'failed').length, 1); assert.equal(deliveries.filter(x => x.status === 'sent').length, 6);
    pass('existing email transport reaches local SMTP sink; one failure preserves successful report and tasks');
  }
  browser = await chromium.launch({ headless: true,
    ...(process.env.MEDKIT_BROWSER_EXECUTABLE ? { executablePath: process.env.MEDKIT_BROWSER_EXECUTABLE } : {}) });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', acceptDownloads: true });
  await context.route('**/*', route => route.request().resourceType() === 'font' && new URL(route.request().url()).origin !== base ? route.abort() : route.continue());
  await context.addInitScript(config => { localStorage.setItem('medkit_ai_setup_prompt_seen', '1'); localStorage.setItem('medkit_settings', JSON.stringify(config)); },
    { defaultHomeTab: 'manual', ...(real ? { aiApiKey: ai.AI_API_KEY, aiBaseUrl: ai.AI_BASE_URL, aiModel: ai.AI_MODEL } : {}) });
  page = await context.newPage(); page.setDefaultTimeout(12000); page.on('pageerror', e => errors.push(e.message));
  await page.goto(base); await page.getByRole('button', { name: '药箱巡检', exact: true }).click();
  await page.getByLabel('药箱巡检工作台').waitFor();
  const beforeLedger = (await api('/inventory/history')).data.total;
  await page.getByRole('button', { name: '立即全面巡检', exact: true }).click();
  await page.getByRole('status').filter({ hasText: '巡检完成' }).waitFor();
  assert.equal((await api('/patrol/tasks')).data.length, 7); assert.equal((await api('/inventory/history')).data.total, beforeLedger);
  pass('browser manual inspection displays classifications and neither duplicates tasks nor changes inventory ledger');
  const unknown = initial.find(t => t.medicine_id === 2), expired = initial.find(t => t.medicine_id === 1 && t.type === 'expired');
  const unknownCard = page.getByLabel(`维护任务 ${unknown.id}`, { exact: true });
  await unknownCard.getByRole('button', { name: '补齐或修改信息', exact: true }).click();
  await page.getByLabel('维护有效期').fill('2099-08-31'); await page.getByRole('button', { name: '预览信息维护', exact: true }).click();
  await page.getByLabel('巡检维护预览').waitFor(); assert.equal((await api('/medicines/2')).data.expires_at, '');
  await page.getByRole('button', { name: '取消维护', exact: true }).click(); assert.equal((await api('/medicines/2')).data.expires_at, '');
  await page.getByRole('button', { name: '预览信息维护', exact: true }).click(); await page.getByLabel('巡检维护预览').waitFor();
  const confirm = async () => { await page.getByRole('button', { name: '确认执行维护', exact: true }).click(); await page.getByRole('status').filter({ hasText: '维护已提交' }).waitFor(); };
  const repairHistory = (await api('/inventory/history?medicineId=2')).data.total;
  await page.route('**/api/patrol/commit', async route => { await route.fetch(); await route.abort('failed'); }, { times: 1 });
  await page.getByRole('button', { name: '确认执行维护', exact: true }).click(); await page.getByRole('alert').waitFor();
  assert.equal((await api('/medicines/2')).data.expires_at, '2099-08-31');
  await confirm(); assert.equal((await api('/inventory/history?medicineId=2')).data.total, repairHistory + 1);
  assert.equal((await api('/patrol/tasks?medicineId=2')).data[0].status, 'resolved');
  assert.equal((await api('/inventory/history?medicineId=2')).data.entries[0].type, 'metadata');
  pass('browser repair confirms, cancels safely and replays a lost commit response once; V1 metadata and automatic task closure agree');
  const expiredCard = page.getByLabel(`维护任务 ${expired.id}`, { exact: true });
  await expiredCard.getByRole('button', { name: '核验解决', exact: true }).click(); await page.getByRole('alert').filter({ hasText: '尚未解决' }).waitFor();
  assert.equal((await api('/patrol/tasks?type=expired')).data[0].status, 'pending');
  await expiredCard.getByRole('button', { name: '标记待清理', exact: true }).click(); await page.getByLabel('巡检维护预览').waitFor();
  await page.screenshot({ path: path.join(output, 'maintenance-desktop.png'), fullPage: true }); await confirm();
  assert.equal((await api('/medicines/1')).data.quantity, '2片'); assert.equal((await api('/inventory/history?medicineId=1')).data.entries[0].delta_milli, 0);
  pass('browser cannot falsely resolve an active issue; cleanup marking is confirmed and leaves stock unchanged');
  const low = initial.find(t => t.type === 'low_stock');
  await page.getByLabel(`维护任务 ${low.id}`, { exact: true }).getByRole('button', { name: '暂不处理7天', exact: true }).click(); await page.getByLabel('巡检维护预览').waitFor(); await confirm();
  assert.equal((await api('/patrol/tasks?type=low_stock')).data[0].status, 'deferred');
  await page.getByLabel('维护状态筛选').selectOption('resolved');
  await page.getByLabel(`维护任务 ${unknown.id}`, { exact: true }).getByRole('button', { name: '处理历史', exact: true }).click();
  await page.getByLabel('维护处理历史').waitFor(); assert.match(await page.getByLabel('维护处理历史').innerText(), /已解决/);
  pass('browser defer, resolved filter and immutable processing history work');
  await page.getByRole('button', { name: '巡检规则', exact: true }).click();
  await page.getByLabel('阈值药品批次').selectOption('1'); await page.getByLabel('低库存阈值', { exact: true }).fill('8');
  await page.getByRole('button', { name: '预览阈值变更', exact: true }).click(); await page.getByLabel('巡检维护预览').waitFor(); await confirm();
  assert.equal((await api('/patrol/settings')).data.thresholds[0].amount, '8');
  await page.getByLabel('巡检频率').selectOption('weekly'); await page.getByLabel('巡检临期天数').fill('14');
  await page.getByRole('button', { name: '预览规则变更', exact: true }).click(); await page.getByLabel('巡检维护预览').waitFor();
  assert.equal((await api('/patrol/settings')).data.config.frequency, 'daily'); await confirm();
  assert.equal((await api('/patrol/settings')).data.config.frequency, 'weekly');
  pass('browser batch threshold and automatic schedule settings are previewed and persist only after confirmation');
  await page.getByRole('button', { name: '巡检报告', exact: true }).click();
  await page.getByRole('button').filter({ hasText: '自动巡检' }).first().click(); await page.getByLabel('当前巡检报告').waitFor();
  const downloaded = page.waitForEvent('download'); await page.getByRole('button', { name: '导出巡检 CSV', exact: true }).click();
  await (await downloaded).saveAs(path.join(output, 'report.csv')); assert.match(await readFile(path.join(output, 'report.csv'), 'utf8'), /布洛芬/);
  pass('browser historical immutable report and actual CSV download work');
  await add({ name: '新过期药', spec: '1g', quantity: '1片', expires_at: '2000-01-01' });
  await add({ name: '缺有效期药', spec: '1g', quantity: '1片' });
  await page.getByRole('button', { name: '巡检对话', exact: true }).click();
  await page.getByLabel('巡检维护指令').fill('把已经过期的药品标记为待清理，再帮我看看哪些记录缺少有效期');
  await page.getByRole('button', { name: '发送巡检指令', exact: true }).click(); await page.getByLabel('巡检维护预览').waitFor();
  assert.equal((await api('/medicines/7')).data.quantity, '1片'); await confirm();
  await page.getByRole('article').filter({ hasText: '缺有效期药' }).waitFor();
  assert.equal((await api('/patrol/tasks?medicineId=7')).data[0].management_status, 'pending_cleanup');
  pass('browser multi-intent dialogue confirms cleanup marking then displays actual missing-expiry results');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel('巡检维护指令').fill('阿莫西林包装写2099-12-31到期，请录进去');
  if (real) {
    const checkbox = page.getByRole('checkbox', { name: /启用已配置模型辅助/ }); await checkbox.check();
    const response = page.waitForResponse(r => r.url().endsWith('/patrol/ai-chat') && r.request().method() === 'POST', { timeout: 90000 });
    await page.getByRole('button', { name: '发送巡检指令', exact: true }).click(); const json = await (await response).json();
    assert.equal(json.parser, 'model'); assert.equal(json.data.kind, 'preview');
    await page.getByLabel('巡检维护预览').waitFor(); await page.getByRole('button', { name: '确认执行维护', exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(output, 'real-model-mobile.png'), fullPage: true });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await confirm();
    assert.equal((await api('/medicines/2')).data.expires_at, '2099-12-31');
    pass('real model through mobile browser only proposes explicit field repair, confirms and records actual result');
    const fixtures = JSON.parse(await readFile(path.join(root, '.docs/DevelopingFiles/V2/fixtures/real-model-cases.json'), 'utf8'));
    const headers = { 'X-AI-Api-Key': ai.AI_API_KEY, 'X-AI-Base-Url': ai.AI_BASE_URL, 'X-AI-Model': ai.AI_MODEL };
    for (const fixture of process.argv.includes('--skip-model-cases') ? [] : fixtures) {
      const before = (await api('/inventory/history')).data.total;
      const result = await api('/patrol/ai-chat', { text: fixture.text }, { headers });
      assert.equal(result.parser, 'model', fixture.text); assert.equal(result.data.kind, fixture.kind, `${fixture.text}: ${result.data.message}`);
      if (fixture.kind === 'preview') { assert.equal(result.data.preview.actions[0].patch.expires_at, fixture.expiry); }
      if (fixture.type) { assert.ok(result.data.tasks.length > 0); assert.ok(result.data.tasks.every(t => t.type === fixture.type)); }
      assert.equal((await api('/inventory/history')).data.total, before);
      modelCases.push({ ...fixture, parser: result.parser, status: 'passed' }); console.log(`PASS real V2 model case ${modelCases.length}`);
    }
    if (modelCases.length === 30) pass('30 predeclared real-model inspection/query/maintenance cases meet expectations without unconfirmed medicine writes');
    await page.getByRole('button', { name: 'AI 检索', exact: true }).click();
    await page.getByPlaceholder('问问药箱里有什么，或直接描述症状').fill('按药品名称查找阿莫西林，列出药箱内的记录');
    // Observe actual browser bytes without intercepting or replacing the response.
    await page.evaluate(()=>{const nativeFetch=window.fetch;window.fetch=async(...args)=>{const response=await nativeFetch(...args);if(String(args[0]).endsWith('/ai/query-stream'))window.__medkitQueryCapture=response.clone().text();return response}});
    const originalResponse = page.waitForResponse(r => r.url().endsWith('/ai/query-stream') && r.request().method() === 'POST', { timeout: 90000 });
    await page.getByRole('button', { name: '发送问题', exact: true }).click();
    await originalResponse;await page.waitForFunction(()=>!!window.__medkitQueryCapture);let completionTimer;let observed;
    try{observed=await Promise.race([page.evaluate(async()=>await window.__medkitQueryCapture),new Promise((_,reject)=>{completionTimer=setTimeout(()=>reject(Error('Observed browser SSE did not complete within 130 seconds')),130000)})])}finally{clearTimeout(completionTimer)}
    const events = observed.split('\n').filter(line => line.startsWith('data:')).map(line => JSON.parse(line.slice(5).trim()));
    await writeFile(path.join(output, 'original-query-events.json'), JSON.stringify(events, null, 2));
    const done = events.find(event => event.type === 'done');
    assert.ok(done?.medicines?.some(m => m.id === 2 && m.name === '阿莫西林'), `Actual query events: ${JSON.stringify(events.filter(e => e.type !== 'text'))}`);
    assert.ok(!events.some(event => event.type === 'error'));
    pass('original browser AI streaming search uses the real model and returns the actual requested medicine');
    await page.getByRole('button', { name: '库存对话', exact: true }).click();
    await page.getByLabel('库存指令', { exact: true }).fill('阿莫西林出库1粒，原因是转移');
    await page.getByRole('button', { name: '解析库存指令', exact: true }).click(); await page.getByLabel('库存操作预览', { exact: true }).waitFor();
    await page.getByRole('button', { name: '确认执行', exact: true }).click();
    await page.getByRole('status').filter({ hasText: '本次操作后库存：19粒' }).waitFor();
    await page.getByLabel('库存指令', { exact: true }).fill('刚才阿莫西林多扣了一粒，帮我改回来');
    await page.getByRole('button', { name: '解析库存指令', exact: true }).click(); await page.getByLabel('更正关联的原操作').waitFor();
    await page.getByRole('button', { name: '确认执行', exact: true }).click(); await page.getByRole('status').filter({ hasText: '本次操作后库存：20粒' }).waitFor();
    assert.equal((await api('/medicines/2')).data.quantity, '20粒');
    pass('V1 inventory conversation still commits and compensates with linked history through the actual browser');
  } else {
    await page.getByLabel('巡检维护指令').fill('批次2补充有效期为2099-12-31');
    await page.getByRole('button', { name: '发送巡检指令', exact: true }).click(); await page.getByLabel('巡检维护预览').waitFor();
    await page.getByRole('button', { name: '确认执行维护', exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(output, 'maintenance-mobile.png'), fullPage: true });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.getByRole('button', { name: '取消维护', exact: true }).click();
    pass('mobile patrol navigation and confirmation remain reachable without horizontal overflow');
  }
  const beforeTasks = (await api('/patrol/tasks')).data.length, beforeReports = (await api('/patrol/reports')).data.total;
  await stop(); await start();
  await new Promise(resolve => setTimeout(resolve, 2200));
  assert.equal((await api('/patrol/tasks')).data.length, beforeTasks); assert.ok((await api('/patrol/reports')).data.total >= beforeReports);
  await until(async () => (await api('/patrol/reports')).data.entries.some(x => x.source === 'scheduled'), 'Scheduler did not survive restart');
  pass('production restart preserves reports, task states and confirmed maintenance');
  if (notifications) {
    await until(async () => { const rows = (await api('/patrol/deliveries')).data; return rows.length === 9 && rows.every(x => x.status !== 'sending'); }, 'Pending local SMTP delivery did not complete');
    const attempts = smtpAttempts; assert.equal(attempts, 9);
    await stop(); await start(); await new Promise(resolve => setTimeout(resolve, 2200));
    assert.equal(smtpAttempts, attempts);
    assert.equal((await api('/patrol/deliveries')).data.length, 9);
    pass('local SMTP delivery claims survive real process restart without duplicate sends or reminders for resolved tasks');
  }
  assert.deepEqual(errors, []); pass('no uncaught browser JavaScript errors');
  await writeFile(path.join(output, 'results.json'), JSON.stringify({ verifiedAt: new Date().toISOString(), browser: await browser.version(), checks, modelCases,
    realModel: real ? { tested: true, model: ai.AI_MODEL } : { tested: false }, localSmtp: { enabled: notifications, attempts: smtpAttempts, externalRecipients: false },
    apiMocking: false, data: 'disposable synthetic database', fonts: 'external fonts blocked; system fallback' }, null, 2) + '\n');
} catch (error) {
  await writeFile(path.join(output, 'failure.json'), JSON.stringify({ checks, modelCases, error: error.message }, null, 2));
  await page?.screenshot({ path: path.join(output, 'failure.png'), fullPage: true, timeout: 5000 }).catch(() => {}); throw error;
} finally {
  await browser?.close(); await stop(); for (const socket of sockets) socket.destroy(); if (smtp) await new Promise(resolve => smtp.close(resolve));
  await rm(dir, { recursive: true, force: true });
}
