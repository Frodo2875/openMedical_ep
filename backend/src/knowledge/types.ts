export const fieldLabels = {
  ingredients: '活性成分', indications: '适应证与用途', contraindications: '禁忌', warnings: '警告与注意事项',
  adverse: '不良反应', interactions: '说明书相互作用', storage: '储存要求',
} as const;
export type Field = keyof typeof fieldLabels;
export type Identity = { name: string; ingredient?: string; form?: string; strength?: string; manufacturer?: string; brand?: string };
export type IdentityIssue = {
  field: keyof Identity | 'salt' | 'model';
  reason: 'missing' | 'conflict' | 'ambiguous';
  requested?: string;
  available?: string[];
};
export type Document = {
  id: string; source: 'openFDA' | 'DailyMed' | 'user'; sourceId: string; url: string; region: string;
  title: string; names: string[]; ingredient: string; form: string; strength: string; manufacturer: string;
  formEvidence?:{url:string;version:string;rawForm:string};
  identityEvidence?: { forms?: string[]; manufacturers?: string[]; components?: { name: string; strength?: string }[] };
  updated: string; version: string; retrievedAt: string; fields: Record<Field, string>;
};
export type SearchResult = { status: 'candidates' | 'unmatched' | 'unavailable'; candidates: Document[]; errors: string[];
  mode: 'online' | 'cache' | 'stale'; retrievedAt: string; query: Identity; notice: string };
export class KnowledgeError extends Error { constructor(message: string, public status = 400) { super(message); } }
export const notice = '仅解释资料，不作个体化诊断、处方、剂量或停换药决定；资料未提及相互作用不表示没有相互作用。美国标签不等同于中国药品说明书。请核对包装及医生或药师意见。';
