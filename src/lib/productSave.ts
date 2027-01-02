import {
  db,
  idbRequest,
  priceValuesDiffer,
  recordPriceChange,
  type Product,
  type ProductMateriaPrima,
} from './indexeddb';
import { assertProductNotInActiveCombo } from './productCatalog';
import { bumpCatalogEpoch } from './catalogEpoch';

export interface RecipeDraft {
  materia_prima_id: string;
  quantity: number;
  removable: boolean;
  is_variable?: boolean;
  min_quantity?: number;
  max_quantity?: number;
  default_quantity?: number;
  price_per_unit?: number;
  linked_to?: string;
  linked_multiplier?: number;
}

export async function saveProductWithRecipe(input: {
  product: Product;
  recipe: RecipeDraft[] | null;
  productionCost?: number;
  price?: number;
}): Promise<void> {
  await db.init();
  const previous = await db.get<Product>('products', input.product.id);
  const nextActive = input.product.active;
  if (previous?.active && nextActive === false) {
    await assertProductNotInActiveCombo(input.product.id, 'desactivar');
  }

  const now = new Date().toISOString();
  const product: Product = {
    ...input.product,
    production_cost: input.productionCost ?? input.product.production_cost,
    price: input.price ?? input.product.price,
    updated_at: now,
  };

  await db.runReadWrite(
    ['products', 'product_materia_prima', 'materia_prima'],
    async (tx) => {
      await idbRequest(tx.objectStore('products').put(product));

      const linkStore = tx.objectStore('product_materia_prima');
      const existing = (await idbRequest(
        linkStore.index('product_id').getAll(product.id)
      )) as ProductMateriaPrima[];
      for (const link of existing) {
        await idbRequest(linkStore.delete(link.id));
      }

      if (!product.uses_materia_prima || !input.recipe) {
        return;
      }

      for (const item of input.recipe) {
        const row: ProductMateriaPrima = {
          id: crypto.randomUUID(),
          product_id: product.id,
          materia_prima_id: item.materia_prima_id,
          quantity: item.quantity,
          removable: item.removable,
          is_variable: item.is_variable,
          min_quantity: item.min_quantity,
          max_quantity: item.max_quantity,
          default_quantity: item.default_quantity,
          price_per_unit: item.price_per_unit,
          linked_to: item.linked_to,
          linked_multiplier: item.linked_multiplier,
          created_at: now,
        };
        await idbRequest(linkStore.add(row));
      }
    }
  );

  bumpCatalogEpoch();

  if (previous) {
    if (priceValuesDiffer(previous.price, product.price)) {
      await recordPriceChange({
        entity_type: 'product',
        entity_id: product.id,
        field: 'price',
        previous_value: previous.price,
        new_value: product.price,
      });
    }
    if (priceValuesDiffer(previous.production_cost, product.production_cost)) {
      await recordPriceChange({
        entity_type: 'product',
        entity_id: product.id,
        field: 'production_cost',
        previous_value: previous.production_cost,
        new_value: product.production_cost,
      });
    }
  }
}
