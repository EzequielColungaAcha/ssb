import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { beforeEach, describe, it } from 'node:test';
import {
  db,
  type AppSettings,
  type KDSOrder,
  type Product,
  type Sale,
  type SaleItem,
} from '../src/lib/indexeddb.ts';
import {
  applySaleEdit,
  checkoutSale,
  settleUnpaidSale,
  toCheckoutItems,
  updateSaleMeta,
  usableKdsOrderId,
} from '../src/lib/saleCheckout.ts';
import { planSaleEdit } from '../src/lib/saleEditMatch.ts';
import {
  buildCurrentSaleKdsPayload,
  buildSaleKdsPayload,
  resendSaleToKds,
} from '../src/lib/kdsResend.ts';
import { putKdsOrderEdit } from '../src/lib/kdsEditSync.ts';
import { readConfirmedDrawerQuantities } from '../src/lib/drawerSnapshot.ts';
import { oldSsbCachesToDelete } from '../src/lib/swUpdatePolicy.ts';
import { resetTestDatabase, seedCatalog } from './helpers/idb.ts';

function plainItem(quantity = 1) {
  return toCheckoutItems([
    {
      product_id: 'prod-plain',
      product_name: 'Gaseosa',
      product_price: 1000,
      production_cost: 400,
      quantity,
      category: 'bebidas',
    },
  ]);
}

async function saleItemsFor(saleId: string): Promise<SaleItem[]> {
  return db.getAllByIndex<SaleItem>('sale_items', 'sale_id', saleId);
}

