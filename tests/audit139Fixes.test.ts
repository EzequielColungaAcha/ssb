import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { db, type Sale } from '../src/lib/indexeddb.ts';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { cashDuePesos } from '../src/lib/money.ts';
import {
  pricePartsFromComboSelections,
  resolveComboPrice,
  resolveComboUnitPrice,
} from '../src/lib/pricing.ts';
import {
  applySaleEdit,
  checkoutSale,
  markSaleDelivered,
  settleUnpaidSale,
  toCheckoutItems,
} from '../src/lib/saleCheckout.ts';
import { availableRecipeStock, snapshotFromCatalog } from '../src/lib/saleStock.ts';
import { querySalesPage } from '../src/lib/salesPage.ts';
import { queryCashMovementsPage } from '../src/lib/cashMovementsPage.ts';
import { calculateFilteredMetrics } from '../src/lib/metricsCalc.ts';
import { proratedSaleItemRevenue } from '../src/lib/comboGroups.ts';
import { saveProductWithRecipe } from '../src/lib/productSave.ts';
import { sendSaleThroughQueue } from '../src/lib/kdsQueue.ts';
import { resetTestDatabase, seedCatalog } from './helpers/idb.ts';
import type { AppSettings, Product, SaleItem } from '../src/lib/indexeddb.ts';

