import {
  db,
  idbRequest,
  type AppSettings,
  type CashDrawer,
  type CashMovement,
  type KDSOrder,
  type MateriaPrima,
  type Product,
  type ProductMateriaPrima,
  type Sale,
  type SaleItem,
  type SaleStockDeductions,
} from './indexeddb';
import {
  assertStockAvailable,
  buildStockDemand,
  maxSaleNumber,
  type StockLine,
  type StockSnapshot,
} from './saleStock';

export const CASH_DENOMINATIONS = [
  10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000,
];

export interface CheckoutItemInput {
  line_id: string;
  product_id: string;
  product_name: string;
  product_price: number;
  production_cost: number;
  quantity: number;
  removedIngredients?: string[];
  variableIngredients?: Array<{
    materia_prima_id: string;
    name: string;
    quantity: number;
    unit_price: number;
  }>;
  category?: string;
  combo_name?: string;
  combo_instance_id?: string;
  combo_slot_index?: number;
  combo_unit_price?: number;
}

export interface CheckoutInput {
  checkoutId: string;
  items: CheckoutItemInput[];
  paymentMethod: Sale['payment_method'];
  cashReceived?: number;
  billsReceived?: Record<number, number>;
  billsChange?: Record<number, number>;
  billHistory?: number[];
  changeBreakdown?: Array<{ bill_value: number; quantity: number }>;
  scheduledTime?: string;
  customerName?: string;
  orderType?: 'pickup' | 'delivery';
  deliveryAddress?: string;
  deliveryCharge?: number;
  eventMode: boolean;
}

const CHECKOUT_STORES = [
  'sales',
  'sale_items',
  'products',
  'materia_prima',
  'product_materia_prima',
  'app_settings',
  'cash_drawer',
  'cash_movements',
];

function saleTotal(items: CheckoutItemInput[], deliveryCharge?: number): number {
  const comboPrices = new Map<string, number>();
  let standalone = 0;
  for (const item of items) {
    if (item.combo_instance_id && item.combo_unit_price !== undefined) {
      if (!comboPrices.has(item.combo_instance_id)) {
        comboPrices.set(item.combo_instance_id, item.combo_unit_price);
      }
    } else {
      standalone += item.product_price * item.quantity;
    }
  }
  const combos = [...comboPrices.values()].reduce((sum, price) => sum + price, 0);
  return standalone + combos + (deliveryCharge || 0);
}

async function loadSnapshot(tx: IDBTransaction): Promise<StockSnapshot> {
  const products = (await idbRequest(
    tx.objectStore('products').getAll()
  )) as Product[];
  const materiaPrima = (await idbRequest(
    tx.objectStore('materia_prima').getAll()
  )) as MateriaPrima[];
  const links = (await idbRequest(
    tx.objectStore('product_materia_prima').getAll()
  )) as ProductMateriaPrima[];
  const linksByProduct = new Map<string, ProductMateriaPrima[]>();
  for (const link of links) {
    const list = linksByProduct.get(link.product_id) || [];
    list.push(link);
    linksByProduct.set(link.product_id, list);
  }
  return {
    products: new Map(products.map((product) => [product.id, product])),
    materiaPrima: new Map(materiaPrima.map((item) => [item.id, item])),
    linksByProduct,
  };
}

function linesFromItems(items: CheckoutItemInput[]): StockLine[] {
  return items.map((item) => ({
    productId: item.product_id,
    quantity: item.quantity,
    removedIngredients: item.removedIngredients,
    variableIngredients: item.variableIngredients,
  }));
}

async function nextSaleNumber(tx: IDBTransaction): Promise<string> {
  const settingsStore = tx.objectStore('app_settings');
  const settings = ((await idbRequest(settingsStore.get('default'))) || {
    id: 'default',
    pos_layout_locked: false,
    updated_at: new Date().toISOString(),
  }) as AppSettings;

  let next = settings.next_sale_number;
  if (!next || next < 1) {
    const sales = (await idbRequest(
      tx.objectStore('sales').getAll()
    )) as Sale[];
    next = maxSaleNumber(sales.map((sale) => sale.sale_number)) + 1;
  }

  await idbRequest(
    settingsStore.put({
      ...settings,
      next_sale_number: next + 1,
      updated_at: new Date().toISOString(),
    })
  );
  return String(next);
}

