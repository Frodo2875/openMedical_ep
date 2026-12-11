import { aliases, declaredManufacturers, labelForm, labelNameParts, norm, normalizeIdentity, searchName, statedForms, statedModels, statedStrengths, strengthName } from './identity';
import { KnowledgeError, type Document, type Identity, type IdentityIssue } from './types';

const fields = ['strength', 'manufacturer', 'form', 'salt', 'model', 'ingredient', 'brand'] as const;
type Qualifier = typeof fields[number];
type Qualifiers = Partial<Record<Qualifier, string[]>>;
type Label = { id: string; names: ReturnType<typeof labelNameParts>[]; evidence: Qualifiers };
type Mention = { name: string; key: string; start: number; end: number };
type Request = { name?: string; key?: string; evidence: Qualifiers };
const unique = (values: (string | undefined)[]) => [...new Set(values.filter((value): value is string => !!value?.trim()))];
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const normalizers: Record<Qualifier, (value: string) => string> = {
  strength: strengthName, form: labelForm, manufacturer: norm, salt: norm, model: norm,
  ingredient: value => labelNameParts(value).key, brand: norm,
};

function labelIdentity(doc: Document): Label {
  const compound = doc.identityEvidence?.components;
  const names = unique([doc.title, ...doc.names, doc.ingredient, compound?.map(item => item.name).join(' + ')]).map(labelNameParts);
  // A component name in source metadata does not identify the whole combination.
  const compoundComponents = names.filter(name => name.key.includes(' + ')).flatMap(name => name.key.split(' + '));
  const products = names.filter(name => name.key && !compoundComponents.includes(name.key));
  const structuredForms = doc.identityEvidence?.forms || (doc.formEvidence?.rawForm ? [doc.formEvidence.rawForm] : undefined);
  const pairedStrength = compound?.every(item => !!item.strength) ? compound.map(item => item.strength).join('/') : undefined;
  const evidence: Qualifiers = {
    strength: unique([compound ? pairedStrength : doc.strength, ...products.flatMap(name => name.strengths)]),
    form: structuredForms ?? unique([doc.form, ...products.map(name => name.form)]),
    manufacturer: declaredManufacturers(doc),
    salt: unique(products.map(name => name.salt)), model: unique(products.flatMap(name => name.models)),
    ingredient: unique([doc.ingredient]), brand: doc.names,
  };
  return { id: doc.id, names: products, evidence };
}

const manufacturerPattern = /(?:厂家|厂商|生产企业|生产厂家|制造商)\s*(?:[:：=]|是|为)\s*([^\s，,。;；的]{1,40})|(?:[甲乙丙丁戊己庚辛壬癸]厂|[\p{L}\d]{1,18}(?:制药(?:有限责任公司|有限公司)?|药厂))|\b(?:manufactured|made|produced) by\s+([\w.-]+(?:[ \t]+[\w.-]+){0,4}?)(?=\s+(?:label|leaflet|listed|warnings?|contraindications?)\b|[？?，,;；。]|$)/gu;
const dosageSuffix = '(?:肠溶|缓释|控释|普通|速释|分散|咀嚼|泡腾|口崩|舌下|阴道|软|硬)?(?:片(?:剂)?(?!段|面)|胶囊|注射液|颗粒)';
const exactDosageSuffix = new RegExp(`^${dosageSuffix}`, 'u');
const unmatchedDrugName = new RegExp(`^(?:关于|请查看|请查询|查询|查看)?(\\p{Script=Han}{2,25}?)(?=${dosageSuffix})`, 'u');

function rawEvidence(text: string, name?: string): Qualifiers {
  return {
    strength: statedStrengths(text), form: statedForms(text), model: statedModels(text),
    salt: unique([name && labelNameParts(name).salt]),
    manufacturer: [...text.matchAll(manufacturerPattern)].map(match => match[1] || match[2] || match[0]),
  };
}

function mentionPattern(name: string, allowAnd: boolean) {
  const escapedName = escape(name).replace(/\s*(?:\\\+|\b(and)\b|\/|&)\s*/gu,
    `\\s*(?:\\+|/|&${allowAnd ? '|\\band\\b' : ''})\\s*`);
  const first = /^[a-z\d]/u.test(name) ? '(?<![a-z0-9])' : '';
  const last = /[a-z\d]$/u.test(name) ? '(?![a-z0-9])' : '';
  const prefixSalt = '(?:盐酸|醋酸|乙酸|硫酸|磷酸|枸橼酸|酒石酸|富马酸|马来酸|氢溴酸)?';
  const suffixSalt = '(?:钠|钾|\\s+(?:hydrochloride|acetate|sulfate|sulphate|phosphate|citrate|tartrate|fumarate|maleate|hydrobromide|sodium|potassium)\\b)?';
  return new RegExp(`${first}${prefixSalt}${escapedName}${last}${suffixSalt}`, 'gu');
}

