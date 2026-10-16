import type { PatrolConfig } from './database';
import { readQuantity, toMilli } from '../inventory/quantity';

export interface PatrolMedicine { ownerId?: string; ownerName?: string; id: number; name: string; brand?: string | null; spec?: string | null; expires_at?: string | null; quantity?: string | null; location?: string | null }
export interface Threshold { medicine_id: number; amount: string; unit: string }
export type FindingType = 'expired' | 'expiring' | 'expiry_unknown' | 'low_stock' | 'missing_information' | 'duplicate';
export interface Finding { signature: string; medicineId: number; type: FindingType; severity: 'high' | 'medium' | 'info'; message: string; medicine: PatrolMedicine; fields?: string[]; relatedIds?: number[]; threshold?: string }
export function validDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
export function scanRules(rows: PatrolMedicine[], thresholds: Threshold[], config: PatrolConfig, today: string): Finding[] {
  const findings: Finding[] = [];
  const groups = new Map<string, PatrolMedicine[]>();
  for (const medicine of rows) {
    const add = (type: FindingType, severity: Finding['severity'], message: string, extra: Partial<Finding> = {}) =>
      findings.push({ signature: `${medicine.id}:${type}`, medicineId: medicine.id, type, severity, message, medicine, ...extra });
    if (!validDate(medicine.expires_at)) add('expiry_unknown', 'medium', '有效期缺失或无效，请核实原包装，不推测期限。');
    else {
      const days = Math.round((Date.parse(medicine.expires_at) - Date.parse(today)) / 86400000);
      if (days < 0) add('expired', 'high', '已过期，请停止使用并核对合理处置方式。');
      else if (days <= config.expiringDays) add('expiring', 'medium', `距离有效期${days}天，请核对并整理。`);
    }
    const quantity = readQuantity(medicine.quantity);
    const missing = [!medicine.name?.trim() && 'name', !medicine.spec?.trim() && 'spec', (!quantity || !quantity.unit) && 'quantity'].filter(Boolean) as string[];
    const threshold = thresholds.find(x => x.medicine_id === medicine.id);
    if (threshold && quantity?.unit) {
      if (quantity.unit !== threshold.unit) missing.push('threshold_unit');
      else if (quantity.milli < toMilli(threshold.amount)) add('low_stock', 'medium', '库存低于用户设定的管理阈值；不代表医学上需要购买或使用。', { threshold: `${threshold.amount}${threshold.unit}` });
    }
    if (missing.length) add('missing_information', 'medium', '药品信息缺失、数量不明确或阈值单位不一致，请核实。', { fields: missing });
    if (medicine.name?.trim() && medicine.spec?.trim() && validDate(medicine.expires_at)) {
      const key = [medicine.name, medicine.brand || '', medicine.spec, medicine.expires_at].map(x => x.normalize('NFKC').replace(/\s/g, '').toLowerCase()).join('|');
      groups.set(key, [...(groups.get(key) || []), medicine]);
    }
  }
  for (const group of groups.values()) if (group.length > 1) for (const medicine of group) {
    findings.push({ signature: `${medicine.id}:duplicate`, medicineId: medicine.id, type: 'duplicate', severity: 'info',
      message: '名称、品牌、规格和到期日相同，疑似重复；也可能是独立实物，请核实，不自动合并。', medicine, relatedIds: group.filter(x => x.id !== medicine.id).map(x => x.id) });
  }
  return findings;
}
