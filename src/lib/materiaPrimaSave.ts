import {
  db,
  idbRequest,
  priceValuesDiffer,
  type MateriaPrima,
  type PriceHistoryEntry,
  type Product,
  type ProductMateriaPrima,
} from './indexeddb';
import { priceFromMarkup } from './pricing';
import { roundCatalogPesos } from './money';
import { bumpCatalogEpoch } from './catalogEpoch';
import { resolveSavedStock, type StockEdit } from './productSave';

function productCostFromLinks(
  links: ProductMateriaPrima[],
  materiaById: Map<string, MateriaPrima>
): number {
  let totalCost = 0;
  const variableDefaultQuantities = new Map<string, number>();
  for (const link of links) {
    if (link.linked_to) continue;
    const mp = materiaById.get(link.materia_prima_id);
    if (!mp) continue;
    const qty = link.is_variable ? (link.default_quantity ?? 1) : link.quantity;
    totalCost += mp.cost_per_unit * qty;
    if (link.is_variable) {
      variableDefaultQuantities.set(
        link.materia_prima_id,
        link.default_quantity ?? 1
      );
    }
  }
  for (const link of links) {
    if (!link.linked_to || !link.linked_multiplier) continue;
    const parentQty = variableDefaultQuantities.get(link.linked_to);
    if (parentQty === undefined) continue;
    const mp = materiaById.get(link.materia_prima_id);
    if (!mp) continue;
    const linkedQty = parentQty * link.linked_multiplier + (link.quantity || 0);
    totalCost += mp.cost_per_unit * linkedQty;
  }
  return roundCatalogPesos(totalCost);
}

async function addPriceHistory(
  tx: IDBTransaction,
  entry: {
    entity_type: PriceHistoryEntry['entity_type'];
    entity_id: string;
    field: PriceHistoryEntry['field'];
    previous_value: number;
    new_value: number;
  }
): Promise<void> {
  if (!priceValuesDiffer(entry.previous_value, entry.new_value)) return;
  if (!tx.objectStoreNames.contains('price_history')) return;
  const row: PriceHistoryEntry = {
    id: crypto.randomUUID(),
    entity_type: entry.entity_type,
    entity_id: entry.entity_id,
    field: entry.field,
    previous_value: Number(entry.previous_value),
    new_value: Number(entry.new_value),
    created_at: new Date().toISOString(),
  };
  await idbRequest(tx.objectStore('price_history').add(row));
}

export async function saveMateriaPrimaUpdate(
  id: string,
  updates: Partial<MateriaPrima>,
  stockEdit?: StockEdit
): Promise<MateriaPrima> {
  await db.init();
  const saved = await db.runReadWrite(
    ['materia_prima', 'products', 'product_materia_prima', 'price_history'],
    async (tx) => {
      const existing = (await idbRequest(
        tx.objectStore('materia_prima').get(id)
      )) as MateriaPrima | undefined;
      if (!existing) throw new Error('Materia prima not found');

      let stock = updates.stock ?? existing.stock;
      if (stockEdit) {
        stock = resolveSavedStock(existing.stock, stockEdit);
      }
      if (stock < 0) throw new Error('El stock no puede ser negativo');
      const nextCost =
        updates.cost_per_unit === undefined
          ? existing.cost_per_unit
          : roundCatalogPesos(updates.cost_per_unit);
      if (nextCost < 0) {
        throw new Error('El costo no puede ser negativo');
      }

      const updated: MateriaPrima = {
        ...existing,
        ...updates,
        cost_per_unit: nextCost,
        stock,
        updated_at: new Date().toISOString(),
      };
      await idbRequest(tx.objectStore('materia_prima').put(updated));

      const costChanged =
        updates.cost_per_unit !== undefined &&
        priceValuesDiffer(existing.cost_per_unit, updated.cost_per_unit);
      if (!costChanged) return updated;

      await addPriceHistory(tx, {
        entity_type: 'materia_prima',
        entity_id: id,
        field: 'cost_per_unit',
        previous_value: existing.cost_per_unit,
        new_value: updated.cost_per_unit,
      });

      const allLinks = (await idbRequest(
        tx.objectStore('product_materia_prima').getAll()
      )) as ProductMateriaPrima[];
      const materiaRows = (await idbRequest(
        tx.objectStore('materia_prima').getAll()
      )) as MateriaPrima[];
      const materiaById = new Map(materiaRows.map((row) => [row.id, row]));
      materiaById.set(updated.id, updated);

      const affectedIds = [
        ...new Set(
          allLinks
            .filter((link) => link.materia_prima_id === id)
            .map((link) => link.product_id)
        ),
      ];
      for (const productId of affectedIds) {
        const product = (await idbRequest(
          tx.objectStore('products').get(productId)
        )) as Product | undefined;
        if (!product?.uses_materia_prima) continue;
        const links = allLinks.filter((link) => link.product_id === productId);
        const cost = productCostFromLinks(links, materiaById);
        const price =
          product.price_type === 'markup'
            ? roundCatalogPesos(
                priceFromMarkup(cost, product.markup_percent ?? 0)
              )
            : product.price;
        if (product.price_type === 'markup' && !(price > 0)) {
          throw new Error('El precio debe ser mayor a 0');
        }
        await idbRequest(
          tx.objectStore('products').put({
            ...product,
            production_cost: cost,
            price,
            updated_at: new Date().toISOString(),
          })
        );
        await addPriceHistory(tx, {
          entity_type: 'product',
          entity_id: productId,
          field: 'production_cost',
          previous_value: product.production_cost,
          new_value: cost,
        });
        await addPriceHistory(tx, {
          entity_type: 'product',
          entity_id: productId,
          field: 'price',
          previous_value: product.price,
          new_value: price,
        });
      }
      return updated;
    }
  );
  bumpCatalogEpoch();
  return saved;
}
