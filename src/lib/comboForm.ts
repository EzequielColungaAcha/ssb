export type ComboPriceType = 'fixed' | 'markup' | 'calculated';
export type ComboDiscountType = 'percentage' | 'fixed';

export interface ComboPriceFormFields {
  price_type: ComboPriceType;
  discount_type: ComboDiscountType;
  discount_value: string;
}

export interface LegacyPercentageState {
  legacyPercentageCombo: boolean;
  legacyPercentageValue: string;
  convertToFixedAmount: boolean;
}

export function keepLegacyPercentageDiscount(
  priceType: ComboPriceType,
  legacyPercentageCombo: boolean,
  convertToFixedAmount: boolean
): boolean {
  return (
    priceType === 'calculated' &&
    legacyPercentageCombo &&
    !convertToFixedAmount
  );
}

export function applyPriceTypeChange<T extends ComboPriceFormFields>(
  form: T,
  nextType: ComboPriceType,
  legacy: LegacyPercentageState
): { form: T; legacy: LegacyPercentageState } {
  if (nextType === form.price_type) {
    return { form, legacy };
  }

  if (nextType === 'calculated') {
    if (legacy.legacyPercentageCombo) {
      return {
        form: {
          ...form,
          price_type: 'calculated',
          discount_type: 'percentage',
          discount_value: legacy.legacyPercentageValue,
        },
        legacy: {
          ...legacy,
          convertToFixedAmount: false,
        },
      };
    }

    return {
      form: {
        ...form,
        price_type: 'calculated',
        discount_type: 'fixed',
        discount_value: '',
      },
      legacy: {
        ...legacy,
        convertToFixedAmount: false,
      },
    };
  }

  return {
    form: {
      ...form,
      price_type: nextType,
    },
    legacy: {
      ...legacy,
      convertToFixedAmount: false,
    },
  };
}
