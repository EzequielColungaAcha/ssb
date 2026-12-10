import {
  AppSettings,
  MateriaPrima,
  Preparation,
  Product,
  ProductMateriaPrima,
  ProductPreparation,
  Sale,
  SaleItem,
} from './indexeddb';

export type MarginLight = 'ok' | 'review' | 'loss';

export interface CostLine {
  name: string;
  quantity: number;
  unitLabel: string;
  cost: number;
  share: number;
}

export interface PriceSplit {
  recipe: number;
  fixed: number;
  profit: number;
}

export interface SuggestedPrices {
  minimum: number;
  ideal: number;
  high: number;
  rawIdeal: number;
  possible: boolean;
}

const ROUND_STEP = 500;

export function usableFraction(wastePercent?: number): number {
  const waste = Number(wastePercent) || 0;
  if (waste <= 0) return 1;
  return 1 - Math.min(waste, 99) / 100;
}

export function effectiveUnitCost(costPerUnit: number, wastePercent?: number): number {
  if (!Number.isFinite(costPerUnit) || costPerUnit <= 0) return 0;
  return costPerUnit / usableFraction(wastePercent);
}

export function unitLabel(unit: MateriaPrima['unit'] | undefined): string {
  return unit === 'kg' ? 'kg' : 'u';
}

export function roundUpToStep(value: number, step = ROUND_STEP): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.ceil(value / step - 1e-9) * step;
}

export function ingredientQuantity(
  link: Pick<
    ProductMateriaPrima,
    'quantity' | 'is_variable' | 'default_quantity' | 'linked_to' | 'linked_multiplier'
  >,
  variableDefaults: Map<string, number>
): number | null {
  if (link.linked_to) {
    const parentQty = variableDefaults.get(link.linked_to);
    if (parentQty === undefined || !link.linked_multiplier) return null;
    return parentQty * link.linked_multiplier + (link.quantity || 0);
  }
  if (link.is_variable) return link.default_quantity ?? 1;
  return link.quantity || 0;
}

export function recipeLines(
  links: ProductMateriaPrima[],
  materiaPrima: MateriaPrima[],
  preparations: Preparation[] = [],
  preparationUses: ProductPreparation[] = []
): CostLine[] {
  const mpById = new Map(materiaPrima.map((item) => [item.id, item]));
  const variableDefaults = new Map<string, number>();
  for (const link of links) {
    if (link.linked_to || !link.is_variable) continue;
    variableDefaults.set(link.materia_prima_id, link.default_quantity ?? 1);
  }

  const lines: CostLine[] = [];
  for (const link of links) {
    const mp = mpById.get(link.materia_prima_id);
    if (!mp) continue;
    const quantity = ingredientQuantity(link, variableDefaults);
    if (quantity === null || quantity <= 0) continue;
    lines.push({
      name: mp.name,
      quantity,
      unitLabel: unitLabel(mp.unit),
      cost: effectiveUnitCost(mp.cost_per_unit, mp.waste_percent) * quantity,
      share: 0,
    });
  }

  const prepById = new Map(preparations.map((item) => [item.id, item]));
  for (const use of preparationUses) {
    const prep = prepById.get(use.preparation_id);
    if (!prep || !(use.quantity > 0)) continue;
    lines.push({
      name: prep.name,
      quantity: use.quantity,
      unitLabel: 'u',
      cost: preparationUnitCost(prep, materiaPrima) * use.quantity,
      share: 0,
    });
  }

  const total = lines.reduce((sum, line) => sum + line.cost, 0);
  if (total > 0) {
    for (const line of lines) line.share = line.cost / total;
  }
  lines.sort((a, b) => b.cost - a.cost);
  return lines;
}

export function preparationUnitCost(
  preparation: Preparation,
  materiaPrima: MateriaPrima[]
): number {
  const mpById = new Map(materiaPrima.map((item) => [item.id, item]));
  const batch = preparation.items.reduce((sum, item) => {
    const mp = mpById.get(item.materia_prima_id);
    if (!mp) return sum;
    return sum + effectiveUnitCost(mp.cost_per_unit, mp.waste_percent) * (item.quantity || 0);
  }, 0);
  const yieldQuantity = preparation.yield_quantity > 0 ? preparation.yield_quantity : 1;
  return batch / yieldQuantity;
}

export function recipeCostFromLines(lines: CostLine[]): number {
  return lines.reduce((sum, line) => sum + line.cost, 0);
}

