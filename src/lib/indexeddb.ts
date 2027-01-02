import { openRegisteredBusinessDatabase } from './existingDatabase';
import { assertImportUnlocked } from './importLock';
import type { ImportInspection } from './dataBackup';

export const DB_VERSION = 12;

function usableStoredKdsId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const id = value.trim();
  return id.length > 0 ? id : undefined;
}

function ensureIndex(
  store: IDBObjectStore,
  name: string,
  keyPath: string,
  unique = false
) {
  if (!store.indexNames.contains(name)) {
    store.createIndex(name, keyPath, { unique });
  }
}

export function ensureBusinessStores(
  database: IDBDatabase,
  transaction: IDBTransaction
): void {
  const store = (name: string, keyPath = 'id') => {
    if (!database.objectStoreNames.contains(name)) {
      return database.createObjectStore(name, { keyPath });
    }
    return transaction.objectStore(name);
  };

  const products = store('products');
  ensureIndex(products, 'category', 'category');
  ensureIndex(products, 'name', 'name');

  const sales = store('sales');
  ensureIndex(sales, 'completed_at', 'completed_at');
  ensureIndex(sales, 'sale_number', 'sale_number', true);
  ensureIndex(sales, 'checkout_id', 'checkout_id', true);
  ensureIndex(sales, 'kds_sync', 'kds_sync');

  const saleItems = store('sale_items');
  ensureIndex(saleItems, 'sale_id', 'sale_id');

  const drawer = store('cash_drawer');
  ensureIndex(drawer, 'denomination', 'denomination', true);

  const movements = store('cash_movements');
  ensureIndex(movements, 'created_at', 'created_at');
  ensureIndex(movements, 'sale_id', 'sale_id');

  store('logo_config');

  const materiaPrima = store('materia_prima');
  ensureIndex(materiaPrima, 'name', 'name');

  const links = store('product_materia_prima');
  ensureIndex(links, 'product_id', 'product_id');
  ensureIndex(links, 'materia_prima_id', 'materia_prima_id');

  store('app_settings');

  const combos = store('combos');
  ensureIndex(combos, 'name', 'name');
  ensureIndex(combos, 'active', 'active');

  const kds = store('kds_orders');
  ensureIndex(kds, 'status', 'status');
  ensureIndex(kds, 'created_at', 'created_at');
  ensureIndex(kds, 'sale_number', 'sale_number');

  const history = store('price_history');
  ensureIndex(history, 'entity_id', 'entity_id');
  ensureIndex(history, 'entity_type', 'entity_type');
}

export interface PriceHistoryEntry {
  id: string;
  entity_type: 'product' | 'materia_prima';
  entity_id: string;
  field: 'price' | 'cost_per_unit' | 'production_cost';
  previous_value: number;
  new_value: number;
  created_at: string;
}

export interface MateriaPrima {
  id: string;
  name: string;
  unit: 'units' | 'kg';
  stock: number;
  cost_per_unit: number;
  created_at: string;
  updated_at: string;
}

export interface ProductMateriaPrima {
  id: string;
  product_id: string;
  materia_prima_id: string;
  quantity: number;
  removable: boolean;
  created_at: string;
  // Variable quantity ingredient fields
  is_variable?: boolean; // If true, quantity is chosen at sale time
  min_quantity?: number; // Minimum allowed (e.g., 1)
  max_quantity?: number; // Maximum allowed (e.g., 5)
  price_per_unit?: number; // Price added per unit (e.g., $500 per bacon strip)
  default_quantity?: number; // Default quantity shown (e.g., 1)
  // Linked ingredient fields (for dependent stock calculation)
  linked_to?: string; // materia_prima_id of the parent variable ingredient
  linked_multiplier?: number; // e.g., 2 means 2 of this per 1 of parent
}

export interface Product {
  id: string;
  name: string;
  description?: string;
  price: number;
  price_type?: 'fixed' | 'markup';
  markup_percent?: number;
  category: string;
  stock: number;
  active: boolean;
  production_cost: number;
  uses_materia_prima: boolean;
  display_order?: number;
  created_at: string;
  updated_at: string;
}

