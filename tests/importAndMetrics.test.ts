import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { db, type Product, type Sale, type SaleItem } from '../src/lib/indexeddb.ts';
import { calculateFilteredMetrics } from '../src/lib/metricsCalc.ts';
import { isRemoteVersionNewer } from '../src/lib/versionCompare.ts';
import { resolveDateRange } from '../src/lib/dateFilter.ts';
import { resetTestDatabase, seedCatalog } from './helpers/idb.ts';

describe('import, metrics, version and statistics day', () => {
  beforeEach(async () => {
    await resetTestDatabase();
    await seedCatalog({ productStock: 5 });
  });

  it('keeps the previous database when the import file is invalid', async () => {
    await assert.rejects(db.importData('{'));
    const products = await db.getAll<Product>('products');
    assert.equal(products.length, 1);
    assert.equal(products[0]?.id, 'prod-plain');
  });

  it('keeps the previous database when import aborts mid-write', async () => {
    const payload = {
      products: [
        {
          id: 'dup',
          name: 'A',
          price: 1,
          category: 'bebidas',
          stock: 1,
          active: true,
          production_cost: 1,
          uses_materia_prima: false,
          created_at: '2026-01-01T00:00:00.000Z',
          updated_at: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'dup',
          name: 'B',
          price: 1,
          category: 'bebidas',
          stock: 1,
          active: true,
          production_cost: 1,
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
    };
    await assert.rejects(db.importData(JSON.stringify(payload)));
    const products = await db.getAll<Product>('products');
    assert.equal(products[0]?.id, 'prod-plain');
  });

  it('shrinks metrics sales when a product filter is active', () => {
    const sales: Sale[] = [
      {
        id: 's1',
        sale_number: '1',
        total_amount: 1000,
        payment_method: 'online',
        completed_at: '2026-01-01T12:00:00.000Z',
        created_at: '2026-01-01T12:00:00.000Z',
      },
      {
        id: 's2',
        sale_number: '2',
        total_amount: 5000,
        payment_method: 'online',
        completed_at: '2026-01-01T13:00:00.000Z',
        created_at: '2026-01-01T13:00:00.000Z',
      },
    ];
    const saleItems: SaleItem[] = [
      {
        id: 'i1',
        sale_id: 's1',
        product_id: 'prod-plain',
        product_name: 'Gaseosa',
        product_price: 1000,
        production_cost: 400,
        quantity: 1,
        subtotal: 1000,
        created_at: '2026-01-01T12:00:00.000Z',
      },
      {
        id: 'i2',
        sale_id: 's2',
        product_id: 'prod-burger',
        product_name: 'Burger',
        product_price: 5000,
        production_cost: 100,
        quantity: 1,
        subtotal: 5000,
        created_at: '2026-01-01T13:00:00.000Z',
      },
    ];
    const result = calculateFilteredMetrics({
      sales,
      saleItems,
      products: [],
      categoryFilter: 'all',
      productFilter: 'prod-plain',
    });
    assert.equal(result.filteredSales.length, 1);
    assert.equal(result.filteredSales[0]?.id, 's1');
    assert.equal(result.revenue, 1000);
  });

  it('treats only a newer remote version as an update', () => {
    assert.equal(isRemoteVersionNewer('1.3.8', '1.3.7'), true);
    assert.equal(isRemoteVersionNewer('1.3.7', '1.3.7'), false);
    assert.equal(isRemoteVersionNewer('1.3.6', '1.3.7'), false);
  });

  it('keeps the statistics day from 08:00 to 08:00', () => {
    const range = resolveDateRange({
      dateFilter: 'today',
      startDate: '',
      endDate: '',
      specificDate: '',
    });
    assert.ok(range);
    assert.equal(range.start.getHours(), 8);
    assert.equal(range.end.getHours(), 8);
  });
});
