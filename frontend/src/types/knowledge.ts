import type { Medicine } from './index';
export const knowledgeFields = { ingredients: '活性成分', indications: '适应证与用途', contraindications: '禁忌', warnings: '警告与注意事项', adverse: '不良反应', interactions: '说明书相互作用', storage: '储存要求' } as const;
export type KnowledgeField = keyof typeof knowledgeFields;
export interface KnowledgeDocument {
  formEvidence?:{url:string;version:string;rawForm:string};
  id: string; source: 'openFDA' | 'DailyMed' | 'user'; sourceId: string; url: string; region: string; title: string; names: string[];
  ingredient: string; form: string; strength: string; manufacturer: string; updated: string; version: string; retrievedAt: string;
  fields: Record<KnowledgeField, string>; stale?: boolean;
}
export interface KnowledgeSearch { status: string; candidates: KnowledgeDocument[]; errors: string[]; mode: string; retrievedAt: string; notice: string; query: { name: string } }
export interface KnowledgeFacts {filteredExplanations?:{documentId:string;field:string;code:string}[]; explanations?: {documentId:string;field:KnowledgeField;quote:string;translation:string}[]; documents: KnowledgeDocument[]; rows: { field: KnowledgeField; label: string; cells: { text: string; documentId: string; available: boolean; source: { url: string; sourceId: string; region: string; type: string; retrievedAt: string; updated: string } }[] }[]; notice: string; conflicts: string; stale: boolean; medicine?: Medicine }
export interface KnowledgeDraft { id: string; identity: { name: string; form?: string; strength?: string; brand?: string }; fields: Record<KnowledgeField, string>; filename: string; originalText: string; notice: string }
export interface KnowledgeLink { status: string; medicine: Medicine; document?: KnowledgeDocument; checkedAt?: string; fingerprint?: string }
export interface KnowledgeBoundary {
  kind: 'boundary'; code: 'MEDICAL_SAFETY_BOUNDARY'; language: 'zh' | 'en'; message: string;
}
export interface KnowledgeIdentityIssue {
  field: 'name' | 'ingredient' | 'strength' | 'form' | 'manufacturer' | 'brand' | 'salt' | 'model';
  reason: 'missing' | 'conflict' | 'ambiguous';
  requested?: string;
  available?: string[];
}
export type KnowledgeAnswer = KnowledgeBoundary
  | (KnowledgeFacts & { kind: 'answer'; message: string; code?: string })
  | { kind: 'candidates'; message: string; results: KnowledgeSearch[] }
  | { kind: 'clarify'; message: string; code?: string; linkage?: KnowledgeLink; identityIssues?: KnowledgeIdentityIssue[] };
export interface KnowledgeTextHit {
  field: KnowledgeField; snippet: string; start: number; end: number; truncatedAfter: boolean;
  highlights: { start: number; end: number }[];
}
export interface KnowledgeTextSearch {
  query: string; engine: 'fts5' | 'scan'; total: number; limit: number; offset: number;
  items: { document: Omit<KnowledgeDocument, 'fields'>; hitCount: number; hits: KnowledgeTextHit[] }[];
}