export interface Sale {
  id: string;
  sale_number: string;
  total_amount: number;
  cash_due?: number;
  payment_method: 'cash' | 'online' | 'card' | 'on_delivery' | 'unpaid';
  cash_received?: number;
  change_given?: number;
  bills_received?: Record<string, number>;
  bills_change?: Record<string, number>;
  scheduled_time?: string; // ISO timestamp for when order should be ready
  customer_name?: string;
  order_type?: 'pickup' | 'delivery';
  delivery_address?: string;
  delivery_charge?: number; // The delivery charge applied to this sale
  delivered_at?: string; // ISO timestamp when delivery was completed
  checkout_id?: string;
  settled_at?: string;
  stock_deductions?: SaleStockDeductions;
  kds_sync?: 'pending' | 'sending' | 'uncertain' | 'synced' | 'failed';
  kds_order_id?: string;
  kds_post_without_id?: boolean;
  kds_attempt_owner?: string;
  kds_attempt_at?: string;
  kds_post_started?: boolean;
  kds_attempt_count?: number;
  kds_attempt_token?: string;
  completed_at: string;
  created_at: string;
}

export interface SaleStockDeductions {
  event_mode: boolean;
  products: Array<{ product_id: string; quantity: number }>;
  materia_prima: Array<{ materia_prima_id: string; quantity: number }>;
}

export interface VariableIngredient {
  materia_prima_id: string;
  name: string;
  quantity: number;
  unit_price: number;
}

export interface SaleItem {
  id: string;
  sale_id: string;
  product_id: string;
  product_name: string;
  product_price: number;
  production_cost: number;
  quantity: number;
  subtotal: number;
  removed_ingredients?: string[];
  variable_ingredients?: VariableIngredient[]; // Track variable ingredient quantities
  line_id?: string;
  category?: string;
  combo_name?: string;
  combo_instance_id?: string; // Unique ID for each combo instance in a sale
  combo_slot_index?: number; // Order of product within combo (for proper display ordering)
  combo_unit_price?: number; // The actual combo price (not sum of products)
  created_at: string;
}

export interface CashDrawer {
  id: string;
  denomination: number;
  quantity: number;
  updated_at: string;
}

export interface CashMovement {
  id: string;
  movement_type:
    | 'sale'
    | 'manual_add'
    | 'manual_remove'
    | 'change_given'
    | 'cash_closing';
  sale_id?: string;
  bills_in?: Record<string, number>;
  bills_out?: Record<string, number>;
  notes?: string;
  created_at: string;
}

export interface ThemeConfig {
  light: {
    primary: string;
    accent: string;
    text: string;
    background: string;
    backgroundSecondary: string;
    backgroundAccent: string;
  };
  dark: {
    primary: string;
    accent: string;
    text: string;
    background: string;
    backgroundSecondary: string;
    backgroundAccent: string;
  };
}

export interface LogoConfig {
  id: string;
  acronym: string;
  logo_image?: string;
  theme_config?: ThemeConfig;
  updated_at: string;
}

export type KdsMode = 'off' | 'local' | 'server';

export interface AppSettings {
  id: string;
  pos_layout_locked: boolean;
  category_order?: string[];
  kds_enabled?: boolean; // DEPRECATED – kept for migration only
  kds_mode?: KdsMode;
  kds_url?: string;
  delivery_charge?: number; // Flat fee for delivery
  free_delivery_threshold?: number; // Cart total above which delivery is free
  hidden_categories?: string[]; // e.g. ["bebidas"] — categories hidden from POS
  hide_combos?: boolean; // true => combos hidden from POS
  event_mode?: boolean; // true => sales do not reduce materia prima stock
  update_url?: string; // URL to fetch version.json for update checks (e.g. GH Pages URL)
  next_sale_number?: number;
  kds_lock_owner?: string;
  kds_lock_expires_at?: number;
  import_lock_owner?: string;
  import_lock_expires_at?: number;
  updated_at: string;
}

export interface KDSOrderItem {
  line_id?: string;
  product_id?: string;
  product_name: string;
  quantity: number;
  product_price: number;
  removed_ingredients?: string[];
  combo_name?: string | null;
  combo_instance_id?: string | null;
  combo_slot_index?: number;
  combo_unit_price?: number;
  category?: string;
  variable_ingredients?: { name: string; quantity: number; materia_prima_id?: string }[] | null;
}

export interface KDSOrder {
  id: string;
  sale_number: string;
  items: KDSOrderItem[];
  total: number;
  status: 'pending' | 'preparing' | 'on_delivery' | 'completed';
  payment_method?: string;
  scheduled_time?: string;
  customer_name?: string;
  order_type?: 'pickup' | 'delivery';
  delivery_address?: string;
  created_at: string;
  finished_at?: string;
  kds_sync?: 'pending' | 'synced' | 'failed';
}

export interface ComboSlot {
  id: string;
  name: string;
  is_dynamic: boolean;
  product_ids: string[];
  default_product_id: string;
  quantity: number;
}

