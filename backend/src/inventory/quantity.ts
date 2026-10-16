export class InventoryError extends Error {
  constructor(message: string, public status: 400 | 403 | 404 | 409 = 400) { super(message); }
}

export function toMilli(value: unknown): number {
  const text = String(value).trim();
  if (!/^(0|[1-9]\d*)(\.\d{1,3})?$/.test(text)) {
    throw new InventoryError('数量必须为非负数，最多三位小数');
  }
  const [whole, fraction = ''] = text.split('.');
  const milli = Number(whole) * 1000 + Number(fraction.padEnd(3, '0'));
  if (!Number.isSafeInteger(milli) || milli > 1e12) throw new InventoryError('数量超出允许范围');
  return milli;
}

export function normalizeUnit(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!/^[\p{L}]{1,12}$/u.test(text)) throw new InventoryError('请填写明确单位，如片、粒、盒或ml');
  return ({ 毫升: 'ml', 毫克: 'mg', 克: 'g', ML: 'ml', mL: 'ml' } as Record<string, string>)[text] || text;
}

export function formatQuantity(milli: number, unit: string) { return `${milli / 1000}${unit}`; }

export function readQuantity(value: unknown): { milli: number; unit: string } | null {
  if (typeof value !== 'string') return null;
  const match = value.trim().match(/^(\d+(?:\.\d{1,3})?)\s*([\p{L}]{0,12})$/u);
  if (!match) return null;
  try { return { milli: toMilli(match[1]), unit: match[2] ? normalizeUnit(match[2]) : '' }; }
  catch { return null; }
}

export function validateLegacyQuantity(value: string) {
  if (/^\s*-\s*\d/.test(value)) throw new InventoryError('库存不能为负数');
  if (/^\d+(?:\.\d+)?\s*[\p{L}]{0,12}$/u.test(value.trim()) && !readQuantity(value)) {
    throw new InventoryError('数量精度或范围无效');
  }
}
