import { amountToMinor, minorToPesosNumber } from './money';

export interface CartTotalLine {
  price: number;
  quantity: number;
}

export interface CheckoutTotalLine {
  product_price: number;
  quantity: number;
  combo_instance_id?: string;
  combo_unit_price?: number;
}

export function cartSubtotalMinor(items: CartTotalLine[]): number {
  let total = 0;
  for (const item of items) {
    if (!Number.isInteger(item.quantity) || item.quantity < 0) {
      throw new Error('Cantidad inválida');
    }
    total += amountToMinor(item.price) * item.quantity;
  }
  return total;
}

export function checkoutSubtotalMinor(items: CheckoutTotalLine[]): number {
  const comboPrices = new Map<string, number>();
  let standaloneMinor = 0;
  for (const item of items) {
    if (!Number.isInteger(item.quantity) || item.quantity < 0) {
      throw new Error('Cantidad inválida');
    }
    if (item.combo_instance_id && item.combo_unit_price !== undefined) {
      if (!comboPrices.has(item.combo_instance_id)) {
        comboPrices.set(item.combo_instance_id, item.combo_unit_price);
      }
    } else {
      standaloneMinor += amountToMinor(item.product_price) * item.quantity;
    }
  }
  let combosMinor = 0;
  for (const price of comboPrices.values()) {
    combosMinor += amountToMinor(price);
  }
  return standaloneMinor + combosMinor;
}

export function withDeliveryMinor(
  subtotalMinor: number,
  deliveryCharge?: number
): number {
  const deliveryMinor = deliveryCharge ? amountToMinor(deliveryCharge) : 0;
  return subtotalMinor + deliveryMinor;
}

export function cartTotalPesos(
  items: CartTotalLine[],
  deliveryCharge = 0
): number {
  return minorToPesosNumber(
    withDeliveryMinor(cartSubtotalMinor(items), deliveryCharge)
  );
}

export function checkoutTotalPesos(
  items: CheckoutTotalLine[],
  deliveryCharge?: number
): number {
  return minorToPesosNumber(
    withDeliveryMinor(checkoutSubtotalMinor(items), deliveryCharge)
  );
}

export function changeBreakdownRecord(
  breakdown: Array<{ bill_value: number; quantity: number }> | undefined
): Record<string, number> | undefined {
  if (!breakdown || breakdown.length === 0) return undefined;
  const record: Record<string, number> = {};
  for (const item of breakdown) {
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) continue;
    record[String(item.bill_value)] =
      (record[String(item.bill_value)] || 0) + item.quantity;
  }
  return Object.keys(record).length > 0 ? record : undefined;
}
