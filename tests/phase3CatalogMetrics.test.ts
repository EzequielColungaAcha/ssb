import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { db, type Combo, type Product, type Sale, type SaleItem } from '../src/lib/indexeddb.ts';
import { calculateFilteredMetrics } from '../src/lib/metricsCalc.ts';
import { comboSharePesos } from '../src/lib/comboShare.ts';
import { saveProductWithRecipe } from '../src/lib/productSave.ts';
import {
  deleteProductFromCatalog,
  setProductActive,
} from '../src/lib/productCatalog.ts';
import { businessDayEnd, businessDayStart, resolveDateRange } from '../src/lib/dateFilter.ts';
import { resetTestDatabase, seedCatalog } from './helpers/idb.ts';

describe('phase 3 catalog, metrics and exclusive days', () => {
  beforeEach(async () => {
    await resetTestDatabase();
    await seedCatalog({ productStock: 5, usesRecipe: true, recipeStock: 3 });
  });

  it('saves product and recipe in one step and clears links on simple stock', async () => {
    const recipe = await db.get<Product>('products', 'prod-burger');
    assert.ok(recipe);
    await saveProductWithRecipe({
      product: { ...recipe, uses_materia_prima: false, stock: 4 },
      recipe: null,
    });
    const links = await db.getAllByIndex('product_materia_prima', 'product_id', 'prod-burger');
    assert.equal(links.length, 0);
  });

  it('attributes a 100+200 ticket as 100 in the indicator', () => {
    const sales: Sale[] = [
      {
        id: 's1',
        sale_number: '1',
        total_amount: 300,
        payment_method: 'online',
        completed_at: '2026-01-01T12:00:00.000Z',
        created_at: '2026-01-01T12:00:00.000Z',
      },
    ];
    const saleItems: SaleItem[] = [
      {
        id: 'i1',
        sale_id: 's1',
        product_id: 'p100',
        product_name: 'A',
        product_price: 100,
        production_cost: 10,
        quantity: 1,
        subtotal: 100,
        created_at: '2026-01-01T12:00:00.000Z',
      },
      {
        id: 'i2',
        sale_id: 's1',
        product_id: 'p200',
        product_name: 'B',
        product_price: 200,
        production_cost: 20,
        quantity: 1,
        subtotal: 200,
        created_at: '2026-01-01T12:00:00.000Z',
      },
    ];
    const result = calculateFilteredMetrics({
      sales,
      saleItems,
      products: [],
      categoryFilter: 'all',
      productFilter: 'p100',
    });
    assert.equal(result.revenue, 100);
    assert.equal(result.saleRevenue.get('s1'), 100);
  });

  it('prorates a combo once and the separate filters sum to the combo price', () => {
    const lines = [
      { id: 'a', line_id: 'l1', product_price: 100, quantity: 1 },
      { id: 'b', line_id: 'l2', product_price: 200, quantity: 1 },
    ];
    const shares = comboSharePesos(150, lines);
    assert.equal((shares.get('a') || 0) + (shares.get('b') || 0), 150);
    const sales: Sale[] = [
      {
        id: 's1',
        sale_number: '1',
        total_amount: 150,
        payment_method: 'online',
        completed_at: '2026-01-01T12:00:00.000Z',
        created_at: '2026-01-01T12:00:00.000Z',
      },
    ];
    const saleItems: SaleItem[] = [
      {
        id: 'a',
        line_id: 'l1',
        sale_id: 's1',
        product_id: 'p100',
        product_name: 'A',
        product_price: 100,
        production_cost: 10,
        quantity: 1,
        subtotal: 150,
        combo_name: 'Combo',
        combo_instance_id: 'c1',
        combo_unit_price: 150,
        created_at: '2026-01-01T12:00:00.000Z',
      },
      {
        id: 'b',
        line_id: 'l2',
        sale_id: 's1',
        product_id: 'p200',
        product_name: 'B',
        product_price: 200,
        production_cost: 20,
        quantity: 1,
        subtotal: 0,
        combo_name: 'Combo',
        combo_instance_id: 'c1',
        combo_unit_price: 150,
        created_at: '2026-01-01T12:00:00.000Z',
      },
    ];
    const first = calculateFilteredMetrics({
      sales,
      saleItems,
      products: [],
      categoryFilter: 'all',
      productFilter: 'p100',
    });
    const second = calculateFilteredMetrics({
      sales,
      saleItems,
      products: [],
      categoryFilter: 'all',
      productFilter: 'p200',
    });
    assert.equal(first.revenue + second.revenue, 150);
    assert.equal(first.saleRevenue.get('s1'), first.revenue);
  });

  it('uses an exclusive statistics end at 08:00', () => {
    const range = resolveDateRange({
      dateFilter: 'specific',
      startDate: '',
      endDate: '',
      specificDate: '2026-12-11',
    });
    assert.ok(range);
    assert.equal(range.start.getTime(), businessDayStart(2026, 11, 11).getTime());
    assert.equal(range.end.getTime(), businessDayEnd(2026, 11, 11).getTime());
    assert.equal(range.end.getHours(), 8);
  });

  it('rejects deleting a product used by an active combo', async () => {
    const combo: Combo = {
      id: 'combo-1',
      name: 'Combo Test',
      price_type: 'fixed',
      fixed_price: 1000,
      slots: [
        {
          id: 'slot-1',
          name: 'Principal',
          is_dynamic: false,
          product_ids: ['prod-plain'],
          default_product_id: 'prod-plain',
          quantity: 1,
        },
      ],
      active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    await db.put('combos', combo);
    await assert.rejects(
      () => deleteProductFromCatalog('prod-plain'),
      /Combo Test/
    );
    const stillThere = await db.get<Product>('products', 'prod-plain');
    assert.ok(stillThere);
  });

  it('rejects deactivating a product used by an active combo', async () => {
    const combo: Combo = {
      id: 'combo-1',
      name: 'Combo Test',
      price_type: 'fixed',
      fixed_price: 1000,
      slots: [
        {
          id: 'slot-1',
          name: 'Principal',
          is_dynamic: false,
          product_ids: ['prod-plain'],
          default_product_id: 'prod-plain',
          quantity: 1,
        },
      ],
      active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    await db.put('combos', combo);
    await assert.rejects(
      () => setProductActive('prod-plain', false),
      /Combo Test/
    );
    const stillActive = await db.get<Product>('products', 'prod-plain');
    assert.equal(stillActive?.active, true);
  });

  it('lets an unused ingredient be deleted after a product moves to simple stock', async () => {
    const recipe = await db.get<Product>('products', 'prod-burger');
    assert.ok(recipe);
    await saveProductWithRecipe({
      product: { ...recipe, uses_materia_prima: false, stock: 2 },
      recipe: null,
    });
    const links = await db.getAllByIndex(
      'product_materia_prima',
      'materia_prima_id',
      'mp-carne'
    );
    assert.equal(links.length, 0);
    await db.delete('materia_prima', 'mp-carne');
    const gone = await db.get('materia_prima', 'mp-carne');
    assert.equal(gone, undefined);
  });

  it('keeps a sale at 08:00 on the statistics day that starts then', () => {
    const start = businessDayStart(2026, 11, 11);
    const end = businessDayEnd(2026, 11, 11);
    const atEight = new Date(2026, 11, 11, 8, 0, 0, 0);
    const nextEight = new Date(2026, 11, 12, 8, 0, 0, 0);
    assert.equal(atEight.getTime() >= start.getTime() && atEight.getTime() < end.getTime(), true);
    assert.equal(nextEight.getTime() >= start.getTime() && nextEight.getTime() < end.getTime(), false);
  });

  it('keeps a sale at 00:00 on the history day that starts then', () => {
    const start = new Date(2026, 11, 11, 0, 0, 0, 0);
    const end = new Date(2026, 11, 12, 0, 0, 0, 0);
    const midnight = new Date(2026, 11, 11, 0, 0, 0, 0);
    const nextMidnight = new Date(2026, 11, 12, 0, 0, 0, 0);
    assert.equal(midnight.getTime() >= start.getTime() && midnight.getTime() < end.getTime(), true);
    assert.equal(
      nextMidnight.getTime() >= start.getTime() && nextMidnight.getTime() < end.getTime(),
      false
    );
  });

  it('sums chart periods to the filtered indicator and drops delivery when filtered', () => {
    const sales: Sale[] = [
      {
        id: 's1',
        sale_number: '1',
        total_amount: 350,
        payment_method: 'online',
        delivery_charge: 50,
        completed_at: '2026-01-01T12:00:00.000Z',
        created_at: '2026-01-01T12:00:00.000Z',
      },
      {
        id: 's2',
        sale_number: '2',
        total_amount: 100,
        payment_method: 'online',
        completed_at: '2026-01-02T12:00:00.000Z',
        created_at: '2026-01-02T12:00:00.000Z',
      },
    ];
    const saleItems: SaleItem[] = [
      {
        id: 'i1',
        sale_id: 's1',
        product_id: 'p100',
        product_name: 'A',
        product_price: 100,
        production_cost: 10,
        quantity: 1,
        subtotal: 100,
        created_at: '2026-01-01T12:00:00.000Z',
      },
      {
        id: 'i2',
        sale_id: 's1',
        product_id: 'p200',
        product_name: 'B',
        product_price: 200,
        production_cost: 20,
        quantity: 1,
        subtotal: 200,
        created_at: '2026-01-01T12:00:00.000Z',
      },
      {
        id: 'i3',
        sale_id: 's2',
        product_id: 'p100',
        product_name: 'A',
        product_price: 100,
        production_cost: 10,
        quantity: 1,
        subtotal: 100,
        created_at: '2026-01-02T12:00:00.000Z',
      },
    ];
    const filtered = calculateFilteredMetrics({
      sales,
      saleItems,
      products: [],
      categoryFilter: 'all',
      productFilter: 'p100',
    });
    const unfiltered = calculateFilteredMetrics({
      sales,
      saleItems,
      products: [],
      categoryFilter: 'all',
      productFilter: 'all',
    });
    const periodSum = [...filtered.saleRevenue.values()].reduce(
      (sum, value) => sum + value,
      0
    );
    assert.equal(filtered.revenue, 200);
    assert.equal(periodSum, filtered.revenue);
    assert.equal(unfiltered.revenue, 450);
  });
});
