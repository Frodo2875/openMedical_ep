// Explicit --real-model consumes the existing local test model configuration.
// All databases, credentials and browser profiles are isolated from the real medkit.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'node:net';
import { createHash, randomUUID } from 'node:crypto';
import { parseEnv } from 'node:util';
import Database from 'better-sqlite3';

const root = process.cwd();
const out = path.resolve(process.env.MEDKIT_TRENDING_OUTPUT || 'tmp/trending-20261209/comparison');
await mkdir(out, { recursive: true });
const baseline = path.resolve(process.env.MEDKIT_BASELINE_ENTRY || 'tmp/trending-20261209/baseline/index.cjs');
const updated = path.resolve('backend/dist/index.js');
const corpusPath = process.env.MEDKIT_COMPARISON_CORPUS || 'tmp/text-search-real-20261208/replay/corpus.local.json';
const casesPath = process.env.MEDKIT_SEARCH_CASES || 'tmp/text-search-real-20261208/replay/results.json';
const corpusBytes = await readFile(corpusPath), corpus = JSON.parse(corpusBytes);
const searchCases = JSON.parse(await readFile(casesPath)).cases.map(({ id, query, fields, source, actualDocs }) => ({
  id, query, ...(fields ? { fields } : {}), ...(source ? { source } : {}), expectedDocs: actualDocs,
}));
const questions = JSON.parse(await readFile('.docs/DevelopingFiles/V4_1/fixtures/followup-knowledge.json'));
const selectedDocs = JSON.parse(await readFile('.docs/DevelopingFiles/V1_V4_REVIEW/evidence/official-source-snapshots.json'));
const realModel = process.argv.includes('--real-model');
const ai = realModel ? parseEnv(await readFile('.env.local', 'utf8')) : {};
if (realModel) assert.ok(ai.AI_API_KEY && ai.AI_MODEL && ai.AI_BASE_URL);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const report = {
  at: new Date().toISOString(), mode: 'real production HTTP; isolated databases; same public corpus',
  corpus: { documents: corpus.length, sha256: sha(corpusBytes) },
  artifacts: { baseline: sha(await readFile(baseline)), updated: sha(await readFile(updated)) },
  searchCases, search: [], latency: { baseline: [], updated: [] }, model: [], checks: [],
  realModel, configuredModel: ai.AI_MODEL, realDataAccessed: false,
};
const dir = await mkdtemp(path.join(tmpdir(), 'medkit-trending-'));
const services = [];
const password = randomUUID(), token = randomUUID() + randomUUID();
async function freePort() {
  const s = createServer(); s.listen(0, '127.0.0.1'); await once(s, 'listening');
  const port = s.address().port; await new Promise(r => s.close(r)); return port;
}
async function start(name, entry, enabled) {
  const file = path.join(dir, name + '.db'), db = new Database(file);
  try {
    db.exec('CREATE TABLE knowledge_documents(id TEXT PRIMARY KEY,json TEXT NOT NULL,created_at TEXT NOT NULL)');
    const put = db.prepare('INSERT INTO knowledge_documents VALUES(?,?,?)');
    db.transaction(() => corpus.forEach(d => put.run(d.id, JSON.stringify(d), d.retrievedAt)))();
  } finally { db.close(); }
  const port = await freePort(), env = { ...process.env, NODE_ENV: 'production', HOST: '127.0.0.1',
    PORT: String(port), DB_PATH: file, AUTH_PASSWORD: password, AUTH_PASSWORD_HASH: '',
    AI_API_KEY: '', MEDKIT_METRICS_ENABLED: enabled ? '1' : '', MEDKIT_METRICS_TOKEN: token };
  for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'NODE_TLS_REJECT_UNAUTHORIZED']) delete env[key];
  const child = spawn(process.execPath, [entry], { cwd: root, env, stdio: 'ignore' });
  const svc = { name, child, file, base: `http://127.0.0.1:${port}`, cookie: '' }; services.push(svc);
  for (let n = 0; n < 150; n++) {
    if (child.exitCode !== null) throw Error(name + ' exited: ' + child.exitCode);
    try { if ((await fetch(svc.base + '/api/health')).ok) break; } catch {}
    await new Promise(r => setTimeout(r, 50));
  }
  const login = await fetch(svc.base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
  assert.equal(login.status, 200); svc.cookie = login.headers.get('set-cookie').split(';')[0]; return svc;
}
async function api(svc, route, body, headers = {}) {
  const start = performance.now();
  const r = await fetch(svc.base + '/api' + route, { method: body === undefined ? 'GET' : 'POST',
    headers: { cookie: svc.cookie, 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(125000) });
  const json = await r.json(); return { status: r.status, json, milliseconds: performance.now() - start };
}
function signature(data) {
  return { total: data.total, items: data.items.map(({ document, hits }) => ({ document: document.id, hits })) };
}
function norm(s) { return [...s].map(c => c.normalize('NFKC').toLowerCase()).join(''); }
function expected(input, documents) {
  const terms = [...new Set(input.query.trim().split(/\s+/).map(norm))];
  const result = [];
  for (const d of documents) {
    if (input.source && input.source !== 'all' && input.source !== d.source) continue;
    const fields = Object.entries(d.fields).filter(([key, text]) => (!input.fields || input.fields.includes(key)) && terms.every(t => norm(text).includes(t))).map(([key]) => key);
    if (fields.length) result.push([d.id, fields.sort()]);
  }
  return result.sort((a,b) => a[0].localeCompare(b[0]));
}
async function allSearch(svc, input) {
  const items = []; let total, offset = 0;
  do {
    const r = await api(svc, '/knowledge/text-search', { ...input, limit: 20, offset });
    assert.equal(r.status, 200); total ??= r.json.data.total; assert.equal(r.json.data.total, total);
    items.push(...r.json.data.items); offset += 20;
  } while (offset < total);
  return { total, items };
}
function stats(values) {
  const sorted = [...values].sort((a,b) => a-b);
  return { n: sorted.length, p50Ms: sorted[Math.ceil(sorted.length * .5)-1], p95Ms: sorted[Math.ceil(sorted.length * .95)-1], maxMs: sorted.at(-1) };
}
try {
  const before = await start('baseline', baseline, false), after = await start('updated', updated, true);
  // Keep the 142-document search corpus unchanged; model snapshots are added only after search timing.
  const documents = corpus;
  for (const { id, expectedDocs, ...input } of searchCases) {
    const a = await allSearch(before, input), b = await allSearch(after, input);
    assert.deepEqual(signature(a), signature(b), id + ' before/after output');
    const got = b.items.map(x => [x.document.id, [...new Set(x.hits.map(h => h.field))].sort()]).sort((a,b) => a[0].localeCompare(b[0]));
    assert.deepEqual(got, expected(input, documents), id + ' independent literal reference');
    assert.equal(b.total, expectedDocs, id + ' historical result');
    report.search.push({ id, passed: true, documents: b.total, fields: got.reduce((n,x) => n+x[1].length,0) });
  }
  console.log('SEARCH ' + report.search.length + '/' + searchCases.length + ' identical');
  // Warm both processes, then alternate the order per round to limit order and warmup bias.
  for (const svc of services) for (const { id, expectedDocs, ...input } of searchCases) await api(svc, '/knowledge/text-search', { ...input, limit: 20 });
  for (let round = 0; round < 6; round++) {
    for (const { id, expectedDocs, ...input } of searchCases) {
      for (const svc of round % 2 ? [after,before] : [before,after]) {
        const r = await api(svc, '/knowledge/text-search', { ...input, limit: 20 }); assert.equal(r.status, 200);
        report.latency[svc.name].push(r.milliseconds);
      }
    }
  }
  report.performance = Object.fromEntries(Object.entries(report.latency).map(([k,v]) => [k,stats(v)]));
  for (const svc of [before,after]) {
    const db = new Database(svc.file);
    try {
      const insert = db.prepare('INSERT OR IGNORE INTO knowledge_documents VALUES(?,?,?)');
      db.transaction(() => selectedDocs.forEach(d => insert.run(d.id, JSON.stringify(d), d.retrievedAt)))();
    } finally { db.close(); }
  }
  const finalDocuments = [...new Map([...corpus, ...selectedDocs].map(d => [d.id,d])).values()];
  report.corpus.withModelSnapshots = finalDocuments.length;
  for (const [index,q] of (realModel ? questions : []).entries()) {
    for (const svc of index % 2 ? [after,before] : [before,after]) {
      const docs = q.documents.map(i => selectedDocs[i]);
      const r = await api(svc, '/knowledge/ai-chat', { text: q.text, documentIds: docs.map(d => d.id) }, {
        'X-AI-Api-Key': ai.AI_API_KEY, 'X-AI-Base-Url': ai.AI_BASE_URL, 'X-AI-Model': ai.AI_MODEL,
      });
      const data = r.json.data;
      const row = { id: q.id, variant: svc.name, status: r.status, parser: r.json.parser, kind: data?.kind, milliseconds: r.milliseconds,
        fieldsExact: false, citationsExact: false, passed: false, code: data?.code };
      report.model.push(row);
      try {
        assert.equal(r.status, 200); assert.equal(row.parser, 'model'); assert.equal(data.kind, 'answer');
        for (const field of q.fields) assert.ok(data.rows.some(x => x.field === field));
        for (const entry of data.rows) for (const [i,doc] of docs.entries()) {
          const cell = entry.cells[i]; assert.equal(cell.documentId, doc.id); assert.equal(cell.source.sourceId, doc.sourceId); assert.equal(cell.source.url, doc.url);
          if (doc.fields[entry.field]) assert.equal(cell.text, doc.fields[entry.field]);
          else { assert.equal(cell.available, false); assert.match(cell.text, /无法确认/); }
        }
        row.fieldsExact = true;
        for (const e of data.explanations || []) assert.ok(docs.find(d => d.id === e.documentId)?.fields[e.field]?.includes(e.quote));
        row.citationsExact = true; row.passed = true;
        row.translationCount = data.explanations?.length || 0; row.filteredCount = data.filteredExplanations?.length || 0;
      } catch (e) { row.failure = e.message; }
      console.log(`MODEL ${q.id} ${svc.name}: ${row.passed ? 'PASS' : 'FAIL'} ${row.parser} ${Math.round(row.milliseconds)}ms`);
      await writeFile(path.join(out, 'progress.json'), JSON.stringify(report, null, 2));
    }
  }
  const headers = { Authorization: `Bearer ${token}` };
  assert.equal((await fetch(before.base + '/api/metrics', { headers: { cookie: before.cookie } })).status, 404);
  assert.equal((await fetch(after.base + '/api/metrics')).status, 401);
  assert.equal((await fetch(after.base + '/api/metrics', { headers: { cookie: after.cookie } })).status, 200);
  const metricResponse = await fetch(after.base + '/api/metrics', { headers }); assert.equal(metricResponse.status, 200);
  const metricBefore = await metricResponse.text();
  await api(after, '/knowledge/text-search', { query: '' });
  await api(after, '/knowledge/documents/private-test-id');
  await fetch(after.base + '/api/knowledge/materials');
  const metricAfter = await (await fetch(after.base + '/api/metrics', { headers })).text();
  assert.match(metricAfter, /medkit_http_requests_total\{method="POST",route="\/api\/knowledge\/text-search",status="400"\} 1/);
  assert.match(metricAfter, /route="\/api\/knowledge\/documents\/:id",status="404"\} 1/);
  assert.match(metricAfter, /route="\/api\/knowledge\/materials",status="401"\} 1/);
  assert.ok(!metricAfter.includes('private-test-id') && !metricAfter.includes(token) && !metricAfter.includes(ai.AI_API_KEY || 'impossible-key-marker'));
  assert.equal((await fetch(after.base + '/api/knowledge/materials', { headers })).status, 401);
  await writeFile(path.join(out, 'metrics.prom'), metricAfter);
  report.checks.push({ name: 'disabled=404; anonymous=401; admin and scrape token=200; token cannot access business; 400/404/401 counted; no ID or secret labels', passed: true,
    priorMetricBytes: metricBefore.length, metricBytes: metricAfter.length });
  // Optional actual Prometheus binary, downloaded and checksum-verified separately from its official release.
  if (process.env.MEDKIT_PROMETHEUS_EXECUTABLE) {
    const port = await freePort(), tokenFile = path.join(dir,'scrape-token'); await writeFile(tokenFile, token, { mode: 0o600 });
    const config = path.join(dir,'prometheus.json');
    await writeFile(config, JSON.stringify({ global: { scrape_interval: '1s' }, scrape_configs: [{ job_name: 'medkit', metrics_path: '/api/metrics', authorization: { credentials_file: tokenFile }, static_configs: [{ targets: [after.base.replace('http://','')] }] }] }));
    const child = spawn(process.env.MEDKIT_PROMETHEUS_EXECUTABLE, [`--config.file=${config}`,`--storage.tsdb.path=${path.join(dir,'tsdb')}`,`--web.listen-address=127.0.0.1:${port}`], { stdio: 'ignore' });
    services.push({ child });
    let value;
    for (let n=0;n<100;n++) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/api/v1/query?query=` + encodeURIComponent('medkit_http_requests_total{route="/api/knowledge/text-search",status="400"}'));
        value = (await r.json()).data?.result; if (value?.length) break;
      } catch {}
      await new Promise(r=>setTimeout(r,100));
    }
    assert.equal(value?.[0]?.value[1], '1'); report.checks.push({ name: 'actual Prometheus scrape and PromQL error counter', passed: true, result: value });
  }
  for (const svc of [before,after]) {
    const db = new Database(svc.file, { readonly: true });
    try {
      assert.equal(db.prepare('SELECT count(*) n FROM medicines').get().n, 0);
      assert.equal(db.prepare('SELECT count(*) n FROM knowledge_links').get().n, 0);
      assert.deepEqual(db.prepare('SELECT json FROM knowledge_documents ORDER BY rowid').all().map(r => JSON.parse(r.json)), finalDocuments);
    } finally { db.close(); }
  }
  report.checks.push({ name: 'identical original documents; no inventory or links; separate databases', passed: true });
  report.passed = report.search.length === searchCases.length && report.model.every(c => c.passed);
  if (!report.passed) process.exitCode = 1;
} catch (error) {
  report.failure = error.stack; process.exitCode = 1;
} finally {
  report.finishedAt = new Date().toISOString();
  await writeFile(path.join(out, 'results.json'), JSON.stringify(report, null, 2) + '\n');
  for (const { child } of services) if (child.exitCode === null && !child.signalCode) {
    const done = once(child,'exit'); child.kill(); const timeout = setTimeout(()=>child.kill('SIGKILL'),5000);
    try { await done; } finally { clearTimeout(timeout); }
  }
  await rm(dir, { recursive: true, force: true });
}
