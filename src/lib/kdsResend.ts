import {
  db,
  resolveKdsMode,
  type AppSettings,
  type KDSOrder,
  type Sale,
  type SaleItem,
} from './indexeddb';
import {
  KDS_POST_WITHOUT_ID_MESSAGE,
  markSaleKdsPostWithoutId,
  markSaleKdsSync,
  readPersistedSaleForKds,
  persistedKdsOrderId,
  saleBlocksRepeatKdsPost,
  usableKdsOrderId,
} from './saleCheckout';

export interface SaleKdsItemPayload {
  line_id?: string;
  product_id: string;
  product_name: string;
  quantity: number;
  product_price: number;
  removed_ingredients: string[];
  combo_name: string | null;
  combo_instance_id: string | null;
  combo_slot_index?: number;
  combo_unit_price?: number;
  category: string;
  variable_ingredients: Array<{
    name: string;
    quantity: number;
    materia_prima_id?: string;
  }> | null;
}

export interface SaleKdsPayload {
  sale_number: string;
  items: SaleKdsItemPayload[];
  total: number;
  payment_method: Sale['payment_method'];
  scheduled_time: string | null;
  customer_name: string | null;
  order_type: Sale['order_type'] | null;
  delivery_address: string | null;
  created_at: string;
}

const resendTails = new Map<string, Promise<void>>();

export function buildSaleKdsPayload(
  sale: Sale,
  items: SaleItem[],
  createdAt = new Date().toISOString()
): SaleKdsPayload {
  return {
    sale_number: sale.sale_number,
    items: items.map((item) => ({
      line_id: item.line_id,
      product_id: item.product_id,
      product_name: item.product_name,
      quantity: item.quantity,
      product_price: item.product_price,
      removed_ingredients: item.removed_ingredients || [],
      combo_name: item.combo_name || null,
      combo_instance_id: item.combo_instance_id || null,
      combo_slot_index: item.combo_slot_index,
      combo_unit_price: item.combo_unit_price,
      category: item.category || 'otros',
      variable_ingredients: item.variable_ingredients
        ? item.variable_ingredients.map((ingredient) => ({
            name: ingredient.name,
            quantity: ingredient.quantity,
            materia_prima_id: ingredient.materia_prima_id,
          }))
        : null,
    })),
    total: sale.total_amount,
    payment_method: sale.payment_method,
    scheduled_time: sale.scheduled_time || null,
    customer_name: sale.customer_name || null,
    order_type: sale.order_type || null,
    delivery_address:
      sale.order_type === 'delivery' ? sale.delivery_address || null : null,
    created_at: createdAt,
  };
}

export async function buildCurrentSaleKdsPayload(
  saleId: string
): Promise<SaleKdsPayload | null> {
  const persisted = await readPersistedSaleForKds(saleId);
  if (!persisted) return null;
  return buildSaleKdsPayload(persisted.sale, persisted.items);
}

async function existingLocalOrderId(sale: Sale): Promise<string | undefined> {
  const storedId = persistedKdsOrderId(sale);
  if (storedId) return storedId;
  if (!db.hasStore('kds_orders')) return undefined;
  const orders = await db.getAllByIndex<KDSOrder>(
    'kds_orders',
    'sale_number',
    sale.sale_number
  );
  return usableKdsOrderId(orders[0]?.id);
}

async function withSaleResendLock<T>(
  saleId: string,
  work: () => Promise<T>
): Promise<T> {
  const previous = resendTails.get(saleId) ?? Promise.resolve();
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => gate);
  resendTails.set(saleId, tail);
  await previous;
  try {
    return await work();
  } finally {
    release();
    if (resendTails.get(saleId) === tail) resendTails.delete(saleId);
  }
}

async function resendPersistedSale(
  saleId: string,
  fetchImpl: typeof fetch
): Promise<{ ok: boolean; message: string }> {
  const persisted = await readPersistedSaleForKds(saleId);
  if (!persisted) {
    return { ok: false, message: 'Venta no encontrada' };
  }
  const { sale, items } = persisted;
  const settings = await db.get<AppSettings>('app_settings', 'default');
  const mode = resolveKdsMode(settings);

  if (mode === 'off') {
    return { ok: false, message: 'KDS no está habilitado' };
  }
  if (mode === 'server' && !settings?.kds_url) {
    return { ok: false, message: 'No hay URL de servidor KDS configurada' };
  }

  const payload = buildSaleKdsPayload(sale, items);
  const storedOrderId = persistedKdsOrderId(sale);

  if (mode === 'local') {
    const orderId = (await existingLocalOrderId(sale)) || crypto.randomUUID();
    const localOrder: KDSOrder = {
      id: orderId,
      ...payload,
      status: 'pending',
    };
    await db.put('kds_orders', localOrder);
    await markSaleKdsSync(sale.id, 'synced', orderId);
    return {
      ok: true,
      message: `Venta #${sale.sale_number} enviada a KDS correctamente`,
    };
  }

  const kdsUrl = settings!.kds_url!;
  if (saleBlocksRepeatKdsPost(sale)) {
    return { ok: false, message: KDS_POST_WITHOUT_ID_MESSAGE };
  }
  if (storedOrderId) {
    try {
      const response = await fetchImpl(
        `${kdsUrl}/api/orders/${storedOrderId}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );
      if (!response.ok) {
        await markSaleKdsSync(sale.id, 'failed', storedOrderId);
        return { ok: false, message: `Error al enviar a KDS: ${response.statusText}` };
      }
      await markSaleKdsSync(sale.id, 'synced', storedOrderId);
      return {
        ok: true,
        message: `Venta #${sale.sale_number} enviada a KDS correctamente`,
      };
    } catch {
      await markSaleKdsSync(sale.id, 'failed', storedOrderId);
      return { ok: false, message: 'Error al enviar la venta a KDS' };
    }
  }

  try {
    const response = await fetchImpl(`${kdsUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      await markSaleKdsSync(sale.id, 'failed');
      return { ok: false, message: `Error al enviar a KDS: ${response.statusText}` };
    }
    let orderId: string | undefined;
    try {
      const body = await response.json();
      orderId = usableKdsOrderId(body?.order?.id) || usableKdsOrderId(body?.id);
    } catch {
      orderId = undefined;
    }
    if (!orderId) {
      await markSaleKdsPostWithoutId(sale.id);
      return { ok: false, message: KDS_POST_WITHOUT_ID_MESSAGE };
    }
    await markSaleKdsSync(sale.id, 'synced', orderId);
    return {
      ok: true,
      message: `Venta #${sale.sale_number} enviada a KDS correctamente`,
    };
  } catch {
    await markSaleKdsSync(sale.id, 'failed');
    return { ok: false, message: 'Error al enviar la venta a KDS' };
  }
}

export async function resendSaleToKds(
  sale: Sale,
  _items: SaleItem[],
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: boolean; message: string }> {
  return withSaleResendLock(sale.id, () => resendPersistedSale(sale.id, fetchImpl));
}
