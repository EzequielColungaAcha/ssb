import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findOptimalChange } from '../src/lib/cashChange.ts';

const drawer = (rows: Array<[number, number]>) =>
  rows.map(([denomination, quantity]) => ({ denomination, quantity }));

describe('bounded change search', () => {
  it('gives three twenties when a fifty would block the change', () => {
    const result = findOptimalChange(
      60,
      drawer([
        [50, 1],
        [20, 3],
      ])
    );
    assert.deepEqual(result, [{ bill_value: 20, quantity: 3 }]);
  });

  it('returns an empty breakdown for exact payment', () => {
    assert.deepEqual(findOptimalChange(0, drawer([[10, 1]])), []);
  });

  it('returns null when the drawer cannot make the change', () => {
    assert.equal(findOptimalChange(10, drawer([[50, 1]])), null);
    assert.equal(findOptimalChange(60, drawer([[50, 1], [20, 2]])), null);
  });

  it('ignores zero-quantity denominations', () => {
    const result = findOptimalChange(
      40,
      drawer([
        [50, 0],
        [20, 2],
        [10, 0],
      ])
    );
    assert.deepEqual(result, [{ bill_value: 20, quantity: 2 }]);
  });

  it('uses the same breakdown for the same amount and stock', () => {
    const stock = drawer([
      [100, 1],
      [50, 1],
      [20, 3],
      [10, 2],
    ]);
    assert.deepEqual(findOptimalChange(60, stock), findOptimalChange(60, stock));
  });
});