function questionMentions(text: string, labels: Label[]) {
  const comparing = /比较|对比|分别|各自|\b(?:compare|versus|vs|separately)\b/u.test(text);
  const matchAnd = !comparing || /\b(?:combination|combined|combo)\b|复方/u.test(text);
  const vocabulary = unique([...Object.keys(aliases), ...Object.values(aliases), ...labels.flatMap(label => label.names.flatMap(name => [name.stem, name.base]))]);
  const mentions = vocabulary.flatMap(name => [...text.matchAll(mentionPattern(name, matchAnd))].map(match => ({
    name: match[0], key: labelNameParts(match[0]).key, start: match.index, end: match.index + match[0].length,
  }))).sort((a, b) => a.start - b.start || b.end - a.end);
  const full: Mention[] = [];
  for (const mention of mentions) {
    if (!full.length || mention.start >= full[full.length - 1].end) full.push(mention);
  }
  for (const mention of full) {
    // Do not treat a known prefix of an unrecognized Chinese drug name as the whole product.
    const after = text.slice(mention.end);
    if (exactDosageSuffix.test(after)) continue;
    const tail = after.match(new RegExp(`^(\\p{Script=Han}{1,10}?)(?=${dosageSuffix})`, 'u'))?.[1];
    if (tail && !/^(?:和|与|及|或|的)|说明书|标签|规定|列出|有哪些|是什么|生产|主要|剂型|规格|用法|副作用|成分|禁忌|适应/u.test(tail)
      && !full.some(other => other.start >= mention.end && other.start < mention.end + tail.length)) {
      mention.name += tail;
      mention.end += tail.length;
      mention.key = labelNameParts(mention.name).key;
    }
  }
  // In “amount of A in A+B”, the first A asks for a field of the compound.
  const isConstituent = (mention: Mention, next?: Mention) => next?.key.includes(' + ')
    && next.key.split(' + ').includes(mention.key)
    && /^\s*(?:is\s+)?(?:in|within|of|在)\s*(?:the\s+)?$/u.test(text.slice(mention.end, next.start));
  return { products: full.filter((mention, index) => !isConstituent(mention, full[index + 1])), spans: full };
}

function requestsFromText(text: string, mentions: Mention[]): Request[] {
  if (!mentions.length) {
    const name = text.match(unmatchedDrugName)?.[1];
    if (name && !/^(?:这|该|所选|已选|有|哪些|什么)|说明书|标签|使用|区别|药品|资料|选中|的/u.test(name)) {
      return [{ name, key: labelNameParts(name).key, evidence: rawEvidence(text, name) }];
    }
    return [{ evidence: rawEvidence(text) }];
  }
  const between = (left: Mention, right: Mention) => {
    const gap = text.slice(left.end, right.start);
    const separator = [...gap.matchAll(/以及|或者|和|与|及|对比|比较|[、,，;；。]|\b(?:and|vs\.?|versus)\b/gu)].at(-1);
    return separator ? left.end + separator.index! + separator[0].length : left.end;
  };
  return mentions.map((mention, index) => {
    const from = index ? between(mentions[index - 1], mention) : 0;
    const to = index + 1 < mentions.length ? between(mention, mentions[index + 1]) : text.length;
    return { name: mention.name, key: mention.key, evidence: rawEvidence(text.slice(from, to), mention.name) };
  });
}

function requestFromModel(identity: Identity): Request {
  const name = labelNameParts(identity.name);
  return { name: identity.name, key: name.key, evidence: {
    strength: unique([...name.strengths, identity.strength]), form: unique([name.form, identity.form]),
    model: name.models, salt: unique([name.salt]), manufacturer: unique([identity.manufacturer]),
    ingredient: unique([identity.ingredient]), brand: unique([identity.brand]),
  } };
}

function compare(request: Request, label: Label): IdentityIssue[] {
  return fields.flatMap(field => {
    const expected = request.evidence[field] ?? [];
    const values = label.evidence[field] ?? [];
    const normalize = normalizers[field];
    const requested = [...new Set(expected.map(normalize))];
    const available = [...new Set(values.map(normalize))];
    if (requested.length > 1 || (available.length > 1 && field !== 'brand' &&
      (requested.length > 0 || ['form', 'manufacturer', 'salt', 'model'].includes(field)))) {
      return [{ field, reason: 'ambiguous', requested: expected.join(' / ') || undefined, available: values } satisfies IdentityIssue];
    }
    if (requested.length && !available.includes(requested[0])) {
      return [{ field, reason: available.length ? 'conflict' : 'missing', requested: expected[0], available: values } satisfies IdentityIssue];
    }
    if (field === 'salt' && request.key && !requested.length && available.length &&
      label.names.some(name => name.key === request.key && name.salt) && !label.names.some(name => name.key === request.key && !name.salt)) {
      return [{ field, reason: 'missing', available: values } satisfies IdentityIssue];
    }
    return [];
  });
}

