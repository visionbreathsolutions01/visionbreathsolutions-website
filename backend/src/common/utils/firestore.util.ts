import { createHash } from 'crypto';
import { Timestamp } from 'firebase-admin/firestore';

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function toDate(value: unknown): Date {
  if (!value) return new Date(0);
  if (value instanceof Date) return value;
  if (value instanceof Timestamp) return value.toDate();
  if (typeof (value as { toDate?: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate();
  }
  return new Date(String(value));
}

export function toDateOrNull(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  return toDate(value);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function serializeDoc(data: Record<string, any>): Record<string, any> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v instanceof Timestamp) {
      out[k] = v.toDate();
    } else if (v && typeof (v as { toDate?: () => Date }).toDate === 'function') {
      out[k] = (v as { toDate: () => Date }).toDate();
    } else {
      out[k] = v;
    }
  }
  return out;
}
