import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import {
  db,
  patchAppSettings,
  type Product,
  type Sale,
} from '../src/lib/indexeddb.ts';
import { inspectImportJson } from '../src/lib/dataBackup.ts';
import { checkoutSale, toCheckoutItems } from '../src/lib/saleCheckout.ts';
import {
  persistKdsAttempt,
  recoverKdsAttempts,
  sendSaleThroughQueue,
} from '../src/lib/kdsQueue.ts';
import { resetTestDatabase, seedCatalog } from './helpers/idb.ts';

function plainItem() {
  return toCheckoutItems([
    {
      product_id: 'prod-plain',
      product_name: 'Gaseosa',
      product_price: 1000,
      production_cost: 400,
      quantity: 1,
      category: 'bebidas',
    },
  ]);
}

describe('phase 2 kitchen queue and import', () => {
  beforeEach(async () => {
    await resetTestDatabase();
    await seedCatalog({ productStock: 10 });
  });

  it('marks a persisted attempt without confirmed id as uncertain after recovery', async () => {
    await patchAppSettings({
      kds_mode: 'server',
      kds_url: 'http://kds.test',
    });
    const sale = await checkoutSale({
      checkoutId: 'kds-before-post',
      items: plainItem(),
      paymentMethod: 'online',
      eventMode: false,
    });
    assert.equal(sale.kds_sync, 'pending');
    await persistKdsAttempt(sale.id, 'closed-tab');
    await db.runReadWrite(['app_settings'], async (tx) => {
      const settings = await new Promise<Record<string, unknown>>((resolve, reject) => {
        const request = tx.objectStore('app_settings').get('default');
        request.onsuccess = () => resolve(request.result as Record<string, unknown>);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const request = tx.objectStore('app_settings').put({
          ...settings,
          kds_lock_owner: 'closed-tab',
          kds_lock_expires_at: Date.now() - 1,
        });
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
      });
    });
    const recovered = await recoverKdsAttempts();
    assert.equal(recovered[0]?.kds_sync, 'uncertain');
    let posts = 0;
    const result = await sendSaleThroughQueue(sale.id, (async () => {
      posts += 1;
      return new Response('{}', { status: 200 });
    }) as typeof fetch);
    assert.equal(result.uncertain, true);
    assert.equal(posts, 0);
    const stored = await db.get<Sale>('sales', sale.id);
    assert.equal(stored?.kds_sync, 'uncertain');
  });

  it('keeps a sale pending when the tab dies before persisting the attempt', async () => {
    await patchAppSettings({
      kds_mode: 'server',
      kds_url: 'http://kds.test',
    });
    const sale = await checkoutSale({
      checkoutId: 'kds-before-attempt',
      items: plainItem(),
      paymentMethod: 'online',
      eventMode: false,
    });
    await recoverKdsAttempts();
    const stored = await db.get<Sale>('sales', sale.id);
    assert.equal(stored?.kds_sync, 'pending');
    let posts = 0;
    const result = await sendSaleThroughQueue(sale.id, (async () => {
      posts += 1;
      return new Response(JSON.stringify({ id: 'order-1' }), { status: 200 });
    }) as typeof fetch);
    assert.equal(result.ok, true);
    assert.equal(posts, 1);
  });

  it('rejects a sale line whose sale is missing and keeps the previous database', async () => {
    const payload = {
      products: [
        {
          id: 'prod-plain',
          name: 'Gaseosa',
          price: 1000,
          category: 'bebidas',
          stock: 10,
          active: true,
          production_cost: 400,
          uses_materia_prima: false,
          created_at: '2026-01-01T00:00:00.000Z',
          updated_at: '2026-01-01T00:00:00.000Z',
        },
      ],
      sales: [],
      sale_items: [
        {
          id: 'line-1',
          sale_id: 'missing-sale',
          product_id: 'prod-plain',
          product_name: 'Gaseosa',
          product_price: 1000,
          production_cost: 400,
          quantity: 1,
          subtotal: 1000,
          created_at: '2026-01-01T00:00:00.000Z',
        },
      ],
      cash_drawer: [],
      cash_movements: [],
      logo_config: [],
    };
    await assert.rejects(db.importData(JSON.stringify(payload)));
    const products = await db.getAll<Product>('products');
    assert.equal(products[0]?.id, 'prod-plain');
  });

  it('imports a historical deleted product with a warning', async () => {
    const payload = {
      products: [],
      sales: [
        {
          id: 'sale-1',
          sale_number: '1',
          total_amount: 1000,
          payment_method: 'online',
          completed_at: '2026-01-01T12:00:00.000Z',
          created_at: '2026-01-01T12:00:00.000Z',
        },
      ],
      sale_items: [
        {
          id: 'line-1',
          sale_id: 'sale-1',
          product_id: 'gone-product',
          product_name: 'Producto viejo',
          product_price: 1000,
          production_cost: 400,
          quantity: 1,
          subtotal: 1000,
          created_at: '2026-01-01T12:00:00.000Z',
        },
      ],
      cash_drawer: [],
      cash_movements: [],
      logo_config: [],
      materia_prima: [],
      product_materia_prima: [],
      combos: [],
      app_settings: await db.getAll('app_settings'),
      kds_orders: [],
      price_history: [],
    };
    const inspection = inspectImportJson(JSON.stringify(payload));
    assert.equal(inspection.warnings.length, 1);
    await db.importData(JSON.stringify(payload), { confirmReplaceNewer: true });
    const sales = await db.getAll<Sale>('sales');
    assert.equal(sales.length, 1);
  });

  it('rejects checkout while a replacement is in progress', async () => {
    const exported = await db.exportData();
    assert.ok(exported);
    let duringImport: Promise<unknown> | null = null;
    await db.importData(exported.parts.join(''), {
      confirmReplaceNewer: true,
      onProgress: (step) => {
        if (step.store !== 'sales' || duringImport) return;
        duringImport = checkoutSale({
          checkoutId: 'during-import',
          items: plainItem(),
          paymentMethod: 'online',
          eventMode: false,
        }).then(
          () => new Error('checkout succeeded during import'),
          (error: unknown) => error
        );
      },
    });
    assert.ok(duringImport);
    const error = await duringImport;
    assert.equal(
      error instanceof Error ? error.message : '',
      'Hay una importación en curso'
    );
    const sales = await db.getAll<Sale>('sales');
    assert.equal(
      sales.some((sale) => sale.checkout_id === 'during-import'),
      false
    );
    const after = await checkoutSale({
      checkoutId: 'after-import',
      items: plainItem(),
      paymentMethod: 'online',
      eventMode: false,
    });
    assert.equal(after.checkout_id, 'after-import');
  });
});
