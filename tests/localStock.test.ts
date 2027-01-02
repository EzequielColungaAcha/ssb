import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { MateriaPrima, Product } from '../src/lib/indexeddb.ts';
import {
  applyMateriaDeductions,
  applyProductDeductions,
} from '../src/lib/localStock.ts';

const now = '2027-01-01T00:00:00.000Z';

function product(id: string, stock: number): Product {
  return {
    id,
    name: id,
    category: 'bebidas',
    stock,
    price: 1000,
    production_cost: 500,
    uses_materia_prima: false,
    active: true,
    created_at: now,
    updated_at: now,
  };
}

function materia(id: string, stock: number): MateriaPrima {
  return {
    id,
    name: id,
    unit: 'units',
    stock,
    cost_per_unit: 1,
    created_at: now,
    updated_at: now,
  };
}

describe('local stock deductions', () => {
  it('keeps untouched product references and subtracts only sold rows', () => {
    const kept = product('keep', 8);
    const sold = product('sold', 5);
    const next = applyProductDeductions([kept, sold], {
      event_mode: false,
      products: [{ product_id: 'sold', quantity: 2 }],
      materia_prima: [],
    });
    assert.equal(next[0], kept);
    assert.equal(next[1].stock, 3);
    assert.notEqual(next[1], sold);
  });

  it('keeps untouched materia prima references', () => {
    const kept = materia('keep', 10);
    const sold = materia('sold', 6);
    const next = applyMateriaDeductions([kept, sold], {
      event_mode: false,
      products: [],
      materia_prima: [{ materia_prima_id: 'sold', quantity: 1 }],
    });
    assert.equal(next[0], kept);
    assert.equal(next[1].stock, 5);
  });
});
