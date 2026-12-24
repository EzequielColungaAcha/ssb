import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  disambiguateChartLabels,
  getTimeBucket,
  type TimeFrame,
} from '../src/lib/salesChartBuckets.ts';

function local(
  year: number,
  monthIndex: number,
  day: number,
  hours = 12
): Date {
  return new Date(year, monthIndex, day, hours, 0, 0, 0);
}

function groupByTime(
  dates: Date[],
  timeFrame: TimeFrame
): { key: string; label: string; sortDate: Date }[] {
  const grouped = new Map<
    string,
    { key: string; label: string; sortDate: Date }
  >();

  for (const date of dates) {
    const bucket = getTimeBucket(date, timeFrame);
    const current = grouped.get(bucket.key);
    if (!current) {
      grouped.set(bucket.key, bucket);
      continue;
    }
    if (bucket.sortDate < current.sortDate) {
      current.sortDate = bucket.sortDate;
    }
  }

  return disambiguateChartLabels(
    [...grouped.values()].sort(
      (a, b) => a.sortDate.getTime() - b.sortDate.getTime()
    ),
    timeFrame
  );
}

describe('SalesChart identity across years', () => {
  it('keeps the same calendar day in different years as separate day keys', () => {
    const first = getTimeBucket(local(2025, 11, 11), 'day');
    const second = getTimeBucket(local(2026, 11, 11), 'day');

    assert.equal(first.key, '2025-12-11');
    assert.equal(second.key, '2026-12-11');
    assert.equal(first.label, second.label);
  });

  it('keeps the same week start in different years as separate week keys', () => {
    const first = getTimeBucket(local(2017, 11, 13), 'week');
    const second = getTimeBucket(local(2023, 11, 13), 'week');

    assert.equal(first.key, '2017-12-10');
    assert.equal(second.key, '2023-12-10');
    assert.equal(first.label, second.label);
  });

  it('keeps the same hour and calendar day in different years as separate hour keys', () => {
    const first = getTimeBucket(local(2025, 11, 11, 14), 'hour');
    const second = getTimeBucket(local(2026, 11, 11, 14), 'hour');

    assert.equal(first.key, '2025-12-11T14');
    assert.equal(second.key, '2026-12-11T14');
    assert.equal(first.label, second.label);
    assert.equal(first.label.includes('|'), true);
  });

  it('assigns pre-08:00 sales to the previous business day and year', () => {
    const bucket = getTimeBucket(local(2026, 0, 1, 3), 'day');
    assert.equal(bucket.key, '2025-12-31');
  });
});

describe('SalesChart labels, tooltip format and order', () => {
  it('adds the year to colliding day, week and hour labels', () => {
    const days = groupByTime(
      [local(2026, 11, 11), local(2025, 11, 11)],
      'day'
    );
    const weeks = groupByTime(
      [local(2023, 11, 13), local(2017, 11, 13)],
      'week'
    );
    const hours = groupByTime(
      [local(2026, 11, 11, 14), local(2025, 11, 11, 14)],
      'hour'
    );

    assert.equal(days.length, 2);
    assert.equal(days[0].key, '2025-12-11');
    assert.equal(days[1].key, '2026-12-11');
    assert.match(days[0].label, /2025/);
    assert.match(days[1].label, /2026/);

    assert.equal(weeks[0].sortDate.getTime() < weeks[1].sortDate.getTime(), true);
    assert.equal(weeks[0].key, '2017-12-10');
    assert.equal(weeks[1].key, '2023-12-10');
    assert.match(weeks[0].label, /2017/);
    assert.match(weeks[1].label, /2023/);

    assert.equal(hours[0].label.includes('|'), true);
    assert.equal(hours[1].label.includes('|'), true);
    assert.match(hours[0].label, /2025/);
    assert.match(hours[1].label, /2026/);
    assert.equal(hours[0].label.replace('|', ' - ').includes(' - '), true);
  });

  it('leaves labels without a year when there is no ambiguity', () => {
    const days = groupByTime(
      [local(2026, 11, 10), local(2026, 11, 11)],
      'day'
    );

    assert.equal(days[0].label.includes('2026'), false);
    assert.equal(days[1].label.includes('2026'), false);
  });

  it('keeps chronological order after grouping mixed years', () => {
    const points = groupByTime(
      [local(2026, 0, 2), local(2025, 11, 11), local(2026, 0, 1)],
      'day'
    );

    assert.deepEqual(
      points.map((point) => point.key),
      ['2025-12-11', '2026-01-01', '2026-01-02']
    );
  });
});