async function applyDemand(
  tx: IDBTransaction,
  snapshot: StockSnapshot,
  demandProducts: Map<string, number>,
  demandMateria: Map<string, number>,
  direction: 1 | -1
) {
  const now = new Date().toISOString();
  for (const [productId, quantity] of demandProducts) {
    const product = snapshot.products.get(productId);
    if (!product || product.uses_materia_prima) continue;
    const stock = product.stock + direction * quantity;
    if (stock < 0) throw new Error('Stock insuficiente');
    const updated = { ...product, stock, updated_at: now };
    snapshot.products.set(productId, updated);
    await idbRequest(tx.objectStore('products').put(updated));
  }
  for (const [materiaPrimaId, quantity] of demandMateria) {
    const mp = snapshot.materiaPrima.get(materiaPrimaId);
    if (!mp) throw new Error('Materia prima insuficiente');
    const stock = mp.stock + direction * quantity;
    if (stock < 0) throw new Error('Materia prima insuficiente');
    const updated = { ...mp, stock, updated_at: now };
    snapshot.materiaPrima.set(materiaPrimaId, updated);
    await idbRequest(tx.objectStore('materia_prima').put(updated));
  }
}

async function readDrawer(tx: IDBTransaction): Promise<CashDrawer[]> {
  return (await idbRequest(
    tx.objectStore('cash_drawer').getAll()
  )) as CashDrawer[];
}

async function ensureDrawerRows(tx: IDBTransaction): Promise<CashDrawer[]> {
  const rows = await readDrawer(tx);
  const byDenomination = new Map(rows.map((row) => [row.denomination, row]));
  const now = new Date().toISOString();
  for (const denomination of CASH_DENOMINATIONS) {
    if (byDenomination.has(denomination)) continue;
    const row: CashDrawer = {
      id: crypto.randomUUID(),
      denomination,
      quantity: 0,
      updated_at: now,
    };
    await idbRequest(tx.objectStore('cash_drawer').add(row));
    byDenomination.set(denomination, row);
  }
  return [...byDenomination.values()];
}

async function applyCashSale(
  tx: IDBTransaction,
  saleId: string,
  billHistory: number[],
  changeBreakdown: Array<{ bill_value: number; quantity: number }> | undefined
): Promise<Record<string, number>> {
  const rows = await ensureDrawerRows(tx);
  const byDenomination = new Map(rows.map((row) => [row.denomination, { ...row }]));
  const billsReceived: Record<string, number> = {};
  const now = new Date().toISOString();

  for (const denomination of billHistory) {
    const row = byDenomination.get(denomination);
    if (!row) throw new Error('Ese billete no está en la caja');
    row.quantity += 1;
    billsReceived[String(denomination)] =
      (billsReceived[String(denomination)] || 0) + 1;
  }

  const billsOut: Record<string, number> = {};
  for (const change of changeBreakdown || []) {
    const row = byDenomination.get(change.bill_value);
    if (!row || row.quantity < change.quantity) {
      throw new Error('No hay billetes suficientes para el vuelto');
    }
    row.quantity -= change.quantity;
    billsOut[String(change.bill_value)] = change.quantity;
  }

  for (const row of byDenomination.values()) {
    await idbRequest(
      tx.objectStore('cash_drawer').put({ ...row, updated_at: now })
    );
  }

  if (billHistory.length > 0) {
    const movement: CashMovement = {
      id: crypto.randomUUID(),
      movement_type: 'sale',
      bills_in: billsReceived,
      sale_id: saleId,
      created_at: now,
    };
    await idbRequest(tx.objectStore('cash_movements').add(movement));
  }
  if (Object.keys(billsOut).length > 0) {
    const movement: CashMovement = {
      id: crypto.randomUUID(),
      movement_type: 'change_given',
      bills_out: billsOut,
      sale_id: saleId,
      created_at: now,
    };
    await idbRequest(tx.objectStore('cash_movements').add(movement));
  }

  return billsReceived;
}

function deductionsFromDemand(
  eventMode: boolean,
  demand: { products: Map<string, number>; materiaPrima: Map<string, number> }
): SaleStockDeductions {
  return {
    event_mode: eventMode,
    products: [...demand.products.entries()].map(([product_id, quantity]) => ({
      product_id,
      quantity,
    })),
    materia_prima: [...demand.materiaPrima.entries()].map(
      ([materia_prima_id, quantity]) => ({ materia_prima_id, quantity })
    ),
  };
}

