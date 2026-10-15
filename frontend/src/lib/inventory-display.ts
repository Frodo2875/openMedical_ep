import type { InventoryEntry } from '../types/inventory';

export function inventoryDelta(entry: InventoryEntry): string {
  if (entry.delta_milli === null || entry.delta_milli === undefined) return '变动量未知';
  return `变动 ${entry.delta_milli > 0 ? '+' : ''}${entry.delta_milli / 1000}${entry.unit || ''}`;
}