export interface Combo {
  id: string;
  name: string;
  description?: string;
  price_type: 'fixed' | 'markup' | 'calculated';
  fixed_price?: number;
  markup_percent?: number;
  discount_type?: 'percentage' | 'fixed';
  discount_value?: number;
  slots: ComboSlot[];
  active: boolean;
  display_order?: number;
  created_at: string;
  updated_at: string;
}

export function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function idbTransactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: unknown) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve();
    };
    tx.oncomplete = () => finish();
    tx.onabort = () => finish(tx.error ?? new Error('La transacción se canceló'));
    tx.onerror = () => finish(tx.error ?? new Error('Error de transacción'));
  });
}

export const BUSINESS_STORES = [
  'products',
  'sales',
  'sale_items',
  'cash_drawer',
  'cash_movements',
  'logo_config',
  'materia_prima',
  'product_materia_prima',
  'app_settings',
  'combos',
  'kds_orders',
  'price_history',
] as const;

class IndexedDBService {
  private db: IDBDatabase | null = null;
  private isInitialized = false;
  private currentName: string | null = null;
  private lastOpenedName: string | null = null;

  get databaseName(): string | null {
    return this.currentName ?? this.lastOpenedName;
  }

  async init(name?: string): Promise<void> {
    const target = name ?? this.currentName ?? this.lastOpenedName;
    if (!target) {
      throw new Error('No hay una base de negocio abierta');
    }
    if (this.isInitialized && this.db && this.currentName === target) return;

    if (this.db) {
      this.db.close();
      this.db = null;
      this.isInitialized = false;
      this.currentName = null;
    }

    if (typeof indexedDB === 'undefined') {
      throw new Error('IndexedDB is not available in this environment');
    }

    const database = await openRegisteredBusinessDatabase(
      target,
      DB_VERSION,
      ensureBusinessStores
    );
    this.db = database;
    this.currentName = target;
    this.lastOpenedName = target;
    this.isInitialized = true;
    await this.backfillMissingKdsSync();
  }

  private async backfillMissingKdsSync(): Promise<void> {
    if (!this.db || !this.db.objectStoreNames.contains('sales')) return;
    const sales = await this.getAll<Sale>('sales');
    const updates = sales.filter((sale) => !sale.kds_sync && usableStoredKdsId(sale.kds_order_id));
    if (updates.length === 0) return;
    await this.runReadWrite(['sales'], async (tx) => {
      for (const sale of updates) {
        const current = (await idbRequest(tx.objectStore('sales').get(sale.id))) as Sale | undefined;
        if (!current || current.kds_sync) continue;
        const orderId = usableStoredKdsId(current.kds_order_id);
        if (!orderId) continue;
        await idbRequest(
          tx.objectStore('sales').put({
            ...current,
            kds_sync: 'synced',
            kds_order_id: orderId,
          })
        );
      }
    });
  }