function resolve(request: Request, labels: Label[]) {
  const candidates = labels.filter(label => !request.key || label.names.some(name => name.key === request.key));
  if (!candidates.length) return { matches: [], issues: [{ field: 'name', reason: 'conflict', requested: request.name } satisfies IdentityIssue] };
  const evaluated = candidates.map(label => ({ label, issues: compare(request, label) }));
  const matches = evaluated.filter(candidate => !candidate.issues.length).map(candidate => candidate.label);
  if (!matches.length) return { matches, issues: evaluated.flatMap(candidate => candidate.issues) };
  const issues = fields.flatMap(field => {
    if (!['strength', 'form', 'manufacturer', 'salt', 'model'].includes(field)) return [];
    const values = unique(matches.flatMap(label => label.evidence[field] ?? []));
    const differs = new Set(values.map(normalizers[field])).size > 1;
    const unknown = values.length > 0 && matches.some(label => !label.evidence[field]?.length);
    return differs || unknown ? [{ field, reason: 'ambiguous', available: values } satisfies IdentityIssue] : [];
  });
  return { matches, issues };
}

export function checkSelectedIdentity(text: string, documents: Document[], parsed?: unknown) {
  const labels = documents.map(labelIdentity);
  const normalized = norm(text);
  const { products, spans } = questionMentions(normalized, labels);
  const requests = requestsFromText(normalized, products);
  const raw = requests.filter(request => request.key || Object.values(request.evidence).some(values => values.length));
  const sameProduct = raw.length === 0 && !/对比|比较|\bcompare\b/u.test(normalized)
    ? unique(labels.flatMap(label => label.names.map(name => name.key))).filter(key => labels.filter(label => label.names.some(name => name.key === key)).length > 1)
    : [];
  const decisions = raw.map(request => resolve(request, labels));
  const issues = decisions.flatMap(decision => decision.issues);
  issues.push(...sameProduct.flatMap(key => resolve({ key, evidence: {} }, labels).issues));
  if (!raw.length) issues.push(...labels.flatMap(label => compare({ evidence: {} }, label)));
  let verified = decisions.length ? labels.filter(label => decisions.some(decision => decision.matches.includes(label))) : labels;

  if (!issues.length && parsed !== undefined) {
    const parsedLabels = new Set<Label>();
    if (!Array.isArray(parsed)) issues.push({ field: 'name', reason: 'missing' });
    else for (const entry of parsed) {
      try {
        const request = requestFromModel(normalizeIdentity(entry));
        const nameOnly = !Object.values(request.evidence).some(values => values.length);
        if (nameOnly && raw.some(item => item.key === request.key)) continue;
        const withinProduct = nameOnly && !products.some(product => product.key === request.key)
          && products.some(product => product.key.split(' + ').includes(request.key!) ||
            [...Object.keys(aliases), ...Object.values(aliases)].some(alias => searchName(alias) === request.key && product.name.includes(alias)));
        if (withinProduct) continue;
        // Use already-verified text constraints if the model omitted them.
        const stated = raw.filter(item => item.key === request.key).map(item => item.evidence);
        const matchingText = stated.length === 1 ? stated[0] : undefined;
        if (matchingText) for (const field of fields) if (!request.evidence[field]?.length) request.evidence[field] = matchingText[field];
        const decision = resolve(request, verified);
        issues.push(...decision.issues);
        for (const label of decision.matches) parsedLabels.add(label);
      } catch (error) {
        if (!(error instanceof KnowledgeError)) throw error;
        issues.push({ field: 'name', reason: 'missing' });
      }
    }
    if (!raw.length && parsedLabels.size) verified = verified.filter(label => parsedLabels.has(label));
  }
  const distinctIssues = [...new Map(issues.map(issue => [JSON.stringify(issue), issue])).values()];
  let rest = normalized;
  for (const span of [...spans].reverse()) rest = rest.slice(0, span.start) + ' '.repeat(span.end - span.start) + rest.slice(span.end);
  return { issues: distinctIssues, documentIds: verified.map(label => label.id), mentions: products.length, rest };
}

const issueLabels: Record<IdentityIssue['field'], string> = {
  name: '药品名称', ingredient: '成分', strength: '规格', form: '剂型', manufacturer: '厂家', brand: '品牌', salt: '盐型', model: '型号',
};

export function identityClarification(identityIssues: IdentityIssue[]) {
  const details = identityIssues.map(issue => {
    const label = issueLabels[issue.field];
    const requested = issue.requested ? `问题指定「${issue.requested}」` : '';
    const available = issue.available?.length ? `所选资料标注「${issue.available.join('、')}」` : '';
    const description = [requested, available].filter(Boolean).join('，');
    const detail = issue.reason === 'missing' ? '证据不足，无法核实' : issue.reason === 'conflict' ? '与所选资料冲突' : '存在多个可能值，无法确定';
    return `${label}${description ? `（${description}）` : ''}${detail}。`;
  }).join('');
  return { kind: 'clarify', code: 'SOURCE_IDENTITY_MISMATCH', message: `${details}请核对包装或选择对应的说明书。`, identityIssues } as const;
}
