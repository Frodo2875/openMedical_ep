import { createHash } from 'node:crypto';
import { SaxesParser } from 'saxes';
import { fieldLabels, type Document, type Field, type Identity } from './types';
import { norm, searchName, formName, labelForm } from './identity';
export type Fetcher = (url: string) => Promise<Response>;
let tail = Promise.resolve();
// Public services: <=2 requests/sec for this process; all callers share the queue.
export const officialFetch: Fetcher = async url => {
  if (!['api.fda.gov', 'dailymed.nlm.nih.gov'].includes(new URL(url).hostname)) throw Error('Unsupported source');
  const previous = tail; let release!: () => void; tail = new Promise<void>(r => { release = r; });
  await previous;
  try { return await fetch(url, { signal: AbortSignal.timeout(15000), redirect: 'error' }); }
  finally { setTimeout(release, 550); }
};
async function read(response: Response) {
  if (!response.ok) throw Error(`HTTP ${response.status}`);
  const reader = response.body?.getReader(); if (!reader) throw Error('Empty response');
  const chunks: Uint8Array[] = []; let size = 0;
  try { for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length;
    if (size > 5_000_000) throw Error('Source response too large'); chunks.push(value); } }
  finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks).toString('utf8');
}
const emptyFields = () => Object.fromEntries(Object.keys(fieldLabels).map(k => [k, ''])) as Record<Field, string>;
export function versionDocument(value: Omit<Document, 'id'>): Document {
  return { ...value, id: createHash('sha256').update(JSON.stringify(value)).digest('hex') };
}
const arr = (v: unknown): string[] => Array.isArray(v) ? v.filter(x => typeof x === 'string') : [];
const joined = (v: unknown) => arr(v).join('\n\n');
export function fdaDocument(row: Record<string, any>, retrievedAt = new Date().toISOString()): Document | null {
  const f = row.openfda || {}, names = [...arr(f.generic_name), ...arr(f.brand_name)];
  if (!names.length || !/^[a-f0-9-]{36}$/i.test(row.set_id || '')) return null;
  const fields = emptyFields();
  fields.ingredients = joined(row.active_ingredient) || joined(row.description);
  fields.indications = joined(row.indications_and_usage) || joined(row.purpose);
  fields.contraindications = joined(row.contraindications) || joined(row.do_not_use);
  fields.warnings = [joined(row.boxed_warning), joined(row.warnings), joined(row.warnings_and_cautions), joined(row.precautions), joined(row.ask_doctor), joined(row.ask_doctor_or_pharmacist), joined(row.stop_use), joined(row.pregnancy_or_breast_feeding), joined(row.pregnancy), joined(row.pediatric_use)].filter(Boolean).join('\n\n');
  fields.adverse = joined(row.adverse_reactions); fields.interactions = joined(row.drug_interactions); fields.storage = joined(row.storage_and_handling);
  const active = joined(row.active_ingredient);
  const forms = arr(f.dosage_form).length ? arr(f.dosage_form) : arr(row.dosage_form);
  const manufacturers = arr(f.manufacturer_name);
  const structuredForm = forms.join('\n\n');
  const formText = structuredForm || active.match(/(?:each\s+(?:white\s+|film.coated\s+)?)(extended.release tablet|tablet|caplet|capsule)/i)?.[1] || '';
  const strengths = [...active.matchAll(/\b\d+(?:\.\d+)?\s*(?:mcg|mg|g|%)(?:\s*\/\s*\d*(?:\.\d+)?\s*m[lL])?/g)].map(m => m[0]);
  const identityEvidence = {
    ...(forms.length > 1 || forms.some(form => labelForm(form) !== labelForm(formName(form))) ? { forms } : {}),
    ...(manufacturers.length > 1 ? { manufacturers } : {}),
  };
  return versionDocument({ source: 'openFDA', sourceId: row.set_id, url: `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${row.set_id}`,
    region: '美国标签；企业提交，未经FDA逐条核实，不等于中国包装说明书', title: arr(f.brand_name)[0] || names[0], names,
    ingredient: arr(f.generic_name).join(' / '), form: formText ? formName(formText) : '', strength: strengths.length === 1 ? strengths[0] : '',
    manufacturer: manufacturers.join(' / '), updated: String(row.effective_time || ''), version: String(row.version || ''), retrievedAt, fields,
    ...(Object.keys(identityEvidence).length ? { identityEvidence } : {}) });
}
export async function fromFda(q: Identity, fetcher: Fetcher = officialFetch): Promise<Document[]> {
  const term = searchName(q.name).toUpperCase();
  const expression = `(openfda.generic_name.exact:"${term}" OR openfda.brand_name.exact:"${term}")`;
  const url = new URL('https://api.fda.gov/drug/label.json'); url.searchParams.set('search', expression); url.searchParams.set('limit', '12');
  const response = await fetcher(url.href); if (response.status === 404) return [];
  const json = JSON.parse(await read(response)); if (!Array.isArray(json.results)) throw Error('Malformed label response');
  const docs=json.results.map((r: Record<string,any>)=>fdaDocument(r)).filter(Boolean) as Document[];
  const result:Document[]=[];
  for(const doc of docs){
    if(!doc.form&&/gelcap/i.test(doc.fields.ingredients)){
      try {
        const url=`https://dailymed.nlm.nih.gov/dailymed/services/v2/spls/${doc.sourceId}.xml`,xml=await read(await fetcher(url));
        const tree=xmlTree(xml),root=all(tree,'document')[0];
        const version=root?.children.find(n=>n.tag==='versionNumber')?.attrs.value;
        const setId=root?.children.find(n=>n.tag==='setId')?.attrs.root;
        // Same set_id alone is insufficient: do not mix different label revisions.
        if(version===doc.version&&setId?.toLowerCase()===doc.sourceId.toLowerCase()){
          const spl=splDocument(xml,{setid:doc.sourceId,title:doc.title,published_date:doc.updated,spl_version:Number(version)});
          if(spl.form){const {id,...base}=doc;result.push(versionDocument({...base,form:spl.form,formEvidence:{url,version,rawForm:all(tree,'formCode')[0]?.attrs.displayName||spl.form}}));continue;}
        }
      }catch{/* Keep unknown form and original label if structured identity cannot be verified. */}
    }
    result.push(doc);
  }
  return result;
}
// SPL XML: parse without resolving external entities, scripts, or HTML rendering.
type XmlNode = { tag: string; attrs: Record<string, string>; children: XmlNode[]; parts: (string | XmlNode)[] };
function xmlTree(xml: string) {
  const root: XmlNode = { tag: 'root', attrs: {}, children: [], parts: [] }, stack = [root];
  const parser = new SaxesParser({ xmlns: false });
  parser.on('doctype', () => { throw Error('DOCTYPE not accepted'); });
  parser.on('opentag', t => { const n: XmlNode = { tag: t.name.split(':').pop()!, attrs: t.attributes as Record<string, string>, children: [], parts: [] }; stack.at(-1)!.children.push(n); stack.at(-1)!.parts.push(n); stack.push(n); });
  parser.on('text', s => { stack.at(-1)!.parts.push(s); }); parser.on('cdata', s => { stack.at(-1)!.parts.push(s); });
  parser.on('closetag', () => { stack.pop(); }); parser.write(xml).close(); return root;
}
const all = (n: XmlNode, tag: string): XmlNode[] => [...(n.tag === tag ? [n] : []), ...n.children.flatMap(c => all(c, tag))];
const text = (n?: XmlNode): string => n ? n.parts.map(part => typeof part === 'string' ? part : text(part)).join(' ').replace(/\s+/g, ' ').trim() : '';
export function splDocument(xml: string, item: { setid: string; title: string; published_date: string; spl_version: number }): Document {
  const tree = xmlTree(xml);
  const products = [...all(tree, 'manufacturedMedicine'), ...all(tree, 'manufacturedProduct')].filter(n => n.children.some(c => c.tag === 'formCode'));
  const product = products[0];
  if (!product) throw Error('SPL product identity missing');
  const productName = text(product.children.find(n => n.tag === 'name'));
  const ingredients = all(product, 'ingredient').filter(n => /^ACT/.test(n.attrs.classCode || ''));
  const ingredientNames = ingredients.flatMap(n => all(n, 'ingredientSubstance').map(s => text(all(s, 'name')[0]))).filter(Boolean);
  const fields = emptyFields();
  const codes: Record<string, Field> = { '34089-3': 'ingredients', '43678-2': 'ingredients', '34067-9': 'indications', '34068-7': 'indications',
    '34070-3': 'contraindications', '34071-1': 'warnings', '43685-7': 'warnings', '34066-1': 'warnings', '42232-9': 'adverse', '34073-7': 'interactions', '44425-7': 'storage' };
  for (const section of all(tree, 'section')) {
    const code = section.children.find(n => n.tag === 'code')?.attrs.code;
    if (code && codes[code]) { const t = text(section.children.find(n => n.tag === 'text')); if (t) fields[codes[code]] += (fields[codes[code]] ? '\n\n' : '') + t; }
  }
  const measures = ingredients.map(n => { const s = all(n, 'strength')[0] || all(n, 'quantity')[0], a = s && all(s, 'numerator')[0], b = s && all(s, 'denominator')[0];
    return a?.attrs.value && a.attrs.unit ? `${a.attrs.value}${a.attrs.unit}${b && (b.attrs.unit !== '1' || b.attrs.value !== '1') ? `/${b.attrs.value}${b.attrs.unit === '1' ? 'unit' : b.attrs.unit}` : ''}` : ''; });
  const strengths = measures.filter(Boolean);
  const components = ingredients.flatMap((n, index) => {
    const substances = all(n, 'ingredientSubstance').map(s => text(all(s, 'name')[0])).filter(Boolean);
    return substances.length === 1 ? [{ name: substances[0], ...(measures[index] ? { strength: measures[index] } : {}) }] : [];
  });
  const forms = products.map(p => p.children.find(n => n.tag === 'formCode')?.attrs.displayName || '').filter(Boolean);
  const identityEvidence = {
    ...(new Set(forms.map(labelForm)).size > 1 || forms.some(form => labelForm(form) !== labelForm(formName(form))) ? { forms } : {}),
    ...(products.length === 1 && components.length > 1 && components.length === ingredients.length ? { components } : {}),
  };
  if (!fields.ingredients) fields.ingredients = ingredientNames.join(' / ') + (strengths.length ? ` ${strengths.join(' / ')}` : '');
  return versionDocument({ source: 'DailyMed', sourceId: item.setid, url: `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${item.setid}`,
    region: '美国SPL标签；不等于中国包装说明书', title: item.title, names: [productName, ingredientNames.join(' / ')], ingredient: ingredientNames.join(' / '),
    form: formName(all(product, 'formCode')[0]?.attrs.displayName || ''), strength: strengths.length === 1 ? strengths[0] : '',
    manufacturer: item.title.match(/\[([^\]]+)\]/)?.[1] || '', updated: item.published_date, version: String(item.spl_version), retrievedAt: new Date().toISOString(), fields,
    ...(Object.keys(identityEvidence).length ? { identityEvidence } : {}) });
}
export async function fromDailyMed(q: Identity, fetcher: Fetcher = officialFetch): Promise<Document[]> {
  const url = new URL('https://dailymed.nlm.nih.gov/dailymed/services/v2/spls.json'); url.searchParams.set('drug_name', searchName(q.name)); url.searchParams.set('pagesize', '3');
  const json = JSON.parse(await read(await fetcher(url.href))); if (!Array.isArray(json.data)) throw Error('Malformed SPL response');
  const docs: Document[] = [];
  for (const item of json.data) { if (!/^[a-f0-9-]{36}$/i.test(item.setid)) continue;
    const xml = await read(await fetcher(`https://dailymed.nlm.nih.gov/dailymed/services/v2/spls/${item.setid}.xml`)); docs.push(splDocument(xml, item)); }
  return docs;
}
