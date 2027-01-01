import { db, type CashDrawer } from './indexeddb';

export async function readConfirmedDrawerQuantities(): Promise<
  Record<number, number>
> {
  await db.init();
  const rows = await db.getAll<CashDrawer>('cash_drawer');
  const quantities: Record<number, number> = {};
  for (const row of rows) {
    quantities[row.denomination] = row.quantity;
  }
  return quantities;
}
