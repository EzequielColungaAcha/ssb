import { db, type CashMovement, type Sale } from './indexeddb';

export async function queryCashMovementsPage(limit = 100): Promise<{
  movements: CashMovement[];
  saleNumbers: Record<string, string>;
}> {
  await db.init();
  const movements: CashMovement[] = [];
  await db.iterateIndexReverse<CashMovement>(
    'cash_movements',
    'created_at',
    (row) => {
      movements.push(row);
      if (movements.length >= limit) return false;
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
  return { movements, saleNumbers };
}
