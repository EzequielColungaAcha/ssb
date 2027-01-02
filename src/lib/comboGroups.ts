import type { SaleItem } from './indexeddb';
import { comboSharePesos } from './comboShare';

export function comboGroupKey(
  item: SaleItem,
  legacyIndex: number
): string | null {
  if (!item.combo_name && !item.combo_instance_id) return null;
  if (item.combo_instance_id) return item.combo_instance_id;
  return `legacy:${item.sale_id}:${item.combo_name}:${legacyIndex}`;
}

/** Agrupa las líneas de combo. Un combo viejo sin instancia se corta cuando el slot vuelve a empezar. */
export function groupComboItems(items: SaleItem[]): Map<string, SaleItem[]> {
  const groups = new Map<string, SaleItem[]>();
  const legacyOpen = new Map<string, { index: number; lastSlot: number }>();

  for (const item of items) {
    if (!item.combo_name && !item.combo_instance_id) continue;
    if (item.combo_instance_id) {
      const list = groups.get(item.combo_instance_id) || [];
      list.push(item);
      groups.set(item.combo_instance_id, list);
      continue;
    }

    const name = item.combo_name || '';
    const slot = item.combo_slot_index;
    const open = legacyOpen.get(name);
    const startsNew = !open || (slot !== undefined && slot <= open.lastSlot);
    const index = startsNew ? (open ? open.index + 1 : 0) : open.index;
    const key = `legacy:${item.sale_id}:${name}:${index}`;
    const list = groups.get(key) || [];
    list.push(item);
    groups.set(key, list);
    legacyOpen.set(name, {
      index,
      lastSlot: slot ?? list.length - 1,
    });
  }

  return groups;
}

export function proratedSaleItemRevenue(items: SaleItem[]): Map<string, number> {
  const revenue = new Map<string, number>();
  const groupedIds = new Set<string>();
  for (const group of groupComboItems(items).values()) {
    const comboPrice = group[0]?.combo_unit_price || 0;
    const shares = comboSharePesos(
      comboPrice,
      group.map((item) => ({
        id: item.id,
        line_id: item.line_id,
        product_price: item.product_price,
        quantity: item.quantity,
      }))
    );
    for (const item of group) {
      groupedIds.add(item.id);
      revenue.set(item.id, shares.get(item.id) ?? 0);
    }
  }
  for (const item of items) {
    if (groupedIds.has(item.id)) continue;
    revenue.set(item.id, item.subtotal || item.product_price * item.quantity);
  }
  return revenue;
}