  close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
    this.isInitialized = false;
    this.currentName = null;
  }

  private getStore(
    storeName: string,
    mode: IDBTransactionMode = 'readonly'
  ): IDBObjectStore {
    if (!this.db) throw new Error('Database not initialized');

    if (!this.db.objectStoreNames.contains(storeName)) {
      throw new Error(
        `Object store '${storeName}' not found. Please refresh the page to upgrade the database.`
      );
    }

    const transaction = this.db.transaction(storeName, mode);
    return transaction.objectStore(storeName);
  }

  hasStore(storeName: string): boolean {
    return this.db ? this.db.objectStoreNames.contains(storeName) : false;
  }

  async runImportReadWrite<T>(
    storeNames: string[],
    work: (tx: IDBTransaction) => Promise<T>
  ): Promise<T> {
    return this.runReadWriteInternal(storeNames, work, true);
  }

  async runReadWrite<T>(
    storeNames: string[],
    work: (tx: IDBTransaction) => Promise<T>
  ): Promise<T> {
    return this.runReadWriteInternal(storeNames, work, false);
  }

  private async runReadWriteInternal<T>(
    storeNames: string[],
    work: (tx: IDBTransaction) => Promise<T>,
    bypassImportLock: boolean
  ): Promise<T> {
    await this.init();
    if (!this.db) throw new Error('Database not initialized');
    if (!bypassImportLock) {
      assertImportUnlocked(this.currentName);
    }
    const names = storeNames.filter((name) =>
      this.db!.objectStoreNames.contains(name)
    );
    const tx = this.db.transaction(names, 'readwrite');
    const done = idbTransactionDone(tx);
    try {
      const result = await work(tx);
      await done;
      return result;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        // The transaction may already be finished.
      }
      try {
        await done;
      } catch {
        // Abort is reported through the original error.
      }
      throw error;
    }
  }

  async add<T>(storeName: string, data: T): Promise<string> {
    return this.runReadWrite([storeName], async (tx) => {
      const key = await idbRequest(tx.objectStore(storeName).add(data));
      return key as string;
    });
  }

  async put<T>(storeName: string, data: T): Promise<string> {
    return this.runReadWrite([storeName], async (tx) => {
      const key = await idbRequest(tx.objectStore(storeName).put(data));
      return key as string;
    });
  }

  async get<T>(storeName: string, id: string): Promise<T | undefined> {
    return new Promise((resolve, reject) => {
      const store = this.getStore(storeName);
      const request = store.get(id);
      request.onsuccess = () => resolve(request.result as T | undefined);
      request.onerror = () => reject(request.error);
    });
  }

  async getMany<T>(storeName: string, ids: string[]): Promise<Array<T | undefined>> {
    await this.init();
    if (!this.db || ids.length === 0) return ids.map(() => undefined);
    if (!this.db.objectStoreNames.contains(storeName)) {
      return ids.map(() => undefined);
    }
    const tx = this.db.transaction(storeName, 'readonly');
    const done = idbTransactionDone(tx);
    const store = tx.objectStore(storeName);
    const rows = await Promise.all(
      ids.map(
        (id) =>
          new Promise<T | undefined>((resolve, reject) => {
            const request = store.get(id);
            request.onsuccess = () => resolve(request.result as T | undefined);
            request.onerror = () => reject(request.error);
          })
      )
    );
    await done;
    return rows;
  }

  async getAll<T>(storeName: string): Promise<T[]> {
    return new Promise((resolve, reject) => {
      const store = this.getStore(storeName);
      const request = store.getAll();
      request.onsuccess = () => resolve(request.result as T[]);
      request.onerror = () => reject(request.error);
    });
  }

  async getByIndex<T>(
    storeName: string,
    indexName: string,
    query: IDBValidKey
  ): Promise<T | undefined> {
    return new Promise((resolve, reject) => {
      const store = this.getStore(storeName);
      const request = store.index(indexName).get(query);
      request.onsuccess = () => resolve(request.result as T | undefined);
      request.onerror = () => reject(request.error);
    });
  }

  async getAllByIndex<T>(
    storeName: string,
    indexName: string,
    query?: IDBValidKey
  ): Promise<T[]> {
    return new Promise((resolve, reject) => {
      const store = this.getStore(storeName);
      const index = store.index(indexName);
      const request =
        query !== undefined ? index.getAll(query) : index.getAll();
      request.onsuccess = () => resolve(request.result as T[]);
      request.onerror = () => reject(request.error);
    });
  }

  async count(storeName: string): Promise<number> {
    await this.init();
    return new Promise((resolve, reject) => {
      const request = this.getStore(storeName).count();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async getAllByIndexRange<T>(
    storeName: string,
    indexName: string,
    range: IDBKeyRange
  ): Promise<T[]> {
    await this.init();
    return new Promise((resolve, reject) => {
      const request = this.getStore(storeName).index(indexName).getAll(range);
      request.onsuccess = () => resolve(request.result as T[]);
      request.onerror = () => reject(request.error);
    });
  }

  async iterateIndexReverse<T>(
    storeName: string,
    indexName: string,
    visit: (row: T) => boolean | void
  ): Promise<void> {
    await this.init();
    await new Promise<void>((resolve, reject) => {
      const request = this.getStore(storeName).index(indexName).openCursor(null, 'prev');
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) {
          resolve();
          return;
        }
        const keepGoing = visit(cursor.value as T);
        if (keepGoing === false) {
          resolve();
          return;
        }
        cursor.continue();
      };
      request.onerror = () => reject(request.error);
    });
  }

  async delete(storeName: string, id: string): Promise<void> {
    await this.runReadWrite([storeName], async (tx) => {
      await idbRequest(tx.objectStore(storeName).delete(id));
    });
  }

  async clear(storeName: string): Promise<void> {
    await this.runReadWrite([storeName], async (tx) => {
      await idbRequest(tx.objectStore(storeName).clear());
    });
  }

  async exportData(
    onProgress?: (progress: { store: string; done: number; total: number }) => void,
    options?: {
      confirmLargeExport?: (sizeBytes: number) => boolean | Promise<boolean>;
    }
  ): Promise<{ parts: string[]; sizeBytes: number } | null> {
    const { exportBusinessData } = await import('./dataBackup');
    return exportBusinessData(this, onProgress, options);
  }

  async iterateStore(
    storeName: string,
    visit: (row: unknown) => void
  ): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const request = this.getStore(storeName).openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) {
          resolve();
          return;
        }
        visit(cursor.value);
        cursor.continue();
      };
      request.onerror = () => reject(request.error);
    });
  }

  async readStoresSnapshot(
    storeNames: string[]
  ): Promise<Record<string, unknown[]>> {
    await this.init();
    if (!this.db) throw new Error('Database not initialized');
    const names = storeNames.filter((name) =>
      this.db!.objectStoreNames.contains(name)
    );
    const snapshot: Record<string, unknown[]> = {};
    for (const name of storeNames) snapshot[name] = [];
    if (names.length === 0) return snapshot;
    const tx = this.db.transaction(names, 'readonly');
    const done = idbTransactionDone(tx);
    await Promise.all(
      names.map(
        (name) =>
          new Promise<void>((resolve, reject) => {
            const request = tx.objectStore(name).getAll();
            request.onsuccess = () => {
              snapshot[name] = request.result as unknown[];
              resolve();
            };
            request.onerror = () => reject(request.error);
          })
      )
    );
    await done;
    return snapshot;
  }

  async importData(
    jsonString: string,
    options?: {
      confirmReplaceNewer?: boolean;
      confirmedSalesFingerprint?: string;
      onProgress?: (progress: { store: string; done: number; total: number }) => void;
    }
  ): Promise<ImportInspection> {
    const { importBusinessData } = await import('./dataBackup');
    return importBusinessData(this, jsonString, options);
  }

  async resetDatabase(): Promise<void> {
    await this.init();
    const stores = BUSINESS_STORES.filter((name) => this.hasStore(name));
    await this.runReadWrite([...stores], async (tx) => {
      for (const name of stores) {
        await idbRequest(tx.objectStore(name).clear());
      }
    });
  }
}

