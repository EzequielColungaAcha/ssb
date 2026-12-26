import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyPriceTypeChange,
  keepLegacyPercentageDiscount,
} from '../src/lib/comboForm.ts';

const legacyForm = {
  name: 'Combo legacy',
  price_type: 'calculated' as const,
  discount_type: 'percentage' as const,
  discount_value: '15',
};

const legacyState = {
  legacyPercentageCombo: true,
  legacyPercentageValue: '15',
  convertToFixedAmount: false,
};

describe('legacy percentage combo radios', () => {
  it('keeps the legacy percentage when leaving calculated and coming back', () => {
    const toFixed = applyPriceTypeChange(legacyForm, 'fixed', legacyState);
    assert.equal(toFixed.form.price_type, 'fixed');
    assert.equal(toFixed.legacy.legacyPercentageCombo, true);
    assert.equal(toFixed.legacy.legacyPercentageValue, '15');

    const backFromFixed = applyPriceTypeChange(
      toFixed.form,
      'calculated',
      toFixed.legacy
    );
    assert.equal(backFromFixed.form.price_type, 'calculated');
    assert.equal(backFromFixed.form.discount_type, 'percentage');
    assert.equal(backFromFixed.form.discount_value, '15');
    assert.equal(backFromFixed.legacy.legacyPercentageCombo, true);
    assert.equal(
      keepLegacyPercentageDiscount(
        backFromFixed.form.price_type,
        backFromFixed.legacy.legacyPercentageCombo,
        backFromFixed.legacy.convertToFixedAmount
      ),
      true
    );

    const toMarkup = applyPriceTypeChange(legacyForm, 'markup', legacyState);
    const backFromMarkup = applyPriceTypeChange(
      toMarkup.form,
      'calculated',
      toMarkup.legacy
    );
    assert.equal(backFromMarkup.form.discount_type, 'percentage');
    assert.equal(backFromMarkup.form.discount_value, '15');
    assert.equal(backFromMarkup.legacy.legacyPercentageCombo, true);
  });

  it('does not convert until the conversion is explicit', () => {
    const converted = {
      ...legacyState,
      convertToFixedAmount: true,
    };
    assert.equal(
      keepLegacyPercentageDiscount('calculated', true, true),
      false
    );

    const leftCalculated = applyPriceTypeChange(
      { ...legacyForm, discount_type: 'fixed', discount_value: '' },
      'markup',
      converted
    );
    assert.equal(leftCalculated.legacy.legacyPercentageCombo, true);
    assert.equal(leftCalculated.legacy.convertToFixedAmount, false);

    const restored = applyPriceTypeChange(
      leftCalculated.form,
      'calculated',
      leftCalculated.legacy
    );
    assert.equal(restored.form.discount_type, 'percentage');
    assert.equal(restored.form.discount_value, '15');
    assert.equal(
      keepLegacyPercentageDiscount(
        restored.form.price_type,
        restored.legacy.legacyPercentageCombo,
        restored.legacy.convertToFixedAmount
      ),
      true
    );
  });

  it('starts a new calculated combo with a fixed amount', () => {
    const next = applyPriceTypeChange(
      {
        name: 'Nuevo',
        price_type: 'fixed' as const,
        discount_type: 'percentage' as const,
        discount_value: '',
      },
      'calculated',
      {
        legacyPercentageCombo: false,
        legacyPercentageValue: '',
        convertToFixedAmount: false,
      }
    );

    assert.equal(next.form.price_type, 'calculated');
    assert.equal(next.form.discount_type, 'fixed');
    assert.equal(next.form.discount_value, '');
    assert.equal(next.legacy.legacyPercentageCombo, false);
  });
});
