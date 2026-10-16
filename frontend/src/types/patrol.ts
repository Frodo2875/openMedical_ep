import type { InventoryPreview } from './inventory';
export interface PatrolConfig { expiringDays: number; enabled: boolean; frequency: 'daily' | 'weekly'; hour: number; weekday: number; reminders: boolean; reminderDays: number; channels: string[] }
export interface PatrolMedicine {ownerName?:string;ownerId?:string; id: number; name: string; spec: string | null; expires_at: string | null; quantity: string | null; location?: string | null }
export interface PatrolFinding { medicineId: number; type: string; severity: string; message: string; medicine: PatrolMedicine; fields?: string[]; relatedIds?: number[]; threshold?: string }
export interface PatrolReport { id: string; source: string; status: string; createdAt: string; medicines: PatrolMedicine[]; findings: PatrolFinding[]; error?: string }
export interface PatrolTask {owner_archived?:number; id: string; medicine_id: number; type: string; status: string; management_status: string; first_seen: string; last_seen: string; deferred_until: string | null; resolved_at: string | null; details: PatrolFinding }
export interface PatrolSettings { config: PatrolConfig; thresholds: { medicine_id: number; amount: string; unit: string }[]; medicines: PatrolMedicine[] }
export interface MaintenancePreview { id: string; summary: string; expiresAt: number; actions: Record<string, unknown>[]; inventory: InventoryPreview[]; warnings: string[] }
export interface PatrolReportList { entries: { id: string; source: string; status: string; created_at: string; error?: string }[]; total: number }
export type PatrolConversation =
  | { kind: 'report'; message: string; report: PatrolReport }
  | { kind: 'tasks'; message: string; tasks: PatrolTask[] }
  | { kind: 'reports'; message: string; reports: PatrolReportList }
  | { kind: 'preview'; message: string; preview: MaintenancePreview }
  | { kind: 'clarify'; message: string; candidates: PatrolMedicine[] };
