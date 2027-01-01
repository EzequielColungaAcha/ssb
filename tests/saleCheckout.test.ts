import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { db, type CashDrawer, type Sale, type SaleItem } from '../src/lib/indexeddb.ts';
import {
  applySaleEdit,
  checkoutSale,
  settleUnpaidSale,
  toCheckoutItems,
} from '../src/lib/saleCheckout.ts';
import { cartProductQuantity } from '../src/lib/saleStock.ts';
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

describe('checkout and sale edits', () => {
  beforeEach(async () => {
    await resetTestDatabase();
    await seedCatalog({ productStock: 5, usesRecipe: true, recipeStock: 3 });
  });

  it('deducts non-recipe product stock once', async () => {
    await checkoutSale({
      checkoutId: 'c1',
      items: plainItem(1),
      paymentMethod: 'online',
      eventMode: false,
    });
    const product = await db.get<{ stock: number }>('products', 'prod-plain');
    assert.equal(product?.stock, 4);
  });

  it('sells a recipe product with stock 0 when materia prima is available', async () => {
    await checkoutSale({
      checkoutId: 'c-recipe',
      items: toCheckoutItems([
        {
          product_id: 'prod-burger',
          product_name: 'Burger',
          product_price: 5000,
          production_cost: 100,
          quantity: 1,
          category: 'hamburguesas',
        },
      ]),
      paymentMethod: 'card',
      eventMode: false,
    });
    const recipe = await db.get<{ stock: number }>('products', 'prod-burger');
    const materia = await db.get<{ stock: number }>('materia_prima', 'mp-carne');
    assert.equal(recipe?.stock, 0);
    assert.equal(materia?.stock, 2);
  });

  it('rolls back when product stock is insufficient', async () => {
    await assert.rejects(
      checkoutSale({
        checkoutId: 'c-low',
        items: plainItem(9),
        paymentMethod: 'cash',
        cashReceived: 9000,
        billHistory: [10000],
        eventMode: false,
      })
    );
    const sales = await db.getAll<Sale>('sales');
    const movements = await db.getAll('cash_movements');
    const product = await db.get<{ stock: number }>('products', 'prod-plain');
    assert.equal(sales.length, 0);
    assert.equal(movements.length, 0);
    assert.equal(product?.stock, 5);
  });

  it('rolls back when materia prima is insufficient', async () => {
    await assert.rejects(
      checkoutSale({
        checkoutId: 'c-mp',
        items: toCheckoutItems([
          {
            product_id: 'prod-burger',
            product_name: 'Burger',
            product_price: 5000,
            production_cost: 100,
            quantity: 4,
            category: 'hamburguesas',
          },
        ]),
        paymentMethod: 'online',
        eventMode: false,
      })
    );
    const sales = await db.getAll<Sale>('sales');
    const materia = await db.get<{ stock: number }>('materia_prima', 'mp-carne');
    assert.equal(sales.length, 0);
    assert.equal(materia?.stock, 3);
  });

  it('rejects a second checkout of the same attempt', async () => {
    const input = {
      checkoutId: 'same-attempt',
      items: plainItem(1),
      paymentMethod: 'online' as const,
      eventMode: false,
    };
    await checkoutSale(input);
    await assert.rejects(checkoutSale(input));
    const sales = await db.getAll<Sale>('sales');
    assert.equal(sales.length, 1);
  });

  it('does not move cash twice when settling an unpaid sale again', async () => {
    const sale = await checkoutSale({
      checkoutId: 'unpaid-1',
      items: plainItem(1),
      paymentMethod: 'unpaid',
      eventMode: false,
    });
    await db.put('cash_drawer', {
      id: 'bill-1000',
      denomination: 1000,
      quantity: 0,
      updated_at: new Date().toISOString(),
    } satisfies CashDrawer);
    await settleUnpaidSale({
      saleId: sale.id,
      paymentMethod: 'cash',
      cashReceived: 1000,
      billHistory: [1000],
      changeBreakdown: [],
    });
    const afterFirst = await db.getAllByIndex<CashDrawer>(
      'cash_drawer',
      'denomination',
      1000
    );
    await assert.rejects(
      settleUnpaidSale({
        saleId: sale.id,
        paymentMethod: 'cash',
        cashReceived: 1000,
        billHistory: [1000],
        changeBreakdown: [],
      })
    );
    const afterSecond = await db.getAllByIndex<CashDrawer>(
      'cash_drawer',
      'denomination',
      1000
    );
    assert.equal(afterFirst[0]?.quantity, 1);
    assert.equal(afterSecond[0]?.quantity, 1);
  });

  it('sums quantities of the same product across cart lines', () => {
    assert.equal(
      cartProductQuantity(
        [
          { productId: 'prod-plain', quantity: 1 },
          { productId: 'prod-plain', quantity: 2 },
        ],
        'prod-plain'
      ),
      3
    );
  });

  it('assigns sale numbers from the counter', async () => {
    const first = await checkoutSale({
      checkoutId: 'n1',
      items: plainItem(1),
      paymentMethod: 'online',
      eventMode: false,
    });
    const second = await checkoutSale({
      checkoutId: 'n2',
      items: plainItem(1),
      paymentMethod: 'online',
      eventMode: false,
    });
    assert.equal(first.sale_number, '1');
    assert.equal(second.sale_number, '2');
  });

  it('adjusts stock when editing a sale that has the original deduction record', async () => {
    const sale = await checkoutSale({
      checkoutId: 'edit-1',
      items: plainItem(1),
      paymentMethod: 'unpaid',
      eventMode: false,
    });
    const items = await db.getAllByIndex<SaleItem>('sale_items', 'sale_id', sale.id);
    await applySaleEdit({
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
    });
    const product = await db.get<{ stock: number }>('products', 'prod-plain');
    const updated = await db.get<Sale>('sales', sale.id);
    assert.equal(product?.stock, 3);
    assert.equal(updated?.total_amount, 2000);
  });

  it('blocks quantity edits on a legacy sale without a deduction record', async () => {
    const now = new Date().toISOString();
    await db.put('sales', {
      id: 'legacy',
      sale_number: '9',
      total_amount: 1000,
      payment_method: 'unpaid',
      completed_at: now,
      created_at: now,
    });
    await db.put('sale_items', {
      id: 'legacy-item',
      sale_id: 'legacy',
      product_id: 'prod-plain',
      product_name: 'Gaseosa',
      product_price: 1000,
      production_cost: 400,
      quantity: 1,
      subtotal: 1000,
      created_at: now,
    });
    await assert.rejects(
      applySaleEdit({
        saleId: 'legacy',
        items: plainItem(2),
      })
    );
  });

  it('blocks a paid sale edit that changes the total', async () => {
    const sale = await checkoutSale({
      checkoutId: 'paid-edit',
      items: plainItem(1),
      paymentMethod: 'online',
      eventMode: false,
    });
    const items = await db.getAllByIndex<SaleItem>('sale_items', 'sale_id', sale.id);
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
    const product = await db.get<{ stock: number }>('products', 'prod-plain');
    const current = await db.get<Sale>('sales', sale.id);
    assert.equal(product?.stock, 4);
    assert.equal(current?.total_amount, 1000);
  });
});
