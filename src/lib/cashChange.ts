import { amountToMinor, billDenominationToMinor } from './money';

export interface ChangeBreakdown {
  bill_value: number;
  quantity: number;
}

export interface ChangeStockBill {
  denomination: number;
  quantity: number;
}

const INF = 1_000_000_000;

/**
 * Busca un vuelto con la menor cantidad de billetes, respetando existencias.
 * `changeAmount` está en pesos. El cálculo interno usa unidades menores.
 */
export function findOptimalChange(
  changeAmount: number | string,
  bills: ChangeStockBill[]
): ChangeBreakdown[] | null {
  let changeMinor: number;
  try {
    changeMinor = amountToMinor(changeAmount);
  } catch {
    return null;
  }
  if (changeMinor === 0) return [];
  if (changeMinor < 0) return null;
  if (changeMinor % 100 !== 0) return null;

  const target = changeMinor / 100;
  const stock = new Map<number, number>();
  for (const bill of bills) {
    if (!Number.isInteger(bill.denomination) || bill.denomination <= 0) continue;
    if (!Number.isInteger(bill.quantity) || bill.quantity <= 0) continue;
    stock.set(
      bill.denomination,
      (stock.get(bill.denomination) || 0) + bill.quantity
    );
  }

  const denoms = [...stock.keys()].sort((a, b) => b - a);
  const minBills = new Array<number>(target + 1).fill(INF);
  const usedDenom = new Array<number>(target + 1).fill(0);
  const usedCount = new Array<number>(target + 1).fill(0);
  const prevAmount = new Array<number>(target + 1).fill(-1);
  minBills[0] = 0;

  for (const denom of denoms) {
    const qty = stock.get(denom) || 0;
    const previous = minBills.slice();
    for (let count = 1; count <= qty; count++) {
      const span = count * denom;
      if (span > target) break;
      for (let amount = target; amount >= span; amount--) {
        const base = amount - span;
        if (previous[base] >= INF) continue;
        const candidate = previous[base] + count;
        if (candidate < minBills[amount]) {
          minBills[amount] = candidate;
          usedDenom[amount] = denom;
          usedCount[amount] = count;
          prevAmount[amount] = base;
        }
      }
    }
  }

  if (minBills[target] >= INF) return null;

  const result: ChangeBreakdown[] = [];
  let remaining = target;
  while (remaining > 0) {
    const denom = usedDenom[remaining];
    const count = usedCount[remaining];
    const previous = prevAmount[remaining];
    if (!denom || count <= 0 || previous < 0) return null;
    result.push({ bill_value: denom, quantity: count });
    remaining = previous;
  }
  return result;
}

export function changeBreakdownTotalMinor(
  breakdown: ChangeBreakdown[] | null | undefined
): number {
  if (!breakdown) return 0;
  let total = 0;
  for (const item of breakdown) {
    total += billDenominationToMinor(item.bill_value) * item.quantity;
  }
  return total;
}