export function toCheckoutItems(
  items: Array<{
    product_id: string;
    product_name: string;
    product_price: number;
    production_cost: number;
    quantity: number;
    removedIngredients?: string[];
    variableIngredients?: CheckoutItemInput['variableIngredients'];
    category?: string;
    combo_name?: string;
    combo_instance_id?: string;
    combo_slot_index?: number;
    combo_unit_price?: number;
  }>
): CheckoutItemInput[] {
  return items.map((item) => ({
    ...item,
    line_id: crypto.randomUUID(),
  }));
}

export async function checkoutSale(input: CheckoutInput): Promise<Sale> {
  if (input.orderType === 'delivery' && !input.deliveryAddress?.trim()) {
    throw new Error('La dirección de entrega es obligatoria');
  }

  return db.runReadWrite(CHECKOUT_STORES, async (tx) => {
    const existing = (await idbRequest(
      tx.objectStore('sales').index('checkout_id').get(input.checkoutId)
    )) as Sale | undefined;
    if (existing) {
      throw new Error('Esta venta ya fue registrada');
    }

    const snapshot = await loadSnapshot(tx);
    const demand = buildStockDemand(
      linesFromItems(input.items),
      snapshot,
      input.eventMode
    );
    assertStockAvailable(demand, snapshot);

    const now = new Date().toISOString();
    const saleNumber = await nextSaleNumber(tx);
    const totalAmount = saleTotal(input.items, input.deliveryCharge);
    const sale: Sale = {
      id: crypto.randomUUID(),
      sale_number: saleNumber,
      total_amount: totalAmount,
      payment_method: input.paymentMethod,
      cash_received: input.cashReceived,
      change_given:
        input.cashReceived !== undefined
          ? input.cashReceived - totalAmount
          : undefined,
      bills_change: input.billsChange
        ? Object.fromEntries(
            Object.entries(input.billsChange).map(([key, value]) => [
              String(key),
              value,
            ])
          )
        : undefined,
      scheduled_time: input.scheduledTime,
      customer_name: input.customerName,
      order_type: input.orderType,
      delivery_address: input.deliveryAddress,
      delivery_charge: input.deliveryCharge,
      checkout_id: input.checkoutId,
      stock_deductions: deductionsFromDemand(input.eventMode, demand),
      completed_at: now,
      created_at: now,
    };

    await applyDemand(tx, snapshot, demand.products, demand.materiaPrima, -1);

    if (input.paymentMethod === 'cash') {
      sale.bills_received = await applyCashSale(
        tx,
        sale.id,
        input.billHistory || [],
        input.changeBreakdown
      );
      sale.settled_at = now;
    } else if (input.paymentMethod !== 'unpaid') {
      sale.settled_at = now;
    }

    await idbRequest(tx.objectStore('sales').add(sale));

    const chargedCombos = new Set<string>();
    for (const item of input.items) {
      const comboKey = item.combo_instance_id;
      const comboAlreadyCharged = comboKey ? chargedCombos.has(comboKey) : false;
      if (comboKey) chargedCombos.add(comboKey);
      const row: SaleItem = {
        id: crypto.randomUUID(),
        sale_id: sale.id,
        line_id: item.line_id,
        product_id: item.product_id,
        product_name: item.product_name,
        product_price: item.product_price,
        production_cost: item.production_cost || 0,
        quantity: item.quantity,
        subtotal:
          item.combo_unit_price !== undefined
            ? comboAlreadyCharged
              ? 0
              : item.combo_unit_price
            : item.product_price * item.quantity,
        removed_ingredients: item.removedIngredients,
        variable_ingredients: item.variableIngredients,
        category: item.category,
        combo_name: item.combo_name,
        combo_instance_id: item.combo_instance_id,
        combo_slot_index: item.combo_slot_index,
        combo_unit_price: item.combo_unit_price,
        created_at: now,
      };
      await idbRequest(tx.objectStore('sale_items').add(row));
    }

    return sale;
  });
}

