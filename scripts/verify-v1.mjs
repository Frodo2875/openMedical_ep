// Build first. No real medicine data, API credentials or notification channels are used.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const require = createRequire(import.meta.url);
const Database = require('better-sqlite3');
const root = fileURLToPath(new URL('../', import.meta.url));
const dir = await mkdtemp(path.join(tmpdir(), 'medkit-v1-runtime-'));
const dbPath = path.join(dir, 'medicine.db');
const env = { ...process.env, DB_PATH: dbPath, NODE_ENV: 'production',
  MEDKIT_ENTRY_POINT: 'http', AI_API_KEY: '', AUTH_PASSWORD: '', AUTH_PASSWORD_HASH: '' };
for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY', 'all_proxy', 'NODE_TLS_REJECT_UNAUTHORIZED']) delete env[key];
const checks = [];
let server, base, client, transport;
const pass = name => { checks.push({ name, status: 'passed' }); console.log(`PASS ${name}`); };

async function stop() {
  if (!server || server.exitCode !== null || server.signalCode !== null) return;
  const ended = once(server, 'exit'); server.kill('SIGTERM');
  const timer = setTimeout(() => server.kill('SIGKILL'), 5000);
  try { await ended; } finally { clearTimeout(timer); }
}
async function start(extra = {}) {
  const reservation = createServer(); reservation.listen(0, '127.0.0.1');
  await once(reservation, 'listening'); const port = reservation.address().port;
  await new Promise((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['backend/dist/index.js'], { cwd: root,
    env: { ...env, PORT: String(port), ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = ''; server.stdout.on('data', chunk => { logs += chunk; }); server.stderr.on('data', chunk => { logs += chunk; });
  for (let count = 0; count < 100; count++) {
    if (server.exitCode !== null) throw new Error(`Startup failed: ${logs}`);
    try { if ((await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(500) })).ok) return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Startup timeout: ${logs}`);
}
async function call(route, { method = 'GET', body, status = 200, headers = {} } = {}) {
  const response = await fetch(`${base}/api${route}`, { method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  assert.ok((Array.isArray(status) ? status : [status]).includes(response.status), `${method} ${route}: ${response.status}`);
  const json = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
  return { status: response.status, json, response };
}
async function preview(command, requestKey) { return (await call('/inventory/preview', { method: 'POST', body: { command, requestKey } })).json.data; }
async function commit(id, confirmed = true, status = 200) {
  return call('/inventory/commit', { method: 'POST', body: { proposalId: id, confirmed }, status });
}
async function stock() { return (await call('/medicines/1')).json.data.quantity; }
const outbound = amount => ({ type: 'stock', medicineId: 1, mode: 'outbound', amount, unit: '片', reason: '使用' });

try {
  await start();
  const page = await fetch(`${base}/`); assert.equal(page.status, 200);
  const html = await page.text(); const asset = html.match(/src="(\/assets\/[^\"]+\.js)"/);
  assert.ok(asset); assert.equal((await fetch(`${base}${asset[1]}`)).status, 200);
  pass('production page, static JavaScript and health endpoint');
  await call('/settings/timezone', { method: 'PUT', body: { timezone: 'Asia/Shanghai' } });
  for (const medicine of [
    { name: '布洛芬', spec: '300mg', expires_at: '2028-06-01', quantity: '20片' },
    { name: '布洛芬', spec: '200mg', expires_at: '2029-01-01', quantity: '5片' },
  ]) await commit((await preview({ type: 'create', medicine })).id);
  pass('independent batches and initial inbound ledger');

  const ambiguous = (await call('/inventory/chat', { method: 'POST', body: { text: '布洛芬出库两片' } })).json.data;
  assert.equal(ambiguous.kind, 'clarify'); assert.equal(ambiguous.candidates.length, 2);
  const dialogue = (await call('/inventory/chat', { method: 'POST', body: { text: '布洛芬出库两片', medicineId: 1 } })).json.data;
  assert.equal(dialogue.kind, 'preview'); assert.equal(await stock(), '20片');
  await commit(dialogue.preview.id, false, 409); assert.equal(await stock(), '20片');
  await commit(dialogue.preview.id); assert.equal(await stock(), '18片');
  await commit(dialogue.preview.id); assert.equal(await stock(), '18片');
  pass('conversation ambiguity, preview, explicit confirmation and replay');

  const p1 = await preview(outbound('10')); const p2 = await preview(outbound('10'));
  const concurrent = await Promise.all([commit(p1.id, true, [200, 409]), commit(p2.id, true, [200, 409])]);
  assert.deepEqual(concurrent.map(result => result.status).sort(), [200, 409]);
  assert.equal(await stock(), '8片');
  pass('concurrent stale previews cannot overspend stock');
  const retry = await preview(outbound('1'), 'runtime-retry-0001');
  const replays = await Promise.all([commit(retry.id), commit(retry.id)]);
  assert.equal(replays[0].json.data.entries[0].id, replays[1].json.data.entries[0].id);
  assert.equal(await stock(), '7片');
  pass('concurrent duplicate confirmations create only one ledger event');

  const original = replays[0].json.data.entries[0];
  const corrected = await preview({ type: 'stock', medicineId: 1, mode: 'correction', amount: '0.5', unit: '片', reason: '多扣半片', relatedEntryId: original.id });
  const correction = (await commit(corrected.id)).json.data;
  assert.equal(correction.entries[0].related_entry_id, original.id); assert.equal(await stock(), '7.5片');
  pass('partial compensation preserves original event and links correction');

  client = new Client({ name: 'v1-runtime-verification', version: '1.0.0' });
  transport = new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'backend/dist/mcp-server.js')], env, stderr: 'pipe' });
  transport.stderr.on('data', () => {}); await client.connect(transport);
  const tool = async (name, args) => {
    const result = await client.callTool({ name, arguments: args }); assert.ok(!result.isError, JSON.stringify(result));
    return JSON.parse(result.content[0].text);
  };
  const tools = (await client.listTools()).tools.map(row => row.name);
  assert.ok(tools.length >= 13); // Later versions may add tools while keeping the original contract.
  const mcpPreview = await tool('preview_inventory_operation', { command: outbound('0.5') });
  await tool('commit_inventory_operation', { proposalId: mcpPreview.preview.id, confirmed: true });
  assert.equal(await stock(), '7片');
  const ledger = await tool('inventory_history', { medicineId: 1 });
  assert.equal(ledger.entries[0].source, 'mcp');
  pass('13 MCP tools and HTTP/MCP shared database confirmation flow');

  // Race separate HTTP and MCP database connections, not only same-process HTTP requests.
  const crossHttp = await preview(outbound('1'));
  const crossMcp = await tool('preview_inventory_operation', { command: outbound('1') });
  const cross = await Promise.all([
    commit(crossHttp.id, true, [200, 409]),
    client.callTool({ name: 'commit_inventory_operation', arguments: { proposalId: crossMcp.preview.id, confirmed: true } }),
  ]);
  assert.equal(Number(cross[0].status === 200) + Number(!cross[1].isError), 1);
  assert.equal(await stock(), '6片');
  pass('separate HTTP/MCP connections serialize writes and reject stale writer');

  const deletePreview = await tool('delete_medicine', { id: 2 });
  await tool('commit_inventory_operation', { proposalId: deletePreview.preview.id, confirmed: true });
  await call('/medicines/2', { status: 404 });
  const deletedHistory = (await call('/inventory/history?medicineId=2')).json.data;
  assert.equal(deletedHistory.total, 2); assert.equal(deletedHistory.entries[0].type, 'delete');
  const deletedQuery = (await call('/inventory/chat', { method: 'POST', body: { text: '批次2历史' } })).json.data;
  assert.equal(deletedQuery.kind, 'history');
  pass('deleted batch remains queryable with immutable snapshots');

  const csv = await call('/inventory/export?medicineId=1');
  assert.ok((await csv.response.text()).includes('多扣半片'));
  const beforeRestart = (await call('/inventory/history')).json.data.total;
  await client.close(); client = null; await transport.close(); transport = null;
  await stop(); await start();
  assert.equal(await stock(), '6片');
  assert.equal((await call('/inventory/history')).json.data.total, beforeRestart);
  const restartReplay = (await commit(retry.id)).json.data;
  assert.equal(restartReplay.entries[0].id, original.id); assert.equal(await stock(), '6片');
  pass('CSV export, restart persistence and durable idempotency cache');

  const live = new Database(dbPath, { readonly: true }); const snapshot = path.join(dir, 'snapshot.db');
  try { await live.backup(snapshot); } finally { live.close(); }
  const saved = new Database(snapshot, { readonly: true });
  try { await saved.backup(path.join(dir, 'restored.db')); }
  finally { saved.close(); }
  const check = new Database(path.join(dir, 'restored.db'), { readonly: true });
  try {
    assert.equal(check.pragma('integrity_check', { simple: true }), 'ok');
    assert.equal(check.prepare('SELECT COUNT(*) n FROM inventory_entries').get().n, beforeRestart);
    assert.equal(check.prepare('SELECT quantity FROM medicines WHERE id=1').get().quantity, '6片');
  } finally { check.close(); }
  pass('SQLite online snapshot and restore preserve stock and ledger');

  await stop();
  const argon2 = require('argon2');
  const password = 'temporary-v1-verification';
  await start({ AUTH_PASSWORD_HASH: await argon2.hash(password) });
  await call('/inventory/history', { status: 401 }); await call('/health');
  await call('/patrol/tasks', { status: 401 });
  const login = await call('/auth/login', { method: 'POST', body: { password } });
  const cookie = login.response.headers.get('set-cookie').split(';')[0];
  await call('/inventory/history', { headers: { Cookie: cookie } });
  await call('/patrol/tasks', { headers: { Cookie: cookie } });
  pass('inventory endpoints respect authentication and public health check');

  const reportIndex = process.argv.indexOf('--report');
  if (reportIndex >= 0) {
    if (!process.argv[reportIndex + 1]) throw new Error('--report needs a path');
    await writeFile(path.resolve(process.argv[reportIndex + 1]), JSON.stringify({
      verifiedAt: new Date().toISOString(), timezone: 'Asia/Shanghai', checks,
      externalModels: 'not tested; no real credentials used', notifications: 'not sent', realMedicineData: 'not accessed',
    }, null, 2) + '\n');
  }
  console.log(`Completed ${checks.length} runtime acceptance groups; all temporary processes and data will be removed.`);
} finally {
  await client?.close(); await transport?.close(); await stop(); await rm(dir, { recursive: true, force: true });
}
