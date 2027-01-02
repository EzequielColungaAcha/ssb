import 'fake-indexeddb/auto';
import '../../src/lib/randomUUID.ts';
import {
  DB_VERSION,
  db,
  ensureBusinessStores,
  type AppSettings,
  type MateriaPrima,
  type Product,
  type ProductMateriaPrima,
} from '../../src/lib/indexeddb.ts';
import { clearImportLocksForTests } from '../../src/lib/importLock.ts';
import { resetKdsQueueForTests } from '../../src/lib/kdsQueue.ts';

export const TEST_DB = 'POS_DB_audit_test';

export async function resetTestDatabase(): Promise<void> {
  clearImportLocksForTests();
  resetKdsQueueForTests();
  db.close();
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(TEST_DB);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open(TEST_DB, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.transaction) return;
      ensureBusinessStores(request.result, request.transaction);
    };
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
    request.onerror = () => reject(request.error);
  });
  await db.init(TEST_DB);
}

export async function seedCatalog(options?: {
  productStock?: number;
  recipeStock?: number;
  usesRecipe?: boolean;
}): Promise<{ product: Product; recipe?: Product; materia?: MateriaPrima }> {
  const now = new Date().toISOString();
  const product: Product = {
    id: 'prod-plain',
    name: 'Gaseosa',
    price: 1000,
    category: 'bebidas',
    stock: options?.productStock ?? 5,
    active: true,
    production_cost: 400,
    uses_materia_prima: false,
    created_at: now,
    updated_at: now,
  };
  await db.put('products', product);

  const settings: AppSettings = {
    id: 'default',
    pos_layout_locked: false,
    updated_at: now,
  };
  await db.put('app_settings', settings);

  if (!options?.usesRecipe) return { product };

  const materia: MateriaPrima = {
    id: 'mp-carne',
    name: 'Carne',
    unit: 'units',
    stock: options.recipeStock ?? 3,
    cost_per_unit: 100,
    created_at: now,
    updated_at: now,
  };
  const recipe: Product = {
    id: 'prod-burger',
    name: 'Burger',
    price: 5000,
    category: 'hamburguesas',
    stock: 0,
    active: true,
    production_cost: 100,
    uses_materia_prima: true,
    created_at: now,
    updated_at: now,
  };
  const link: ProductMateriaPrima = {
    id: 'link-1',
    product_id: recipe.id,
    materia_prima_id: materia.id,
    quantity: 1,
    removable: false,
    created_at: now,
  };
  await db.put('materia_prima', materia);
  await db.put('products', recipe);
  await db.put('product_materia_prima', link);
  return { product, recipe, materia };
}