export async function settleUnpaidSale(input: {
  saleId: string;
  paymentMethod: Exclude<Sale['payment_method'], 'unpaid'>;
  cashReceived?: number;
  billHistory?: number[];
  changeBreakdown?: Array<{ bill_value: number; quantity: number }>;
  billsChange?: Record<number, number>;
}): Promise<Sale> {
  return db.runReadWrite(
    ['sales', 'cash_drawer', 'cash_movements'],
    async (tx) => {
      const sale = (await idbRequest(
        tx.objectStore('sales').get(input.saleId)
      )) as Sale | undefined;
      if (!sale) throw new Error('Venta no encontrada');
      if (sale.payment_method !== 'unpaid' || sale.settled_at) {
        throw new Error('Esta venta ya fue cobrada');
      }

      const now = new Date().toISOString();
      const updated: Sale = {
        ...sale,
        payment_method: input.paymentMethod,
        cash_received: input.cashReceived,
        change_given:
          input.cashReceived !== undefined
            ? input.cashReceived - sale.total_amount
            : undefined,
        bills_change: input.billsChange
          ? Object.fromEntries(
              Object.entries(input.billsChange).map(([key, value]) => [
                String(key),
                value,
              ])
            )
          : undefined,
        settled_at: now,
      };

      if (input.paymentMethod === 'cash') {
        updated.bills_received = await applyCashSale(
          tx,
          sale.id,
          input.billHistory || [],
          input.changeBreakdown
        );
      }

      await idbRequest(tx.objectStore('sales').put(updated));
      return updated;
    }
  );
}

export async function adjustBillQuantity(
  denomination: number,
  delta: number
): Promise<void> {
  await db.runReadWrite(['cash_drawer', 'cash_movements'], async (tx) => {
    const rows = await ensureDrawerRows(tx);
    const row = rows.find((item) => item.denomination === denomination);
    if (!row) throw new Error('Billete no encontrado');
    const quantity = row.quantity + delta;
    if (quantity < 0) throw new Error('No hay suficientes billetes');
    await idbRequest(
      tx.objectStore('cash_drawer').put({
        ...row,
        quantity,
        updated_at: new Date().toISOString(),
      })
    );
  });
}

export async function setBillQuantity(
  denomination: number,
  quantity: number
): Promise<void> {
  if (quantity < 0) throw new Error('La cantidad no puede ser negativa');
  await db.runReadWrite(['cash_drawer'], async (tx) => {
    const rows = await ensureDrawerRows(tx);
    const row = rows.find((item) => item.denomination === denomination);
    if (!row) throw new Error('Billete no encontrado');
    await idbRequest(
      tx.objectStore('cash_drawer').put({
        ...row,
        quantity,
        updated_at: new Date().toISOString(),
      })
    );
  });
}

export async function adjustMateriaPrimaStock(
  id: string,
  delta: number
): Promise<void> {
  await db.runReadWrite(['materia_prima'], async (tx) => {
    const mp = (await idbRequest(
      tx.objectStore('materia_prima').get(id)
    )) as MateriaPrima | undefined;
    if (!mp) throw new Error('Materia prima no encontrada');
    const stock = mp.stock + delta;
    if (stock < 0) throw new Error('Stock insuficiente');
    await idbRequest(
      tx.objectStore('materia_prima').put({
        ...mp,
        stock,
        updated_at: new Date().toISOString(),
      })
    );
  });
}

export function saleItemsToStockLines(items: SaleItem[]): StockLine[] {
  return items.map((item) => ({
    productId: item.product_id,
    quantity: item.quantity,
    removedIngredients: item.removed_ingredients,
    variableIngredients: item.variable_ingredients,
  }));
}

export function saleItemsToCheckoutItems(items: SaleItem[]): CheckoutItemInput[] {
  return items.map((item) => ({
    line_id: item.line_id || item.id,
    product_id: item.product_id,
    product_name: item.product_name,
    product_price: item.product_price,
    production_cost: item.production_cost,
    quantity: item.quantity,
    removedIngredients: item.removed_ingredients,
    variableIngredients: item.variable_ingredients,
    category: item.category,
    combo_name: item.combo_name,
    combo_instance_id: item.combo_instance_id,
    combo_slot_index: item.combo_slot_index,
    combo_unit_price: item.combo_unit_price,
  }));
}

