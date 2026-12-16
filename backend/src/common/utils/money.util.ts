export function toMoney(value: unknown): number {
  if (value === null || value === undefined) return 0;
  const num = typeof value === 'number' ? value : Number(value.toString());
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function rupeesToPaise(value: unknown): number {
  if (value === null || value === undefined) return 0;
  const num = typeof value === 'number' ? value : Number(value.toString());
  if (!Number.isFinite(num)) {
    throw new Error('Invalid monetary amount');
  }
  const paise = Math.round((num + Number.EPSILON) * 100);
  if (!Number.isSafeInteger(paise)) {
    throw new Error('Monetary amount exceeds safe integer range');
  }
  return paise;
}

export function paiseToRupees(paise: unknown): number {
  if (paise === null || paise === undefined) return 0;
  const num = typeof paise === 'number' ? paise : Number(paise.toString());
  if (!Number.isFinite(num)) return 0;
  return Math.round(num) / 100;
}

export function percentToBps(percent: unknown): number {
  if (percent === null || percent === undefined) return 0;
  const num = typeof percent === 'number' ? percent : Number(percent.toString());
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100);
}

export function bpsToPercent(bps: unknown): number {
  if (bps === null || bps === undefined) return 0;
  const num = typeof bps === 'number' ? bps : Number(bps.toString());
  if (!Number.isFinite(num)) return 0;
  return Math.round(num) / 100;
}

export function formatCode(prefix: string, sequence: number, pad = 3): string {
  return `${prefix}-${String(sequence).padStart(pad, '0')}`;
}
