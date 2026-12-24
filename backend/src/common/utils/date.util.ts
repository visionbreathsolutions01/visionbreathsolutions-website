export type DatePreset =
  | 'this_month'
  | 'last_month'
  | 'this_quarter'
  | 'this_fy'
  | 'prev_fy'
  | 'all_time'
  | 'custom';

/** Returns current date parts in Asia/Kolkata (IST = UTC+5:30). */
export function getIstNowParts(reference = new Date()): {
  year: number;
  month: number; // 1-12
  day: number;
} {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const [y, m, d] = formatter.format(reference).split('-').map(Number);
  return { year: y, month: m, day: d };
}

export function startOfDayUtcFromIst(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
}

export function endOfDayUtcFromIst(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999));
}

export function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Computes inclusive UTC Date bounds aligned to calendar dates in Asia/Kolkata,
 * respecting the Indian Financial Year (April 1 to March 31).
 */
export function resolveDateRange(
  preset: DatePreset = 'this_fy',
  from?: string,
  to?: string,
): { start?: Date; end?: Date; label: string } {
  const { year, month } = getIstNowParts();

  switch (preset) {
    case 'this_month': {
      const endDay = lastDayOfMonth(year, month);
      return {
        start: startOfDayUtcFromIst(year, month, 1),
        end: endOfDayUtcFromIst(year, month, endDay),
        label: 'This month',
      };
    }
    case 'last_month': {
      const prevMonth = month === 1 ? 12 : month - 1;
      const prevYear = month === 1 ? year - 1 : year;
      const endDay = lastDayOfMonth(prevYear, prevMonth);
      return {
        start: startOfDayUtcFromIst(prevYear, prevMonth, 1),
        end: endOfDayUtcFromIst(prevYear, prevMonth, endDay),
        label: 'Last month',
      };
    }
    case 'this_quarter': {
      // Indian FY quarters: Q1 Apr-Jun, Q2 Jul-Sep, Q3 Oct-Dec, Q4 Jan-Mar
      const qStartMonth = month >= 4 && month <= 6 ? 4 : month >= 7 && month <= 9 ? 7 : month >= 10 ? 10 : 1;
      const qEndMonth = qStartMonth + 2;
      return {
        start: startOfDayUtcFromIst(year, qStartMonth, 1),
        end: endOfDayUtcFromIst(year, qEndMonth, lastDayOfMonth(year, qEndMonth)),
        label: 'This quarter',
      };
    }
    case 'this_fy': {
      const fyStartYear = month >= 4 ? year : year - 1;
      return {
        start: startOfDayUtcFromIst(fyStartYear, 4, 1),
        end: endOfDayUtcFromIst(fyStartYear + 1, 3, 31),
        label: `FY ${fyStartYear}-${String(fyStartYear + 1).slice(-2)}`,
      };
    }
    case 'prev_fy': {
      const fyStartYear = (month >= 4 ? year : year - 1) - 1;
      return {
        start: startOfDayUtcFromIst(fyStartYear, 4, 1),
        end: endOfDayUtcFromIst(fyStartYear + 1, 3, 31),
        label: `FY ${fyStartYear}-${String(fyStartYear + 1).slice(-2)}`,
      };
    }
    case 'custom': {
      const start = from ? new Date(`${from}T00:00:00.000Z`) : undefined;
      const end = to ? new Date(`${to}T23:59:59.999Z`) : undefined;
      return { start, end, label: 'Custom range' };
    }
    case 'all_time':
    default:
      return { start: undefined, end: undefined, label: 'All time' };
  }
}

export function getIndianFyLabel(date: Date): string {
  const { year, month } = getIstNowParts(date);
  const fyStart = month >= 4 ? year : year - 1;
  return `FY ${fyStart}-${String(fyStart + 1).slice(-2)}`;
}
