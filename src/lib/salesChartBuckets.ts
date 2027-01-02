import { businessDayDate } from './dateFilter.ts';

export type TimeFrame = 'hour' | 'day' | 'week' | 'month' | 'year';

export interface TimeBucket {
  key: string;
  label: string;
  sortDate: Date;
}

function pad2(value: number): string {
  return value.toString().padStart(2, '0');
}

function isoDate(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

const shortDayFormatter = new Intl.DateTimeFormat('es-AR', {
  month: 'short',
  day: 'numeric',
});

const monthLabelFormatter = new Intl.DateTimeFormat('es-AR', {
  year: 'numeric',
  month: 'short',
});

function shortDayLabel(date: Date): string {
  return shortDayFormatter.format(date);
}

function weekStartOf(businessDate: Date): Date {
  const weekStart = new Date(businessDate);
  weekStart.setDate(businessDate.getDate() - businessDate.getDay());
  weekStart.setHours(0, 0, 0, 0);
  return weekStart;
}

/** Identidad estable (con año) y etiqueta visible (sin año). */
export function getTimeBucket(date: Date, timeFrame: TimeFrame): TimeBucket {
  switch (timeFrame) {
    case 'hour': {
      const sortDate = new Date(date);
      sortDate.setMinutes(0, 0, 0);
      const hour = pad2(date.getHours());
      return {
        key: `${isoDate(date)}T${hour}`,
        label: `${hour}:00|${shortDayLabel(date)}`,
        sortDate,
      };
    }

    case 'day': {
      const sortDate = businessDayDate(date);
      return {
        key: isoDate(sortDate),
        label: shortDayLabel(sortDate),
        sortDate,
      };
    }

    case 'week': {
      const weekStart = weekStartOf(businessDayDate(date));
      return {
        key: isoDate(weekStart),
        label: `Sem ${shortDayLabel(weekStart)}`,
        sortDate: weekStart,
      };
    }

    case 'month': {
      const businessDate = businessDayDate(date);
      const sortDate = new Date(
        businessDate.getFullYear(),
        businessDate.getMonth(),
        1
      );
      return {
        key: `${businessDate.getFullYear()}-${pad2(businessDate.getMonth() + 1)}`,
        label: monthLabelFormatter.format(businessDate),
        sortDate,
      };
    }

    case 'year': {
      const businessDate = businessDayDate(date);
      const sortDate = new Date(businessDate.getFullYear(), 0, 1);
      return {
        key: businessDate.getFullYear().toString(),
        label: businessDate.getFullYear().toString(),
        sortDate,
      };
    }

    default: {
      const sortDate = businessDayDate(date);
      return {
        key: isoDate(sortDate),
        label: shortDayLabel(sortDate),
        sortDate,
      };
    }
  }
}

function labelWithYear(
  label: string,
  sortDate: Date,
  timeFrame: TimeFrame
): string {
  const year = sortDate.getFullYear();
  if (timeFrame === 'hour' && label.includes('|')) {
    const [hour, date] = label.split('|');
    return `${hour}|${date} ${year}`;
  }
  return `${label} ${year}`;
}

/** Si dos identidades distintas comparten etiqueta, agrega el año. */
export function disambiguateChartLabels<
  T extends { key: string; label: string; sortDate: Date },
>(points: T[], timeFrame: TimeFrame): T[] {
  if (timeFrame === 'month' || timeFrame === 'year') return points;

  const counts = new Map<string, number>();
  for (const point of points) {
    counts.set(point.label, (counts.get(point.label) ?? 0) + 1);
  }

  return points.map((point) => {
    if ((counts.get(point.label) ?? 0) < 2) return point;
    return {
      ...point,
      label: labelWithYear(point.label, point.sortDate, timeFrame),
    };
  });
}
