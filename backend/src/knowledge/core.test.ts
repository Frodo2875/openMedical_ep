import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { schema } from '../db/schema';
import { initializeKnowledge } from './database';
import { compatible, searchName, strengthName, aliases, formName } from './identity';
import { fdaDocument, splDocument } from './sources';
import { search, TTL } from './repository';
import identityCases from '../../../.docs/DevelopingFiles/V3/fixtures/identity-cases.json';
let db: Database.Database;
const row = { set_id: '12345678-1234-1234-1234-123456789abc', openfda: { generic_name: ['IBUPROFEN'], brand_name: ['Advil'], manufacturer_name: ['Example'] }, active_ingredient: ['Active ingredient (in each tablet) Ibuprofen 200 mg'], warnings: ['Do not use if allergic.'] };
beforeEach(() => { db = new Database(':memory:'); db.exec(schema); initializeKnowledge(db); });
afterEach(() => db.close());
it.each(identityCases)('matches explicit identity fixture $case', fixture => {
  const base=fdaDocument(row)!;
  const candidate={...base,names:[fixture.candidate.name],ingredient:fixture.candidate.name,form:fixture.candidate.form,strength:fixture.candidate.strength};
  expect(compatible(fixture.query,candidate,true)).toBe(fixture.expected);
});
it.each(Object.entries(aliases).map(([name, english]) => ({ name, english })))('maps search vocabulary $name without asserting product equivalence', ({ name, english }) => {
  expect(searchName(name)).toBe(english);
});
it.each(Array.from({ length: 20 }, (_, i) => i))('rejects conflicting identity case %i', i => {
  const d = fdaDocument(row)!;
  const q = i % 4 === 0 ? { name: '布洛芬', strength: `${201 + i}mg` } : i % 4 === 1 ? { name: '布洛芬', form: 'capsule' } : i % 4 === 2 ? { name: '布洛芬', ingredient: 'aspirin' } : { name: '阿司匹林' };
  expect(compatible(q, d, true)).toBe(false);
});
it('requires literal exact ingredients and preserves extended-release distinction and units', () => {
  const d = fdaDocument(row)!;
  expect(compatible({ name: '布洛芬片', strength: '0.2g' }, d, true)).toBe(true);
  expect(compatible({ name: '布洛芬缓释片' }, d, true)).toBe(false);
  expect(strengthName('200 毫克/片')).toBe('200mg');
  expect(compatible({ name: 'ibuprofne' }, d)).toBe(false);
  expect(formName('肠溶片')).not.toBe(formName('缓释片'));
  expect(formName('普通片')).not.toBe(formName('缓释片'));
  expect(formName('TABLET, DELAYED RELEASE')).toBe(formName('肠溶片'));
});
it('caches actual source metadata and uses secondary source after failure', async () => {
  const urls: string[] = []; const fetcher = async (url: string) => { urls.push(url); return new Response(JSON.stringify({ results: [row] })); };
  const first = await search(db, { name: 'ibuprofen' }, false, fetcher); expect(first.mode).toBe('online'); expect(first.candidates[0].fields.warnings).toContain('allergic');
  expect((await search(db, { name: 'ibuprofen', form: '', strength: '', manufacturer: '' }, false, fetcher)).mode).toBe('cache'); expect(urls).toHaveLength(1);
  db.prepare('UPDATE knowledge_cache SET checked_at=?').run(new Date(Date.now() - TTL * 2).toISOString());
  const stale = await search(db, { name: 'ibuprofen' }, false, async url => { urls.push(url); throw Error('timeout'); });
  expect(stale.mode).toBe('stale'); expect(stale.errors).toHaveLength(2); expect(urls.at(-1)).toContain('dailymed');
  expect(() => db.prepare("UPDATE knowledge_documents SET json='{}'").run()).toThrow('immutable');
});
it('distinguishes no match from provider failures and rejects injection expressions', async () => {
  expect((await search(db, { name: 'unknown' }, false, async url => new Response(JSON.stringify(url.includes('fda.gov') ? { results: [] } : { data: [] })))).status).toBe('unmatched');
  expect((await search(db, { name: 'other' }, false, async () => new Response('limited', { status: 429 }))).status).toBe('unavailable');
  await expect(search(db, { name: 'x" OR *' })).rejects.toThrow('明确药名');
});
it('parses official SPL structured identity and sections and rejects external entities', () => {
  const xml = '<document><manufacturedMedicine><name>IBUPROFEN</name><formCode displayName="TABLET"/><ingredient classCode="ACTIB"><strength><numerator value="200" unit="mg"/><denominator value="1" unit="1"/></strength><ingredientSubstance><name>IBUPROFEN</name></ingredientSubstance></ingredient></manufacturedMedicine><section><code code="34070-3"/><text>Do not use if allergic.</text></section></document>';
  const item = { setid: row.set_id, title: 'IBUPROFEN [Example]', published_date: '2026-10-01', spl_version: 2 };
  const d = splDocument(xml, item); expect(d.strength).toBe('200mg'); expect(d.form).toBe('tablet'); expect(d.fields.contraindications).toBe('Do not use if allergic.');
  expect(splDocument(xml.replaceAll('manufacturedMedicine', 'manufacturedProduct'), item).strength).toBe('200mg');
  expect(splDocument(xml.replaceAll('strength', 'quantity'), item).strength).toBe('200mg');
  expect(splDocument(xml.replace('Do not use if allergic.', 'Do <content>not</content> use if allergic.'), item).fields.contraindications).toBe('Do not use if allergic.');
  const combo = splDocument(xml.replace('<name>IBUPROFEN</name>', '<name>COMBINATION</name>').replace('</manufacturedMedicine>', '<ingredient classCode="ACTIB"><ingredientSubstance><name>ACETAMINOPHEN</name></ingredientSubstance></ingredient></manufacturedMedicine>'), item);
  expect(compatible({ name: 'ibuprofen' }, combo)).toBe(false);
  expect(() => splDocument('<!DOCTYPE x SYSTEM "file:///etc/passwd">'+xml, item)).toThrow('DOCTYPE');
});

it('preserves SPL compound component strengths and FDA identity alternatives as separate evidence', () => {
  const component = (name: string, value: number) => `<ingredient classCode="ACTIB"><strength><numerator value="${value}" unit="mg"/><denominator value="1" unit="1"/></strength><ingredientSubstance><name>${name}</name></ingredientSubstance></ingredient>`;
  const product = `<document><manufacturedMedicine><name>COMPOUND</name><formCode displayName="TABLET"/>${component('COMPONENT A', 500)}${component('COMPONENT B', 5)}</manufacturedMedicine></document>`;
  const spl = splDocument(product, { setid: row.set_id, title: 'COMPOUND [Example]', published_date: '2026-10-01', spl_version: 1 });
  expect(spl.identityEvidence?.components).toEqual([{ name: 'COMPONENT A', strength: '500mg' }, { name: 'COMPONENT B', strength: '5mg' }]);
  expect(spl.strength).toBe('');
  const fda = fdaDocument({ ...row, openfda: { ...row.openfda, dosage_form: ['TABLET', 'CAPSULE'], manufacturer_name: ['A', 'B'] } })!;
  expect(fda.identityEvidence).toEqual({ forms: ['TABLET', 'CAPSULE'], manufacturers: ['A', 'B'] });
});
