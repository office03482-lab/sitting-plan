import { describe, expect, it } from 'vitest';

import { collectAllPages } from '../modules/attendance/utils/paging';
import { monthLeadingBlankDays, todayDateKey } from '../modules/attendance/utils/dateUtils';

describe('collectAllPages', () => {
  it('keeps reading until a short page arrives', async () => {
    const total = 1248;
    const calls: Array<[number, number]> = [];
    const rows = await collectAllPages(async (skip, limit) => {
      calls.push([skip, limit]);
      return Array.from({ length: Math.max(0, Math.min(limit, total - skip)) }, (_, i) => skip + i);
    }, 500);
    expect(rows).toHaveLength(total);
    expect(new Set(rows).size).toBe(total);
    expect(calls).toEqual([[0, 500], [500, 500], [1000, 500]]);
  });

  it('makes one extra call when the total is an exact multiple of the page size', async () => {
    let calls = 0;
    const rows = await collectAllPages(async (skip, limit) => {
      calls += 1;
      return skip < 1000 ? Array.from({ length: limit }, (_, i) => skip + i) : [];
    }, 500);
    expect(rows).toHaveLength(1000);
    expect(calls).toBe(3);
  });
});

describe('attendance dates', () => {
  it('uses the local calendar date, not the UTC one', () => {
    // 00:30 local time on 27 Dec: the UTC date may still be the 26th, the school day is the 27th.
    expect(todayDateKey(new Date(2026, 11, 27, 0, 30))).toBe('2026-12-27');
  });

  it('counts blank cells before the first of the month', () => {
    // 1 Dec 2026 is a Tuesday -> Sunday and Monday are blank.
    expect(monthLeadingBlankDays('2026-12-15')).toBe(2);
    // 1 Nov 2026 is a Sunday.
    expect(monthLeadingBlankDays('2026-11-03')).toBe(0);
  });
});
