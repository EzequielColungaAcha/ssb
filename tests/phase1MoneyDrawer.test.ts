import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { db, type AppSettings, type CashDrawer, type Sale } from '../src/lib/indexeddb.ts';
import { patchAppSettings } from '../src/lib/indexeddb.ts';
import {
  checkoutSale,
  closeCashDrawer,
  setBillQuantity,
  setDrawerWriteFaultForTests,
  settleUnpaidSale,
  toCheckoutItems,
  adjustBillQuantity,
} from '../src/lib/saleCheckout.ts';
import { findOptimalChange } from '../src/lib/cashChange.ts';
import { isPosBusy, setPosBusyState } from '../src/lib/posBusy.ts';
import { resetTestDatabase, seedCatalog } from './helpers/idb.ts';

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

async function drawerQty(denomination: number): Promise<number> {
  const rows = await db.getAllByIndex<CashDrawer>(
    'cash_drawer',
    'denomination',
    denomination
  );
  return rows[0]?.quantity ?? 0;
}

describe('phase 1 money, drawer and numbering', () => {
  beforeEach(async () => {
    setDrawerWriteFaultForTests(null);
    setPosBusyState({ cartOpen: false, checkoutBusy: false });
    await resetTestDatabase();
    await seedCatalog({ productStock: 20 });
  });

  it('aborts a stale change breakdown and leaves sale, stock and drawer intact', async () => {
    await db.put('cash_drawer', {
      id: 'bill-100',
      denomination: 100,
      quantity: 1,
      updated_at: new Date().toISOString(),
    } satisfies CashDrawer);
    await assert.rejects(
      checkoutSale({
        checkoutId: 'stale-change',
        items: plainItem(2, 100),
        paymentMethod: 'cash',
        cashReceived: 200,
        billHistory: [200],
        changeBreakdown: [{ bill_value: 100, quantity: 1 }],
        eventMode: false,
      })
    );
    const sales = await db.getAll<Sale>('sales');
    const product = await db.get<{ stock: number }>('products', 'prod-plain');
    assert.equal(sales.length, 0);
    assert.equal(product?.stock, 20);
    assert.equal(await drawerQty(100), 1);
    assert.equal(await drawerQty(200), 0);
  });

  it('records exact cash payment with empty change', async () => {
    const sale = await checkoutSale({
      checkoutId: 'exact-cash',
      items: plainItem(1, 100),
      paymentMethod: 'cash',
      cashReceived: 100,
      billHistory: [100],
      changeBreakdown: [],
      eventMode: false,
    });
    assert.equal(sale.total_amount, 100);
    assert.equal(sale.change_given, 0);
    await assert.rejects(
      checkoutSale({
        checkoutId: 'need-change',
        items: plainItem(1, 100),
        paymentMethod: 'cash',
        cashReceived: 200,
        billHistory: [200],
        changeBreakdown: [],
        eventMode: false,
      })
    );
  });

  it('settles a pending sale only when received minus given equals the total', async () => {
    const sale = await checkoutSale({
      checkoutId: 'pending-cash',
      items: plainItem(1, 100),
      paymentMethod: 'unpaid',
      eventMode: false,
    });
    await db.put('cash_drawer', {
      id: 'bill-20',
      denomination: 20,
      quantity: 3,
      updated_at: new Date().toISOString(),
    } satisfies CashDrawer);
    await db.put('cash_drawer', {
      id: 'bill-50',
      denomination: 50,
      quantity: 1,
      updated_at: new Date().toISOString(),
    } satisfies CashDrawer);
    const breakdown = findOptimalChange(60, [
      { denomination: 50, quantity: 1 },
      { denomination: 20, quantity: 3 },
    ]);
    assert.deepEqual(breakdown, [{ bill_value: 20, quantity: 3 }]);
    const settled = await settleUnpaidSale({
      saleId: sale.id,
      paymentMethod: 'cash',
      cashReceived: 160,
      billHistory: [100, 50, 10],
      changeBreakdown: breakdown || [],
    });
    assert.equal(settled.change_given, 60);
    assert.equal(await drawerQty(20), 0);
    assert.equal(await drawerQty(50), 2);
  });

  it('rolls back a drawer close when the movement write fails', async () => {
    await setBillQuantity(100, 2);
    const before = await drawerQty(100);
    const movementsBefore = (await db.getAll('cash_movements')).length;
    setDrawerWriteFaultForTests(() => {
      throw new Error('fallo inyectado');
    });
    await assert.rejects(closeCashDrawer());
    setDrawerWriteFaultForTests(null);
    assert.equal(await drawerQty(100), before);
    assert.equal((await db.getAll('cash_movements')).length, movementsBefore);
  });

  it('keeps both rapid drawer adjustments', async () => {
    await setBillQuantity(50, 1);
    await Promise.all([adjustBillQuantity(50, 1), adjustBillQuantity(50, 1)]);
    assert.equal(await drawerQty(50), 3);
  });

  it('does not lose next_sale_number when settings are patched during checkout', async () => {
    await checkoutSale({
      checkoutId: 'num-1',
      items: plainItem(1),
      paymentMethod: 'online',
      eventMode: false,
    });
    const afterFirst = await db.get<AppSettings>('app_settings', 'default');
    await Promise.all([
      patchAppSettings({ update_url: 'https://example.test/version.json' }),
      checkoutSale({
        checkoutId: 'num-2',
        items: plainItem(1),
        paymentMethod: 'online',
        eventMode: false,
      }),
    ]);
    const settings = await db.get<AppSettings>('app_settings', 'default');
    const sales = await db.getAll<Sale>('sales');
    const numbers = sales.map((sale) => sale.sale_number).sort();
    assert.equal(new Set(numbers).size, 2);
    assert.equal(settings?.update_url, 'https://example.test/version.json');
    assert.ok((settings?.next_sale_number || 0) > (afterFirst?.next_sale_number || 0));
  });

  it('keeps POS busy while the cart stays open across a state refresh', () => {
    setPosBusyState({ cartOpen: true, checkoutBusy: false });
    assert.equal(isPosBusy(), true);
    setPosBusyState({ cartOpen: true, checkoutBusy: false });
    assert.equal(isPosBusy(), true);
    setPosBusyState({ cartOpen: true, checkoutBusy: true });
    assert.equal(isPosBusy(), true);
    setPosBusyState({ cartOpen: false, checkoutBusy: false });
    assert.equal(isPosBusy(), false);
  });
});
