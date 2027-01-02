const REQUIRED = [
  'products',
  'sales',
  'sale_items',
  'cash_drawer',
  'cash_movements',
  'app_settings',
];

function isBusinessDb(name) {
  return name === 'POS_DB' || name.startsWith('POS_DB_');
}

function openExisting(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function countStore(db, store) {
  return new Promise((resolve, reject) => {
    if (!db.objectStoreNames.contains(store)) {
      resolve(0);
      return;
    }
    const request = db.transaction(store, 'readonly').objectStore(store).count();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function getAll(db, store) {
  return new Promise((resolve, reject) => {
    if (!db.objectStoreNames.contains(store)) {
      resolve([]);
      return;
    }
    const request = db.transaction(store, 'readonly').objectStore(store).getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}

function salesBySync(db, status) {
  return new Promise((resolve, reject) => {
    if (!db.objectStoreNames.contains('sales')) {
      resolve([]);
      return;
    }
    const sales = db.transaction('sales', 'readonly').objectStore('sales');
    if (!sales.indexNames.contains('kds_sync')) {
      resolve([]);
      return;
    }
    const request = sales.index('kds_sync').getAll(status);
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}

async function inspect(name) {
  const listed = await indexedDB.databases();
  const meta = listed.find((row) => row.name === name);
  const db = await openExisting(name);
  try {
    const missing = REQUIRED.filter((store) => !db.objectStoreNames.contains(store));
    const sales = await getAll(db, 'sales');
    const products = await getAll(db, 'products');
    const drawer = await getAll(db, 'cash_drawer');
    const settingsRows = await getAll(db, 'app_settings');
    const settings = settingsRows.find((row) => row.id === 'default') || settingsRows[0];
    const pending = await salesBySync(db, 'pending');
    const uncertain = await salesBySync(db, 'uncertain');
    const sending = await salesBySync(db, 'sending');
    const latest = sales.reduce((max, sale) => {
      const parsed = Number.parseInt(String(sale.sale_number || '').replace(/^S-/, ''), 10);
      return Number.isFinite(parsed) ? Math.max(max, parsed) : max;
    }, 0);
    return {
      name,
      version: db.version,
      listedVersion: meta && meta.version,
      missing,
      sales: sales.length,
      latestSaleNumber: latest,
      nextSaleNumber: settings && settings.next_sale_number,
      stock: products.map((product) => ({
        id: product.id,
        name: product.name,
        stock: product.stock,
      })),
      cash: drawer.map((bill) => ({
        denomination: bill.denomination,
        quantity: bill.quantity,
      })),
      pending: pending.length,
      uncertain: uncertain.length,
      sending: sending.length,
      hasKdsSyncIndex:
        db.objectStoreNames.contains('sales') &&
        db.transaction('sales', 'readonly').objectStore('sales').indexNames.contains('kds_sync'),
      readable: missing.length === 0,
    };
  } finally {
    db.close();
  }
}

function ensureIndex(store, name, keyPath, unique) {
  if (!store.indexNames.contains(name)) {
    store.createIndex(name, keyPath, { unique: Boolean(unique) });
  }
}

function ensureBusinessStores(database, transaction) {
  const store = (name, keyPath = 'id') => {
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

async function migrateBusiness(name) {
  if (!isBusinessDb(name)) {
    throw new Error('Solo se migra una base de negocio elegida');
  }
  const listed = await indexedDB.databases();
  if (!listed.some((row) => row.name === name)) {
    throw new Error('Esa base no existe');
  }
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 12);
    request.onupgradeneeded = () => {
      if (!request.transaction) return;
      ensureBusinessStores(request.result, request.transaction);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return inspect(name);
}

window.ssbRecovery = { inspect, migrateBusiness, isBusinessDb };

document.getElementById('scan').addEventListener('click', async () => {
  const out = document.getElementById('out');
  try {
    const listed = await indexedDB.databases();
    const names = listed.map((row) => row.name).filter(isBusinessDb);
    if (names.length === 0) {
      out.textContent = 'No hay bases de negocio en este origen.';
      return;
    }
    const reports = [];
    for (const name of names) {
      reports.push(await inspect(name));
    }
    out.textContent = JSON.stringify(reports, null, 2);
  } catch (error) {
    out.textContent = String(error);
  }
});

document.getElementById('migrate').addEventListener('click', async () => {
  const out = document.getElementById('out');
  const name = document.getElementById('db-name').value.trim();
  try {
    if (!name) throw new Error('Indicá la base de negocio a migrar');
    const report = await migrateBusiness(name);
    out.textContent = JSON.stringify(report, null, 2);
  } catch (error) {
    out.textContent = String(error);
  }
});
