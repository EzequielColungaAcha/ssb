import type {
  MateriaPrima,
  Product,
  SaleStockDeductions,
} from './indexeddb';

export function applyProductDeductions(
  products: Product[],
  deductions?: SaleStockDeductions | null
): Product[] {
  if (!deductions || deductions.products.length === 0) return products;
  const quantities = new Map(
    deductions.products.map((row) => [row.product_id, row.quantity])
  );
  let changed = false;
  const next = products.map((product) => {
    const quantity = quantities.get(product.id);
    if (!quantity) return product;
    changed = true;
    return { ...product, stock: product.stock - quantity };
  });
  return changed ? next : products;
}

export function applyMateriaDeductions(
  items: MateriaPrima[],
  deductions?: SaleStockDeductions | null
): MateriaPrima[] {
  if (!deductions || deductions.materia_prima.length === 0) return items;
  const quantities = new Map(
    deductions.materia_prima.map((row) => [row.materia_prima_id, row.quantity])
  );
  let changed = false;
  const next = items.map((item) => {
    const quantity = quantities.get(item.id);
    if (!quantity) return item;
    changed = true;
    return { ...item, stock: item.stock - quantity };
  });
  return changed ? next : items;
}
