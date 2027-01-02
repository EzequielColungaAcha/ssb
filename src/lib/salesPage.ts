import { db, type Sale } from './indexeddb';

export interface SalesPageFilters {
  dateFrom?: string;
  dateTo?: string;
  paymentMethods?: string[];
  orderType?: string;
  paymentStatus?: 'all' | 'paid' | 'unpaid';
}

export interface SalesPageResult {
  rows: Sale[];
  matched: number;
  total: number;
}

function saleMatches(sale: Sale, filters: SalesPageFilters): boolean {
  if (filters.dateFrom) {
    const [year, month, day] = filters.dateFrom.split('-').map(Number);
    const fromDate = new Date(year, month - 1, day, 0, 0, 0, 0);
    if (new Date(sale.completed_at) < fromDate) return false;
  }
  if (filters.dateTo) {
    const [year, month, day] = filters.dateTo.split('-').map(Number);
    const toDate = new Date(year, month - 1, day + 1, 0, 0, 0, 0);
    if (new Date(sale.completed_at) >= toDate) return false;
  }
  if (
    filters.paymentStatus !== 'unpaid' &&
    filters.paymentMethods &&
    filters.paymentMethods.length > 0
  ) {
    if (!filters.paymentMethods.includes(sale.payment_method)) return false;
  }
  if (filters.orderType && filters.orderType !== 'all') {
    if (sale.order_type !== filters.orderType) return false;
  }
  if (filters.paymentStatus && filters.paymentStatus !== 'all') {
    const paid = sale.payment_method !== 'unpaid';
    if (filters.paymentStatus === 'paid' && !paid) return false;
    if (filters.paymentStatus === 'unpaid' && paid) return false;
  }
  return true;
}

function hasFilters(filters: SalesPageFilters): boolean {
  return Boolean(
    filters.dateFrom ||
      filters.dateTo ||
      (filters.paymentMethods && filters.paymentMethods.length > 0) ||
      (filters.orderType && filters.orderType !== 'all') ||
      (filters.paymentStatus && filters.paymentStatus !== 'all')
  );
}

export async function querySalesPage(input: {
  page: number;
  pageSize: number;
  filters?: SalesPageFilters;
}): Promise<SalesPageResult> {
  await db.init();
  const filters = input.filters || {};
  const offset = input.page * input.pageSize;
  const rows: Sale[] = [];
  let matched = 0;
  let total = 0;

  const range =
    filters.dateFrom || filters.dateTo
      ? IDBKeyRange.bound(
          filters.dateFrom
            ? new Date(
                Number(filters.dateFrom.slice(0, 4)),
                Number(filters.dateFrom.slice(5, 7)) - 1,
                Number(filters.dateFrom.slice(8, 10)),
                0,
                0,
                0,
                0
              ).toISOString()
            : '',
          filters.dateTo
            ? new Date(
                Number(filters.dateTo.slice(0, 4)),
                Number(filters.dateTo.slice(5, 7)) - 1,
                Number(filters.dateTo.slice(8, 10)) + 1,
                0,
                0,
                0,
                0
              ).toISOString()
            : '\uffff',
          !filters.dateFrom,
          Boolean(filters.dateTo)
        )
      : null;

  const visit = (sale: Sale) => {
    total += 1;
    if (!saleMatches(sale, filters)) return;
    if (matched >= offset && rows.length < input.pageSize) {
      rows.push(sale);
    }
    matched += 1;
    if (!hasFilters(filters) && rows.length >= input.pageSize && matched > offset) {
      return false;
    }
  };

  if (range) {
    const ranged = await db.getAllByIndexRange<Sale>('sales', 'completed_at', range);
    for (let index = ranged.length - 1; index >= 0; index--) {
      if (visit(ranged[index]) === false) break;
    }
    total = await db.count('sales');
  } else {
    await db.iterateIndexReverse<Sale>('sales', 'completed_at', visit);
  }

  if (!hasFilters(filters)) {
    total = await db.count('sales');
    matched = total;
  }

  return { rows, matched, total };
}
