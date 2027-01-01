import { openRegisteredBusinessDatabase } from './existingDatabase';

export const DB_VERSION = 11;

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
  kds_sync?: 'pending' | 'synced' | 'failed';
  kds_order_id?: string;
  kds_post_without_id?: boolean;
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

  async runReadWrite<T>(
    storeNames: string[],
    work: (tx: IDBTransaction) => Promise<T>
  ): Promise<T> {
    await this.init();
    if (!this.db) throw new Error('Database not initialized');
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

  async exportData(): Promise<string> {
    const [
      products,
      sales,
      sale_items,
      cash_drawer,
      cash_movements,
      logo_config,
      materia_prima,
      product_materia_prima,
      combos,
      app_settings,
      kds_orders,
      price_history,
    ] = await Promise.all([
      this.getAll<Product>('products'),
      this.getAll<Sale>('sales'),
      this.getAll<SaleItem>('sale_items'),
      this.getAll<CashDrawer>('cash_drawer'),
      this.getAll<CashMovement>('cash_movements'),
      this.getAll<LogoConfig>('logo_config'),
      this.getAll<MateriaPrima>('materia_prima'),
      this.getAll<ProductMateriaPrima>('product_materia_prima'),
      this.hasStore('combos') ? this.getAll<Combo>('combos') : [],
      this.getAll<AppSettings>('app_settings'),
      this.hasStore('kds_orders') ? this.getAll<KDSOrder>('kds_orders') : [],
      this.hasStore('price_history')
        ? this.getAll<PriceHistoryEntry>('price_history')
        : [],
    ]);

    const data = {
      products,
      sales,
      sale_items,
      cash_drawer,
      cash_movements,
      logo_config,
      materia_prima,
      product_materia_prima,
      combos,
      app_settings,
      kds_orders,
      price_history,
    };

    return JSON.stringify(data);
  }

  async importData(jsonString: string): Promise<void> {
    const parsed: unknown = JSON.parse(jsonString);
    const data = validateImportData(parsed);
    await this.init();
    const stores = BUSINESS_STORES.filter((name) => this.hasStore(name));
    await this.runReadWrite([...stores], async (tx) => {
      for (const name of stores) {
        await idbRequest(tx.objectStore(name).clear());
      }
      const write = async (name: string, rows: unknown[]) => {
        if (!this.hasStore(name)) return;
        const objectStore = tx.objectStore(name);
        for (const row of rows) {
          await idbRequest(objectStore.add(row));
        }
      };
      await write('products', data.products);
      await write('sales', data.sales);
      await write('sale_items', data.sale_items);
      await write('cash_drawer', data.cash_drawer);
      await write('cash_movements', data.cash_movements);
      await write('logo_config', data.logo_config);
      await write('materia_prima', data.materia_prima);
      await write('product_materia_prima', data.product_materia_prima);
      await write('combos', data.combos);
      await write('app_settings', data.app_settings);
      await write('kds_orders', data.kds_orders);
      await write('price_history', data.price_history);
    });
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

export interface ImportPayload {
  products: unknown[];
  sales: unknown[];
  sale_items: unknown[];
  cash_drawer: unknown[];
  cash_movements: unknown[];
  logo_config: unknown[];
  materia_prima: unknown[];
  product_materia_prima: unknown[];
  combos: unknown[];
  app_settings: unknown[];
  kds_orders: unknown[];
  price_history: unknown[];
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function requireString(
  store: string,
  row: Record<string, unknown>,
  field: string
): void {
  if (!isNonEmptyString(row[field])) {
    throw new Error(`Hay un registro incompleto en ${store}`);
  }
}

function requireNumber(
  store: string,
  row: Record<string, unknown>,
  field: string
): void {
  if (!isFiniteNumber(row[field])) {
    throw new Error(`Hay un registro incompleto en ${store}`);
  }
}

function requireBoolean(
  store: string,
  row: Record<string, unknown>,
  field: string
): void {
  if (typeof row[field] !== 'boolean') {
    throw new Error(`Hay un registro incompleto en ${store}`);
  }
}

function assertImportRecord(store: string, row: Record<string, unknown>): void {
  requireString(store, row, 'id');
  switch (store) {
    case 'products':
      requireString(store, row, 'name');
      requireNumber(store, row, 'price');
      requireString(store, row, 'category');
      requireNumber(store, row, 'stock');
      requireBoolean(store, row, 'active');
      requireNumber(store, row, 'production_cost');
      requireBoolean(store, row, 'uses_materia_prima');
      requireString(store, row, 'created_at');
      requireString(store, row, 'updated_at');
      return;
    case 'sales':
      requireString(store, row, 'sale_number');
      requireNumber(store, row, 'total_amount');
      requireString(store, row, 'payment_method');
      requireString(store, row, 'completed_at');
      requireString(store, row, 'created_at');
      return;
    case 'sale_items':
      requireString(store, row, 'sale_id');
      requireString(store, row, 'product_id');
      requireString(store, row, 'product_name');
      requireNumber(store, row, 'product_price');
      requireNumber(store, row, 'production_cost');
      requireNumber(store, row, 'quantity');
      requireNumber(store, row, 'subtotal');
      requireString(store, row, 'created_at');
      return;
    case 'cash_drawer':
      requireNumber(store, row, 'denomination');
      requireNumber(store, row, 'quantity');
      requireString(store, row, 'updated_at');
      return;
    case 'cash_movements':
      requireString(store, row, 'movement_type');
      requireString(store, row, 'created_at');
      return;
    case 'logo_config':
      requireString(store, row, 'acronym');
      requireString(store, row, 'updated_at');
      return;
    case 'app_settings':
      requireBoolean(store, row, 'pos_layout_locked');
      requireString(store, row, 'updated_at');
      return;
    case 'materia_prima':
      requireString(store, row, 'name');
      requireString(store, row, 'unit');
      requireNumber(store, row, 'stock');
      requireNumber(store, row, 'cost_per_unit');
      requireString(store, row, 'created_at');
      requireString(store, row, 'updated_at');
      return;
    case 'product_materia_prima':
      requireString(store, row, 'product_id');
      requireString(store, row, 'materia_prima_id');
      requireNumber(store, row, 'quantity');
      requireBoolean(store, row, 'removable');
      requireString(store, row, 'created_at');
      return;
    case 'combos':
      requireString(store, row, 'name');
      requireString(store, row, 'price_type');
      if (!Array.isArray(row.slots)) {
        throw new Error(`Hay un registro incompleto en ${store}`);
      }
      for (const slot of row.slots) {
        assertComboSlot(store, slot);
      }
      requireBoolean(store, row, 'active');
      requireString(store, row, 'created_at');
      requireString(store, row, 'updated_at');
      return;
    case 'kds_orders':
      requireString(store, row, 'sale_number');
      if (!Array.isArray(row.items)) {
        throw new Error(`Hay un registro incompleto en ${store}`);
      }
      for (const item of row.items) {
        assertKdsOrderItem(store, item);
      }
      requireNumber(store, row, 'total');
      requireString(store, row, 'status');
      requireString(store, row, 'created_at');
      return;
    case 'price_history':
      requireString(store, row, 'entity_type');
      requireString(store, row, 'entity_id');
      requireString(store, row, 'field');
      requireNumber(store, row, 'previous_value');
      requireNumber(store, row, 'new_value');
      requireString(store, row, 'created_at');
      return;
    default:
      return;
  }
}

function assertRecordObject(
  store: string,
  value: unknown
): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Hay un registro incompleto en ${store}`);
  }
  return value as Record<string, unknown>;
}

function assertComboSlot(store: string, value: unknown): void {
  const slot = assertRecordObject(store, value);
  requireString(store, slot, 'id');
  requireString(store, slot, 'name');
  requireBoolean(store, slot, 'is_dynamic');
  if (
    !Array.isArray(slot.product_ids) ||
    slot.product_ids.some((id) => !isNonEmptyString(id))
  ) {
    throw new Error(`Hay un registro incompleto en ${store}`);
  }
  requireString(store, slot, 'default_product_id');
  requireNumber(store, slot, 'quantity');
}

function assertKdsOrderItem(store: string, value: unknown): void {
  const item = assertRecordObject(store, value);
  requireString(store, item, 'product_name');
  requireNumber(store, item, 'quantity');
  requireNumber(store, item, 'product_price');
}

export function validateImportData(parsed: unknown): ImportPayload {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('El archivo de importación no es válido');
  }
  const data = parsed as Record<string, unknown>;
  const rows = (key: string, required: boolean): unknown[] => {
    const value = data[key];
    if (value === undefined) {
      if (required) throw new Error(`Falta la lista ${key}`);
      return [];
    }
    if (!Array.isArray(value)) {
      throw new Error(`La lista ${key} no es válida`);
    }
    for (const row of value) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        throw new Error(`Hay un registro inválido en ${key}`);
      }
      assertImportRecord(key, row as Record<string, unknown>);
    }
    return value;
  };

  return {
    products: rows('products', true),
    sales: rows('sales', true),
    sale_items: rows('sale_items', true),
    cash_drawer: rows('cash_drawer', true),
    cash_movements: rows('cash_movements', true),
    logo_config: rows('logo_config', true),
    materia_prima: rows('materia_prima', false),
    product_materia_prima: rows('product_materia_prima', false),
    combos: rows('combos', false),
    app_settings: rows('app_settings', false),
    kds_orders: rows('kds_orders', false),
    price_history: rows('price_history', false),
  };
}

export const db = new IndexedDBService();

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
