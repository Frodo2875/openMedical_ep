import { KnowledgeError, type Identity, type Document } from './types';
// Search vocabulary only. No brand/product equivalence or Chinese approval is inferred.
export const aliases: Record<string, string> = {
  '布洛芬': 'ibuprofen', '对乙酰氨基酚': 'acetaminophen', '扑热息痛': 'acetaminophen', '阿司匹林': 'aspirin',
  '阿莫西林': 'amoxicillin', '氯雷他定': 'loratadine', '西替利嗪': 'cetirizine', '奥美拉唑': 'omeprazole',
  '二甲双胍': 'metformin', '氨氯地平': 'amlodipine', '阿托伐他汀': 'atorvastatin', '辛伐他汀': 'simvastatin',
  '氯沙坦': 'losartan', '缬沙坦': 'valsartan', '赖诺普利': 'lisinopril', '萘普生': 'naproxen',
  '法莫替丁': 'famotidine', '洛哌丁胺': 'loperamide', '苯海拉明': 'diphenhydramine', '氯化钠': 'sodium chloride',
  '氢化可的松': 'hydrocortisone', '克霉唑': 'clotrimazole', '特比萘芬': 'terbinafine', '美托洛尔': 'metoprolol',
  '左甲状腺素': 'levothyroxine', '阿奇霉素': 'azithromycin', '多西环素': 'doxycycline', '头孢氨苄': 'cephalexin',
  '泮托拉唑': 'pantoprazole', '加巴喷丁': 'gabapentin',
};
export const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
export function declaredManufacturers(doc: Document) {
  return doc.identityEvidence?.manufacturers ?? (doc.manufacturer || '').split(/\s+\/\s+/u).filter(Boolean);
}
export function normalizeIdentity(input: unknown): Identity {
  if (!input || typeof input !== 'object') throw new KnowledgeError('请提供药品名称和身份条件');
  const o = input as Record<string, unknown>, r: Record<string, string> = {};
  for (const k of ['name', 'ingredient', 'form', 'strength', 'manufacturer', 'brand']) {
    if (o[k] !== undefined && (typeof o[k] !== 'string' || (o[k] as string).length > 150)) throw new KnowledgeError('药品身份字段无效');
    if (typeof o[k] === 'string' && (k === 'name' || (o[k] as string).trim())) r[k] = (o[k] as string).trim();
  }
  if (!r.name || !/^[\p{L}\p{N}\s.,()%/+\-]+$/u.test(r.name)) throw new KnowledgeError('请输入明确药名，不支持搜索表达式');
  return r as Identity;
}
export function searchName(name: string) {
  const n = norm(name); if (aliases[n]) return aliases[n];
  const base = n.replace(/(?:缓释胶囊|缓释片|胶囊|片|乳膏|注射液|口服溶液|颗粒|软膏)$/, '');
  return aliases[base] || n;
}
export function formName(s: string) {
  const n = norm(s);
  if (/肠溶|delayed/.test(n)) return /胶囊|capsule/.test(n) ? 'delayed capsule' : 'delayed tablet';
  if (/缓释|控释|extended|sustained|controlled/.test(n)) return /胶囊|capsule/.test(n) ? 'extended capsule' : 'extended tablet';
  if (/普通|速释|immediate/.test(n)) return /胶囊|capsule/.test(n) ? 'immediate capsule' : 'immediate tablet';
  if (/胶囊|capsule/.test(n)) return 'capsule'; if (/片|tablet|caplet/.test(n)) return 'tablet';
  if (/乳膏|cream/.test(n)) return 'cream'; if (/软膏|ointment/.test(n)) return 'ointment';
  if (/溶液|solution/.test(n)) return 'solution'; if (/混悬|suspension/.test(n)) return 'suspension';
  return n;
}
export function strengthName(s: string) {
  return norm(s).replace(/毫克/g, 'mg').replace(/微克/g, 'mcg').replace(/克/g, 'g').replace(/毫升/g, 'ml')
    .replace(/(\d+(?:\.\d+)?)\s*g\b/g, (_, v) => `${Number(v) * 1000}mg`).replace(/\s+/g, '').replace(/\/(?:片|粒)/g, '');
}

