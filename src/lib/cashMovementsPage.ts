import { db, type CashMovement, type Sale } from './indexeddb';

export const CASH_MOVEMENTS_PAGE_SIZE = 50;

export interface CashMovementsQuery {
  page?: number;
  pageSize?: number;
  movementType?: string;
  billDenomination?: string;
}

function movementMatches(
  movement: CashMovement,
  movementType: string,
  billDenomination: string
): boolean {
  if (movementType !== 'all' && movement.movement_type !== movementType) {
    return false;
  }
  if (billDenomination === 'all') return true;
  const hasBillIn =
    movement.bills_in &&
    Object.keys(movement.bills_in).includes(billDenomination);
  const hasBillOut =
    movement.bills_out &&
    Object.keys(movement.bills_out).includes(billDenomination);
  return Boolean(hasBillIn || hasBillOut);
}

export async function queryCashMovementsPage(
  query: CashMovementsQuery = {}
): Promise<{
  movements: CashMovement[];
  saleNumbers: Record<string, string>;
  matchedCount: number;
  page: number;
  pageSize: number;
}> {
  await db.init();
  const pageSize = query.pageSize ?? CASH_MOVEMENTS_PAGE_SIZE;
  const page = Math.max(1, query.page ?? 1);
  const movementType = query.movementType ?? 'all';
  const billDenomination = query.billDenomination ?? 'all';
  const start = (page - 1) * pageSize;
  const movements: CashMovement[] = [];
  let matchedCount = 0;

  await db.iterateIndexReverse<CashMovement>(
    'cash_movements',
    'created_at',
    (row) => {
      if (!movementMatches(row, movementType, billDenomination)) return;
      if (matchedCount >= start && movements.length < pageSize) {
        movements.push(row);
      }
      matchedCount += 1;
    }
  );

  const saleIds = [
    ...new Set(
      movements
        .map((row) => row.sale_id)
        .filter((id): id is string => Boolean(id))
    ),
  ];
  const saleNumbers: Record<string, string> = {};
  const sales = await db.getMany<Sale>('sales', saleIds);
  for (const sale of sales) {
    if (sale) saleNumbers[sale.id] = sale.sale_number;
  }
  return { movements, saleNumbers, matchedCount, page, pageSize };
}
