import {
  db,
  type Combo,
  type Product,
} from './indexeddb';
import { bumpCatalogEpoch } from './catalogEpoch';

export function comboUsesProduct(combo: Combo, productId: string): boolean {
  return combo.slots.some(
    (slot) =>
      slot.default_product_id === productId || slot.product_ids.includes(productId)
  );
}

export async function findActiveComboUsingProduct(
  productId: string
): Promise<Combo | undefined> {
  await db.init();
  if (!db.hasStore('combos')) return undefined;
  const combos = await db.getAll<Combo>('combos');
  return combos.find((combo) => combo.active && comboUsesProduct(combo, productId));
}

export async function assertProductNotInActiveCombo(
  productId: string,
  action: 'borrar' | 'desactivar'
): Promise<void> {
  const blocking = await findActiveComboUsingProduct(productId);
  if (!blocking) return;
  throw new Error(
    `No se puede ${action}: el combo ${blocking.name} usa este producto`
  );
}

export async function deleteProductFromCatalog(id: string): Promise<void> {
  await db.init();
  await db.runReadWrite(['products', 'product_materia_prima', 'combos'], async (tx) => {
    if (tx.objectStoreNames.contains('combos')) {
      const combos = await new Promise<Combo[]>((resolve, reject) => {
        const request = tx.objectStore('combos').getAll();
        request.onsuccess = () => resolve(request.result as Combo[]);
        request.onerror = () => reject(request.error);
      });
      const blocking = combos.find(
        (combo) => combo.active && comboUsesProduct(combo, id)
      );
      if (blocking) {
        throw new Error(
          `No se puede borrar: el combo ${blocking.name} usa este producto`
        );
      }
    }
    const links = await new Promise<Array<{ id: string }>>((resolve, reject) => {
      const request = tx
        .objectStore('product_materia_prima')
        .index('product_id')
        .getAll(id);
      request.onsuccess = () => resolve(request.result as Array<{ id: string }>);
      request.onerror = () => reject(request.error);
    });
    for (const link of links) {
      await new Promise<void>((resolve, reject) => {
        const request = tx.objectStore('product_materia_prima').delete(link.id);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
      });
    }
    await new Promise<void>((resolve, reject) => {
      const request = tx.objectStore('products').delete(id);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  });
  bumpCatalogEpoch();
}

export async function setProductActive(
  id: string,
  active: boolean
): Promise<Product> {
  await db.init();
  const existing = await db.get<Product>('products', id);
  if (!existing) throw new Error('Product not found');
  if (!active) {
    await assertProductNotInActiveCombo(id, 'desactivar');
  }
  const updated: Product = {
    ...existing,
    active,
    updated_at: new Date().toISOString(),
  };
  await db.put('products', updated);
  bumpCatalogEpoch();
  return updated;
}