const strengthUnit = '(?:mcg|[µμ]g|mg|kg|g|ml|iu|毫克|微克|千克|克|毫升|国际单位|单位|%)(?![a-z])';
const strengthAmount = `\\d+(?:\\.\\d+)?\\s*${strengthUnit}`;
const strengthPattern = `(?<![\\d.])${strengthAmount}(?:\\s*[/∶:]\\s*(?:${strengthAmount}|(?:\\d+(?:\\.\\d+)?\\s*)?(?:ml|毫升|片|粒)))?`;
const modelNumber = '(?:[ivx]{1,4}|[1-9]\\d?)';
const modelPattern = `\\(\\s*${modelNumber}\\s*\\)|${modelNumber}型|(?:型号|\\btype)\\s*[:：]?\\s*${modelNumber}(?![a-z0-9])`;
const saltPattern = '盐酸|醋酸|乙酸|硫酸|磷酸|枸橼酸|酒石酸|富马酸|马来酸|氢溴酸';
const englishSalt = 'hydrochloride|acetate|sulfate|sulphate|phosphate|citrate|tartrate|fumarate|maleate|hydrobromide|sodium|potassium';
const formPattern = '(?:(?:肠溶|缓释|控释|速释|普通|分散|咀嚼|泡腾|口崩|舌下|阴道|软|硬)?(?:胶囊|片(?:剂)?(?!段|面))|口服溶液|注射液|混悬(?:液|剂)|颗粒(?:剂)?|乳膏|软膏|凝胶|滴眼液|滴剂|贴剂|栓剂|糖浆)|\\b(?:(?:(?:extended|controlled|sustained|delayed|immediate)[ -]release|enteric[ -]coated|chewable|soft|hard|film[ -]coated)\\s+)?(?:tablet|capsule|caplet|solution|suspension|injection|cream|ointment|gel|patch)s?\\b';

export function statedStrengths(text: string) {
  return [...norm(text).matchAll(new RegExp(strengthPattern, 'giu'))].map(m => m[0]);
}

export function statedModels(text: string) {
  return [...norm(text).matchAll(new RegExp(modelPattern, 'gu'))].map(m => m[0].replace(/[()\s:]|型号|型|type/g, '').toUpperCase());
}

export function labelForm(value: string) {
  const n = norm(value).replace(/片剂/g, '片').replace(/\bpatches\b/g, 'patch')
    .replace(/\b(?:tablets|capsules|caplets|solutions|suspensions|injections|creams|ointments|gels)\b/g, word => word.slice(0, -1));
  const base = /胶囊|capsule/.test(n) ? 'capsule' : /片|tablet|caplet/.test(n) ? 'tablet' : '';
  if (base && /控释|controlled/.test(n)) return `controlled ${base}`;
  if (base && /肠溶|enteric/.test(n)) return `delayed ${base}`;
  if (base && /分散|咀嚼|泡腾|口崩|舌下|阴道|chewable/.test(n)) return n;
  if (base === 'capsule' && /软|硬|\bsoft\b|\bhard\b/.test(n)) return `${/软|\bsoft\b/.test(n) ? 'soft' : 'hard'} capsule`;
  return formName(n);
}

export function statedForms(text: string) {
  return [...norm(text).matchAll(new RegExp(formPattern, 'gu'))].map(m => m[0]);
}

function nameAndSalt(stem: string) {
  const suffix = !aliases[stem] && /^\p{Script=Han}{2,}[钠钾]$/u.test(stem) ? stem.at(-1) : '';
  const salt = stem.match(new RegExp(`^(${saltPattern})|\\s(${englishSalt})$${suffix ? `|(${suffix})$` : ''}`, 'u'));
  return { base: salt ? stem.replace(salt[0], '').trim() : stem, salt: salt ? salt[1] || salt[2] || salt[3] : '' };
}

export function labelNameParts(value: string) {
  const name = norm(value).replace(/\s*\[[^\]]+\]\s*$/, '');
  const models = statedModels(name);
  const strengths = statedStrengths(name);
  const withoutVariants = name.replace(new RegExp(`${modelPattern}|${strengthPattern}`, 'gu'), ' ').trim();
  const endForm = withoutVariants.match(new RegExp(`(?:${formPattern})$`, 'u'));
  const stem = withoutVariants.slice(0, endForm?.index ?? withoutVariants.length).trim();
  const parts = stem.split(/\s*(?:\+|&|\/|\band\b)\s*/u).filter(Boolean);
  const identities = parts.map(nameAndSalt);
  const base = identities.map(part => part.base).join(' + ');
  const salt = identities.length > 1 ? identities.filter(part => part.salt).map(part => `${searchName(part.base)}: ${part.salt}`).join(' + ') : identities[0]?.salt ?? '';
  return { key: identities.map(part => searchName(part.base)).join(' + '), stem, base, salt,
    form: endForm?.[0] ?? '', models, strengths };
}
export function compatible(q: Identity, d: Document, strict = false) {
  const name = searchName(q.name), names = d.names.map(searchName);
  if (!names.includes(name) && searchName(d.ingredient) !== name) return false;
  if (q.ingredient && searchName(q.ingredient) !== searchName(d.ingredient)) return false;
  const f = q.form || (/缓释|肠溶|普通|控释|胶囊|片|乳膏|软膏|溶液|混悬/.test(q.name) ? q.name : '');
  if (f && (d.form ? formName(f) !== formName(d.form) : strict)) return false;
  if (q.strength && (d.strength ? strengthName(q.strength) !== strengthName(d.strength) : strict)) return false;
  if (q.manufacturer && norm(q.manufacturer) !== norm(d.manufacturer)) return false;
  if (q.brand && !d.names.some(n => norm(n) === norm(q.brand!))) return false;
  return true;
}