export async function updateSaleMeta(input: {
  saleId: string;
  scheduledTime?: string | null;
  customerName?: string | null;
  orderType?: 'pickup' | 'delivery' | null;
  deliveryAddress?: string | null;
  kdsOrder?: KDSOrder;
  writeLocalKds?: boolean;
}): Promise<Sale> {
  return db.runReadWrite(['sales', 'kds_orders'], async (tx) => {
    const sale = (await idbRequest(
      tx.objectStore('sales').get(input.saleId)
    )) as Sale | undefined;
    if (!sale) throw new Error('Venta no encontrada');
    const updated: Sale = {
      ...sale,
      scheduled_time: input.scheduledTime || undefined,
      customer_name: input.customerName || undefined,
      order_type: input.orderType || sale.order_type,
      delivery_address: input.deliveryAddress || undefined,
      kds_sync: input.kdsOrder ? 'pending' : sale.kds_sync,
      kds_order_id:
        usableKdsOrderId(input.kdsOrder?.id) || usableKdsOrderId(sale.kds_order_id),
    };
    await idbRequest(tx.objectStore('sales').put(updated));
    if (
      input.kdsOrder &&
      input.writeLocalKds &&
      tx.objectStoreNames.contains('kds_orders')
    ) {
      await idbRequest(tx.objectStore('kds_orders').put(input.kdsOrder));
    }
    return updated;
  });
}

export async function markSaleKdsSync(
  saleId: string,
  status: NonNullable<Sale['kds_sync']>,
  kdsOrderId?: string
): Promise<void> {
  await db.runReadWrite(['sales'], async (tx) => {
    const sale = (await idbRequest(
      tx.objectStore('sales').get(saleId)
    )) as Sale | undefined;
    if (!sale) return;
    const nextOrderId =
      usableKdsOrderId(kdsOrderId) || usableKdsOrderId(sale.kds_order_id);
    await idbRequest(
      tx.objectStore('sales').put({
        ...sale,
        kds_sync: status,
        kds_order_id: nextOrderId,
        kds_post_without_id:
          status === 'synced' && nextOrderId ? false : sale.kds_post_without_id,
      })
    );
  });
}

export function usableKdsOrderId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const id = value.trim();
  return id.length > 0 ? id : undefined;
}

export function persistedKdsOrderId(
  sale: Pick<Sale, 'kds_order_id'>
): string | undefined {
  return usableKdsOrderId(sale.kds_order_id);
}

export function saleBlocksRepeatKdsPost(
  sale: Pick<Sale, 'kds_order_id' | 'kds_post_without_id'>
): boolean {
  if (persistedKdsOrderId(sale)) return false;
  if (sale.kds_post_without_id) return true;
  return typeof sale.kds_order_id === 'string';
}

export const KDS_POST_WITHOUT_ID_MESSAGE =
  'Cocina no devolvió el id del pedido. No se va a crear otro pedido.';

export async function markSaleKdsPostWithoutId(saleId: string): Promise<void> {
  await db.runReadWrite(['sales'], async (tx) => {
    const sale = (await idbRequest(
      tx.objectStore('sales').get(saleId)
    )) as Sale | undefined;
    if (!sale) return;
    await idbRequest(
      tx.objectStore('sales').put({
        ...sale,
        kds_sync: 'failed',
        kds_post_without_id: true,
      })
    );
  });
}

export async function readPersistedSaleForKds(saleId: string): Promise<{
  sale: Sale;
  items: SaleItem[];
} | null> {
  await db.init();
  const sale = await db.get<Sale>('sales', saleId);
  if (!sale) return null;
  const items = await db.getAllByIndex<SaleItem>('sale_items', 'sale_id', sale.id);
  return { sale, items };
}

export async function listPendingKdsSales(): Promise<Sale[]> {
  await db.init();
  const sales = await db.getAll<Sale>('sales');
  return sales.filter(
    (sale) => sale.kds_sync === 'pending' || sale.kds_sync === 'failed'
  );
}

