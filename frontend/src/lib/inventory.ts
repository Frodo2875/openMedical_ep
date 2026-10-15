import { buildAiHeaders, newRequestKey, request } from './api';
import type { Settings } from '../types';
import type { InventoryConversation, InventoryFilter, InventoryHistory, InventoryPreview, InventoryResult } from '../types/inventory';

export function inventoryQuery(filter: InventoryFilter) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filter)) if (value !== undefined && value !== '') params.set(key, String(value));
  return params.toString();
}
export async function getInventoryHistory(filter: InventoryFilter = {}) {
  return (await request<{ data: InventoryHistory }>(`/inventory/history?${inventoryQuery(filter)}`)).data;
}
export async function previewInventory(command: Record<string, unknown>, requestKey = newRequestKey()) {
  return (await request<{ data: InventoryPreview }>('/inventory/preview', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command, requestKey }),
  })).data;
}
export async function commitInventory(proposalId: string) {
  return (await request<{ data: InventoryResult }>('/inventory/commit', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ proposalId, confirmed: true }),
  })).data;
}

export async function inventoryConversation(text: string, medicineId?: number, settings?: Settings, useModel = false, requestKey = newRequestKey()) {
  return (await request<{ data: InventoryConversation }>(useModel ? '/inventory/ai-chat' : '/inventory/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(useModel ? buildAiHeaders(settings) : {}) },
    body: JSON.stringify({ text, medicineId, requestKey }),
  })).data;
}
export async function exportInventory(filter: InventoryFilter = {}) {
  const response = await fetch(`/api/inventory/export?${inventoryQuery(filter)}`, { credentials: 'include' });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || '导出失败');
  }
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a'); link.href = url; link.download = 'medkit-inventory-history.csv'; link.click(); URL.revokeObjectURL(url);
}
