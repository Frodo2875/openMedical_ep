import type { Medicine } from './index';
export interface InventoryEntry {
  id: string; medicine_id: number; medicine_name: string; spec: string | null; expires_at: string | null;
  type: string; quantity_before: string | null; quantity_after: string | null; delta_milli: number | null;
  reason: string; source: string; unit: string | null; related_entry_id: string | null; created_at: string;
}
export interface InventoryPreview {
  id: string; expiresAt: number; summary: string; before: string | null; after: string | null;
  medicineId?: number; medicineName?: string; spec?: string; expiresAtDate?: string; warnings: string[];
  command: Record<string, unknown>;
  originalEntry?: InventoryEntry;
}
export interface InventoryResult { medicine?: Medicine; deleted?: boolean; imported?: number; proposalId: string; entries: InventoryEntry[] }
export interface InventoryHistory { entries: InventoryEntry[]; total: number; limit: number; offset: number }
export interface InventoryFilter { medicineId?: number; from?: string; to?: string; type?: string; offset?: number; limit?: number }
export interface BatchCandidate { id: number; name: string; spec: string | null; expires_at: string | null; quantity: string | null; archived?: boolean }
export type InventoryConversation =
  | { kind: 'clarify'; message: string; candidates: BatchCandidate[]; canUseModel?: boolean }
  | { kind: 'preview'; message: string; preview: InventoryPreview }
  | { kind: 'history'; message: string; history: InventoryHistory; filter: InventoryFilter };
