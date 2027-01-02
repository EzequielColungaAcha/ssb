import { amountToMinor, minorToPesosNumber } from './money';

export interface ComboShareLine {
  id: string;
  line_id?: string;
  product_price: number;
  quantity: number;
}

function tieKey(line: ComboShareLine): string {
  return line.line_id || line.id;
}

/** Reparte el precio del combo una sola vez entre todas sus líneas. */
export function prorateComboPrice(
  comboPrice: number,
  lines: ComboShareLine[]
): Map<string, number> {
  const shares = new Map<string, number>();
  if (lines.length === 0) return shares;
  const comboMinor = amountToMinor(comboPrice);
  const weights = lines.map((line) => ({
    key: line.id,
    tie: tieKey(line),
    weight: Math.max(0, amountToMinor(line.product_price) * line.quantity),
  }));
  const totalWeight = weights.reduce((sum, row) => sum + row.weight, 0);
  if (totalWeight <= 0) {
    const even = Math.trunc(comboMinor / lines.length);
    let remaining = comboMinor - even * lines.length;
    const ordered = [...weights].sort((a, b) => a.tie.localeCompare(b.tie));
    for (const row of ordered) {
      const extra = remaining > 0 ? 1 : 0;
      shares.set(row.key, even + extra);
      if (remaining > 0) remaining -= 1;
    }
    return shares;
  }

  const allocated = weights.map((row) => {
    const numerator = comboMinor * row.weight;
    const whole = Math.trunc(numerator / totalWeight);
    return { ...row, whole, remainder: numerator % totalWeight };
  });
  let leftover = comboMinor - allocated.reduce((sum, row) => sum + row.whole, 0);
  allocated.sort((a, b) => {
    if (b.remainder !== a.remainder) return b.remainder - a.remainder;
    return a.tie.localeCompare(b.tie);
  });
  for (const row of allocated) {
    const extra = leftover > 0 ? 1 : 0;
    shares.set(row.key, row.whole + extra);
    if (leftover > 0) leftover -= 1;
  }
  return shares;
}

export function comboSharePesos(
  comboPrice: number,
  lines: ComboShareLine[]
): Map<string, number> {
  const minor = prorateComboPrice(comboPrice, lines);
  const pesos = new Map<string, number>();
  for (const [key, value] of minor) {
    pesos.set(key, minorToPesosNumber(value));
  }
  return pesos;
}
