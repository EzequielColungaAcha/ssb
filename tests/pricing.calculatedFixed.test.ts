import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  calculatedFixedComboPriceIsSellable,
  defaultComboSelectionsFromSlots,
  isPositiveFiniteRoundedPrice,
  pricePartsFromComboSelections,
  resolveComboPrice,
} from '../src/lib/pricing.ts';

const products = [
  { id: 'burger', price: 1000, production_cost: 400 },
  { id: 'soda', price: 500, production_cost: 150 },
  { id: 'water', price: 200, production_cost: 50 },
];

const slots = [
  { default_product_id: 'burger', quantity: 1 },
  { default_product_id: 'soda', quantity: 1 },
];

describe('calculated fixed combo price', () => {
  it('accepts a rounded finite positive default price on save', () => {
    const selections = defaultComboSelectionsFromSlots(slots, products);
    const combo = {
      price_type: 'calculated' as const,
      discount_type: 'fixed' as const,
      discount_value: 200,
    };

    assert.equal(resolveComboPrice(combo, selections), 1300);
    assert.equal(calculatedFixedComboPriceIsSellable(combo, selections), true);
  });

  it('rejects a default price that rounds to zero after an excessive fixed discount', () => {
    const selections = defaultComboSelectionsFromSlots(slots, products);
    const combo = {
      price_type: 'calculated' as const,
      discount_type: 'fixed' as const,
      discount_value: 1500,
    };

    assert.equal(resolveComboPrice(combo, selections), 0);
    assert.equal(calculatedFixedComboPriceIsSellable(combo, selections), false);
  });

  it('rejects a current POS selection whose rounded price is not positive', () => {
    const currentSelection = pricePartsFromComboSelections(
      [
        { productId: 'burger', productPrice: 1000 },
        { productId: 'water', productPrice: 200 },
      ],
      products
    );
    const combo = {
      price_type: 'calculated' as const,
      discount_type: 'fixed' as const,
      discount_value: 1200,
    };

    assert.equal(resolveComboPrice(combo, currentSelection), 0);
    assert.equal(
      calculatedFixedComboPriceIsSellable(combo, currentSelection),
      false
    );
  });

  it('accepts a current POS selection that stays positive', () => {
    const currentSelection = pricePartsFromComboSelections(
      [
        { productId: 'burger', productPrice: 1000 },
        { productId: 'soda', productPrice: 500 },
      ],
      products
    );
    const combo = {
      price_type: 'calculated' as const,
      discount_type: 'fixed' as const,
      discount_value: 200,
    };

    assert.equal(
      calculatedFixedComboPriceIsSellable(combo, currentSelection),
      true
    );
  });

  it('rejects non-finite or sub-1 rounded prices', () => {
    assert.equal(isPositiveFiniteRoundedPrice(Number.NaN), false);
    assert.equal(isPositiveFiniteRoundedPrice(Number.POSITIVE_INFINITY), false);
    assert.equal(isPositiveFiniteRoundedPrice(0.4), false);
    assert.equal(isPositiveFiniteRoundedPrice(0.5), true);
    assert.equal(isPositiveFiniteRoundedPrice(1), true);
  });

  it('does not apply the positive-price rule to other combo types', () => {
    const selections = defaultComboSelectionsFromSlots(slots, products);

    assert.equal(
      calculatedFixedComboPriceIsSellable(
        { price_type: 'fixed', fixed_price: 0 },
        selections
      ),
      false
    );
    assert.equal(
      calculatedFixedComboPriceIsSellable(
        {
          price_type: 'markup',
          markup_percent: 50,
          discount_type: 'fixed',
          discount_value: 99999,
        },
        selections
      ),
      true
    );
    assert.equal(
      calculatedFixedComboPriceIsSellable(
        {
          price_type: 'calculated',
          discount_type: 'percentage',
          discount_value: 100,
        },
        selections
      ),
      true
    );
    assert.equal(
      resolveComboPrice(
        {
          price_type: 'calculated',
          discount_type: 'percentage',
          discount_value: 100,
        },
        selections
      ),
      0
    );
  });
});
