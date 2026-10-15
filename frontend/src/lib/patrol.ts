import { buildAiHeaders, newRequestKey, request } from './api';
import type { Settings } from '../types';
import type { MaintenancePreview, PatrolConversation, PatrolReport, PatrolReportList, PatrolSettings, PatrolTask } from '../types/patrol';
const post = <T>(path: string, body: unknown, headers: Record<string, string> = {}) => request<{ data: T }>(`/patrol${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }).then(r => r.data);
export const getPatrolSettings = () => request<{ data: PatrolSettings }>('/patrol/settings').then(r => r.data);
export const runPatrol = (requestKey = newRequestKey()) => post<PatrolReport>('/run', { requestKey });
export const getPatrolReport = (id: string) => request<{ data: PatrolReport }>(`/patrol/reports/${id}`).then(r => r.data);
export const getPatrolReports = (offset = 0) => request<{ data: PatrolReportList }>(`/patrol/reports?offset=${offset}`).then(r => r.data);
export const getPatrolTasks = (filter: { type?: string; status?: string } = {}) => request<{ data: PatrolTask[] }>(`/patrol/tasks?${new URLSearchParams(filter)}`).then(r => r.data);
export const previewPatrolMaintenance = (actions: Record<string, unknown>[], requestKey = newRequestKey()) => post<MaintenancePreview>('/preview', { actions, requestKey });
export const commitPatrolMaintenance = (proposalId: string) => post<{ outcomes: unknown[]; tasks: PatrolTask[] }>('/commit', { proposalId, confirmed: true });
export const patrolConversation = (text: string, settings: Settings, useModel: boolean, medicineId?: number, requestKey = newRequestKey()) => post<PatrolConversation>(useModel ? '/ai-chat' : '/chat', { text, medicineId, requestKey }, useModel ? buildAiHeaders(settings) : {});
export const getPatrolTaskEvents = (id: string) => request<{ data: { status: string; previous_status: string | null; reason: string; actor: string; created_at: string }[] }>(`/patrol/tasks/${id}/events`).then(r => r.data);
export const getPatrolDeliveries = () => request<{ data: { task_id: string; channel: string; status: string; attempted_at: string; error: string | null }[] }>('/patrol/deliveries').then(r => r.data);
export async function downloadPatrolReport(id: string) {
  const response = await fetch(`/api/patrol/reports/${id}/export`, { credentials: 'include' });
  if (!response.ok) throw new Error('巡检报告导出失败');
  const url = URL.createObjectURL(await response.blob()); const a = document.createElement('a'); a.href = url; a.download = 'medkit-patrol-report.csv'; a.click(); URL.revokeObjectURL(url);
}
