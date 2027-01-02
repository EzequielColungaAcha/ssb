const MINOR_PER_PESO = 100;

function fail(message: string): never {
  throw new Error(message);
}

function expandScientific(text: string): string {
  const match = text.trim().match(/^([+-]?)(\d+)(?:\.(\d+))?e([+-]?\d+)$/i);
  if (!match) return text;
  const sign = match[1] === '-' ? '-' : '';
  const whole = match[2];
  const frac = match[3] || '';
  const exp = Number(match[4]);
  const digits = `${whole}${frac}`;
  const point = whole.length + exp;
  if (point <= 0) {
    return `${sign}0.${'0'.repeat(-point)}${digits}`;
  }
  if (point >= digits.length) {
    return `${sign}${digits}${'0'.repeat(point - digits.length)}`;
  }
  return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
}

function numberToDecimalText(value: number): string {
  if (!Number.isFinite(value)) fail('Importe inválido');
  if (Object.is(value, -0) || value === 0) return '0';
  if (Number.isInteger(value)) return String(value);
  return expandScientific(String(value));
}

function parseDecimalParts(raw: string): {
  negative: boolean;
  whole: string;
  frac: string;
} {
  const trimmed = raw.trim().replace(',', '.');
  if (!trimmed) fail('Importe inválido');
  const match = trimmed.match(/^([+-]?)(\d+)(?:\.(\d+))?$|^([+-]?)\.(\d+)$/);
  if (!match) fail('Importe inválido');
  if (match[5] !== undefined) {
    return {
      negative: match[4] === '-',
      whole: '0',
      frac: match[5],
    };
  }
  return {
    negative: match[1] === '-',
    whole: match[2].replace(/^0+(?=\d)/, '') || '0',
    frac: match[3] || '',
  };
}

function digitsToInt(digits: string): number {
  if (!digits) return 0;
  const value = Number(digits);
  if (!Number.isSafeInteger(value)) fail('Importe fuera de rango');
  return value;
}

/** Convierte un decimal exacto a unidades menores. El empate de medio centavo se aleja de cero. */
export function parseDecimalToMinor(text: string): number {
  const { negative, whole, frac } = parseDecimalParts(text);
  const wholeMinor = digitsToInt(whole) * MINOR_PER_PESO;
  if (!Number.isSafeInteger(wholeMinor)) fail('Importe fuera de rango');

  if (frac.length === 0) {
    return negative ? -wholeMinor : wholeMinor;
  }
  if (frac.length === 1) {
    const cents = digitsToInt(frac) * 10;
    const total = wholeMinor + cents;
    return negative ? -total : total;
  }
  if (frac.length === 2) {
    const total = wholeMinor + digitsToInt(frac);
    return negative ? -total : total;
  }

  const firstTwo = digitsToInt(frac.slice(0, 2));
  const rest = frac.slice(2);
  const firstExtra = rest[0];
  const restAfter = rest.slice(1);
  const exactlyHalf = firstExtra === '5' && /^0*$/.test(restAfter);
  const greaterThanHalf =
    firstExtra > '5' || (firstExtra === '5' && /[1-9]/.test(restAfter));
  let cents = firstTwo;
  if (exactlyHalf || greaterThanHalf) cents += 1;
  const total = wholeMinor + cents;
  if (!Number.isSafeInteger(total)) fail('Importe fuera de rango');
  return negative ? -total : total;
}

/** El importe entra como texto decimal o como número de catálogo ya persistido. */
export function amountToMinor(value: string | number): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail('Importe inválido');
    if (Number.isInteger(value)) {
      const minor = value * MINOR_PER_PESO;
      if (!Number.isSafeInteger(minor)) fail('Importe fuera de rango');
      return minor;
    }
    return parseDecimalToMinor(numberToDecimalText(value));
  }
  return parseDecimalToMinor(value);
}

export function minorToDecimalText(minor: number): string {
  if (!Number.isSafeInteger(minor)) fail('Importe inválido');
  const negative = minor < 0;
  const abs = Math.abs(minor);
  const whole = Math.trunc(abs / MINOR_PER_PESO);
  const cents = abs % MINOR_PER_PESO;
  return `${negative ? '-' : ''}${whole}.${String(cents).padStart(2, '0')}`;
}

export function minorToPesosNumber(minor: number): number {
  if (!Number.isSafeInteger(minor)) fail('Importe inválido');
  const text = minorToDecimalText(minor);
  return Number(text);
}

/** Redondea un importe de catálogo al centavo. */
export function roundCatalogPesos(value: number): number {
  return minorToPesosNumber(amountToMinor(value));
}

/**
 * Importe a cobrar en efectivo: el total de catálogo redondeado al peso,
 * con el medio peso hacia arriba. 1428.57 y 1428.50 dan 1429; 1428.49 da 1428.
 */
export function cashDueMinor(totalMinor: number): number {
  if (!Number.isSafeInteger(totalMinor) || totalMinor < 0) {
    fail('Importe inválido');
  }
  const remainder = totalMinor % MINOR_PER_PESO;
  const whole = totalMinor - remainder;
  return remainder >= 50 ? whole + MINOR_PER_PESO : whole;
}

export function cashDuePesos(totalAmount: number): number {
  return minorToPesosNumber(cashDueMinor(amountToMinor(totalAmount)));
}

export function billDenominationToMinor(denomination: number): number {
  if (!Number.isInteger(denomination) || denomination < 0) {
    fail('Denominación inválida');
  }
  const minor = denomination * MINOR_PER_PESO;
  if (!Number.isSafeInteger(minor)) fail('Importe fuera de rango');
  return minor;
}

export function sumBillMinors(
  bills: Array<{ bill_value: number; quantity: number }>
): number {
  let total = 0;
  for (const bill of bills) {
    if (!Number.isInteger(bill.quantity) || bill.quantity < 0) {
      fail('Cantidad de billetes inválida');
    }
    total += billDenominationToMinor(bill.bill_value) * bill.quantity;
    if (!Number.isSafeInteger(total)) fail('Importe fuera de rango');
  }
  return total;
}

export function sumHistoryMinors(history: number[]): number {
  let total = 0;
  for (const denomination of history) {
    total += billDenominationToMinor(denomination);
    if (!Number.isSafeInteger(total)) fail('Importe fuera de rango');
  }
  return total;
}
