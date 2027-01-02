export interface KdsIngredientItem {
  product_name: string;
  removed_ingredients?: string[];
  combo_name?: string | null;
  combo_instance_id?: string | null;
  combo_slot_index?: number;
  line_id?: string;
}

export interface KdsComboInstanceItem<T extends KdsIngredientItem> {
  item: T;
  originalIndex: number;
}

function itemSignature(item: KdsIngredientItem): string {
  const removed = (item.removed_ingredients || []).slice().sort().join(',');
  return `${item.product_name}|${removed}`;
}

export function kdsComboInstances<T extends KdsIngredientItem>(
  orderItems: T[],
  comboName: string
): KdsComboInstanceItem<T>[][] {
  const allItems = orderItems
    .map((item, originalIndex) => ({ item, originalIndex }))
    .filter(({ item }) => item.combo_name === comboName);
  if (allItems.length === 0) return [];

  if (allItems.some(({ item }) => item.combo_instance_id)) {
    const byInstance = new Map<string, KdsComboInstanceItem<T>[]>();
    for (const entry of allItems) {
      const key =
        entry.item.combo_instance_id ||
        entry.item.line_id ||
        entry.item.product_name;
      const list = byInstance.get(key) || [];
      list.push(entry);
      byInstance.set(key, list);
    }
    return [...byInstance.values()];
  }

  if (allItems.some(({ item }) => item.combo_slot_index !== undefined)) {
    const instances: KdsComboInstanceItem<T>[][] = [];
    let current: KdsComboInstanceItem<T>[] = [];
    let lastSlot = -1;
    for (const entry of allItems) {
      const slot = entry.item.combo_slot_index ?? 0;
      if (current.length > 0 && slot <= lastSlot) {
        instances.push(current);
        current = [];
      }
      current.push(entry);
      lastSlot = slot;
    }
    if (current.length > 0) instances.push(current);
    return instances;
  }

  return [allItems];
}

function instanceSignature<T extends KdsIngredientItem>(
  instance: KdsComboInstanceItem<T>[]
): string {
  return instance.map(({ item }) => itemSignature(item)).join('::');
}

export function groupedIngredientIndexes(
  items: KdsIngredientItem[],
  itemIndex: number
): number[] {
  const item = items[itemIndex];
  if (!item?.combo_name) return item ? [itemIndex] : [];

  const instances = kdsComboInstances(items, item.combo_name);
  const clicked = instances.find((instance) =>
    instance.some((entry) => entry.originalIndex === itemIndex)
  );
  if (!clicked) return [itemIndex];
  const position = clicked.findIndex((entry) => entry.originalIndex === itemIndex);
  if (position < 0) return [itemIndex];
  const signature = instanceSignature(clicked);
  const indexes: number[] = [];
  for (const instance of instances) {
    if (instanceSignature(instance) !== signature) continue;
    const match = instance[position];
    if (match) indexes.push(match.originalIndex);
  }
  return indexes.length > 0 ? indexes : [itemIndex];
}

export function applyGroupedIngredientToggle<T extends KdsIngredientItem>(
  items: T[],
  itemIndex: number,
  ingredientName: string
): T[] {
  const indexes = new Set(groupedIngredientIndexes(items, itemIndex));
  const currentRemoved = items[itemIndex]?.removed_ingredients || [];
  const newRemoved = currentRemoved.includes(ingredientName)
    ? currentRemoved.filter((name) => name !== ingredientName)
    : [...currentRemoved, ingredientName];
  return items.map((item, index) =>
    indexes.has(index) ? { ...item, removed_ingredients: newRemoved } : item
  );
}
