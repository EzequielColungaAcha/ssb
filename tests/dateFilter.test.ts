import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  businessDayDate,
  businessDayEnd,
  businessDayStart,
  isSingleDayRange,
  resolveDateRange,
} from '../src/lib/dateFilter.ts';

const emptyDates = { startDate: '', endDate: '', specificDate: '' };

function local(
  year: number,
  monthIndex: number,
  day: number,
  hours = 0,
  minutes = 0,
  seconds = 0,
  ms = 0
): Date {
  return new Date(year, monthIndex, day, hours, minutes, seconds, ms);
}

function ymd(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

describe('business day cutoff 08:00', () => {
  it('keeps 07:59:59.999 on the previous business day', () => {
    const date = businessDayDate(local(2026, 11, 11, 7, 59, 59, 999));
    assert.equal(ymd(date), '2026-12-10');
  });

  it('starts the new business day at 08:00', () => {
    const date = businessDayDate(local(2026, 11, 11, 8, 0, 0, 0));
    assert.equal(ymd(date), '2026-12-11');
  });

  it('resolves today and yesterday around the 08:00 cutoff', () => {
    const before = resolveDateRange(
      { dateFilter: 'today', ...emptyDates },
      local(2026, 11, 11, 7, 30)
    );
    const after = resolveDateRange(
      { dateFilter: 'today', ...emptyDates },
      local(2026, 11, 11, 8, 0)
    );
    const yesterday = resolveDateRange(
      { dateFilter: 'yesterday', ...emptyDates },
      local(2026, 11, 11, 7, 30)
    );

    assert.ok(before && after && yesterday);
    assert.equal(before.start.getTime(), businessDayStart(2026, 11, 10).getTime());
    assert.equal(before.end.getTime(), businessDayEnd(2026, 11, 10).getTime());
    assert.equal(after.start.getTime(), businessDayStart(2026, 11, 11).getTime());
    assert.equal(
      yesterday.start.getTime(),
      businessDayStart(2026, 11, 9).getTime()
    );
  });
});

describe('month and year filters', () => {
  it('uses the previous calendar month when now is before 08:00 on day 1', () => {
    const now = local(2026, 0, 1, 3, 0);
    const thisMonth = resolveDateRange(
      { dateFilter: 'thisMonth', ...emptyDates },
      now
    );
    const lastMonth = resolveDateRange(
      { dateFilter: 'lastMonth', ...emptyDates },
      now
    );

    assert.ok(thisMonth && lastMonth);
    assert.equal(
      thisMonth.start.getTime(),
      businessDayStart(2025, 11, 1).getTime()
    );
    assert.equal(
      thisMonth.end.getTime(),
      businessDayEnd(2025, 11, 31).getTime()
    );
    assert.equal(
      lastMonth.start.getTime(),
      businessDayStart(2025, 10, 1).getTime()
    );
    assert.equal(
      lastMonth.end.getTime(),
      businessDayEnd(2025, 10, 30).getTime()
    );
  });

  it('uses the current month after 08:00 on day 1', () => {
    const now = local(2026, 0, 1, 8, 0);
    const thisMonth = resolveDateRange(
      { dateFilter: 'thisMonth', ...emptyDates },
      now
    );
    const lastMonth = resolveDateRange(
      { dateFilter: 'lastMonth', ...emptyDates },
      now
    );

    assert.ok(thisMonth && lastMonth);
    assert.equal(
      thisMonth.start.getTime(),
      businessDayStart(2026, 0, 1).getTime()
    );
    assert.equal(thisMonth.end.getTime(), businessDayEnd(2026, 0, 1).getTime());
    assert.equal(
      lastMonth.start.getTime(),
      businessDayStart(2025, 11, 1).getTime()
    );
    assert.equal(
      lastMonth.end.getTime(),
      businessDayEnd(2025, 11, 31).getTime()
    );
  });
});

describe('leap year', () => {
  it('covers 29 Feb as a specific business day', () => {
    const range = resolveDateRange({
      dateFilter: 'specific',
      startDate: '',
      endDate: '',
      specificDate: '2024-02-29',
    });

    assert.ok(range);
    assert.equal(range.start.getTime(), businessDayStart(2024, 1, 29).getTime());
    assert.equal(range.end.getTime(), businessDayEnd(2024, 1, 29).getTime());
    assert.equal(isSingleDayRange(range), true);
  });

  it('includes 29 Feb in lastMonth when March starts after the cutoff', () => {
    const lastMonth = resolveDateRange(
      { dateFilter: 'lastMonth', ...emptyDates },
      local(2024, 2, 1, 10, 0)
    );

    assert.ok(lastMonth);
    assert.equal(
      lastMonth.start.getTime(),
      businessDayStart(2024, 1, 1).getTime()
    );
    assert.equal(
      lastMonth.end.getTime(),
      businessDayEnd(2024, 1, 29).getTime()
    );
  });
});

describe('custom, last7 and last30', () => {
  it('builds a custom range from business-day bounds', () => {
    const range = resolveDateRange({
      dateFilter: 'custom',
      startDate: '2026-12-01',
      endDate: '2026-12-03',
      specificDate: '',
    });

    assert.ok(range);
    assert.equal(range.start.getTime(), businessDayStart(2026, 11, 1).getTime());
    assert.equal(range.end.getTime(), businessDayEnd(2026, 11, 3).getTime());
    assert.equal(isSingleDayRange(range), false);
  });

  it('returns last7 as seven business days ending today', () => {
    const range = resolveDateRange(
      { dateFilter: 'last7', ...emptyDates },
      local(2026, 11, 11, 10, 0)
    );

    assert.ok(range);
    assert.equal(range.start.getTime(), businessDayStart(2026, 11, 5).getTime());
    assert.equal(range.end.getTime(), businessDayEnd(2026, 11, 11).getTime());
    assert.equal(isSingleDayRange(range), false);
  });

  it('returns last30 as thirty business days ending today', () => {
    const range = resolveDateRange(
      { dateFilter: 'last30', ...emptyDates },
      local(2026, 11, 11, 10, 0)
    );

    assert.ok(range);
    assert.equal(
      range.start.getTime(),
      businessDayStart(2026, 10, 12).getTime()
    );
    assert.equal(range.end.getTime(), businessDayEnd(2026, 11, 11).getTime());
    assert.equal(isSingleDayRange(range), false);
  });
});

describe('isSingleDayRange', () => {
  it('accepts a normal 24h business day', () => {
    const range = resolveDateRange({
      dateFilter: 'specific',
      startDate: '',
      endDate: '',
      specificDate: '2026-12-11',
    });
    assert.equal(isSingleDayRange(range), true);
  });

  it('rejects null, inverted and multi-day ranges', () => {
    assert.equal(isSingleDayRange(null), false);
    assert.equal(
      isSingleDayRange({
        start: businessDayEnd(2026, 11, 11),
        end: businessDayStart(2026, 11, 11),
      }),
      false
    );
    assert.equal(
      isSingleDayRange({
        start: businessDayStart(2026, 11, 10),
        end: businessDayEnd(2026, 11, 11),
      }),
      false
    );
  });
});
