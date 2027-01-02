import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, it } from 'node:test';
import {
  db,
  DB_VERSION,
  ensureBusinessStores,
  type AppSettings,
  type CashDrawer,
  type Product,
  type Sale,
} from '../src/lib/indexeddb.ts';
import {
  assertCashReconciles,
  checkoutSale,
  toCheckoutItems,
} from '../src/lib/saleCheckout.ts';
import { cartTotalPesos, checkoutTotalPesos } from '../src/lib/cartTotal.ts';
import {
  acquireKdsLock,
  persistKdsAttempt,
  recoverKdsAttempts,
  sendSaleThroughQueue,
} from '../src/lib/kdsQueue.ts';
import { inspectImportJson } from '../src/lib/dataBackup.ts';
import { resetTestDatabase, seedCatalog, TEST_DB } from './helpers/idb.ts';

function plainItem(quantity = 1, price = 1000) {
  return toCheckoutItems([
    {
      product_id: 'prod-plain',
      product_name: 'Gaseosa',
      product_price: price,
      production_cost: 400,
      quantity,
      category: 'bebidas',
    },
  ]);
}

describe('review 1 blocking fixes', () => {
  beforeEach(async () => {
    await resetTestDatabase();
    await seedCatalog({ productStock: 8 });
  });

  it('rejects positive cash without bills and records bills_change from the applied breakdown', async () => {
    assert.throws(() =>
      assertCashReconciles({
        totalAmount: 100,
        cashReceived: 100,
      })
    );
    await assert.rejects(
      checkoutSale({
        checkoutId: 'cash-no-bills',
        items: plainItem(1, 100),
        paymentMethod: 'cash',
        cashReceived: 100,
        eventMode: false,
      })
    );
    await db.put('cash_drawer', {
      id: 'bill-50',
      denomination: 50,
      quantity: 2,
      updated_at: new Date().toISOString(),
    } satisfies CashDrawer);
    const sale = await checkoutSale({
      checkoutId: 'cash-with-change',
      items: plainItem(1, 100),
      paymentMethod: 'cash',
      cashReceived: 150,
      billHistory: [100, 50],
      changeBreakdown: [{ bill_value: 50, quantity: 1 }],
      billsChange: { 20: 9 },
      eventMode: false,
    });
    assert.deepEqual(sale.bills_change, { '50': 1 });
    assert.deepEqual(sale.bills_received, { '100': 1, '50': 1 });
  });

  it('keeps the screen total and the checkout total on the same cents per line', () => {
    const cart = [
      { price: 10.1, quantity: 2 },
      { price: 3.3, quantity: 1 },
    ];
    const checkout = [
      { product_price: 10.1, quantity: 2 },
      { product_price: 3.3, quantity: 1 },
    ];
    assert.equal(cartTotalPesos(cart, 1.1), checkoutTotalPesos(checkout, 1.1));
    assert.equal(cartTotalPesos(cart, 1.1), 24.6);
  });

  it('does not retry an ambiguous kitchen POST, including 5xx, and counts PUT attempts', async () => {
    await db.put('app_settings', {
      ...((await db.get<AppSettings>('app_settings', 'default')) as AppSettings),
      kds_mode: 'server',
      kds_url: 'http://kds.test',
    });
    const sale = await checkoutSale({
      checkoutId: 'kds-5xx',
      items: plainItem(),
      paymentMethod: 'online',
      eventMode: false,
    });
    let posts = 0;
    const first = await sendSaleThroughQueue(sale.id, (async () => {
      posts += 1;
      return new Response('no', { status: 503 });
    }) as typeof fetch);
    const second = await sendSaleThroughQueue(sale.id, (async () => {
      posts += 1;
      return new Response(JSON.stringify({ id: 'late' }), { status: 200 });
    }) as typeof fetch);
    const stored = await db.get<Sale>('sales', sale.id);
    assert.equal(first.uncertain, true);
    assert.equal(second.uncertain, true);
    assert.equal(posts, 1);
    assert.equal(stored?.kds_sync, 'uncertain');
    assert.equal((stored?.kds_attempt_count || 0) >= 1, true);
  });

  it('does not let recovery overwrite a confirmed sale or a live attempt from another owner', async () => {
    const sale = await checkoutSale({
      checkoutId: 'kds-live',
      items: plainItem(),
      paymentMethod: 'online',
      eventMode: false,
    });
    await persistKdsAttempt(sale.id, 'other-tab');
    await db.put('app_settings', {
      ...((await db.get<AppSettings>('app_settings', 'default')) as AppSettings),
      kds_lock_owner: 'other-tab',
      kds_lock_expires_at: Date.now() + 10_000,
    });
    const recoveredLive = await recoverKdsAttempts();
    assert.equal(recoveredLive.length, 0);
    const live = await db.get<Sale>('sales', sale.id);
    assert.equal(live?.kds_sync, 'sending');

    await db.put('sales', {
      ...live!,
      kds_sync: 'synced',
      kds_order_id: 'confirmed-1',
      kds_post_started: false,
    });
    await db.put('app_settings', {
      ...((await db.get<AppSettings>('app_settings', 'default')) as AppSettings),
      kds_lock_owner: undefined,
      kds_lock_expires_at: undefined,
    });
    await recoverKdsAttempts();
    const confirmed = await db.get<Sale>('sales', sale.id);
    assert.equal(confirmed?.kds_sync, 'synced');
    assert.equal(confirmed?.kds_order_id, 'confirmed-1');
  });

  it('rejects same-owner lock reentry while a send is held', async () => {
    assert.equal(await acquireKdsLock('owner-a'), true);
    assert.equal(await acquireKdsLock('owner-a'), false);
  });

  it('rejects a foreign write on the same tab during import and keeps the previous data after abort', async () => {
    const exported = await db.exportData();
    assert.ok(exported);
    let foreign: Promise<unknown> | null = null;
    await assert.rejects(
      db.importData(exported.parts.join(''), {
        confirmReplaceNewer: true,
        onProgress: (step) => {
          if (step.store !== 'sales' || foreign) return;
          foreign = db
            .put('products', {
              id: 'foreign',
              name: 'Ajeno',
              price: 1,
              category: 'bebidas',
              stock: 1,
              active: true,
              production_cost: 1,
              uses_materia_prima: false,
              created_at: '2026-01-01T00:00:00.000Z',
              updated_at: '2026-01-01T00:00:00.000Z',
            })
            .then(
              () => new Error('foreign write succeeded'),
              (error: unknown) => error
            );
          throw new Error('aborto de importación');
        },
      })
    );
    assert.ok(foreign);
    const error = await foreign;
    assert.equal(
      error instanceof Error ? error.message : '',
      'Hay una importación en curso'
    );
    const products = await db.getAll<Product>('products');
    assert.equal(products.some((product) => product.id === 'foreign'), false);
    assert.equal(products[0]?.id, 'prod-plain');
  });

  it('rejects fractional quantities and broken live links', () => {
    assert.throws(() =>
      inspectImportJson(
        JSON.stringify({
          products: [
            {
              id: 'prod-plain',
              name: 'Gaseosa',
              price: 1000,
              category: 'bebidas',
              stock: 1.5,
              active: true,
              production_cost: 400,
              uses_materia_prima: false,
              created_at: '2026-01-01T00:00:00.000Z',
              updated_at: '2026-01-01T00:00:00.000Z',
            },
          ],
          sales: [],
          sale_items: [],
          cash_drawer: [],
          cash_movements: [],
          logo_config: [],
        })
      )
    );
    assert.throws(() =>
      inspectImportJson(
        JSON.stringify({
          products: [],
          sales: [],
          sale_items: [],
          cash_drawer: [],
          cash_movements: [],
          logo_config: [],
          materia_prima: [],
          product_materia_prima: [
            {
              id: 'link-1',
              product_id: 'missing',
              materia_prima_id: 'missing-mp',
              quantity: 1,
              removable: false,
              created_at: '2026-01-01T00:00:00.000Z',
            },
          ],
        })
      )
    );
  });

  it('opens a version 11 database without upgrading it and migrates only when asked', async () => {
    db.close();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(TEST_DB);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(TEST_DB, 11);
      request.onupgradeneeded = () => {
        if (!request.transaction) return;
        ensureBusinessStores(request.result, request.transaction);
        const sales = request.transaction.objectStore('sales');
        if (sales.indexNames.contains('kds_sync')) {
          sales.deleteIndex('kds_sync');
        }
      };
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
      request.onerror = () => reject(request.error);
    });

    const opened = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(TEST_DB);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    assert.equal(opened.version, 11);
    opened.close();

    const migrated = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(TEST_DB, 12);
      request.onupgradeneeded = () => {
        if (!request.transaction) return;
        ensureBusinessStores(request.result, request.transaction);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    assert.equal(migrated.version, 12);
    assert.equal(
      migrated.transaction('sales').objectStore('sales').indexNames.contains('kds_sync'),
      true
    );
    migrated.close();
    assert.equal(DB_VERSION, 12);
  });

  it('keeps the service worker from caching a non-shell navigation as index', () => {
    const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
    assert.match(sw, /isShellNavigation/);
    assert.match(sw, /isValidShellResponse/);
    assert.match(sw, /shellWriteGeneration/);
    assert.doesNotMatch(sw, /cache\.put\('\.\/index\.html', copy\)/);
  });

  it('derives POS change without an effect that writes a new array', () => {
    const pos = readFileSync(
      new URL('../src/components/POSView.tsx', import.meta.url),
      'utf8'
    );
    assert.match(pos, /const changeBreakdown = useMemo/);
    assert.doesNotMatch(pos, /setChangeBreakdown/);
    assert.doesNotMatch(pos, /calculateOptimalChange/);
  });
});
