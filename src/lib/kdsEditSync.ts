export interface KdsEditPayload {
  items: unknown;
  total: number;
  scheduled_time: string | null;
  customer_name: string | null;
  order_type: 'pickup' | 'delivery' | null;
  delivery_address: string | null;
}

export async function putKdsOrderEdit(
  kdsUrl: string,
  orderId: string,
  payload: KdsEditPayload,
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  try {
    const response = await fetchImpl(`${kdsUrl}/api/orders/${orderId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return response.ok;
  } catch {
    return false;
  }
}
