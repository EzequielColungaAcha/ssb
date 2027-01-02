import type {
  MateriaPrima,
  Product,
  ProductMateriaPrima,
} from './indexeddb';

export interface VariableQty {
  materia_prima_id: string;
  name?: string;
  quantity: number;
}

export interface StockLine {
  productId: string;
  quantity: number;
  removedIngredients?: string[];
  variableIngredients?: VariableQty[];
}

export interface StockSnapshot {
  products: Map<string, Product>;
  materiaPrima: Map<string, MateriaPrima>;
  linksByProduct: Map<string, ProductMateriaPrima[]>;
}

export interface StockDemand {
  products: Map<string, number>;
  materiaPrima: Map<string, number>;
}

export function parseSaleNumber(saleNumber: string): number {
  const parsed = Number.parseInt(saleNumber.replace(/^S-/, ''), 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function maxSaleNumber(saleNumbers: string[]): number {
  return saleNumbers.reduce(
    (max, saleNumber) => Math.max(max, parseSaleNumber(saleNumber)),
    0
  );
}

function addQty(map: Map<string, number>, id: string, quantity: number) {
  if (quantity <= 0) return;
  map.set(id, (map.get(id) || 0) + quantity);
}

export function removedNameSet(names?: string[]): Set<string> {
  return new Set((names || []).map((name) => name.trim().toLowerCase()));
}

export function lineMateriaPrimaDemand(
  line: StockLine,
  snapshot: StockSnapshot
): Map<string, number> {
  const demand = new Map<string, number>();
  const product = snapshot.products.get(line.productId);
  if (!product?.uses_materia_prima) return demand;

  const links = snapshot.linksByProduct.get(line.productId) || [];
  const removed = removedNameSet(line.removedIngredients);
  const variableQuantities = new Map<string, number>();

  for (const link of links) {
    if (!link.is_variable) continue;
    const selected = line.variableIngredients?.find(
      (item) => item.materia_prima_id === link.materia_prima_id
    );
    if (selected) variableQuantities.set(link.materia_prima_id, selected.quantity);
  }

  for (const link of links) {
    const mp = snapshot.materiaPrima.get(link.materia_prima_id);
    if (mp && removed.has(mp.name.trim().toLowerCase())) continue;

    if (link.is_variable) {
      const quantity = variableQuantities.get(link.materia_prima_id);
      if (quantity !== undefined) {
        addQty(demand, link.materia_prima_id, quantity * line.quantity);
      }
      continue;
    }

    if (link.linked_to && link.linked_multiplier) {
      const parentQty = variableQuantities.get(link.linked_to);
      if (parentQty === undefined) continue;
      const linkedQty =
        (parentQty * link.linked_multiplier + (link.quantity || 0)) *
        line.quantity;
      addQty(demand, link.materia_prima_id, linkedQty);
      continue;
    }

    addQty(demand, link.materia_prima_id, link.quantity * line.quantity);
  }

  return demand;
}

export function buildStockDemand(
  lines: StockLine[],
  snapshot: StockSnapshot,
  eventMode: boolean
): StockDemand {
  const products = new Map<string, number>();
  const materiaPrima = new Map<string, number>();

  for (const line of lines) {
    const product = snapshot.products.get(line.productId);
    if (!product) {
      throw new Error('Hay un producto del pedido que ya no existe');
    }
    if (!product.uses_materia_prima) {
      addQty(products, product.id, line.quantity);
      continue;
    }
    // La demanda de materia prima se arma siempre, también en Modo Evento,
    // para poder validar el stock. El descuento se omite después.
    void eventMode;
    const lineDemand = lineMateriaPrimaDemand(line, snapshot);
    for (const [id, quantity] of lineDemand) {
      addQty(materiaPrima, id, quantity);
    }
  }

  return { products, materiaPrima };
}

export function assertStockAvailable(
  demand: StockDemand,
  snapshot: StockSnapshot
): void {
  for (const [productId, quantity] of demand.products) {
    const product = snapshot.products.get(productId);
    if (!product || product.uses_materia_prima) continue;
    if (product.stock < quantity) {
      throw new Error('Stock insuficiente');
    }
  }
  for (const [materiaPrimaId, quantity] of demand.materiaPrima) {
    const mp = snapshot.materiaPrima.get(materiaPrimaId);
    if (!mp || mp.stock < quantity) {
      throw new Error('Materia prima insuficiente');
    }
  }
}

export function availableRecipeStock(
  productId: string,
  snapshot: StockSnapshot
): number {
  const links = snapshot.linksByProduct.get(productId) || [];
  if (links.length === 0) return 0;

  let minStock = Infinity;
  const variableMin = new Map<string, number>();

  for (const link of links) {
    if (link.linked_to) continue;
    const mp = snapshot.materiaPrima.get(link.materia_prima_id);
    if (!mp) return 0;
    const qty = link.is_variable
      ? (link.default_quantity ?? link.min_quantity ?? 1)
      : link.quantity;
    if (qty <= 0) continue;
    minStock = Math.min(minStock, Math.floor(mp.stock / qty));
    if (link.is_variable) {
      variableMin.set(
        link.materia_prima_id,
        link.default_quantity ?? link.min_quantity ?? 1
      );
    }
  }

  for (const link of links) {
    if (!link.linked_to || !link.linked_multiplier) continue;
    const parentMin = variableMin.get(link.linked_to);
    if (parentMin === undefined) continue;
    const mp = snapshot.materiaPrima.get(link.materia_prima_id);
    if (!mp) return 0;
    const linkedQty = parentMin * link.linked_multiplier + (link.quantity || 0);
    if (linkedQty > 0) {
      minStock = Math.min(minStock, Math.floor(mp.stock / linkedQty));
    }
  }

  return minStock === Infinity ? 0 : minStock;
}

export function cartProductQuantity(
  lines: Array<{ productId: string; quantity: number }>,
  productId: string
): number {
  return lines
    .filter((line) => line.productId === productId)
    .reduce((sum, line) => sum + line.quantity, 0);
}

export function snapshotFromCatalog(
  products: Product[],
  materiaPrima: MateriaPrima[],
  linksByProduct: Map<string, ProductMateriaPrima[]>
): StockSnapshot {
  return {
    products: new Map(products.map((product) => [product.id, product])),
    materiaPrima: new Map(materiaPrima.map((item) => [item.id, item])),
    linksByProduct,
  };
}

export function cartCanFulfill(
  lines: StockLine[],
  snapshot: StockSnapshot
): boolean {
  try {
    const demand = buildStockDemand(lines, snapshot, false);
    assertStockAvailable(demand, snapshot);
    return true;
  } catch {
    return false;
  }
}

export function countFulfillableCopies(
  unitLines: StockLine[],
  occupiedLines: StockLine[],
  snapshot: StockSnapshot
): number {
  if (unitLines.length === 0) return 0;
  let occupied: StockDemand;
  let unit: StockDemand;
  try {
    occupied = buildStockDemand(occupiedLines, snapshot, false);
    unit = buildStockDemand(unitLines, snapshot, false);
  } catch {
    return 0;
  }

  let units = Infinity;
  const consider = (stock: number, used: number, need: number) => {
    if (need <= 0) return;
    units = Math.min(units, Math.floor((stock - used) / need));
  };
  for (const [productId, need] of unit.products) {
    const product = snapshot.products.get(productId);
    consider(product?.stock ?? 0, occupied.products.get(productId) ?? 0, need);
  }
  for (const [materiaPrimaId, need] of unit.materiaPrima) {
    const materia = snapshot.materiaPrima.get(materiaPrimaId);
    consider(
      materia?.stock ?? 0,
      occupied.materiaPrima.get(materiaPrimaId) ?? 0,
      need
    );
  }
  if (!Number.isFinite(units) || units < 1) return 0;
  return units;
}
