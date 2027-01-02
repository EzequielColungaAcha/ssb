import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, it } from 'node:test';
import {
  db,
  type CashMovement,
  type PriceHistoryEntry,
  type KDSOrder,
  type Product,
  type Sale,
} from '../src/lib/indexeddb.ts';
import {
  EXPORT_WARN_BYTES,
  exportBusinessData,
  salesFingerprint,
} from '../src/lib/dataBackup.ts';
import { cashDuePesos } from '../src/lib/money.ts';
import {
  pricePartsFromComboSelections,
  resolveComboUnitPrice,
} from '../src/lib/pricing.ts';
import { saveProductWithRecipe } from '../src/lib/productSave.ts';
import { saveMateriaPrimaUpdate } from '../src/lib/materiaPrimaSave.ts';
import {
  checkoutSale,
  settleUnpaidSale,
  toCheckoutItems,
  updateSaleMeta,
} from '../src/lib/saleCheckout.ts';
import {
  countFulfillableCopies,
  snapshotFromCatalog,
} from '../src/lib/saleStock.ts';
import {
  applyGroupedIngredientToggle,
  groupedIngredientIndexes,
} from '../src/lib/kdsIngredientEdit.ts';
import { editSaleTotal } from '../src/lib/editSaleTotal.ts';
import { queryCashMovementsPage } from '../src/lib/cashMovementsPage.ts';
import { bumpCatalogEpoch, readCatalogEpoch } from '../src/lib/catalogEpoch.ts';
import { resetTestDatabase, seedCatalog } from './helpers/idb.ts';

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

