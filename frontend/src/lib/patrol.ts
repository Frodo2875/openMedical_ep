import { buildAiHeaders, newRequestKey, request } from './api';
import type { Settings } from '../types';
import type { MaintenancePreview, PatrolConversation, PatrolReport, PatrolReportList, PatrolSettings, PatrolTask } from '../types/patrol';
export interface PatrolScope {ownerId?:string;includeArchived?:boolean}
const scopeQuery=(s:PatrolScope={})=>new URLSearchParams({...s.ownerId?{ownerId:s.ownerId}:{},...s.includeArchived?{includeArchived:'true'}:{}}).toString();
const post = <T>(path: string, body: unknown, headers: Record<string, string> = {}) => request<{ data: T }>(`/patrol${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }).then(r => r.data);
export const getPatrolSettings = (scope:PatrolScope={}) => request<{ data: PatrolSettings }>('/patrol/settings?'+scopeQuery(scope)).then(r => r.data);
export const runPatrol = (requestKey = newRequestKey(), scope:PatrolScope={}) => post<PatrolReport>('/run', { requestKey,...scope });
export const getPatrolReport = (id: string,scope:PatrolScope={}) => request<{ data: PatrolReport }>(`/patrol/reports/${id}?${scopeQuery(scope)}`).then(r => r.data);
export const getPatrolReports = (offset = 0,scope:PatrolScope={}) => request<{ data: PatrolReportList }>(`/patrol/reports?offset=${offset}&${scopeQuery(scope)}`).then(r => r.data);
export const getPatrolTasks = (filter: { type?: string; status?: string } & PatrolScope = {}) => request<{ data: PatrolTask[] }>(`/patrol/tasks?${new URLSearchParams(Object.fromEntries(Object.entries({...filter,includeArchived:String(filter.includeArchived||false)}).filter(([,value])=>value!==undefined)) as Record<string,string>)}`).then(r => r.data);
export const previewPatrolMaintenance = (actions: Record<string, unknown>[], requestKey = newRequestKey(),scope:PatrolScope={}) => post<MaintenancePreview>('/preview', { actions, requestKey,...scope });
export const commitPatrolMaintenance = (proposalId: string) => post<{ outcomes: unknown[]; tasks: PatrolTask[] }>('/commit', { proposalId, confirmed: true });
export const patrolConversation = (text: string, settings: Settings, useModel: boolean, medicineId?: number, requestKey = newRequestKey(),scope:PatrolScope={}) => post<PatrolConversation>(useModel ? '/ai-chat' : '/chat', { text, medicineId, requestKey,...scope }, useModel ? buildAiHeaders(settings) : {});
export const getPatrolTaskEvents = (id: string) => request<{ data: { status: string; previous_status: string | null; reason: string; actor: string; created_at: string }[] }>(`/patrol/tasks/${id}/events`).then(r => r.data);
export const getPatrolDeliveries = () => request<{ data: { task_id: string; channel: string; status: string; attempted_at: string; error: string | null }[] }>('/patrol/deliveries').then(r => r.data);
export async function downloadPatrolReport(id: string,scope:PatrolScope={}) {
  const response = await fetch(`/api/patrol/reports/${id}/export?${scopeQuery(scope)}`, { credentials: 'include' });
  if (!response.ok) throw new Error('巡检报告导出失败');
  const url = URL.createObjectURL(await response.blob()); const a = document.createElement('a'); a.href = url; a.download = 'medkit-patrol-report.csv'; a.click(); URL.revokeObjectURL(url);
}
