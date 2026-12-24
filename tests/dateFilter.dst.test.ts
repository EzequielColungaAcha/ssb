import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

process.env.TZ = 'America/New_York';

const {
  businessDayEnd,
  businessDayStart,
  isSingleDayRange,
  resolveDateRange,
} = await import('../src/lib/dateFilter.ts');

const DAY_MS = 24 * 60 * 60 * 1000;

describe('isSingleDayRange on a 25h commercial day', () => {
  it('treats America/New_York 2026-10-31 as a single business day', () => {
    const range = resolveDateRange({
      dateFilter: 'specific',
      startDate: '',
      endDate: '',
      specificDate: '2026-10-31',
    });

    assert.ok(range);
    assert.equal(range.start.getTime(), businessDayStart(2026, 9, 31).getTime());
    assert.equal(range.end.getTime(), businessDayEnd(2026, 9, 31).getTime());
    assert.ok(range.end.getTime() - range.start.getTime() > DAY_MS);
    assert.equal(isSingleDayRange(range), true);
  });
});
