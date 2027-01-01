import type { KDSOrderItem, SaleItem } from './indexeddb';
import {
  saleItemsToCheckoutItems,
  type CheckoutItemInput,
} from './saleCheckout';

export type SaleEditPlan =
  | { kind: 'metadata' }
  | { kind: 'items'; items: CheckoutItemInput[] }
  | { kind: 'rejected'; message: string };

const AMBIGUOUS_EDIT =
  'No se puede editar este pedido porque las líneas no se pueden identificar. Cambiá solo nombre, hora o dirección.';

const STALE_EDIT =
  'El pedido de cocina está desactualizado. Reintentá el envío pendiente.';

function uniqueIds(ids: Array<string | undefined>): string[] | null {
  if (ids.some((id) => !id)) return null;
  const present = ids as string[];
  if (new Set(present).size !== present.length) return null;
  return present;
}

function ingredientsKey(values?: string[]): string {
  return [...(values || [])].sort().join('\u0001');
}

function sameLineContent(saleItem: SaleItem, editItem: KDSOrderItem): boolean {
  return (
    saleItem.quantity === editItem.quantity &&
    ingredientsKey(saleItem.removed_ingredients) ===
      ingredientsKey(editItem.removed_ingredients)
  );
}

function kdsSignature(item: KDSOrderItem): string {
  return [
    item.line_id || '',
    item.product_id || '',
    item.product_name,
    String(item.quantity),
    ingredientsKey(item.removed_ingredients),
    item.combo_instance_id || '',
    item.combo_slot_index ?? '',
    item.combo_name || '',
    item.combo_unit_price ?? '',
  ].join('\u0002');
}

function sameKdsItems(leftItems: KDSOrderItem[], rightItems: KDSOrderItem[]): boolean {
  if (leftItems.length !== rightItems.length) return false;
  const left = leftItems.map(kdsSignature).sort();
  const right = rightItems.map(kdsSignature).sort();
  return left.every((value, index) => value === right[index]);
}

function orderMatchesSale(saleItems: SaleItem[], orderItems: KDSOrderItem[]): boolean {
  if (saleItems.length !== orderItems.length) return false;
  const saleIds = uniqueIds(saleItems.map((item) => item.line_id));
  const orderIds = uniqueIds(orderItems.map((item) => item.line_id));
  if (!saleIds || !orderIds) return false;
  if (orderIds.some((id) => !saleIds.includes(id))) return false;
  const saleById = new Map(saleItems.map((item) => [item.line_id as string, item]));
  return orderItems.every((item) => {
    const saleItem = saleById.get(item.line_id as string);
    return !!saleItem && sameLineContent(saleItem, item);
  });
}

function lineIdentityOk(saleItems: SaleItem[], orderItems: KDSOrderItem[]): boolean {
  const saleIds = uniqueIds(saleItems.map((item) => item.line_id));
  const orderIds = uniqueIds(orderItems.map((item) => item.line_id));
  return (
    !!saleIds &&
    !!orderIds &&
    orderIds.every((id) => saleIds.includes(id))
  );
}

export function planSaleEdit(
  saleItems: SaleItem[],
  editItems: KDSOrderItem[],
  originalItems: KDSOrderItem[]
): SaleEditPlan {
  if (sameKdsItems(editItems, originalItems)) return { kind: 'metadata' };

  if (
    lineIdentityOk(saleItems, originalItems) &&
    !orderMatchesSale(saleItems, originalItems)
  ) {
    return { kind: 'rejected', message: STALE_EDIT };
  }

  const originalOk = lineIdentityOk(saleItems, originalItems);
  const editOk = lineIdentityOk(saleItems, editItems);

  if (!originalOk || !editOk) {
    return { kind: 'rejected', message: AMBIGUOUS_EDIT };
  }

  const editById = new Map(editItems.map((item) => [item.line_id as string, item]));
  const itemsChanged =
    editItems.length !== saleItems.length ||
    saleItems.some((saleItem) => {
      const edited = editById.get(saleItem.line_id as string);
      return !edited || !sameLineContent(saleItem, edited);
    });

  if (!itemsChanged) return { kind: 'metadata' };

  const nextItems = saleItemsToCheckoutItems(saleItems)
    .map((item) => {
      const edited = editById.get(item.line_id);
      if (!edited) return { ...item, quantity: 0 };
      return {
        ...item,
        quantity: edited.quantity,
        removedIngredients: edited.removed_ingredients,
      };
    })
    .filter((item) => item.quantity > 0);

  return { kind: 'items', items: nextItems };
}
