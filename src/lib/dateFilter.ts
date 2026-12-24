export interface DateFilterInput {
  dateFilter: string;
  startDate: string;
  endDate: string;
  specificDate: string;
}

export interface DateRange {
  start: Date;
  end: Date;
}

/** El día de estadísticas va de 8:00 a 8:00 del día siguiente. */
export const BUSINESS_DAY_START_HOUR = 8;

/** Fecha de calendario del día de negocio que contiene `date`. */
export function businessDayDate(date: Date): Date {
  const result = new Date(date);
  if (result.getHours() < BUSINESS_DAY_START_HOUR) {
    result.setDate(result.getDate() - 1);
  }
  result.setHours(0, 0, 0, 0);
  return result;
}

export function businessDayStart(
  year: number,
  monthIndex: number,
  day: number
): Date {
  return new Date(year, monthIndex, day, BUSINESS_DAY_START_HOUR, 0, 0, 0);
}

/** Fin inclusivo: 7:59:59.999 del día siguiente. */
export function businessDayEnd(
  year: number,
  monthIndex: number,
  day: number
): Date {
  return new Date(
    year,
    monthIndex,
    day + 1,
    BUSINESS_DAY_START_HOUR - 1,
    59,
    59,
    999
  );
}

function rangeForBusinessDate(businessDate: Date): DateRange {
  return {
    start: businessDayStart(
      businessDate.getFullYear(),
      businessDate.getMonth(),
      businessDate.getDate()
    ),
    end: businessDayEnd(
      businessDate.getFullYear(),
      businessDate.getMonth(),
      businessDate.getDate()
    ),
  };
}

/** Null means the filter is "todo el período" or the custom/specific dates are incomplete. */
export function resolveDateRange(
  input: DateFilterInput,
  now = new Date()
): DateRange | null {
  const { dateFilter, startDate, endDate, specificDate } = input;

  if (dateFilter === 'all') return null;

  if (dateFilter === 'specific') {
    if (!specificDate) return null;
    const [year, month, day] = specificDate.split('-').map(Number);
    return {
      start: businessDayStart(year, month - 1, day),
      end: businessDayEnd(year, month - 1, day),
    };
  }

  if (dateFilter === 'custom') {
    if (!startDate || !endDate) return null;
    const [startYear, startMonth, startDay] = startDate.split('-').map(Number);
    const [endYear, endMonth, endDay] = endDate.split('-').map(Number);
    return {
      start: businessDayStart(startYear, startMonth - 1, startDay),
      end: businessDayEnd(endYear, endMonth - 1, endDay),
    };
  }

  const currentBusinessDay = businessDayDate(now);

  switch (dateFilter) {
    case 'today':
      return rangeForBusinessDate(currentBusinessDay);
    case 'yesterday': {
      const yesterday = new Date(currentBusinessDay);
      yesterday.setDate(yesterday.getDate() - 1);
      return rangeForBusinessDate(yesterday);
    }
    case 'last7': {
      const startDay = new Date(currentBusinessDay);
      startDay.setDate(startDay.getDate() - 6);
      return {
        start: businessDayStart(
          startDay.getFullYear(),
          startDay.getMonth(),
          startDay.getDate()
        ),
        end: businessDayEnd(
          currentBusinessDay.getFullYear(),
          currentBusinessDay.getMonth(),
          currentBusinessDay.getDate()
        ),
      };
    }
    case 'last30': {
      const startDay = new Date(currentBusinessDay);
      startDay.setDate(startDay.getDate() - 29);
      return {
        start: businessDayStart(
          startDay.getFullYear(),
          startDay.getMonth(),
          startDay.getDate()
        ),
        end: businessDayEnd(
          currentBusinessDay.getFullYear(),
          currentBusinessDay.getMonth(),
          currentBusinessDay.getDate()
        ),
      };
    }
    case 'thisMonth':
      return {
        start: businessDayStart(
          currentBusinessDay.getFullYear(),
          currentBusinessDay.getMonth(),
          1
        ),
        end: businessDayEnd(
          currentBusinessDay.getFullYear(),
          currentBusinessDay.getMonth(),
          currentBusinessDay.getDate()
        ),
      };
    case 'lastMonth': {
      const lastMonthEnd = new Date(
        currentBusinessDay.getFullYear(),
        currentBusinessDay.getMonth(),
        0
      );
      return {
        start: businessDayStart(
          lastMonthEnd.getFullYear(),
          lastMonthEnd.getMonth(),
          1
        ),
        end: businessDayEnd(
          lastMonthEnd.getFullYear(),
          lastMonthEnd.getMonth(),
          lastMonthEnd.getDate()
        ),
      };
    }
    default:
      return null;
  }
}

export function isSingleDayRange(range: DateRange | null): boolean {
  if (!range) return false;
  const duration = range.end.getTime() - range.start.getTime();
  if (duration <= 0) return false;
  return (
    businessDayDate(range.start).getTime() ===
    businessDayDate(range.end).getTime()
  );
}
