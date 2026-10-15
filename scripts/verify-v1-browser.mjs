// Build first. Uses a new Chromium context, production app and disposable SQLite database.
// Install Playwright separately; set MEDKIT_PLAYWRIGHT_MODULE to its index.mjs if needed.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';

const { chromium } = await import(process.env.MEDKIT_PLAYWRIGHT_MODULE
  ? pathToFileURL(path.resolve(process.env.MEDKIT_PLAYWRIGHT_MODULE)).href : 'playwright');
const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.resolve(process.env.MEDKIT_BROWSER_REPORT_DIR || 'tmp/v1-browser');
await mkdir(output, { recursive: true });
const dir = await mkdtemp(path.join(tmpdir(), 'medkit-v1-browser-'));
const env = { ...process.env, DB_PATH: path.join(dir, 'medicine.db'), NODE_ENV: 'production',
  AI_API_KEY: '', AUTH_PASSWORD: '', AUTH_PASSWORD_HASH: '' };
for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY', 'all_proxy', 'NODE_TLS_REJECT_UNAUTHORIZED']) delete env[key];
const real = process.argv.includes('--real-model');
let ai;
if (real) {
  ai = parseEnv(await readFile(path.join(root, '.env.local'), 'utf8'));
  assert.ok(ai.AI_API_KEY && ai.AI_BASE_URL && ai.AI_MODEL, 'Configure .env.local first; never put keys in command arguments.');
}
const checks = [], errors = [], modelCases = [];
let server, browser, page;
const pass = name => { checks.push({ name, status: 'passed' }); console.log(`PASS ${name}`); };
try {
  const reservation = createServer(); reservation.listen(0, '127.0.0.1'); await once(reservation, 'listening');
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  const base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['backend/dist/index.js'], { cwd: root, env: { ...env, PORT: String(port) }, stdio: 'ignore' });
  let ready = false;
  for (let count = 0; count < 100; count++) {
    try { if ((await fetch(`${base}/api/health`)).ok) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, 'Production app must start');
  const call = async (route, body) => {
    const response = await fetch(`${base}/api${route}`, { method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    assert.ok(response.ok, `${route}: ${response.status}`); return (await response.json()).data;
  };
  await fetch(`${base}/api/settings/timezone`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ timezone: 'Asia/Shanghai' }) });
  browser = await chromium.launch({ headless: true,
    ...(process.env.MEDKIT_BROWSER_EXECUTABLE ? { executablePath: process.env.MEDKIT_BROWSER_EXECUTABLE } : {}) });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', acceptDownloads: true });
  // Keep screenshots reproducible when public font CDNs stall. App/API traffic stays real.
  await context.route('**/*', route => route.request().resourceType() === 'font'
    && new URL(route.request().url()).origin !== base ? route.abort() : route.continue());
  await context.addInitScript(() => localStorage.setItem('medkit_ai_setup_prompt_seen', '1'));
  page = await context.newPage(); page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base);
  await page.getByRole('button', { name: '库存对话', exact: true }).click();
  const send = async text => {
    await page.getByLabel('库存指令', { exact: true }).fill(text);
    await page.getByRole('button', { name: '解析库存指令', exact: true }).click();
  };
  const preview = page.getByLabel('库存操作预览', { exact: true });
  const confirm = async () => {
    await page.getByRole('button', { name: '确认执行', exact: true }).click();
    await page.getByRole('status').filter({ hasText: /操作已完成|批次已删除/ }).waitFor();
  };
  const quantity = async id => (await call(`/medicines/${id}`)).quantity;
  await send('新建批次布洛芬，规格300mg，数量20片，有效期2028-06-01');
  await preview.waitFor(); assert.equal((await call('/medicines')).length, 0);
  await confirm(); assert.equal(await quantity(1), '20片');
  pass('browser conversation creates a batch only after confirmation');
  await send('布洛芬出库2片，原因是丢弃'); await preview.waitFor();
  assert.equal(await quantity(1), '20片');
  await page.getByRole('button', { name: '取消操作', exact: true }).click();
  assert.equal(await quantity(1), '20片');
  await send('布洛芬出库2片，原因是丢弃'); await preview.waitFor(); await confirm();
  assert.equal(await quantity(1), '18片');
  pass('browser outbound preview, cancellation, confirmation and stock refresh');
  await send('刚才布洛芬多扣了一片，帮我改回来');
  await page.getByLabel('更正关联的原操作').waitFor();
  assert.match(await page.getByLabel('更正关联的原操作').innerText(), /20片 → 18片/);
  await page.screenshot({ path: path.join(output, 'correction-desktop.png'), fullPage: true });
  await confirm(); assert.equal(await quantity(1), '19片');
  const history = await call('/inventory/history?medicineId=1');
  assert.equal(history.entries[0].related_entry_id, history.entries[1].id);
  pass('browser compensation shows original operation and preserves linked history');
  await send('布洛芬最近一个月库存变化');
  const results = page.getByLabel('对话历史结果'); await results.waitFor();
  assert.match(await results.innerText(), /变动 -2片/);
  const csvDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出完整筛选结果 CSV', exact: true }).click();
  const download = await csvDownload; await download.saveAs(path.join(output, 'history.csv'));
  assert.match(await readFile(path.join(output, 'history.csv'), 'utf8'), /布洛芬/);
  pass('browser history shows deltas and downloads real CSV');
  await send('布洛芬出库99片'); await page.getByRole('alert').filter({ hasText: '库存不足' }).waitFor();
  assert.equal(await quantity(1), '19片');
  pass('browser insufficient stock reports failure without writing');
  await send('新建批次布洛芬，规格200mg，数量5片，有效期2029-01-01'); await preview.waitFor(); await confirm();
  await send('布洛芬出库2片');
  const choice = page.getByRole('button', { name: /批次 #2.*选择此批次/ }); await choice.waitFor();
  assert.equal(await quantity(2), '5片'); await choice.click(); await preview.waitFor(); await confirm();
  assert.equal(await quantity(1), '19片'); assert.equal(await quantity(2), '3片');
  pass('browser ambiguous medicine requires explicit batch selection');
  await page.getByRole('button', { name: '药品列表', exact: true }).click();
  await page.locator('article').filter({ hasText: '300mg' }).getByRole('button').click();
  await page.getByRole('button', { name: '库存历史与调整', exact: true }).click();
  const panel = page.getByLabel('库存历史与调整', { exact: true });
  await panel.getByLabel('操作类型', { exact: true }).selectOption('inbound');
  await panel.getByLabel('调整数量').fill('4'); await panel.getByLabel('变动原因').fill('购买');
  await panel.getByRole('button', { name: '预览库存变更', exact: true }).click();
  await preview.waitFor(); await page.getByRole('button', { name: '确认执行', exact: true }).click();
  await panel.getByRole('status').waitFor(); assert.equal(await quantity(1), '23片');
  await panel.getByLabel('历史操作筛选').selectOption('outbound');
  await page.waitForFunction(() => document.querySelector('[aria-label="库存历史与调整"]')?.textContent.includes('共 1 条记录'));
  assert.match(await panel.innerText(), /变动 -2片/);
  await panel.getByLabel('历史开始日期').fill('2099-01-01');
  await page.waitForFunction(() => document.querySelector('[aria-label="库存历史与调整"]')?.textContent.includes('没有符合条件的记录'));
  pass('browser detail adjustment, unified ledger and type/date filtering');
  await page.getByRole('button', { name: '关闭详情', exact: true }).click();
  await page.reload(); await page.getByRole('button', { name: '库存对话', exact: true }).click();
  await send('查看所有药箱历史'); await results.waitFor(); assert.match(await results.innerText(), /23片/);
  pass('browser reload preserves stock and history');
  await page.setViewportSize({ width: 390, height: 844 });
  await send('批次1出库1片'); await preview.waitFor();
  await page.getByRole('button', { name: '确认执行', exact: true }).scrollIntoViewIfNeeded();
  const confirmBox = await page.getByRole('button', { name: '确认执行', exact: true }).boundingBox();
  assert.ok(confirmBox && confirmBox.x >= 0 && confirmBox.x + confirmBox.width <= 390);
  assert.ok(confirmBox.y >= 0 && confirmBox.y + confirmBox.height <= 844);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: path.join(output, 'preview-mobile.png'), fullPage: true });
  await page.getByRole('button', { name: '取消操作', exact: true }).click();
  pass('mobile viewport keeps preview and confirmation reachable without horizontal overflow');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await send('批次1出库1片'); await preview.waitFor();
  const current = await call('/medicines/1');
  const concurrent = await call('/inventory/preview', { command: { type: 'edit', medicineId: 1,
    medicine: { ...current, notes: 'synthetic concurrent edit' } } });
  await call('/inventory/commit', { proposalId: concurrent.id, confirmed: true });
  await page.getByRole('button', { name: '确认执行', exact: true }).click();
  await page.getByRole('alert').waitFor(); assert.equal(await quantity(1), '23片');
  await page.getByRole('button', { name: '取消操作', exact: true }).click();
  pass('browser stale confirmation reports failure without applying the old preview');
  await page.getByRole('button', { name: '添加药品', exact: true }).click();
  await page.getByRole('button', { name: '直接手动填写', exact: true }).click();
  await page.getByLabel('药品名称', { exact: true }).fill('验收测试维生素C');
  await page.getByLabel('剩余数量', { exact: true }).fill('10片');
  await page.getByLabel('有效期', { exact: true }).fill('2020-01-01');
  await page.getByRole('button', { name: '确认添加', exact: true }).click();
  await page.getByRole('button', { name: '关闭弹窗', exact: true }).waitFor({ state: 'hidden' });
  assert.equal(await quantity(3), '10片');
  assert.equal((await call('/inventory/history?medicineId=3')).total, 1);
  await page.getByRole('button', { name: '药品列表', exact: true }).click();
  assert.match(await page.locator('article').filter({ hasText: '验收测试维生素C' }).innerText(), /已过期/);
  pass('original manual add, list and expiry display work with unified inventory ledger');
  await page.getByRole('button', { name: '库存对话', exact: true }).click();
  if (real) {
    // Credentials remain in this isolated browser context, never in reports or screenshots.
    await page.evaluate(config => localStorage.setItem('medkit_settings', JSON.stringify(config)), {
      aiApiKey: ai.AI_API_KEY, aiBaseUrl: ai.AI_BASE_URL, aiModel: ai.AI_MODEL,
    });
    await page.reload(); await page.getByRole('button', { name: '库存对话', exact: true }).click();
    await page.getByRole('checkbox').check();
    if (!process.argv.includes('--original-ai-only')) {
    let modelCalls = 0;
    const fixtures = JSON.parse(await readFile(path.join(root, '.docs/DevelopingFiles/fixtures/v1-real-model-cases.json'), 'utf8'));
    for (const { mode, amount, text: phrase } of process.argv.includes('--model-scenarios-only') ? [] : fixtures) {
      try {
      // These paraphrases exercise model fallback, not the deterministic parser.
      const pending = page.waitForResponse(r => r.url().endsWith('/inventory/ai-chat') && r.request().method() === 'POST', { timeout: 90000 });
      await send(phrase);
      const reply = await (await pending).json();
      if (reply.parser === 'model') modelCalls++;
      // Two batches exist: the model must not choose either of them itself.
      assert.equal(reply.data.kind, 'clarify');
      const selected = page.waitForResponse(r => r.url().endsWith('/inventory/ai-chat') && r.request().method() === 'POST', { timeout: 90000 });
      await page.getByRole('button', { name: /批次 #1.*选择此批次/ }).click();
      const proposal = await (await selected).json();
      assert.ok(!proposal.error, `${phrase}: ${proposal.error}`);
      assert.equal(proposal.parser, 'model', 'Selected ambiguous paraphrase must actually call the external model'); modelCalls++;
      assert.equal(proposal.data.kind, 'preview', `${phrase}: ${proposal.data.message}`); assert.equal(proposal.data.preview.command.mode, mode);
      assert.equal(Number(proposal.data.preview.command.amount), amount);
      await preview.waitFor(); assert.equal(await quantity(1), '23片');
      await page.getByRole('button', { name: '取消操作', exact: true }).click();
      modelCases.push({ text: phrase, expectedMode: mode, expectedAmount: amount, parser: 'model', status: 'passed' });
      console.log(`PASS model paraphrase ${mode} ${amount}`);
      } catch (error) {
        modelCases.push({ text: phrase, expectedMode: mode, expectedAmount: amount, status: 'failed', error: error.message });
        console.log(`FAIL model paraphrase ${mode} ${amount}: ${error.message}`);
        assert.equal(await quantity(1), '23片', 'Failed interpretation must never mutate stock');
      }
    }
    const failedFixtures = modelCases.filter(test => test.status === 'failed');
    if (!failedFixtures.length && modelCalls) pass(`real model: 30 paraphrases, ${modelCalls} external calls, correct intent/amount and batch confirmation (previews cancelled)`);
    const modelTask = async text => {
      const wait = () => page.waitForResponse(r => r.url().endsWith('/inventory/ai-chat') && r.request().method() === 'POST', { timeout: 90000 });
      let pending = wait(); await send(text); let response = await pending; let json = await response.json();
      if (json.data?.kind === 'clarify' && json.data.candidates?.length > 1) {
        pending = wait(); await page.getByRole('button', { name: /批次 #1.*选择此批次/ }).click();
        response = await pending; json = await response.json();
      }
      assert.ok(response.status() < 500, `${text}: ${json.error}`);
      if (response.ok()) assert.equal(json.parser, 'model', `Expected a real model call: ${text}`);
      modelCases.push({ text, parser: response.ok() ? json.parser : 'upstream model and server validation', httpStatus: response.status(), kind: json.data?.kind, error: json.error });
      return { response, json };
    };
    const changedByModel = async (text, mode, expected, retryTransport = false) => {
      const before = await quantity(1), beforeTotal = (await call('/inventory/history?medicineId=1')).total;
      const { json } = await modelTask(text);
      assert.equal(json.data?.kind, 'preview', `${text}: ${JSON.stringify(json)}`);
      assert.equal(json.data.preview.command.mode, mode); assert.equal(json.data.preview.after, expected);
      assert.equal(await quantity(1), before); await preview.waitFor();
      if (retryTransport) {
        // Let the real server commit, then lose only the HTTP response; retry must replay it.
        await page.route('**/api/inventory/commit', async route => { await route.fetch(); await route.abort('failed'); }, { times: 1 });
        await page.getByRole('button', { name: '确认执行', exact: true }).click();
        await page.getByRole('alert').waitFor();
        assert.equal(await quantity(1), expected);
      }
      await confirm(); assert.equal(await quantity(1), expected);
      assert.equal((await call('/inventory/history?medicineId=1')).total, beforeTotal + 1);
      pass(`real model committed ${mode}${retryTransport ? ' with lost-response idempotent retry' : ''}`);
    };
    await changedByModel('布洛芬账上添上2片，事由购置', 'inbound', '25片');
    await changedByModel('布洛芬账上拿走3片，事由转赠', 'outbound', '22片', true);
    await changedByModel('布洛芬库存核实结果16片，事由核对实物', 'set', '16片');
    const { json: correctionProposal } = await modelTask('布洛芬上一笔扣账记多1片，请冲销错误部分，事由错误扣账');
    assert.equal(correctionProposal.data?.kind, 'preview');
    assert.equal(correctionProposal.data.preview.command.mode, 'correction');
    assert.equal(correctionProposal.data.preview.originalEntry.quantity_before, '25片');
    assert.equal(correctionProposal.data.preview.originalEntry.quantity_after, '22片');
    await page.getByLabel('更正关联的原操作').waitFor();
    await page.screenshot({ path: path.join(output, 'real-model-correction.png'), fullPage: true });
    await confirm(); assert.equal(await quantity(1), '17片');
    const ledger = await call('/inventory/history?medicineId=1');
    assert.equal(ledger.entries[0].related_entry_id, correctionProposal.data.preview.originalEntry.id);
    pass('real model correction commits compensation linked to the actual original event');
    const { json: dated } = await modelTask('布洛芬这最近30天都怎么动过？只列扣出的账');
    assert.equal(dated.data?.kind, 'history'); assert.equal(dated.data.filter.type, 'outbound');
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const from = new Date(`${today}T00:00:00Z`); from.setUTCDate(from.getUTCDate() - 30);
    assert.equal(dated.data.filter.from, from.toISOString().slice(0, 10)); assert.equal(dated.data.filter.to, today);
    assert.equal(dated.data.history.total, 2); await results.waitFor();
    pass('real model history applies actual date range, medicine and outbound filter');
    const { json: all } = await modelTask('整个药箱最近七天的账目，按时间列给我');
    assert.equal(all.data?.kind, 'history'); assert.ok(!all.data.filter.medicineId);
    assert.ok(all.data.filter.from && all.data.filter.to); await results.waitFor();
    pass('real model queries all-batch history with a bounded date range');
    const { json: created } = await modelTask('全新一批阿莫西林，规格250mg，20粒，到期2028-06-01，请单独建账');
    assert.equal(created.data?.kind, 'preview'); assert.equal(created.data.preview.command.type, 'create');
    assert.equal((await call('/medicines')).length, 3); await preview.waitFor(); await confirm();
    assert.equal(await quantity(4), '20粒'); assert.equal((await call('/inventory/history?medicineId=4')).total, 1);
    pass('real model creates a separate batch with explicit specification, quantity and expiry');
    const { json: deleted } = await modelTask('阿莫西林这条重复登记请注销，事由重复登记');
    assert.equal(deleted.data?.kind, 'preview'); assert.equal(deleted.data.preview.command.type, 'delete');
    await preview.waitFor(); await confirm();
    assert.equal((await call('/inventory/history?medicineId=4')).total, 2);
    const { json: archived } = await modelTask('阿莫西林之前的进出账列给我');
    assert.equal(archived.data?.kind, 'history'); assert.equal(archived.data.history.total, 2); await results.waitFor();
    pass('real model deletion requires confirmation and archived history remains queryable');
    for (const text of ['布洛芬库存拿走1片', '布洛芬账上拿走一些，事由转赠']) {
      const { json } = await modelTask(text); assert.equal(json.data?.kind, 'clarify');
      assert.equal(await quantity(1), '17片');
    }
    pass('real model missing reason or amount asks for clarification without guessing');
    for (const text of ['布洛芬账上拿走999片，事由转赠', '布洛芬账上拿走2盒，事由转赠']) {
      const { response, json } = await modelTask(text);
      assert.equal(response.status(), 400); assert.match(json.error, /库存不足|单位不一致/);
      await page.getByRole('alert').waitFor(); assert.equal(await quantity(1), '17片');
    }
    pass('real model proposals cannot bypass insufficient-stock or unit validation');
    assert.equal(failedFixtures.length, 0, 'All declared real-model paraphrases must pass');
    }
    const parseOriginal = async text => {
      await page.getByRole('button', { name: '添加药品', exact: true }).click();
      await page.getByPlaceholder(/例如：布洛芬缓释胶囊/).fill(text);
      await page.getByRole('button', { name: /^AI 解析/ }).click();
    };
    const beforeSingle = (await call('/medicines')).length;
    await parseOriginal('葡萄糖片，规格1g/片，数量10片，有效期2028-06-01，存放位置验收柜');
    await page.getByRole('button', { name: '确认添加', exact: true }).waitFor({ timeout: 90000 });
    await page.waitForFunction(() => {
      const button = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '确认添加');
      return button && !button.disabled;
    }, null, { timeout: 90000 });
    await page.screenshot({ path: path.join(output, 'real-ai-add-review.png'), fullPage: true });
    await page.getByRole('button', { name: '编辑信息', exact: true }).click();
    assert.match(await page.getByLabel('药品名称', { exact: true }).inputValue(), /葡萄糖/);
    assert.equal(await page.getByLabel('剩余数量', { exact: true }).inputValue(), '10片');
    assert.equal((await call('/medicines')).length, beforeSingle);
    await page.getByRole('button', { name: '确认添加', exact: true }).click();
    await page.getByRole('button', { name: '关闭弹窗', exact: true }).waitFor({ state: 'hidden' });
    const parsedMedicine = (await call('/medicines')).find(row => /葡萄糖/.test(row.name));
    assert.equal(parsedMedicine.quantity, '10片');
    assert.equal((await call(`/inventory/history?medicineId=${parsedMedicine.id}`)).total, 1);
    pass('original real AI streaming text add populates review and records inbound only after confirmation');
    const beforeBatch = (await call('/medicines')).length;
    await parseOriginal('蒙脱石散，规格3g/袋，数量6袋，有效期2028-06-01\n葡萄糖酸钙片，规格0.5g/片，数量12片，有效期2029-06-01');
    const addAll = page.getByRole('button', { name: '全部添加 (2条)', exact: true });
    await addAll.waitFor({ timeout: 90000 }); await page.waitForFunction(() => {
      const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('全部添加 (2条)'));
      return b && !b.disabled;
    }, null, { timeout: 90000 });
    assert.equal((await call('/medicines')).length, beforeBatch); await addAll.click();
    await page.getByRole('button', { name: '关闭弹窗', exact: true }).waitFor({ state: 'hidden' });
    const afterBatch = await call('/medicines'); assert.equal(afterBatch.length, beforeBatch + 2);
    for (const [name, quantity] of [['蒙脱石', '6袋'], ['葡萄糖酸钙', '12片']]) {
      const row = afterBatch.find(item => item.name.includes(name)); assert.equal(row.quantity, quantity);
      assert.equal((await call(`/inventory/history?medicineId=${row.id}`)).total, 1);
    }
    pass('original real AI batch streaming add confirms two medicines atomically with inventory history');
  }
  assert.deepEqual(errors, []); pass('no uncaught browser JavaScript errors');
  await writeFile(path.join(output, 'results.json'), JSON.stringify({ verifiedAt: new Date().toISOString(),
    browser: await browser.version(), checks, realModel: real ? { model: ai.AI_MODEL, tested: true, paraphrasesSkipped: process.argv.includes('--model-scenarios-only') || process.argv.includes('--original-ai-only'), scope: 'See modelCases for actual executed cases and checks for verified flows' } : { tested: false, reason: 'No accessible test credentials' },
    modelCases, database: 'disposable synthetic data', apiMocking: false,
    externalFontRequests: 'blocked; system fallback fonts used for deterministic screenshots' }, null, 2) + '\n');
} catch (error) {
  await page?.screenshot({ path: path.join(output, 'failure.png'), fullPage: true }).catch(() => {});
  await writeFile(path.join(output, 'failure-results.json'), JSON.stringify({ verifiedAt: new Date().toISOString(), checks, modelCases, error: error.message }, null, 2) + '\n');
  throw error;
} finally {
  await browser?.close();
  if (server && server.exitCode === null) { const ended = once(server, 'exit'); server.kill(); await ended; }
  await rm(dir, { recursive: true, force: true });
}