describe('audit fix regressions', () => {
  beforeEach(async () => {
    await resetTestDatabase();
    await seedCatalog({ productStock: 5 });
  });

  it('matches edited items by line_id when IndexedDB returns another order', async () => {
    const sale = await checkoutSale({
      checkoutId: 'reorder',
      items: [
        ...plainItem(1),
        ...toCheckoutItems([
          {
            product_id: 'prod-plain',
            product_name: 'Gaseosa',
            product_price: 1000,
            production_cost: 400,
            quantity: 2,
            category: 'bebidas',
          },
        ]),
      ],
      paymentMethod: 'unpaid',
      eventMode: false,
    });
    const items = await saleItemsFor(sale.id);
    const first = items.find((item) => item.quantity === 1);
    const second = items.find((item) => item.quantity === 2);
    assert.ok(first?.line_id && second?.line_id);

    const editItems = [
      {
        line_id: second.line_id,
        product_id: second.product_id,
        product_name: second.product_name,
        product_price: second.product_price,
        quantity: 1,
        removed_ingredients: [],
      },
      {
        line_id: first.line_id,
        product_id: first.product_id,
        product_name: first.product_name,
        product_price: first.product_price,
        quantity: 1,
        removed_ingredients: [],
      },
    ];
    const originalItems = items.map((item) => ({
      line_id: item.line_id,
      product_id: item.product_id,
      product_name: item.product_name,
      product_price: item.product_price,
      quantity: item.quantity,
      removed_ingredients: item.removed_ingredients || [],
    }));
    const plan = planSaleEdit(items, editItems, originalItems);
    assert.equal(plan.kind, 'items');
    if (plan.kind !== 'items') return;
    const editedSecond = plan.items.find((item) => item.line_id === second.line_id);
    assert.equal(editedSecond?.quantity, 1);

    await applySaleEdit({ saleId: sale.id, items: plan.items });
    const product = await db.get<Product>('products', 'prod-plain');
    const updated = await db.get<Sale>('sales', sale.id);
    assert.equal(product?.stock, 3);
    assert.equal(updated?.total_amount, 2000);
  });

  it('rejects an ambiguous edit without moving stock or total', async () => {
    const sale = await checkoutSale({
      checkoutId: 'ambiguous',
      items: plainItem(1),
      paymentMethod: 'unpaid',
      eventMode: false,
    });
    const items = await saleItemsFor(sale.id);
    const originalItems = [
      {
        product_id: items[0].product_id,
        product_name: items[0].product_name,
        product_price: items[0].product_price,
        quantity: 1,
        removed_ingredients: [],
      },
    ];
    const plan = planSaleEdit(
      items,
      [
        {
          product_id: items[0].product_id,
          product_name: items[0].product_name,
          product_price: items[0].product_price,
          quantity: 2,
          removed_ingredients: [],
        },
      ],
      originalItems
    );
    assert.equal(plan.kind, 'rejected');
    const product = await db.get<Product>('products', 'prod-plain');
    const current = await db.get<Sale>('sales', sale.id);
    assert.equal(product?.stock, 4);
    assert.equal(current?.total_amount, 1000);
  });

  it('keeps the original total on a metadata-only edit', async () => {
    const sale = await checkoutSale({
      checkoutId: 'meta',
      items: plainItem(1),
      paymentMethod: 'unpaid',
      eventMode: false,
    });
    const items = await saleItemsFor(sale.id);
    const unchanged = [
      {
        line_id: items[0].line_id,
        product_id: items[0].product_id,
        product_name: items[0].product_name,
        product_price: items[0].product_price,
        quantity: items[0].quantity,
        removed_ingredients: items[0].removed_ingredients || [],
      },
    ];
    const plan = planSaleEdit(items, unchanged, unchanged);
    assert.equal(plan.kind, 'metadata');
    const updated = await updateSaleMeta({
      saleId: sale.id,
      customerName: 'Ana',
      kdsOrder: {
        id: 'kds-meta',
        sale_number: sale.sale_number,
        items: [],
        total: sale.total_amount,
        status: 'pending',
        created_at: sale.created_at,
      },
      writeLocalKds: false,
    });
    assert.equal(updated.total_amount, 1000);
    assert.equal(updated.customer_name, 'Ana');
  });

  it('resends a sale with line, product and combo fields without a second sale', async () => {
    const settings = await db.get<AppSettings>('app_settings', 'default');
    await db.put('app_settings', {
      ...settings!,
      kds_mode: 'local',
    });
    const sale = await checkoutSale({
      checkoutId: 'resend',
      items: toCheckoutItems([
        {
          product_id: 'prod-plain',
          product_name: 'Gaseosa',
          product_price: 1000,
          production_cost: 400,
          quantity: 1,
          category: 'bebidas',
          combo_name: 'Combo',
          combo_instance_id: 'combo-1',
          combo_slot_index: 0,
          combo_unit_price: 1500,
        },
      ]),
      paymentMethod: 'unpaid',
      eventMode: false,
    });
    const items = await saleItemsFor(sale.id);
    const payload = buildSaleKdsPayload(sale, items);
    assert.equal(payload.items[0]?.line_id, items[0]?.line_id);
    assert.equal(payload.items[0]?.product_id, 'prod-plain');
    assert.equal(payload.items[0]?.combo_instance_id, 'combo-1');
    assert.equal(payload.items[0]?.combo_slot_index, 0);
    assert.equal(payload.items[0]?.combo_unit_price, 1500);
    assert.equal(payload.items[0]?.category, 'bebidas');

    const first = await resendSaleToKds(sale, items);
    const stored = await db.get<Sale>('sales', sale.id);
    const second = await resendSaleToKds(stored!, items);
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    const orders = await db.getAll<KDSOrder>('kds_orders');
    const sales = await db.getAll<Sale>('sales');
    const product = await db.get<Product>('products', 'prod-plain');
    assert.equal(orders.length, 1);
    assert.equal(orders[0]?.items[0]?.line_id, items[0]?.line_id);
    assert.equal(orders[0]?.items[0]?.combo_slot_index, 0);
    assert.equal(sales.length, 1);
    assert.equal(product?.stock, 4);
  });

  it('retries a server edit with PUT only after a rejected fetch or HTTP failure', async () => {
    const sale = await checkoutSale({
      checkoutId: 'server-edit',
      items: plainItem(1),
      paymentMethod: 'unpaid',
      eventMode: false,
    });
    const items = await saleItemsFor(sale.id);
    await applySaleEdit({
      saleId: sale.id,
      items: [
        {
          line_id: items[0].line_id!,
          product_id: 'prod-plain',
          product_name: 'Gaseosa',
          product_price: 1000,
          production_cost: 400,
          quantity: 2,
          category: 'bebidas',
        },
      ],
      kdsOrder: {
        id: 'kds-server',
        sale_number: sale.sale_number,
        items: [],
        total: 2000,
        status: 'pending',
        created_at: sale.created_at,
      },
    });

    const payload = {
      items: [],
      total: 2000,
      scheduled_time: null,
      customer_name: null,
      order_type: null,
      delivery_address: null,
    };
    const rejected = await putKdsOrderEdit(
      'http://kds.test',
      'kds-server',
      payload,
      async () => {
        throw new Error('network');
      }
    );
    assert.equal(rejected, false);

    const methods: string[] = [];
    const httpFailed = await putKdsOrderEdit(
      'http://kds.test',
      'kds-server',
      payload,
      async (_url, init) => {
        methods.push(String(init?.method));
        return new Response('no', { status: 500 });
      }
    );
    assert.equal(httpFailed, false);

    const retried = await putKdsOrderEdit(
      'http://kds.test',
      'kds-server',
      payload,
      async (_url, init) => {
        methods.push(String(init?.method));
        return new Response('{}', { status: 200 });
      }
    );
    assert.equal(retried, true);
    assert.deepEqual(methods, ['PUT', 'PUT']);

    const product = await db.get<Product>('products', 'prod-plain');
    const current = await db.get<Sale>('sales', sale.id);
    const sales = await db.getAll<Sale>('sales');
    const movements = await db.getAll('cash_movements');
    assert.equal(product?.stock, 3);
    assert.equal(current?.total_amount, 2000);
    assert.equal(current?.payment_method, 'unpaid');
    assert.equal(current?.kds_sync, 'pending');
    assert.equal(sales.length, 1);
    assert.equal(movements.length, 0);
  });

  it('shows confirmed drawer counts after cash checkout and unpaid settlement', async () => {
    let memory = await readConfirmedDrawerQuantities();
    await checkoutSale({
      checkoutId: 'cash-1',
      items: plainItem(1),
      paymentMethod: 'cash',
      cashReceived: 1000,
      billHistory: [1000],
      changeBreakdown: [],
      eventMode: false,
    });
    memory = await readConfirmedDrawerQuantities();
    assert.equal(memory[1000], 1);

    const unpaid = await checkoutSale({
      checkoutId: 'unpaid-cash',
      items: plainItem(1),
      paymentMethod: 'unpaid',
      eventMode: false,
    });
    await settleUnpaidSale({
      saleId: unpaid.id,
      paymentMethod: 'cash',
      cashReceived: 1000,
      billHistory: [1000],
      changeBreakdown: [],
    });
    const stale = { ...memory };
    memory = await readConfirmedDrawerQuantities();
    assert.equal(stale[1000], 1);
    assert.equal(memory[1000], 2);

    const pos = readFileSync(new URL('../src/components/POSView.tsx', import.meta.url), 'utf8');
    const salesView = readFileSync(
      new URL('../src/components/SalesView.tsx', import.meta.url),
      'utf8'
    );
    assert.match(pos, /paymentMethod === 'cash'[\s\S]*refreshCashDrawer/);
    assert.match(pos, /settleUnpaidSale[\s\S]*refreshCashDrawer/);
    assert.match(salesView, /settleUnpaidSale[\s\S]*refreshCashDrawer/);
  });

  it('keeps the previous database when an import record only has an id', async () => {
    await assert.rejects(
      db.importData(
        JSON.stringify({
          products: [{ id: 'only-id' }],
          sales: [],
          sale_items: [],
          cash_drawer: [],
          cash_movements: [],
          logo_config: [],
        })
      )
    );
    const products = await db.getAll<Product>('products');
    assert.equal(products.length, 1);
    assert.equal(products[0]?.id, 'prod-plain');
  });

  it('does not infer missing, duplicate or unknown line ids when saving an edit', async () => {
    const sale = await checkoutSale({
      checkoutId: 'no-infer',
      items: [
        ...plainItem(1),
        ...toCheckoutItems([
          {
            product_id: 'prod-plain',
            product_name: 'Gaseosa',
            product_price: 1000,
            production_cost: 400,
            quantity: 1,
            category: 'bebidas',
          },
        ]),
      ],
      paymentMethod: 'unpaid',
      eventMode: false,
    });
    const items = await saleItemsFor(sale.id);
    assert.equal(items.length, 2);
    const [first, second] = items;
    assert.ok(first.line_id && second.line_id);

    const cases: Array<string | undefined> = [undefined, 'bad', first.line_id];
    for (const lineId of cases) {
      const originalItems = [
        {
          line_id: first.line_id,
          product_id: first.product_id,
          product_name: first.product_name,
          product_price: first.product_price,
          quantity: first.quantity,
          removed_ingredients: [],
        },
        {
          line_id: lineId,
          product_id: second.product_id,
          product_name: second.product_name,
          product_price: second.product_price,
          quantity: second.quantity,
          removed_ingredients: [],
        },
      ];
      const modalItems = originalItems.map((item, index) =>
        index === 1 ? { ...item, quantity: 2 } : { ...item }
      );
      const plan = planSaleEdit(items, modalItems, originalItems);
      assert.equal(plan.kind, 'rejected');
    }

    const duplicateOriginal = [
      {
        line_id: first.line_id,
        product_id: first.product_id,
        product_name: first.product_name,
        product_price: first.product_price,
        quantity: 1,
        removed_ingredients: [],
      },
      {
        line_id: first.line_id,
        product_id: second.product_id,
        product_name: second.product_name,
        product_price: second.product_price,
        quantity: 1,
        removed_ingredients: [],
      },
    ];
    const afterDelete = planSaleEdit(
      items,
      [duplicateOriginal[0]],
      duplicateOriginal
    );
    assert.equal(afterDelete.kind, 'rejected');

    const product = await db.get<Product>('products', 'prod-plain');
    const current = await db.get<Sale>('sales', sale.id);
    assert.equal(product?.stock, 3);
    assert.equal(current?.total_amount, 2000);

    const pos = readFileSync(new URL('../src/components/POSView.tsx', import.meta.url), 'utf8');
    assert.doesNotMatch(pos, /attachSaleLineIds/);
    assert.match(pos, /planSaleEdit\(saleItems, editModalItems, editOriginalItems\)/);
  });

  it('allows a legacy metadata edit and rejects a legacy quantity change', async () => {
    const sale = await checkoutSale({
      checkoutId: 'legacy-meta',
      items: plainItem(1),
      paymentMethod: 'unpaid',
      eventMode: false,
    });
    const items = await saleItemsFor(sale.id);
    const originalItems = [
      {
        product_name: items[0].product_name,
        product_price: items[0].product_price,
        quantity: items[0].quantity,
        removed_ingredients: items[0].removed_ingredients || [],
      },
    ];
    const metadata = planSaleEdit(items, originalItems, originalItems);
    assert.equal(metadata.kind, 'metadata');
    const updated = await updateSaleMeta({
      saleId: sale.id,
      customerName: 'Luis',
      kdsOrder: {
        id: 'kds-legacy',
        sale_number: sale.sale_number,
        items: originalItems,
        total: sale.total_amount,
        status: 'pending',
        created_at: sale.created_at,
      },
      writeLocalKds: false,
    });
    assert.equal(updated.total_amount, 1000);
    assert.equal(updated.customer_name, 'Luis');

    const changed = planSaleEdit(
      items,
      [{ ...originalItems[0], quantity: 2 }],
      originalItems
    );
    assert.equal(changed.kind, 'rejected');
    const product = await db.get<Product>('products', 'prod-plain');
    const current = await db.get<Sale>('sales', sale.id);
    assert.equal(product?.stock, 4);
    assert.equal(current?.total_amount, 1000);
  });

  it('keeps a committed quantity when a stale KDS order only changes the name', async () => {
    const sale = await checkoutSale({
      checkoutId: 'stale-meta',
      items: plainItem(1),
      paymentMethod: 'unpaid',
      eventMode: false,
    });
    const originalItems = await saleItemsFor(sale.id);
    await applySaleEdit({
      saleId: sale.id,
      items: [
        {
          line_id: originalItems[0].line_id!,
          product_id: 'prod-plain',
          product_name: 'Gaseosa',
          product_price: 1000,
          production_cost: 400,
          quantity: 2,
          category: 'bebidas',
        },
      ],
    });
    const savedItems = await saleItemsFor(sale.id);
    const saved = await db.get<Sale>('sales', sale.id);
    const staleOrder = [
      {
        line_id: savedItems[0].line_id,
        product_id: savedItems[0].product_id,
        product_name: savedItems[0].product_name,
        product_price: savedItems[0].product_price,
        quantity: 1,
        removed_ingredients: [],
      },
    ];
    const metadata = planSaleEdit(savedItems, staleOrder, staleOrder);
    assert.equal(metadata.kind, 'metadata');
    await updateSaleMeta({
      saleId: sale.id,
      customerName: 'Ana',
      kdsOrder: {
        id: 'kds-stale',
        sale_number: sale.sale_number,
        items: savedItems.map((item) => ({
          line_id: item.line_id,
          product_id: item.product_id,
          product_name: item.product_name,
          product_price: item.product_price,
          quantity: item.quantity,
          removed_ingredients: item.removed_ingredients || [],
        })),
        total: saved!.total_amount,
        status: 'pending',
        created_at: sale.created_at,
      },
      writeLocalKds: false,
    });
    const payload = buildSaleKdsPayload(
      (await db.get<Sale>('sales', sale.id))!,
      await saleItemsFor(sale.id)
    );
    const product = await db.get<Product>('products', 'prod-plain');
    const current = await db.get<Sale>('sales', sale.id);
    const items = await saleItemsFor(sale.id);
    assert.equal(product?.stock, 3);
    assert.equal(current?.total_amount, 2000);
    assert.equal(current?.customer_name, 'Ana');
    assert.equal(items[0]?.quantity, 2);
    assert.equal(payload.items[0]?.quantity, 2);
    assert.equal(payload.total, 2000);

    const changed = planSaleEdit(
      items,
      [{ ...staleOrder[0], quantity: 3 }],
      staleOrder
    );
    assert.equal(changed.kind, 'rejected');
    assert.equal((await db.get<Product>('products', 'prod-plain'))?.stock, 3);
    assert.equal((await db.get<Sale>('sales', sale.id))?.total_amount, 2000);
  });

  it('does not report success or POST again when the order id is missing', async () => {
    const settings = await db.get<AppSettings>('app_settings', 'default');
    await db.put('app_settings', {
      ...settings!,
      kds_mode: 'server',
      kds_url: 'http://kds.test',
    });
    const sale = await checkoutSale({
      checkoutId: 'missing-id',
      items: plainItem(1),
      paymentMethod: 'unpaid',
      eventMode: false,
    });
    const items = await saleItemsFor(sale.id);
    const methods: string[] = [];
    const fetchImpl: typeof fetch = async (_url, init) => {
      methods.push(String(init?.method));
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };
    const first = await resendSaleToKds(sale, items, fetchImpl);
    const second = await resendSaleToKds(sale, items, fetchImpl);
    const stored = await db.get<Sale>('sales', sale.id);
    assert.equal(first.ok, false);
    assert.equal(second.ok, false);
    assert.deepEqual(methods, ['POST']);
    assert.equal(stored?.kds_sync, 'uncertain');
    assert.equal(stored?.kds_order_id, undefined);
    assert.equal(stored?.kds_post_without_id, true);
  });

  it('trims order ids and treats a blank id as a missing-id POST', async () => {
    assert.equal(usableKdsOrderId('   '), undefined);
    assert.equal(usableKdsOrderId(''), undefined);
    assert.equal(usableKdsOrderId('  kds-1  '), 'kds-1');

    const settings = await db.get<AppSettings>('app_settings', 'default');
    await db.put('app_settings', {
      ...settings!,
      kds_mode: 'server',
      kds_url: 'http://kds.test',
    });
    const sale = await checkoutSale({
      checkoutId: 'blank-id',
      items: plainItem(1),
      paymentMethod: 'unpaid',
      eventMode: false,
    });
    const items = await saleItemsFor(sale.id);
    const methods: string[] = [];
    const fetchImpl: typeof fetch = async (_url, init) => {
      methods.push(String(init?.method));
      return new Response(JSON.stringify({ order: { id: '   ' } }), {
        status: 200,
      });
    };
    const first = await resendSaleToKds(sale, items, fetchImpl);
    const second = await resendSaleToKds(sale, items, fetchImpl);
    const stored = await db.get<Sale>('sales', sale.id);
    assert.equal(first.ok, false);
    assert.equal(second.ok, false);
    assert.deepEqual(methods, ['POST']);
    assert.equal(stored?.kds_sync, 'uncertain');
    assert.equal(stored?.kds_order_id, undefined);
    assert.equal(stored?.kds_post_without_id, true);

    const padded = await checkoutSale({
      checkoutId: 'padded-id',
      items: plainItem(1),
      paymentMethod: 'unpaid',
      eventMode: false,
    });
    const paddedItems = await saleItemsFor(padded.id);
    const paddedMethods: string[] = [];
    const paddedUrls: string[] = [];
    const paddedFetch: typeof fetch = async (url, init) => {
      paddedMethods.push(String(init?.method));
      paddedUrls.push(String(url));
      if (init?.method === 'POST') {
        return new Response(JSON.stringify({ id: '  kds-trim  ' }), {
          status: 200,
        });
      }
      return new Response('{}', { status: 200 });
    };
    const paddedFirst = await resendSaleToKds(padded, paddedItems, paddedFetch);
    const paddedStored = await db.get<Sale>('sales', padded.id);
    const paddedSecond = await resendSaleToKds(padded, paddedItems, paddedFetch);
    assert.equal(paddedFirst.ok, true);
    assert.equal(paddedSecond.ok, true);
    assert.equal(paddedStored?.kds_order_id, 'kds-trim');
    assert.deepEqual(paddedMethods, ['POST', 'PUT']);
    assert.equal(paddedUrls[1], 'http://kds.test/api/orders/kds-trim');

    const storedBlank = await checkoutSale({
      checkoutId: 'stored-blank-id',
      items: plainItem(1),
      paymentMethod: 'unpaid',
      eventMode: false,
    });
    await db.put('sales', { ...storedBlank, kds_order_id: '   ' });
    const storedBlankItems = await saleItemsFor(storedBlank.id);
    const storedBlankMethods: string[] = [];
    const storedBlankFetch: typeof fetch = async (_url, init) => {
      storedBlankMethods.push(String(init?.method));
      return new Response(JSON.stringify({ order: { id: 'kds-new' } }), {
        status: 200,
      });
    };
    const storedBlankResult = await resendSaleToKds(
      storedBlank,
      storedBlankItems,
      storedBlankFetch
    );
    assert.equal(storedBlankResult.ok, false);
    assert.deepEqual(storedBlankMethods, []);
  });

  it('builds the POS kitchen payload from the current stored fields after clears', async () => {
    const sale = await checkoutSale({
      checkoutId: 'cleared-fields',
      items: plainItem(1),
      paymentMethod: 'unpaid',
      eventMode: false,
      scheduledTime: '2027-01-01T20:30:00.000Z',
      customerName: 'Ana',
      orderType: 'delivery',
      deliveryAddress: 'Calle 1',
    });
    await updateSaleMeta({
      saleId: sale.id,
      scheduledTime: null,
      customerName: null,
      orderType: 'delivery',
      deliveryAddress: 'Calle 1',
    });
    await assert.rejects(
      updateSaleMeta({
        saleId: sale.id,
        orderType: 'delivery',
        deliveryAddress: null,
      })
    );
    const payload = await buildCurrentSaleKdsPayload(sale.id);
    assert.equal(payload?.scheduled_time, null);
    assert.equal(payload?.customer_name, null);
    assert.equal(payload?.order_type, 'delivery');
    assert.equal(payload?.delivery_address, 'Calle 1');
  });

  it('rereads the sale so a later resend uses PUT, including concurrent sends', async () => {
    const settings = await db.get<AppSettings>('app_settings', 'default');
    await db.put('app_settings', {
      ...settings!,
      kds_mode: 'server',
      kds_url: 'http://kds.test',
    });
    const sale = await checkoutSale({
      checkoutId: 'resend-server',
      items: plainItem(1),
      paymentMethod: 'unpaid',
      eventMode: false,
    });
    const items = await saleItemsFor(sale.id);
    const stale = { ...sale };
    delete stale.kds_order_id;

    const methods: string[] = [];
    const fetchImpl: typeof fetch = async (_url, init) => {
      methods.push(String(init?.method));
      if (init?.method === 'POST') {
        return new Response(JSON.stringify({ order: { id: 'kds-posted' } }), {
          status: 200,
        });
      }
      return new Response('{}', { status: 200 });
    };

    const first = await resendSaleToKds(stale, items, fetchImpl);
    const second = await resendSaleToKds(stale, items, fetchImpl);
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    assert.deepEqual(methods, ['POST', 'PUT']);
    const stored = await db.get<Sale>('sales', sale.id);
    assert.equal(stored?.kds_order_id, 'kds-posted');

    const concurrentSale = await checkoutSale({
      checkoutId: 'resend-concurrent',
      items: plainItem(1),
      paymentMethod: 'unpaid',
      eventMode: false,
    });
    const concurrentItems = await saleItemsFor(concurrentSale.id);
    const concurrentMethods: string[] = [];
    let releasePost: (() => void) | undefined;
    const concurrentFetch: typeof fetch = async (_url, init) => {
      concurrentMethods.push(String(init?.method));
      if (init?.method === 'POST') {
        await new Promise<void>((resolve) => {
          releasePost = resolve;
        });
        return new Response(JSON.stringify({ id: 'kds-concurrent' }), {
          status: 200,
        });
      }
      return new Response('{}', { status: 200 });
    };
    const pending = Promise.all([
      resendSaleToKds(concurrentSale, concurrentItems, concurrentFetch),
      resendSaleToKds(concurrentSale, concurrentItems, concurrentFetch),
    ]);
    for (let attempt = 0; attempt < 50 && !releasePost; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(typeof releasePost, 'function');
    releasePost?.();
    const results = await pending;
    assert.equal(results.every((result) => result.ok), true);
    assert.deepEqual(concurrentMethods, ['POST', 'PUT']);
    const concurrentStored = await db.get<Sale>('sales', concurrentSale.id);
    assert.equal(concurrentStored?.kds_order_id, 'kds-concurrent');
    const sales = await db.getAll<Sale>('sales');
    const product = await db.get<Product>('products', 'prod-plain');
    assert.equal(sales.length, 2);
    assert.equal(product?.stock, 3);
  });

  it('keeps the previous database when required import fields are missing', async () => {
    const base = {
      products: [],
      sales: [],
      sale_items: [],
      cash_drawer: [],
      cash_movements: [],
      logo_config: [],
    };
    const incomplete = [
      { ...base, logo_config: [{ id: 'logo' }] },
      { ...base, app_settings: [{ id: 'default' }] },
      {
        ...base,
        cash_drawer: [{ id: 'bill', denomination: 1000, quantity: 1 }],
      },
      {
        ...base,
        combos: [
          {
            id: 'combo',
            name: 'Combo',
            price_type: 'fixed',
            active: true,
            created_at: '2026-01-01T00:00:00.000Z',
            updated_at: '2026-01-01T00:00:00.000Z',
            slots: [{ id: 'slot' }],
          },
        ],
      },
      {
        ...base,
        kds_orders: [
          {
            id: 'kds',
            sale_number: '1',
            total: 1000,
            status: 'pending',
            created_at: '2026-01-01T00:00:00.000Z',
            items: [{ product_name: 'Gaseosa' }],
          },
        ],
      },
    ];
    for (const payload of incomplete) {
      await assert.rejects(db.importData(JSON.stringify(payload)));
    }
    const products = await db.getAll<Product>('products');
    assert.equal(products.length, 1);
    assert.equal(products[0]?.id, 'prod-plain');
  });

  it('keeps a busy tab cache and an unrelated origin cache until every client accepts', () => {
    const names = [
      'ssb-pos-app-v1.3.7',
      'ssb-pos-app-v1.3.8',
      'other-app-cache',
    ];
    assert.deepEqual(
      oldSsbCachesToDelete(names, 'ssb-pos-app-v1.3.8', false),
      []
    );
    assert.deepEqual(
      oldSsbCachesToDelete(names, 'ssb-pos-app-v1.3.8', true),
      ['ssb-pos-app-v1.3.7']
    );

    const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
    const settings = readFileSync(
      new URL('../src/components/SettingsView.tsx', import.meta.url),
      'utf8'
    );
    const main = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8');
    const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    assert.match(sw, /name\.startsWith\(CACHE_PREFIX\)/);
    assert.match(sw, /clients\.matchAll/);
    assert.match(sw, /acceptedClients/);
    assert.doesNotMatch(settings, /caches\.delete/);
    assert.doesNotMatch(settings, /unregister/);
    assert.match(settings, /requestAppUpdateReload/);
    assert.match(main, /requestAppUpdateReload/);
    assert.match(app, /acceptAppUpdateAndReload/);
  });

  it('lists every built lazy chunk in the service worker precache', () => {
    const swPath = new URL('../dist/sw.js', import.meta.url);
    if (!existsSync(swPath)) return;
    const sw = readFileSync(swPath, 'utf8');
    const assetsDir = new URL('../dist/assets/', import.meta.url);
    const assets = readdirSync(assetsDir).filter(
      (name) => name.endsWith('.js') || name.endsWith('.css')
    );
    assert.ok(assets.length > 1);
    for (const asset of assets) {
      const listed = new RegExp(asset.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      if (/^chart-.*\.js$/.test(asset)) {
        assert.doesNotMatch(sw, listed);
        continue;
      }
      assert.match(sw, listed);
    }
  });
});
