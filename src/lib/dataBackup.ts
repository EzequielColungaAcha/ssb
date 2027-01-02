import {
  BUSINESS_STORES,
  idbRequest,
  type AppSettings,
  type Sale,
} from './indexeddb';
import { maxSaleNumber } from './saleStock';
import {
  IMPORT_LOCK_MS,
  clearImportLock,
  publishImportLock,
  readImportLock,
} from './importLock';

export interface BackupDatabase {
  databaseName: string | null;
  init(): Promise<void>;
  hasStore(storeName: string): boolean;
  getAll<T>(storeName: string): Promise<T[]>;
  iterateStore(storeName: string, visit: (row: unknown) => void): Promise<void>;
  readStoresSnapshot(storeNames: string[]): Promise<Record<string, unknown[]>>;
  runImportReadWrite<T>(
    storeNames: string[],
    work: (tx: IDBTransaction) => Promise<T>
  ): Promise<T>;
}

const OPTIONAL_IMPORT_STORES = [
  'materia_prima',
  'product_materia_prima',
  'combos',
  'app_settings',
  'kds_orders',
  'price_history',
] as const;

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

function requireInteger(
  store: string,
  row: Record<string, unknown>,
  field: string
): void {
  if (!Number.isInteger(row[field])) {
    throw new Error(`Hay una cantidad inválida en ${store}`);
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
      requireInteger(store, row, 'stock');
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
      requireInteger(store, row, 'quantity');
      requireNumber(store, row, 'subtotal');
      requireString(store, row, 'created_at');
      return;
    case 'cash_drawer':
      requireNumber(store, row, 'denomination');
      requireInteger(store, row, 'denomination');
      requireNumber(store, row, 'quantity');
      requireInteger(store, row, 'quantity');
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
  requireInteger(store, slot, 'quantity');
}

function assertKdsOrderItem(store: string, value: unknown): void {
  const item = assertRecordObject(store, value);
  requireString(store, item, 'product_name');
  requireNumber(store, item, 'quantity');
  requireInteger(store, item, 'quantity');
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

  const payload = {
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
  validateImportRelations(payload);
  return payload;
}

export interface ImportInspection {
  counts: Record<string, number>;
  warnings: string[];
  latestSaleAt: string | null;
}

function parseableDate(value: unknown): boolean {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

export function validateImportRelations(data: ImportPayload): ImportInspection {
  const saleIds = new Set(
    data.sales.map((row) => String((row as { id: string }).id))
  );
  const productIds = new Set(
    data.products.map((row) => String((row as { id: string }).id))
  );
  const materiaIds = new Set(
    data.materia_prima.map((row) => String((row as { id: string }).id))
  );
  const warnings: string[] = [];
  const saleNumbers = new Set<string>();
  let latestSaleAt: string | null = null;

  for (const row of data.sales) {
    const sale = row as Record<string, unknown>;
    if (!parseableDate(sale.completed_at) || !parseableDate(sale.created_at)) {
      throw new Error('Hay una venta con fecha inválida');
    }
    const saleNumber = String(sale.sale_number);
    if (saleNumbers.has(saleNumber)) {
      throw new Error('Hay números de venta repetidos');
    }
    saleNumbers.add(saleNumber);
    const completed = String(sale.completed_at);
    if (!latestSaleAt || completed > latestSaleAt) latestSaleAt = completed;
  }

  for (const row of data.sale_items) {
    const item = row as Record<string, unknown>;
    if (!saleIds.has(String(item.sale_id))) {
      throw new Error('Hay una línea de venta sin venta asociada');
    }
    if (!parseableDate(item.created_at)) {
      throw new Error('Hay una línea de venta con fecha inválida');
    }
    if (!Number.isInteger(item.quantity) || Number(item.quantity) <= 0) {
      throw new Error('Hay una cantidad de línea inválida');
    }
    if (!productIds.has(String(item.product_id))) {
      warnings.push(
        `Producto histórico eliminado: ${String(item.product_name || item.product_id)}`
      );
    }
  }

  for (const row of data.product_materia_prima) {
    const link = row as Record<string, unknown>;
    if (!productIds.has(String(link.product_id))) {
      throw new Error('Hay un enlace de receta sin producto');
    }
    if (!materiaIds.has(String(link.materia_prima_id))) {
      throw new Error('Hay un enlace de receta sin materia prima');
    }
  }

  for (const row of data.combos) {
    const combo = row as Record<string, unknown>;
    const slots = Array.isArray(combo.slots) ? combo.slots : [];
    for (const slotValue of slots) {
      const slot = slotValue as Record<string, unknown>;
      const ids = Array.isArray(slot.product_ids) ? slot.product_ids : [];
      for (const productId of ids) {
        if (!productIds.has(String(productId))) {
          throw new Error('Hay un combo con un producto inexistente');
        }
      }
      if (
        typeof slot.default_product_id === 'string' &&
        slot.default_product_id &&
        !productIds.has(slot.default_product_id)
      ) {
        throw new Error('Hay un combo con un producto inexistente');
      }
    }
  }

  for (const row of data.cash_drawer) {
    const bill = row as Record<string, unknown>;
    if (typeof bill.quantity !== 'number' || bill.quantity < 0) {
      throw new Error('Hay una cantidad de caja inválida');
    }
  }

  return {
    counts: {
      products: data.products.length,
      sales: data.sales.length,
      sale_items: data.sale_items.length,
      cash_drawer: data.cash_drawer.length,
      cash_movements: data.cash_movements.length,
    },
    warnings: [...new Set(warnings)],
    latestSaleAt,
  };
}

export function inspectImportJson(jsonString: string): ImportInspection {
  return validateImportRelations(validateImportData(JSON.parse(jsonString)));
}

export const EXPORT_WARN_BYTES = 5 * 1024 * 1024;
const IMPORT_WRITE_BATCH = 100;

export interface ExportFile {
  parts: string[];
  sizeBytes: number;
}

export function salesFingerprint(sales: Sale[]): string {
  const rows = [...sales]
    .sort((left, right) => left.id.localeCompare(right.id))
    .map((sale) => {
      const record = sale as unknown as Record<string, unknown>;
      const ordered: Record<string, unknown> = {};
      for (const key of Object.keys(record).sort()) {
        ordered[key] = record[key];
      }
      return ordered;
    });
  return JSON.stringify(rows);
}

function exportedStoreRows(store: string, rows: unknown[]): unknown[] {
  if (store !== 'app_settings') return rows;
  return rows.map((row) => {
    if (!row || typeof row !== 'object') return row;
    const settings = { ...(row as Record<string, unknown>) };
    delete settings.import_lock_owner;
    delete settings.import_lock_expires_at;
    return settings;
  });
}

export function estimateExportSize(
  stores: string[],
  snapshot: Record<string, unknown[]>
): number {
  let size = 2;
  for (let storeIndex = 0; storeIndex < stores.length; storeIndex++) {
    const store = stores[storeIndex];
    const rows = exportedStoreRows(store, snapshot[store] || []);
    size += JSON.stringify(store).length + 1 + JSON.stringify(rows).length;
    if (storeIndex < stores.length - 1) size += 1;
  }
  return size;
}

const EXPORT_STORES = [
  'products',
  'sales',
  'sale_items',
  'cash_drawer',
  'cash_movements',
  'logo_config',
  'materia_prima',
  'product_materia_prima',
  'combos',
  'app_settings',
  'kds_orders',
  'price_history',
];

export async function exportBusinessData(
  service: BackupDatabase,
  onProgress?: (progress: { store: string; done: number; total: number }) => void,
  options?: {
    confirmLargeExport?: (sizeBytes: number) => boolean | Promise<boolean>;
  }
): Promise<ExportFile | null> {
    await service.init();
    const stores = EXPORT_STORES;
    const snapshot = await service.readStoresSnapshot(stores);
    const estimatedBytes = estimateExportSize(stores, snapshot);
    if (
      estimatedBytes >= EXPORT_WARN_BYTES &&
      options?.confirmLargeExport &&
      !(await options.confirmLargeExport(estimatedBytes))
    ) {
      return null;
    }
    const parts: string[] = ['{'];
    for (let storeIndex = 0; storeIndex < stores.length; storeIndex++) {
      const store = stores[storeIndex];
      const exportedRows = exportedStoreRows(store, snapshot[store] || []);
      onProgress?.({ store, done: storeIndex + 1, total: stores.length });
      parts.push(`${JSON.stringify(store)}:${JSON.stringify(exportedRows)}`);
      if (storeIndex < stores.length - 1) parts.push(',');
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    parts.push('}');
    const sizeBytes = parts.reduce((sum, part) => sum + part.length, 0);
    return { parts, sizeBytes };
  }

export async function importBusinessData(
  service: BackupDatabase,
  jsonString: string,
  options?: {
    confirmReplaceNewer?: boolean;
    confirmedSalesFingerprint?: string;
    onProgress?: (progress: { store: string; done: number; total: number }) => void;
  }
): Promise<ImportInspection> {
    const parsed: unknown = JSON.parse(jsonString);
    const data = validateImportData(parsed);
    const inspection = validateImportRelations(data);
    const omittedStores = OPTIONAL_IMPORT_STORES.filter(
      (store) =>
        !parsed ||
        typeof parsed !== 'object' ||
        !Object.prototype.hasOwnProperty.call(parsed, store)
    );
    await service.init();
    const currentSales = await service.getAll<Sale>('sales');
    const confirmedSalesFingerprint =
      options?.confirmedSalesFingerprint ?? salesFingerprint(currentSales);
    const currentLatest = currentSales.reduce<string | null>((latest, sale) => {
      if (!latest || sale.completed_at > latest) return sale.completed_at;
      return latest;
    }, null);
    if (
      currentLatest &&
      inspection.latestSaleAt &&
      currentLatest > inspection.latestSaleAt &&
      !options?.confirmReplaceNewer
    ) {
      throw new Error(
        `La base actual tiene ventas más recientes (${currentSales.length}) que la copia (${data.sales.length}). Confirmá el reemplazo para continuar.`
      );
    }
    if (currentSales.length > 0 && !inspection.latestSaleAt && !options?.confirmReplaceNewer) {
      throw new Error(
        `La base actual tiene ${currentSales.length} ventas y la copia no tiene ventas. Confirmá el reemplazo para continuar.`
      );
    }

    const dbName = service.databaseName;
    if (!dbName) throw new Error('No hay una base de negocio abierta');
    if (readImportLock(dbName)) {
      throw new Error('Hay una importación en curso');
    }

    const owner = crypto.randomUUID();
    const expiresAt = Date.now() + IMPORT_LOCK_MS;
    publishImportLock(dbName, owner, expiresAt);
    try {
      await service.runImportReadWrite(['app_settings'], async (tx) => {
        const store = tx.objectStore('app_settings');
        const settings =
          ((await idbRequest(store.get('default'))) as AppSettings | undefined) || {
            id: 'default',
            pos_layout_locked: false,
            updated_at: new Date().toISOString(),
          };
        if (
          settings.import_lock_owner &&
          settings.import_lock_owner !== owner &&
          (settings.import_lock_expires_at || 0) > Date.now()
        ) {
          throw new Error('Hay una importación en curso');
        }
        await idbRequest(
          store.put({
            ...settings,
            import_lock_owner: owner,
            import_lock_expires_at: expiresAt,
            updated_at: new Date().toISOString(),
          })
        );
      });

      const lockedSales = await service.getAll<Sale>('sales');
      const lockedLatest = lockedSales.reduce<string | null>((latest, sale) => {
        if (!latest || sale.completed_at > latest) return sale.completed_at;
        return latest;
      }, null);
      if (
        lockedLatest &&
        inspection.latestSaleAt &&
        lockedLatest > inspection.latestSaleAt &&
        !options?.confirmReplaceNewer
      ) {
        throw new Error(
          `La base actual tiene ventas más recientes (${lockedSales.length}) que la copia (${data.sales.length}). Confirmá el reemplazo para continuar.`
        );
      }
      if (lockedSales.length > 0 && !inspection.latestSaleAt && !options?.confirmReplaceNewer) {
        throw new Error(
          `La base actual tiene ${lockedSales.length} ventas y la copia no tiene ventas. Confirmá el reemplazo para continuar.`
        );
      }

      const stores = BUSINESS_STORES.filter((name) => service.hasStore(name));
      await service.runImportReadWrite([...stores], async (tx) => {
        const currentSales = (await idbRequest(
          tx.objectStore('sales').getAll()
        )) as Sale[];
        if (salesFingerprint(currentSales) !== confirmedSalesFingerprint) {
          throw new Error(
            'Las ventas cambiaron después de la confirmación. Confirmá de nuevo para continuar.'
          );
        }
        const currentLatest = currentSales.reduce<string | null>((latest, sale) => {
          if (!latest || sale.completed_at > latest) return sale.completed_at;
          return latest;
        }, null);
        if (
          currentLatest &&
          inspection.latestSaleAt &&
          currentLatest > inspection.latestSaleAt &&
          !options?.confirmReplaceNewer
        ) {
          throw new Error(
            `La base actual tiene ventas más recientes (${currentSales.length}) que la copia (${data.sales.length}). Confirmá el reemplazo para continuar.`
          );
        }
        if (
          currentSales.length > 0 &&
          !inspection.latestSaleAt &&
          !options?.confirmReplaceNewer
        ) {
          throw new Error(
            `La base actual tiene ${currentSales.length} ventas y la copia no tiene ventas. Confirmá el reemplazo para continuar.`
          );
        }
        for (const store of omittedStores) {
          if (!service.hasStore(store)) continue;
          const count = await idbRequest(tx.objectStore(store).count());
          if (count > 0) {
            throw new Error(
              `La copia omite ${store} y la base actual tiene datos. No se reemplazó nada.`
            );
          }
        }
        for (const name of stores) {
          await idbRequest(tx.objectStore(name).clear());
        }
        const write = async (name: string, rows: unknown[], done: number) => {
          if (!service.hasStore(name)) return;
          const objectStore = tx.objectStore(name);
          for (let index = 0; index < rows.length; index += IMPORT_WRITE_BATCH) {
            const batch = rows.slice(index, index + IMPORT_WRITE_BATCH);
            await Promise.all(batch.map((row) => idbRequest(objectStore.add(row))));
          }
          const nextExpiry = Date.now() + IMPORT_LOCK_MS;
          publishImportLock(dbName, owner, nextExpiry);
          options?.onProgress?.({ store: name, done, total: 12 });
        };
        const importedSales = data.sales as Sale[];
        const nextSaleNumber =
          maxSaleNumber(importedSales.map((sale) => String(sale.sale_number))) + 1;
        const settingsRows = data.app_settings.map((row) => {
          if (!row || typeof row !== 'object') return row;
          const settings = row as Record<string, unknown>;
          if (settings.id !== 'default') return row;
          return {
            ...settings,
            next_sale_number: Math.max(
              typeof settings.next_sale_number === 'number'
                ? settings.next_sale_number
                : 1,
              nextSaleNumber
            ),
            import_lock_owner: owner,
            import_lock_expires_at: Date.now() + IMPORT_LOCK_MS,
          };
        });
        if (
          !settingsRows.some(
            (row) =>
              row &&
              typeof row === 'object' &&
              (row as Record<string, unknown>).id === 'default'
          )
        ) {
          settingsRows.push({
            id: 'default',
            pos_layout_locked: false,
            next_sale_number: nextSaleNumber,
            import_lock_owner: owner,
            import_lock_expires_at: Date.now() + IMPORT_LOCK_MS,
            updated_at: new Date().toISOString(),
          });
        }
        await write('products', data.products, 1);
        await write('sales', data.sales, 2);
        await write('sale_items', data.sale_items, 3);
        await write('cash_drawer', data.cash_drawer, 4);
        await write('cash_movements', data.cash_movements, 5);
        await write('logo_config', data.logo_config, 6);
        await write('materia_prima', data.materia_prima, 7);
        await write('product_materia_prima', data.product_materia_prima, 8);
        await write('combos', data.combos, 9);
        await write('app_settings', settingsRows, 10);
        await write('kds_orders', data.kds_orders, 11);
        await write('price_history', data.price_history, 12);
      });
      return inspection;
    } finally {
      try {
        await service.runImportReadWrite(['app_settings'], async (tx) => {
          const store = tx.objectStore('app_settings');
          const settings = (await idbRequest(store.get('default'))) as
            | AppSettings
            | undefined;
          if (!settings || settings.import_lock_owner !== owner) return;
          await idbRequest(
            store.put({
              ...settings,
              import_lock_owner: undefined,
              import_lock_expires_at: undefined,
              updated_at: new Date().toISOString(),
            })
          );
        });
      } finally {
        clearImportLock(dbName, owner);
      }
    }
  }