describe('correcciones de código 1.3.9', () => {
  beforeEach(async () => {
    await resetTestDatabase();
    await seedCatalog({ productStock: 5, usesRecipe: true, recipeStock: 3 });
  });

  it('aborta la importación confirmada si entra una venta después', async () => {
    const exported = await db.exportData();
    assert.ok(exported);
    const fingerprint = salesFingerprint(await db.getAll<Sale>('sales'));
    await checkoutSale({
      checkoutId: 'after-confirm',
      items: plainItem(),
      paymentMethod: 'card',
    });
    await assert.rejects(
      db.importData(exported.parts.join(''), {
        confirmReplaceNewer: true,
        confirmedSalesFingerprint: fingerprint,
      }),
      /cambiaron después de la confirmación/
    );
    assert.equal((await db.getAll<Sale>('sales')).length, 1);
  });

  it('aborta la importación si se liquida una venta sin pago y conserva el cobro', async () => {
    const sale = await checkoutSale({
      checkoutId: 'unpaid-keep',
      items: plainItem(1000.4),
      paymentMethod: 'unpaid',
    });
    await db.put('cash_drawer', {
      id: 'bill-1000',
      denomination: 1000,
      quantity: 1,
      updated_at: new Date().toISOString(),
    });
    const exported = await db.exportData();
    assert.ok(exported);
    const fingerprint = salesFingerprint(await db.getAll<Sale>('sales'));
    await settleUnpaidSale({
      saleId: sale.id,
      paymentMethod: 'cash',
      cashReceived: 2000,
      billHistory: [2000],
      changeBreakdown: [{ bill_value: 1000, quantity: 1 }],
    });
    await assert.rejects(
      db.importData(exported.parts.join(''), {
        confirmReplaceNewer: true,
        confirmedSalesFingerprint: fingerprint,
      }),
      /cambiaron después de la confirmación/
    );
    const stored = await db.get<Sale>('sales', sale.id);
    assert.equal(stored?.payment_method, 'cash');
    assert.equal(stored?.cash_due, 1000);
    const movements = await db.getAll<CashMovement>('cash_movements');
    assert.equal(movements.some((row) => row.sale_id === sale.id), true);
  });

  it('conserva un descuento concurrente y aplica solo la diferencia editada', async () => {
    const product = (await db.get<Product>('products', 'prod-plain'))!;
    await checkoutSale({
      checkoutId: 'stock-race',
      items: plainItem(),
      paymentMethod: 'card',
    });
    await saveProductWithRecipe({
      product: { ...product, name: 'Gaseosa' },
      recipe: null,
      stockEdit: { openedStock: 5, editedStock: 5, edited: false },
    });
    assert.equal((await db.get<Product>('products', 'prod-plain'))?.stock, 4);

    await saveProductWithRecipe({
      product: { ...product, stock: 7 },
      recipe: null,
      stockEdit: { openedStock: 5, editedStock: 7, edited: true },
    });
    assert.equal((await db.get<Product>('products', 'prod-plain'))?.stock, 6);
  });

  it('recalcula el costo de materia prima en una transacción', async () => {
    await saveMateriaPrimaUpdate('mp-carne', { cost_per_unit: 250 });
    const burger = await db.get<Product>('products', 'prod-burger');
    assert.equal(burger?.production_cost, 250);
    const history = await db.getAll<PriceHistoryEntry>('price_history');
    assert.equal(
      history.some(
        (row) =>
          row.entity_id === 'mp-carne' &&
          row.field === 'cost_per_unit' &&
          row.new_value === 250
      ),
      true
    );
    assert.equal(
      history.some(
        (row) =>
          row.entity_id === 'prod-burger' &&
          row.field === 'production_cost' &&
          row.new_value === 250
      ),
      true
    );
  });

  it('cambia el precio del combo al cambiar un extra', () => {
    const products = [{ id: 'a', production_cost: 100 }];
    const one = pricePartsFromComboSelections(
      [
        {
          productId: 'a',
          productPrice: 800,
          variableIngredients: [{ quantity: 1, unit_price: 25.5 }],
        },
      ],
      products
    );
    const two = pricePartsFromComboSelections(
      [
        {
          productId: 'a',
          productPrice: 800,
          variableIngredients: [{ quantity: 2, unit_price: 25.5 }],
        },
      ],
      products
    );
    assert.equal(
      resolveComboUnitPrice({ price_type: 'fixed', fixed_price: 800 }, one),
      825.5
    );
    assert.equal(
      resolveComboUnitPrice({ price_type: 'fixed', fixed_price: 800 }, two),
      851
    );
  });

  it('limita el stock del combo por materia prima compartida', async () => {
    const now = new Date().toISOString();
    await db.put('products', {
      id: 'prod-fries',
      name: 'Papas',
      price: 1500,
      category: 'papas fritas',
      stock: 0,
      active: true,
      production_cost: 100,
      uses_materia_prima: true,
      created_at: now,
      updated_at: now,
    });
    await db.put('product_materia_prima', {
      id: 'link-fries',
      product_id: 'prod-fries',
      materia_prima_id: 'mp-carne',
      quantity: 1,
      removable: false,
      created_at: now,
    });
    const snapshot = snapshotFromCatalog(
      await db.getAll('products'),
      await db.getAll('materia_prima'),
      new Map([
        ['prod-burger', await db.getAllByIndex('product_materia_prima', 'product_id', 'prod-burger')],
        ['prod-fries', await db.getAllByIndex('product_materia_prima', 'product_id', 'prod-fries')],
      ])
    );
    const units = countFulfillableCopies(
      [
        { productId: 'prod-burger', quantity: 1 },
        { productId: 'prod-fries', quantity: 1 },
      ],
      [],
      snapshot
    );
    assert.equal(units, 1);
  });

  it('aplica la edición agrupada de ingredientes a todas las instancias', () => {
    const items = [
      {
        product_name: 'Burger',
        combo_name: 'Combo',
        combo_instance_id: 'c1',
        removed_ingredients: [] as string[],
      },
      {
        product_name: 'Burger',
        combo_name: 'Combo',
        combo_instance_id: 'c2',
        removed_ingredients: [] as string[],
      },
    ];
    const next = applyGroupedIngredientToggle(items, 0, 'Cebolla');
    assert.deepEqual(next[0].removed_ingredients, ['Cebolla']);
    assert.deepEqual(next[1].removed_ingredients, ['Cebolla']);
  });

  it('suma el delivery al total de edición', () => {
    assert.equal(
      editSaleTotal(
        [
          {
            product_name: 'Gaseosa',
            product_price: 1000,
            quantity: 1,
          },
        ],
        500
      ),
      1500
    );
  });

  it('compara la liquidación contra cash_due', () => {
    assert.equal(cashDuePesos(1000.4), 1000);
    const salesView = readFileSync(
      new URL('../src/components/SalesView.tsx', import.meta.url),
      'utf8'
    );
    const posView = readFileSync(
      new URL('../src/components/POSView.tsx', import.meta.url),
      'utf8'
    );
    assert.equal(salesView.includes('A cobrar:'), true);
    assert.equal(posView.includes('A cobrar:'), true);
    assert.equal(
      posView.includes(
        'cashDuePesos(kdsUnpaidSales[kdsMarkingPaid].total_amount)'
      ),
      true
    );
  });

  it('pagina movimientos de caja filtrando todo el historial', async () => {
    const start = Date.now();
    await db.put('cash_movements', {
      id: 'closing-old',
      movement_type: 'cash_closing',
      created_at: new Date(start).toISOString(),
    });
    for (let index = 0; index < 60; index++) {
      await db.put('cash_movements', {
        id: `later-${index}`,
        movement_type: 'manual_add',
        created_at: new Date(start + (index + 1) * 1000).toISOString(),
      });
    }
    const page = await queryCashMovementsPage({
      page: 1,
      pageSize: 50,
      movementType: 'cash_closing',
    });
    assert.equal(page.matchedCount, 1);
    assert.equal(page.movements.length, 1);
    assert.equal(page.movements[0]?.id, 'closing-old');
  });

  it('carga estadísticas sin useSales y el gráfico usa el cálculo hecho', () => {
    const metrics = readFileSync(
      new URL('../src/components/MetricsView.tsx', import.meta.url),
      'utf8'
    );
    const chart = readFileSync(
      new URL('../src/components/SalesChart.tsx', import.meta.url),
      'utf8'
    );
    assert.equal(metrics.includes('useSales'), false);
    assert.equal(metrics.includes("getAllByIndex<Sale>('sales', 'completed_at')"), true);
    assert.equal(chart.includes('calculateFilteredMetrics'), false);
    assert.equal(chart.includes('saleRevenue.get(sale.id)'), true);
  });

  it('marca el epoch propio después de cobrar', async () => {
    const before = readCatalogEpoch();
    await checkoutSale({
      checkoutId: 'epoch-own',
      items: plainItem(),
      paymentMethod: 'card',
    });
    assert.ok(readCatalogEpoch() > before);
    const posView = readFileSync(
      new URL('../src/components/POSView.tsx', import.meta.url),
      'utf8'
    );
    assert.equal(posView.includes('catalogEpochSeen.current = readCatalogEpoch()'), true);
    const completeFinally = posView.slice(
      posView.indexOf('Error al completar la venta'),
      posView.indexOf('Send order without payment')
    );
    assert.equal(completeFinally.includes('refreshCatalogIfChanged()'), false);
    bumpCatalogEpoch();
  });

  it('exporta en partes y avisa el tamaño antes de armar el archivo', async () => {
    const product = (await db.get<Product>('products', 'prod-plain'))!;
    await db.put('products', {
      ...product,
      description: 'x'.repeat(EXPORT_WARN_BYTES),
    });
    let asked = 0;
    let assembled = false;
    const cancelled = await exportBusinessData(db, () => {
      assembled = true;
    }, {
      confirmLargeExport: (sizeBytes) => {
        asked = sizeBytes;
        assert.equal(assembled, false);
        return false;
      },
    });
    assert.equal(cancelled, null);
    assert.ok(asked >= EXPORT_WARN_BYTES);

    const source = readFileSync(
      new URL('../src/lib/dataBackup.ts', import.meta.url),
      'utf8'
    );
    assert.equal(source.includes('chunks.join'), false);
    const exported = await db.exportData();
    assert.ok(exported);
    assert.equal(
      exported.sizeBytes,
      exported.parts.reduce((sum, part) => sum + part.length, 0)
    );
  });

  it('rechaza una dirección vacía sin cambiar cocina ni venta', async () => {
    const sale = await checkoutSale({
      checkoutId: 'address-empty',
      items: plainItem(),
      paymentMethod: 'card',
      orderType: 'delivery',
      deliveryAddress: 'Calle 1',
    });
    const order: KDSOrder = {
      id: 'kds-address',
      sale_number: sale.sale_number,
      items: [
        {
          product_name: 'Gaseosa',
          quantity: 1,
          product_price: 1000,
        },
      ],
      total: sale.total_amount,
      status: 'pending',
      order_type: 'delivery',
      delivery_address: 'Calle 1',
      created_at: new Date().toISOString(),
    };
    await db.put('kds_orders', order);
    await assert.rejects(
      updateSaleMeta({
        saleId: sale.id,
        deliveryAddress: '   ',
        orderType: 'delivery',
        kdsOrder: order,
        writeLocalKds: true,
        rereadLocalKds: true,
        preserveKdsSync: true,
      }),
      /dirección de entrega es obligatoria/
    );
    assert.equal((await db.get<Sale>('sales', sale.id))?.delivery_address, 'Calle 1');
    assert.equal(
      (await db.get<KDSOrder>('kds_orders', order.id))?.delivery_address,
      'Calle 1'
    );
  });

  it('guarda la dirección local en el pedido y en la venta', async () => {
    const sale = await checkoutSale({
      checkoutId: 'address-save',
      items: plainItem(),
      paymentMethod: 'card',
      orderType: 'delivery',
      deliveryAddress: 'Calle 1',
    });
    const order: KDSOrder = {
      id: 'kds-address-save',
      sale_number: sale.sale_number,
      items: [
        {
          product_name: 'Gaseosa',
          quantity: 1,
          product_price: 1000,
        },
      ],
      total: sale.total_amount,
      status: 'pending',
      order_type: 'delivery',
      delivery_address: 'Calle 1',
      created_at: new Date().toISOString(),
    };
    await db.put('kds_orders', order);
    await updateSaleMeta({
      saleId: sale.id,
      deliveryAddress: ' Calle 2 ',
      orderType: 'delivery',
      kdsOrder: { ...order, items: [], delivery_address: 'Calle vieja' },
      writeLocalKds: true,
      rereadLocalKds: true,
      preserveKdsSync: true,
    });
    const storedSale = await db.get<Sale>('sales', sale.id);
    const storedOrder = await db.get<KDSOrder>('kds_orders', order.id);
    assert.equal(storedSale?.delivery_address, 'Calle 2');
    assert.equal(storedOrder?.delivery_address, 'Calle 2');
    assert.equal(storedOrder?.items.length, 1);
  });

  it('agrupa combos viejos por slots al editar ingredientes', () => {
    const items = [
      {
        product_name: 'Burger',
        combo_name: 'Combo',
        combo_slot_index: 0,
        removed_ingredients: [] as string[],
      },
      {
        product_name: 'Papas',
        combo_name: 'Combo',
        combo_slot_index: 1,
        removed_ingredients: [] as string[],
      },
      {
        product_name: 'Burger',
        combo_name: 'Combo',
        combo_slot_index: 0,
        removed_ingredients: [] as string[],
      },
      {
        product_name: 'Papas',
        combo_name: 'Combo',
        combo_slot_index: 1,
        removed_ingredients: [] as string[],
      },
    ];
    assert.deepEqual(groupedIngredientIndexes(items, 0), [0, 2]);
    const next = applyGroupedIngredientToggle(items, 0, 'Cebolla');
    assert.deepEqual(next[0].removed_ingredients, ['Cebolla']);
    assert.deepEqual(next[2].removed_ingredients, ['Cebolla']);
    assert.deepEqual(next[1].removed_ingredients, []);
    assert.deepEqual(next[3].removed_ingredients, []);
  });

  it('cuenta 600000 unidades de combo sin cortar la búsqueda', async () => {
    const product = (await db.get<Product>('products', 'prod-plain'))!;
    await db.put('products', { ...product, stock: 600000 });
    const snapshot = snapshotFromCatalog(
      await db.getAll('products'),
      await db.getAll('materia_prima'),
      new Map()
    );
    assert.equal(
      countFulfillableCopies(
        [{ productId: 'prod-plain', quantity: 1 }],
        [],
        snapshot
      ),
      600000
    );
  });

  it('redondea el costo de materia prima al centavo', async () => {
    await saveMateriaPrimaUpdate('mp-carne', { cost_per_unit: 10.555 });
    assert.equal(
      (await db.get('materia_prima', 'mp-carne'))?.cost_per_unit,
      10.56
    );
    assert.equal(
      (await db.get<Product>('products', 'prod-burger'))?.production_cost,
      10.56
    );
  });

  it('rechaza un markup en cero y conserva el precio anterior', async () => {
    const burger = (await db.get<Product>('products', 'prod-burger'))!;
    await db.put('products', {
      ...burger,
      price_type: 'markup',
      markup_percent: 50,
      price: 200,
      production_cost: 100,
    });
    await assert.rejects(
      saveMateriaPrimaUpdate('mp-carne', { cost_per_unit: 0 }),
      /precio debe ser mayor a 0/
    );
    assert.equal(
      (await db.get<{ cost_per_unit: number }>('materia_prima', 'mp-carne'))
        ?.cost_per_unit,
      100
    );
    const stored = await db.get<Product>('products', 'prod-burger');
    assert.equal(stored?.production_cost, 100);
    assert.equal(stored?.price, 200);
  });
});