export async function applySaleEdit(input: {
  saleId: string;
  items: CheckoutItemInput[];
  scheduledTime?: string | null;
  customerName?: string | null;
  orderType?: 'pickup' | 'delivery' | null;
  deliveryAddress?: string | null;
  kdsOrder?: KDSOrder;
  writeLocalKds?: boolean;
}): Promise<Sale> {
  return db.runReadWrite(
    [...CHECKOUT_STORES, 'kds_orders'],
    async (tx) => {
      const sale = (await idbRequest(
        tx.objectStore('sales').get(input.saleId)
      )) as Sale | undefined;
      if (!sale) throw new Error('Venta no encontrada');
      if (!sale.stock_deductions) {
        throw new Error(
          'Esta venta es anterior y no se puede editar el pedido. Cambiá solo nombre, hora o dirección.'
        );
      }

      const previousItems = (await idbRequest(
        tx.objectStore('sale_items').index('sale_id').getAll(sale.id)
      )) as SaleItem[];
      if (previousItems.some((item) => !item.line_id)) {
        throw new Error(
          'Esta venta es anterior y no se puede editar el pedido. Cambiá solo nombre, hora o dirección.'
        );
      }
      const previousLineIds = previousItems.map((item) => item.line_id as string);
      const nextLineIds = input.items.map((item) => item.line_id);
      if (
        new Set(previousLineIds).size !== previousLineIds.length ||
        nextLineIds.some((id) => !id) ||
        new Set(nextLineIds).size !== nextLineIds.length ||
        nextLineIds.some((id) => !previousLineIds.includes(id))
      ) {
        throw new Error(
          'No se puede editar este pedido porque las líneas no se pueden identificar. Cambiá solo nombre, hora o dirección.'
        );
      }

      const snapshot = await loadSnapshot(tx);
      const previousDemand = {
        products: new Map(
          sale.stock_deductions.products.map((row) => [
            row.product_id,
            row.quantity,
          ])
        ),
        materiaPrima: new Map(
          sale.stock_deductions.materia_prima.map((row) => [
            row.materia_prima_id,
            row.quantity,
          ])
        ),
      };

      await applyDemand(
        tx,
        snapshot,
        previousDemand.products,
        previousDemand.materiaPrima,
        1
      );

      const nextDemand = buildStockDemand(
        linesFromItems(input.items),
        snapshot,
        sale.stock_deductions.event_mode
      );
      assertStockAvailable(nextDemand, snapshot);
      await applyDemand(
        tx,
        snapshot,
        nextDemand.products,
        nextDemand.materiaPrima,
        -1
      );

      const nextTotal = saleTotal(input.items, sale.delivery_charge);
      if (
        sale.payment_method !== 'unpaid' &&
        Math.abs(nextTotal - sale.total_amount) > 0.001
      ) {
        throw new Error(
          'La venta ya está pagada y el total cambió. Cobrá la diferencia o registrá la devolución antes de guardar.'
        );
      }

      const now = new Date().toISOString();
      for (const item of previousItems) {
        await idbRequest(tx.objectStore('sale_items').delete(item.id));
      }
      const chargedCombos = new Set<string>();
      for (const item of input.items) {
        const comboKey = item.combo_instance_id;
        const comboAlreadyCharged = comboKey ? chargedCombos.has(comboKey) : false;
        if (comboKey) chargedCombos.add(comboKey);
        const row: SaleItem = {
          id: crypto.randomUUID(),
          sale_id: sale.id,
          line_id: item.line_id,
          product_id: item.product_id,
          product_name: item.product_name,
          product_price: item.product_price,
          production_cost: item.production_cost || 0,
          quantity: item.quantity,
          subtotal:
            item.combo_unit_price !== undefined
              ? comboAlreadyCharged
                ? 0
                : item.combo_unit_price
              : item.product_price * item.quantity,
          removed_ingredients: item.removedIngredients,
          variable_ingredients: item.variableIngredients,
          category: item.category,
          combo_name: item.combo_name,
          combo_instance_id: item.combo_instance_id,
          combo_slot_index: item.combo_slot_index,
          combo_unit_price: item.combo_unit_price,
          created_at: now,
        };
        await idbRequest(tx.objectStore('sale_items').add(row));
      }

      const updated: Sale = {
        ...sale,
        total_amount: nextTotal,
        scheduled_time: input.scheduledTime || undefined,
        customer_name: input.customerName || undefined,
        order_type: input.orderType || sale.order_type,
        delivery_address: input.deliveryAddress || undefined,
        stock_deductions: deductionsFromDemand(
          sale.stock_deductions.event_mode,
          nextDemand
        ),
        kds_sync: input.kdsOrder ? 'pending' : sale.kds_sync,
        kds_order_id:
          usableKdsOrderId(input.kdsOrder?.id) || usableKdsOrderId(sale.kds_order_id),
      };
      await idbRequest(tx.objectStore('sales').put(updated));

      if (
        input.kdsOrder &&
        input.writeLocalKds &&
        tx.objectStoreNames.contains('kds_orders')
      ) {
        await idbRequest(tx.objectStore('kds_orders').put(input.kdsOrder));
      }

      return updated;
    }
  );
}
