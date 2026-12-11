// Download a fixed, stratified set of public US labels for the isolated benchmark.
// Run with Node 22 and --import tsx. Raw labels are saved under ignored tmp/ only.
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import sources from '../backend/src/knowledge/sources.ts';
const { fdaDocument, splDocument } = sources;
const groups = {
  cardiovascular: ['atorvastatin', 'amlodipine'],
  anticoagulant: ['apixaban', 'warfarin'],
  endocrine: ['levothyroxine', 'insulin glargine'],
  respiratory: ['albuterol sulfate', 'fluticasone propionate'],
  neurologic: ['gabapentin', 'sertraline hydrochloride'],
  infection: ['doxycycline hyclate', 'azithromycin'],
};
const splNames = ['apixaban', 'insulin glargine', 'albuterol sulfate', 'gabapentin', 'azithromycin', 'levothyroxine'];
const dir = path.resolve(process.env.MEDKIT_RETEST_DIR || 'tmp/trending-20261210');
await mkdir(path.join(dir, 'raw'), { recursive: true });
const manifest = { collectedAt: new Date().toISOString(), groups, splNames, requests: [], documents: [] };
const documents = new Map();
async function get(url, file) {
  const row = { url: String(url), file }; manifest.requests.push(row);
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10000), redirect: 'error' });
    row.status = res.status;
    if (!res.ok) return;
    const data = await res.text();
    row.sha256 = createHash('sha256').update(data).digest('hex');
    await writeFile(path.join(dir, 'raw', file), data);
    return data;
  } catch (e) { row.error = e.cause?.code || e.name; }
  finally { await delay(600); }
}
function add(doc, drug, group, file) {
  if (!doc) return;
  const key = `${doc.source}/${doc.sourceId}/${doc.version}`;
  if (documents.has(key)) return;
  documents.set(key, doc);
  manifest.documents.push({ id: doc.id, drug, group, source: doc.source, sourceId: doc.sourceId,
    version: doc.version, sourceUrl: doc.url, input: file, fields: Object.keys(doc.fields).filter(k => doc.fields[k]) });
}
for (const [group, drugs] of Object.entries(groups)) for (const drug of drugs) {
  const name = drug.replaceAll(' ', '-');
  const url = new URL('https://api.fda.gov/drug/label.json');
  url.search = new URLSearchParams({search:`openfda.generic_name.exact:"${drug.toUpperCase()}"`,limit:'5',sort:'effective_time:desc'}).toString();
  const file = `fda-${name}.json`, raw = await get(url, file);
  if (raw) for (const row of JSON.parse(raw).results || []) add(fdaDocument(row, manifest.collectedAt), drug, group, file);
  if (!splNames.includes(drug)) continue;
  const spl = new URL('https://dailymed.nlm.nih.gov/dailymed/services/v2/spls.json');
  spl.search = new URLSearchParams({drug_name:drug,pagesize:'2'}).toString();
  const listed = await get(spl, `nlm-${name}.json`);
  if (!listed) continue;
  for (const item of JSON.parse(listed).data || []) {
    if (!/^[a-f\d-]{36}$/i.test(item.setid)) continue;
    const file = `${item.setid}.xml`;
    const xml = await get(`https://dailymed.nlm.nih.gov/dailymed/services/v2/spls/${item.setid}.xml`, file);
    if (xml) try { add(splDocument(xml, item), drug, group, file); }
    catch (e) { manifest.requests.at(-1).parseError = e.message; }
  }
}
await writeFile(path.join(dir, 'sources.json'), JSON.stringify(manifest, null, 2));
await writeFile(path.join(dir, 'new-labels.local.json'), JSON.stringify([...documents.values()]));
console.log(JSON.stringify({ requests: manifest.requests.length, http200: manifest.requests.filter(r=>r.status===200).length,
  documents: documents.size, sourceCounts: Object.fromEntries(['openFDA','DailyMed'].map(s=>[s,manifest.documents.filter(d=>d.source===s).length])) }));
