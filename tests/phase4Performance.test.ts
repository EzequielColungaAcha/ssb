import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { db, type Sale, type SaleItem } from '../src/lib/indexeddb.ts';
import { checkoutSale } from '../src/lib/saleCheckout.ts';
import { querySalesPage } from '../src/lib/salesPage.ts';
import { queryCashMovementsPage } from '../src/lib/cashMovementsPage.ts';
import { listPendingKdsSales } from '../src/lib/saleCheckout.ts';
import { getTimeBucket } from '../src/lib/salesChartBuckets.ts';
import { formatPrice } from '../src/lib/utils.ts';
import { resetTestDatabase, seedCatalog } from './helpers/idb.ts';

describe('phase 4 reads, pages and formatters', () => {
  beforeEach(async () => {
    await resetTestDatabase();
    await seedCatalog({ productStock: 20 });
  });

  it('pages history without requiring the full sales array in the caller', async () => {
    const now = Date.now();
    for (let i = 1; i <= 45; i++) {
      const at = new Date(now - i * 60000).toISOString();
      const sale: Sale = {
        id: `sale-${i}`,
        sale_number: String(i),
        total_amount: 100,
        payment_method: 'online',
        completed_at: at,
        created_at: at,
      };
      await db.put('sales', sale);
    }
    const first = await querySalesPage({ page: 0, pageSize: 30 });
    const second = await querySalesPage({ page: 1, pageSize: 30 });
    assert.equal(first.rows.length, 30);
    assert.equal(second.rows.length, 15);
    assert.equal(first.matched, 45);
    assert.equal(first.rows[0].sale_number, '1');
  });

  it('reads a movements page and resolves sale numbers in a batch', async () => {
    const at = new Date().toISOString();
    await db.put('sales', {
      id: 'sale-1',
      sale_number: '77',
      total_amount: 100,
      payment_method: 'cash',
      completed_at: at,
      created_at: at,
    } satisfies Sale);
    await db.put('cash_movements', {
      id: 'mov-1',
      movement_type: 'sale',
      sale_id: 'sale-1',
      created_at: at,
    });
    const page = await queryCashMovementsPage({ pageSize: 100 });
    assert.equal(page.movements.length, 1);
    assert.equal(page.saleNumbers['sale-1'], '77');
  });

  it('finds pending kitchen sales through the sync index', async () => {
    const at = new Date().toISOString();
    await db.put('sales', {
      id: 'sale-pending',
      sale_number: '1',
      total_amount: 100,
      payment_method: 'online',
      kds_sync: 'pending',
      completed_at: at,
      created_at: at,
    } satisfies Sale);
    await db.put('sales', {
      id: 'sale-synced',
      sale_number: '2',
      total_amount: 100,
      payment_method: 'online',
      kds_sync: 'synced',
      completed_at: at,
      created_at: at,
    } satisfies Sale);
    const pending = await listPendingKdsSales();
    assert.deepEqual(
      pending.map((sale) => sale.id),
      ['sale-pending']
    );
  });

  it('checks out one product and leaves the other stock intact', async () => {
    await db.put('products', {
      id: 'prod-other',
      name: 'Otro',
      price: 500,
      category: 'bebidas',
      stock: 9,
      active: true,
      production_cost: 100,
      uses_materia_prima: false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    await checkoutSale({
      checkoutId: 'chk-1',
      items: [
        {
          line_id: 'line-1',
          product_id: 'prod-plain',
          product_name: 'Gaseosa',
          product_price: 1000,
          production_cost: 400,
          quantity: 1,
        },
      ],
      paymentMethod: 'online',
      eventMode: false,
    });
    const sold = await db.get<{ stock: number }>('products', 'prod-plain');
    const other = await db.get<{ stock: number }>('products', 'prod-other');
    assert.equal(sold?.stock, 19);
    assert.equal(other?.stock, 9);
  });

  it('keeps reused day labels identical to the previous formatter', () => {
    const date = new Date(2026, 11, 11, 15, 0, 0, 0);
    const bucket = getTimeBucket(date, 'day');
    assert.equal(
      bucket.label,
      date.toLocaleDateString('es-AR', { month: 'short', day: 'numeric' })
    );
    assert.equal(formatPrice(1000), '$1.000');
  });

  it('does not require sale items to exist before a dossier product is chosen', async () => {
    const items = await db.getAll<SaleItem>('sale_items');
    assert.equal(items.length, 0);
  });
});