function plainItem(price = 1000, quantity = 1) {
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

function recipeItem() {
  return toCheckoutItems([
    {
      product_id: 'prod-burger',
      product_name: 'Burger',
      product_price: 5000,
      production_cost: 100,
      quantity: 1,
      category: 'hamburguesas',
    },
  ]);
}

async function setEventMode(enabled: boolean) {
  const settings = (await db.get<AppSettings>('app_settings', 'default'))!;
  await db.put('app_settings', { ...settings, event_mode: enabled });
}

describe('auditoría 1.3.9', () => {
  beforeEach(async () => {
    await resetTestDatabase();
    await seedCatalog({ productStock: 5, usesRecipe: true, recipeStock: 3 });
  });

  it('cobra en efectivo el total redondeado al peso y deja el ingreso de catálogo', async () => {
    assert.equal(cashDuePesos(1428.57), 1429);
    assert.equal(cashDuePesos(1428.5), 1429);
    assert.equal(cashDuePesos(1428.49), 1428);

    await db.put('cash_drawer', {
      id: 'bill-1000',
      denomination: 1000,
      quantity: 1,
      updated_at: new Date().toISOString(),
    });

    const sale = await checkoutSale({
      checkoutId: 'cash-cents',
      items: plainItem(1000.4),
      paymentMethod: 'cash',
      cashReceived: 2000,
      billHistory: [2000],
      changeBreakdown: [{ bill_value: 1000, quantity: 1 }],
    });
    assert.equal(sale.total_amount, 1000.4);
    assert.equal(sale.cash_due, 1000);
    assert.equal(sale.change_given, 1000);
  });

  it('liquida una venta sin pago contra cash_due sin cambiar el total', async () => {
    const sale = await checkoutSale({
      checkoutId: 'unpaid-cents',
      items: plainItem(1000.4),
      paymentMethod: 'unpaid',
    });
    await db.put('cash_drawer', {
      id: 'bill-1000',
      denomination: 1000,
      quantity: 1,
      updated_at: new Date().toISOString(),
    });
    const settled = await settleUnpaidSale({
      saleId: sale.id,
      paymentMethod: 'cash',
      cashReceived: 2000,
      billHistory: [2000],
      changeBreakdown: [{ bill_value: 1000, quantity: 1 }],
    });
    assert.equal(settled.total_amount, 1000.4);
    assert.equal(settled.cash_due, 1000);
  });

  it('calcula el combo con extras y sin redondear la base a peso', () => {
    const products = [
      { id: 'a', production_cost: 100 },
      { id: 'b', production_cost: 50 },
    ];
    const selections = pricePartsFromComboSelections(
      [
        {
          productId: 'a',
          productPrice: 800,
          variableIngredients: [{ quantity: 1, unit_price: 25.5 }],
        },
        { productId: 'b', productPrice: 200.5 },
      ],
      products
    );
    assert.equal(
      resolveComboUnitPrice(
        { price_type: 'calculated', discount_type: 'fixed', discount_value: 100 },
        selections
      ),
      926
    );
    assert.equal(
      resolveComboUnitPrice(
        { price_type: 'calculated', discount_type: 'fixed', discount_value: 0 },
        selections
      ),
      1026
    );
    assert.equal(
      resolveComboUnitPrice(
        { price_type: 'fixed', fixed_price: 1000.5 },
        pricePartsFromComboSelections(
          [
            {
              productId: 'a',
              productPrice: 800,
              variableIngredients: [{ quantity: 1, unit_price: 50.25 }],
            },
          ],
          products
        )
      ),
      1050.75
    );
    const markupSelections = pricePartsFromComboSelections(
      [
        {
          productId: 'a',
          productPrice: 800,
          variableIngredients: [{ quantity: 1, unit_price: 10.5 }],
        },
      ],
      [{ id: 'a', production_cost: 840 }]
    );
    assert.equal(
      resolveComboPrice({ price_type: 'markup', markup_percent: 30 }, markupSelections),
      1200
    );
    assert.equal(
      resolveComboUnitPrice({ price_type: 'markup', markup_percent: 30 }, markupSelections),
      1210.5
    );
  });

  it('valida materia prima en modo evento y no la descuenta', async () => {
    await setEventMode(true);
    const sale = await checkoutSale({
      checkoutId: 'event-on',
      items: recipeItem(),
      paymentMethod: 'card',
    });
    const materia = await db.get<{ stock: number }>('materia_prima', 'mp-carne');
    assert.equal(materia?.stock, 3);
    assert.equal(sale.stock_deductions?.event_mode, true);
    assert.deepEqual(sale.stock_deductions?.materia_prima, []);

    await db.put('materia_prima', {
      ...(await db.get('materia_prima', 'mp-carne'))!,
      stock: 0,
    });
    await assert.rejects(
      checkoutSale({
        checkoutId: 'event-short',
        items: recipeItem(),
        paymentMethod: 'card',
      })
    );
  });

  it('la edición conserva el modo con el que se grabó la venta', async () => {
    const saleOff = await checkoutSale({
      checkoutId: 'edit-off',
      items: recipeItem(),
      paymentMethod: 'unpaid',
    });
    await setEventMode(true);
    const itemsOff = await db.getAllByIndex<{ line_id?: string; id: string }>(
      'sale_items',
      'sale_id',
      saleOff.id
    );
    await applySaleEdit({
      saleId: saleOff.id,
      items: recipeItem().map((item, index) => ({
        ...item,
        line_id: itemsOff[index].line_id || itemsOff[index].id,
      })),
    });
    assert.equal((await db.get<{ stock: number }>('materia_prima', 'mp-carne'))?.stock, 2);

    await resetTestDatabase();
    await seedCatalog({ productStock: 5, usesRecipe: true, recipeStock: 3 });
    await setEventMode(true);
    const saleOn = await checkoutSale({
      checkoutId: 'edit-on',
      items: recipeItem(),
      paymentMethod: 'unpaid',
    });
    await setEventMode(false);
    const itemsOn = await db.getAllByIndex<{ line_id?: string; id: string }>(
      'sale_items',
      'sale_id',
      saleOn.id
    );
    await applySaleEdit({
      saleId: saleOn.id,
      items: recipeItem().map((item, index) => ({
        ...item,
        line_id: itemsOn[index].line_id || itemsOn[index].id,
      })),
    });
    assert.equal((await db.get<{ stock: number }>('materia_prima', 'mp-carne'))?.stock, 3);
  });

  it('rechaza editar una venta pagada si cambia el total de catálogo', async () => {
    const sale = await checkoutSale({
      checkoutId: 'paid-edit',
      items: plainItem(1000),
      paymentMethod: 'card',
    });
    const items = await db.getAllByIndex<{ line_id?: string; id: string }>(
      'sale_items',
      'sale_id',
      sale.id
    );
    await assert.rejects(
      applySaleEdit({
        saleId: sale.id,
        items: [
          {
            line_id: items[0].line_id || items[0].id,
            product_id: 'prod-plain',
            product_name: 'Gaseosa',
            product_price: 1000,
            production_cost: 400,
            quantity: 2,
            category: 'bebidas',
          },
        ],
      })
    );
  });

  it('usa la cantidad default para el stock visible de la receta', async () => {
    const snapshot = snapshotFromCatalog(
      [
        {
          id: 'prod-burger',
          name: 'Burger',
          price: 5000,
          category: 'hamburguesas',
          stock: 0,
          active: true,
          production_cost: 100,
          uses_materia_prima: true,
          created_at: '',
          updated_at: '',
        },
      ],
      [
        {
          id: 'mp-carne',
          name: 'Carne',
          unit: 'units',
          stock: 3,
          cost_per_unit: 100,
          created_at: '',
          updated_at: '',
        },
      ],
      new Map([
        [
          'prod-burger',
          [
            {
              id: 'link',
              product_id: 'prod-burger',
              materia_prima_id: 'mp-carne',
              quantity: 1,
              removable: false,
              is_variable: true,
              min_quantity: 1,
              default_quantity: 2,
              max_quantity: 3,
              created_at: '',
            },
          ],
        ],
      ])
    );
    assert.equal(availableRecipeStock('prod-burger', snapshot), 1);
  });

  it('no combina sin pagar con un medio de pago', async () => {
    await checkoutSale({
      checkoutId: 'hist-unpaid',
      items: plainItem(),
      paymentMethod: 'unpaid',
    });
    const page = await querySalesPage({
      page: 0,
      pageSize: 10,
      filters: { paymentStatus: 'unpaid', paymentMethods: ['cash'] },
    });
    assert.equal(page.matched, 1);
  });

  it('marca como sincronizada una venta vieja que ya tiene id de cocina', async () => {
    const now = new Date().toISOString();
    await db.put('sales', {
      id: 'old-kds',
      sale_number: '40',
      total_amount: 1000,
      payment_method: 'card',
      kds_order_id: 'kds-1',
      completed_at: now,
      created_at: now,
    } satisfies Sale);
    db.close();
    await db.init();
    const sale = await db.get<Sale>('sales', 'old-kds');
    assert.equal(sale?.kds_sync, 'synced');
  });

  it('rechaza precios y stocks inválidos', async () => {
    const product = (await db.get<Product>('products', 'prod-plain'))!;
    await assert.rejects(
      saveProductWithRecipe({ product: { ...product, price: 0 }, recipe: null, price: 0 })
    );
    await assert.rejects(
      saveProductWithRecipe({
        product: { ...product, stock: -1 },
        recipe: null,
      })
    );
  });

  it('rechaza una copia sin ventas y una copia incompleta', async () => {
    await checkoutSale({
      checkoutId: 'keep-sale',
      items: plainItem(),
      paymentMethod: 'card',
    });
    const empty = {
      products: await db.getAll('products'),
      sales: [],
      sale_items: [],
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
    await assert.rejects(db.importData(JSON.stringify(empty)));
    assert.equal((await db.getAll('sales')).length, 1);

    await db.put('materia_prima', {
      id: 'mp-keep',
      name: 'Carne',
      unit: 'units',
      stock: 2,
      cost_per_unit: 10,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    const incomplete = {
      products: await db.getAll('products'),
      sales: await db.getAll('sales'),
      sale_items: await db.getAll('sale_items'),
      cash_drawer: [],
      cash_movements: [],
      logo_config: [],
    };
    await assert.rejects(
      db.importData(JSON.stringify(incomplete), { confirmReplaceNewer: true })
    );
    assert.equal((await db.getAll('materia_prima')).length, 2);
    assert.equal((await db.get<{ id: string }>('materia_prima', 'mp-keep'))?.id, 'mp-keep');
  });

  it('no crea una base al migrar y completa el esquema 12', async () => {
    const source = readFileSync(new URL('../recovery/recover.js', import.meta.url), 'utf8');
    const context = {
      indexedDB,
      document: {
        getElementById: () => ({ addEventListener() {}, textContent: '' }),
      },
      window: {} as { ssbRecovery?: { migrateBusiness: (name: string) => Promise<unknown> } },
      console,
    };
    vm.createContext(context);
    vm.runInContext(source, context);
    await assert.rejects(() => context.window.ssbRecovery!.migrateBusiness('POS_DB_missing_recover'));
    const listed = await indexedDB.databases();
    assert.equal(
      listed.some((row) => row.name === 'POS_DB_missing_recover'),
      false
    );

    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('POS_DB_recover_v10', 10);
      request.onupgradeneeded = () => {
        const database = request.result;
        database.createObjectStore('products', { keyPath: 'id' });
        const sales = database.createObjectStore('sales', { keyPath: 'id' });
        sales.createIndex('completed_at', 'completed_at');
        sales.createIndex('sale_number', 'sale_number', { unique: true });
        database.createObjectStore('sale_items', { keyPath: 'id' });
        database.createObjectStore('cash_drawer', { keyPath: 'id' });
        database.createObjectStore('cash_movements', { keyPath: 'id' });
        database.createObjectStore('app_settings', { keyPath: 'id' });
      };
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
      request.onerror = () => reject(request.error);
    });
    await context.window.ssbRecovery!.migrateBusiness('POS_DB_recover_v10');
    const upgraded = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('POS_DB_recover_v10');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    assert.equal(upgraded.version, 12);
    const sales = upgraded.transaction('sales').objectStore('sales');
    assert.equal(sales.indexNames.contains('checkout_id'), true);
    assert.equal(sales.indexNames.contains('kds_sync'), true);
    upgraded.close();
  });

  it('permite el reenvío manual después de 5 fallos', async () => {
    await db.put('app_settings', {
      ...((await db.get<AppSettings>('app_settings', 'default')) as AppSettings),
      kds_mode: 'server',
      kds_url: 'http://kds.test',
    });
    const sale = await checkoutSale({
      checkoutId: 'kds-manual',
      items: plainItem(),
      paymentMethod: 'card',
    });
    await db.put('sales', {
      ...sale,
      kds_sync: 'failed',
      kds_attempt_count: 5,
    });
    const automatic = await sendSaleThroughQueue(
      sale.id,
      (async () => new Response('{}', { status: 500 })) as typeof fetch,
      { automatic: true }
    );
    assert.equal(automatic.ok, false);
    const manual = await sendSaleThroughQueue(sale.id, (async () =>
      new Response(JSON.stringify({ id: 'order-manual' }), { status: 200 })) as typeof fetch);
    assert.equal(manual.ok, true);
    assert.equal((await db.get<Sale>('sales', sale.id))?.kds_order_id, 'order-manual');
  });

  it('marca delivered_at sin pisar el cobro', async () => {
    const sale = await checkoutSale({
      checkoutId: 'deliver-paid',
      items: plainItem(),
      paymentMethod: 'unpaid',
      orderType: 'delivery',
      deliveryAddress: 'Calle 1',
    });
    const settled = await settleUnpaidSale({
      saleId: sale.id,
      paymentMethod: 'card',
    });
    await markSaleDelivered(sale.id);
    const stored = await db.get<Sale>('sales', sale.id);
    assert.equal(stored?.payment_method, 'card');
    assert.equal(stored?.settled_at, settled.settled_at);
    assert.ok(stored?.delivered_at);
  });

  it('prorratea el combo en la ficha y cuenta el combo viejo una sola vez', async () => {
    const items: SaleItem[] = [
      {
        id: 'line-a',
        sale_id: 'sale-combo',
        product_id: 'a',
        product_name: 'Burger',
        product_price: 800,
        production_cost: 100,
        quantity: 1,
        subtotal: 1000,
        combo_name: 'Combo',
        combo_unit_price: 1000,
        created_at: '',
      },
      {
        id: 'line-b',
        sale_id: 'sale-combo',
        product_id: 'b',
        product_name: 'Papas',
        product_price: 200,
        production_cost: 50,
        quantity: 1,
        subtotal: 0,
        combo_name: 'Combo',
        combo_unit_price: 1000,
        created_at: '',
      },
    ];
    const shares = proratedSaleItemRevenue(items);
    assert.equal((shares.get('line-a') || 0) + (shares.get('line-b') || 0), 1000);
    assert.notEqual(shares.get('line-a'), 1000);
    const metrics = calculateFilteredMetrics({
      sales: [
        {
          id: 'sale-combo',
          sale_number: '1',
          total_amount: 1000,
          payment_method: 'card',
          completed_at: '2026-01-01T12:00:00.000Z',
          created_at: '2026-01-01T12:00:00.000Z',
        },
      ],
      saleItems: items,
      products: [],
      categoryFilter: 'all',
      productFilter: 'all',
    });
    assert.equal(metrics.revenue, 1000);
  });

  it('lista un movimiento de caja aunque haya más de 100 posteriores', async () => {
    const start = Date.now();
    for (let index = 0; index < 101; index++) {
      await db.put('cash_movements', {
        id: `mov-${index}`,
        movement_type: 'manual_add',
        created_at: new Date(start + index * 1000).toISOString(),
      });
    }
    await db.put('cash_movements', {
      id: 'closing-old',
      movement_type: 'cash_closing',
      created_at: new Date(start - 1000).toISOString(),
    });
    const page = await queryCashMovementsPage({
      page: 1,
      pageSize: 50,
      movementType: 'cash_closing',
    });
    assert.equal(page.matchedCount, 1);
    assert.equal(page.movements[0]?.id, 'closing-old');
  });
});