export function fixedCostRate(monthlyFixed: number, monthlyRevenue: number): number {
  if (!(monthlyFixed > 0) || !(monthlyRevenue > 0)) return 0;
  return Math.min(monthlyFixed / monthlyRevenue, 0.95);
}

export function targetMarginPercent(
  product: Pick<Product, 'price_type' | 'markup_percent'>,
  settings?: Pick<AppSettings, 'target_margin_percent'> | null
): number {
  if (product.price_type === 'markup' && product.markup_percent && product.markup_percent > 0 && product.markup_percent < 100) {
    return product.markup_percent;
  }
  const configured = settings?.target_margin_percent;
  if (configured && configured > 0 && configured < 100) return configured;
  return 15;
}

export function suggestedPrices(
  recipeCost: number,
  fixedRate: number,
  marginPercent: number
): SuggestedPrices {
  const quote = (margin: number) => {
    const divisor = 1 - fixedRate - margin / 100;
    if (!(recipeCost > 0) || divisor <= 0.05) return 0;
    return recipeCost / divisor;
  };
  const rawIdeal = quote(marginPercent);
  const possible = rawIdeal > 0;
  return {
    minimum: roundUpToStep(quote(0)),
    ideal: roundUpToStep(rawIdeal),
    high: roundUpToStep(quote(marginPercent + 10)),
    rawIdeal,
    possible,
  };
}

export function keptAmount(price: number, recipeCost: number, fixedRate: number): number {
  if (!(price > 0)) return 0;
  return price - recipeCost - price * fixedRate;
}

export function priceSplit(price: number, recipeCost: number, fixedRate: number): PriceSplit {
  if (!(price > 0)) return { recipe: 0, fixed: fixedRate, profit: 0 };
  const recipe = recipeCost / price;
  const profit = 1 - recipe - fixedRate;
  return { recipe, fixed: fixedRate, profit };
}

export function marginLight(
  price: number,
  recipeCost: number,
  fixedRate: number,
  marginPercent: number
): MarginLight {
  if (!(price > 0) || keptAmount(price, recipeCost, fixedRate) <= 0) return 'loss';
  const margin = keptAmount(price, recipeCost, fixedRate) / price;
  if (margin + 1e-9 >= marginPercent / 100) return 'ok';
  return 'review';
}

export function monthWindow(now = new Date()): { start: Date; end: Date; days: number } {
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  return { start, end, days };
}

export function isSameDay(iso: string, now = new Date()): boolean {
  const date = new Date(iso);
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  );
}

export interface ShopSnapshot {
  fixedMonthly: number;
  monthRevenue: number;
  fixedRate: number;
  todayCount: number;
  todayGoal: number | null;
  monthContribution: number;
}

export function shopSnapshot(
  settings: Pick<AppSettings, 'monthly_fixed_costs'> | null | undefined,
  sales: Sale[],
  items: SaleItem[],
  now = new Date()
): ShopSnapshot {
  const fixedMonthly = settings?.monthly_fixed_costs || 0;
  const { start, end, days } = monthWindow(now);
  const monthSales = sales.filter((sale) => {
    const at = new Date(sale.completed_at || sale.created_at);
    return at >= start && at < end;
  });
  const monthIds = new Set(monthSales.map((sale) => sale.id));
  const recipeBySale = new Map<string, number>();
  for (const item of items) {
    if (!monthIds.has(item.sale_id)) continue;
    recipeBySale.set(
      item.sale_id,
      (recipeBySale.get(item.sale_id) || 0) + (item.production_cost || 0) * item.quantity
    );
  }
  const monthRevenue = monthSales.reduce((sum, sale) => sum + (sale.total_amount || 0), 0);
  const monthContribution = monthSales.reduce(
    (sum, sale) => sum + (sale.total_amount || 0) - (recipeBySale.get(sale.id) || 0),
    0
  );
  const todayCount = monthSales.filter((sale) =>
    isSameDay(sale.completed_at || sale.created_at, now)
  ).length;
  const average = monthSales.length > 0 ? monthContribution / monthSales.length : 0;
  const dailyFixed = days > 0 ? fixedMonthly / days : 0;
  const todayGoal =
    fixedMonthly > 0 && average > 0 ? Math.max(1, Math.ceil(dailyFixed / average)) : null;

  return {
    fixedMonthly,
    monthRevenue,
    fixedRate: fixedCostRate(fixedMonthly, monthRevenue),
    todayCount,
    todayGoal,
    monthContribution,
  };
}

export function comboKeepsLess(
  comboKeep: number,
  separateKeep: number
): boolean {
  return separateKeep > 0 && comboKeep + 0.5 < separateKeep;
}
