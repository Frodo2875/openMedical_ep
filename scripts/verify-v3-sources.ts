// Real official APIs, isolated in-memory DB, no model or personal inventory data.
import Database from 'better-sqlite3';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { search } from '../backend/src/knowledge/repository';
import { schema } from '../backend/src/db/schema';
async function main() {
  const samples = JSON.parse(readFileSync('.docs/DevelopingFiles/V3/fixtures/medicines.json', 'utf8'));
  const db = new Database(':memory:'); db.exec(schema); const results = [];
  try {
    for (const sample of samples) {
      const started = Date.now(), result = await search(db, { name: sample.name });
      const exact = result.candidates.every(d => d.names.some(n => n.toLowerCase() === sample.expectedIngredient));
      results.push({ ...sample, status: result.status, candidates: result.candidates.length, exact, source: result.candidates[0]?.source, errors: result.errors, milliseconds: Date.now()-started });
      console.log(`${sample.name}: ${result.status}, ${result.candidates.length}, exact=${exact}`);
    }
    mkdirSync('tmp/v3-sources', { recursive: true });
    const covered = results.filter(r => r.candidates > 0), report = { at: new Date().toISOString(), results, total: samples.length, covered: covered.length,
      coverage: covered.length / samples.length, identityAccuracy: covered.length ? covered.filter(r => r.exact).length / covered.length : 0 };
    writeFileSync('tmp/v3-sources/results.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ total: report.total, covered: report.covered, accuracy: report.identityAccuracy }));
    if (!covered.length || report.identityAccuracy < .95) throw Error('Source acceptance failed');
  } finally { db.close(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
