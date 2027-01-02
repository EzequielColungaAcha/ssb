import type { SaleItem } from './indexeddb';
import { groupComboItems } from './comboGroups';

export function comboAwareItemsTotal(
  items: Array<{
    line_id?: string;
    product_id?: string;
    product_name: string;
    product_price: number;
    quantity: number;
    combo_name?: string | null;
    combo_instance_id?: string | null;
    combo_slot_index?: number;
    combo_unit_price?: number;
  }>
): number {
  const saleItems: SaleItem[] = items.map((item, index) => ({
    id: item.line_id || `edit-${index}`,
    sale_id: 'edit',
    product_id: item.product_id || '',
    product_name: item.product_name,
    product_price: item.product_price,
    production_cost: 0,
    quantity: item.quantity,
    subtotal: item.product_price * item.quantity,
    created_at: '',
    combo_name: item.combo_name || undefined,
    combo_instance_id: item.combo_instance_id || undefined,
    combo_slot_index: item.combo_slot_index,
    combo_unit_price: item.combo_unit_price,
  }));
  const grouped = new Set<string>();
  let total = 0;
  for (const group of groupComboItems(saleItems).values()) {
    total += group[0]?.combo_unit_price || 0;
    for (const item of group) grouped.add(item.id);
  }
  for (const item of saleItems) {
    if (grouped.has(item.id)) continue;
    total += item.product_price * item.quantity;
  }
  return total;
}

export function editSaleTotal(
  items: Parameters<typeof comboAwareItemsTotal>[0],
  deliveryCharge = 0
): number {
  return comboAwareItemsTotal(items) + (deliveryCharge || 0);
}