export const db = new IndexedDBService();

const DEFAULT_APP_SETTINGS: AppSettings = {
  id: 'default',
  pos_layout_locked: false,
  updated_at: new Date(0).toISOString(),
};

export async function patchAppSettings(
  fields: Partial<Omit<AppSettings, 'id' | 'next_sale_number'>>
): Promise<AppSettings> {
  return db.runReadWrite(['app_settings'], async (tx) => {
    const store = tx.objectStore('app_settings');
    const existing =
      ((await idbRequest(store.get('default'))) as AppSettings | undefined) || {
        ...DEFAULT_APP_SETTINGS,
        updated_at: new Date().toISOString(),
      };
    const updated: AppSettings = {
      ...existing,
      ...fields,
      id: 'default',
      next_sale_number: existing.next_sale_number,
      updated_at: new Date().toISOString(),
    };
    await idbRequest(store.put(updated));
    return updated;
  });
}

export async function raiseNextSaleNumberAbove(maxSaleNumber: number): Promise<void> {
  await db.runReadWrite(['app_settings'], async (tx) => {
    const store = tx.objectStore('app_settings');
    const existing =
      ((await idbRequest(store.get('default'))) as AppSettings | undefined) || {
        ...DEFAULT_APP_SETTINGS,
        updated_at: new Date().toISOString(),
      };
    const next = Math.max(existing.next_sale_number || 1, maxSaleNumber + 1);
    await idbRequest(
      store.put({
        ...existing,
        id: 'default',
        next_sale_number: next,
        updated_at: new Date().toISOString(),
      })
    );
  });
}

export function priceValuesDiffer(previous: number, next: number): boolean {
  return Math.abs(Number(previous) - Number(next)) > 0.0001;
}

export async function recordPriceChange(entry: {
  entity_type: PriceHistoryEntry['entity_type'];
  entity_id: string;
  field: PriceHistoryEntry['field'];
  previous_value: number;
  new_value: number;
}): Promise<void> {
  if (!priceValuesDiffer(entry.previous_value, entry.new_value)) return;
  await db.init();
  const row: PriceHistoryEntry = {
    id: crypto.randomUUID(),
    entity_type: entry.entity_type,
    entity_id: entry.entity_id,
    field: entry.field,
    previous_value: Number(entry.previous_value),
    new_value: Number(entry.new_value),
    created_at: new Date().toISOString(),
  };
  await db.add('price_history', row);
}

/** Resolve kds_mode from settings, handling migration from legacy kds_enabled boolean */
export function resolveKdsMode(settings?: AppSettings | null): KdsMode {
  if (!settings) return 'off';
  if (settings.kds_mode) return settings.kds_mode;
  // Legacy migration: kds_enabled true → server, false/undefined → off
  if (settings.kds_enabled) return 'server';
  return 'off';
}
