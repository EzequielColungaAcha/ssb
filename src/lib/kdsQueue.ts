import {
  db,
  idbRequest,
  resolveKdsMode,
  type AppSettings,
  type KDSOrder,
  type Sale,
} from './indexeddb';
import {
  KDS_POST_WITHOUT_ID_MESSAGE,
  markSaleKdsSync,
  persistedKdsOrderId,
  readPersistedSaleForKds,
  saleBlocksRepeatKdsPost,
  usableKdsOrderId,
} from './saleCheckout';
import { buildCurrentSaleKdsPayload } from './kdsResend';
import { notifyLocalKdsChange } from './kdsLocalNotice';
import {
  notifyKdsQueueChange,
  subscribeKdsQueueChange,
} from './kdsQueueNotice';

const LOCK_TTL_MS = 15_000;
const MAX_ATTEMPTS = 5;
const FETCH_TIMEOUT_MS = 8_000;
const LOCK_CHANNEL = 'ssb-kds-lock';
const tabOwner =
  typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `tab-${Date.now()}`;

let drainTimer: ReturnType<typeof setTimeout> | null = null;
let drainRunning = false;
let consumerStarted = false;
let consumerFetch: typeof fetch = fetch;
let lockChannel: BroadcastChannel | null = null;
let stopQueueNotice: (() => void) | null = null;

export function kdsTabOwner(): string {
  return tabOwner;
}

export function saleNeedsKdsReconcile(
  sale: Pick<
    Sale,
    'kds_sync' | 'kds_order_id' | 'kds_post_started' | 'kds_post_without_id'
  >
): boolean {
  if (sale.kds_sync === 'sending') return false;
  if (sale.kds_sync === 'uncertain') return true;
  if (sale.kds_post_started && !persistedKdsOrderId(sale)) return true;
  return saleBlocksRepeatKdsPost(sale);
}

export function retryDelayMs(attempt: number): number {
  return Math.min(30_000, 500 * 2 ** Math.max(0, attempt - 1));
}

async function readSettings(): Promise<AppSettings> {
  await db.init();
  return (
    (await db.get<AppSettings>('app_settings', 'default')) || {
      id: 'default',
      pos_layout_locked: false,
      updated_at: new Date().toISOString(),
    }
  );
}

async function salesBySync(status: NonNullable<Sale['kds_sync']>): Promise<Sale[]> {
  return db.getAllByIndex<Sale>('sales', 'kds_sync', status);
}

function lockHeldBy(
  settings: AppSettings | undefined,
  owner: string | undefined,
  now: number
): boolean {
  return (
    !!owner &&
    settings?.kds_lock_owner === owner &&
    (settings.kds_lock_expires_at || 0) > now
  );
}

function lockRemainingMs(settings: AppSettings | undefined, now: number): number {
  const expires = settings?.kds_lock_expires_at || 0;
  if (!settings?.kds_lock_owner || expires <= now) return 250;
  return Math.min(LOCK_TTL_MS, Math.max(250, expires - now + 50));
}

function announceLockRelease(): void {
  try {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(LOCK_CHANNEL);
    channel.postMessage({ type: 'kds-lock-released' });
    channel.close();
  } catch {
    // Another tab can still resume when the lock expires.
  }
}

function saleNeedsAutomaticDrain(sale: Sale): boolean {
  if (sale.kds_sync === 'sending') return true;
  if (sale.kds_sync !== 'pending' && sale.kds_sync !== 'failed') return false;
  if (saleNeedsKdsReconcile(sale) && !persistedKdsOrderId(sale)) return false;
  if ((sale.kds_attempt_count || 0) >= MAX_ATTEMPTS) return false;
  return true;
}

export function scheduleKdsDrain(
  delayMs = 0,
  fetchImpl: typeof fetch = consumerFetch
): void {
  if (!consumerStarted) return;
  if (drainTimer) clearTimeout(drainTimer);
  drainTimer = setTimeout(() => {
    drainTimer = null;
    void runScheduledDrain(fetchImpl);
  }, Math.max(0, delayMs));
}

async function runScheduledDrain(fetchImpl: typeof fetch): Promise<void> {
  if (!consumerStarted) return;
  if (drainRunning) {
    scheduleKdsDrain(250, fetchImpl);
    return;
  }
  drainRunning = true;
  try {
    await drainKdsQueue(fetchImpl);
  } catch {
    scheduleKdsDrain(1_000, fetchImpl);
  } finally {
    drainRunning = false;
  }
}

export function startKdsQueueConsumer(
  fetchImpl: typeof fetch = fetch
): () => void {
  consumerFetch = fetchImpl;
  if (consumerStarted) {
    scheduleKdsDrain(0, fetchImpl);
    return stopKdsQueueConsumer;
  }
  consumerStarted = true;
  if (typeof window !== 'undefined') {
    window.addEventListener('online', onNetworkBack);
  }
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      lockChannel = new BroadcastChannel(LOCK_CHANNEL);
      lockChannel.onmessage = () => scheduleKdsDrain(0, consumerFetch);
    }
  } catch {
    lockChannel = null;
  }
  stopQueueNotice = subscribeKdsQueueChange(() => {
    scheduleKdsDrain(0, consumerFetch);
  });
  scheduleKdsDrain(0, fetchImpl);
  return stopKdsQueueConsumer;
}

function onNetworkBack(): void {
  scheduleKdsDrain(0, consumerFetch);
}

export function stopKdsQueueConsumer(): void {
  consumerStarted = false;
  if (drainTimer) {
    clearTimeout(drainTimer);
    drainTimer = null;
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('online', onNetworkBack);
  }
  if (lockChannel) {
    lockChannel.close();
    lockChannel = null;
  }
  if (stopQueueNotice) {
    stopQueueNotice();
    stopQueueNotice = null;
  }
}

export function resetKdsQueueForTests(): void {
  stopKdsQueueConsumer();
  drainRunning = false;
}

export async function recoverKdsAttempts(): Promise<Sale[]> {
  await db.init();
  const settings = await readSettings();
  const now = Date.now();
  const sales = [
    ...(await salesBySync('sending')),
    ...(await salesBySync('uncertain')),
    ...(await salesBySync('pending')),
    ...(await salesBySync('failed')),
  ];
  const recovered: Sale[] = [];
  for (const listed of sales) {
    const updated = await db.runReadWrite(['sales', 'app_settings'], async (tx) => {
      const store = tx.objectStore('sales');
      const sale = (await idbRequest(store.get(listed.id))) as Sale | undefined;
      if (!sale) return null;
      if (sale.kds_sync === 'synced' || sale.kds_sync === 'uncertain') return null;
      const currentSettings = (await idbRequest(
        tx.objectStore('app_settings').get('default')
      )) as AppSettings | undefined;
      const liveOwner = sale.kds_attempt_owner;
      if (
        sale.kds_sync === 'sending' &&
        lockHeldBy(currentSettings || settings, liveOwner, now)
      ) {
        return null;
      }
      const confirmed = persistedKdsOrderId(sale);
      if (sale.kds_sync === 'sending') {
        const next: Sale = confirmed
          ? {
              ...sale,
              kds_sync: 'failed',
              kds_order_id: confirmed,
              kds_post_started: false,
              kds_attempt_token: undefined,
              kds_attempt_owner: undefined,
            }
          : {
              ...sale,
              kds_sync: 'uncertain',
              kds_post_started: true,
              kds_attempt_token: undefined,
              kds_attempt_owner: undefined,
            };
        await idbRequest(store.put(next));
        return next;
      }
      if (!sale.kds_post_started || confirmed) return null;
      const next: Sale = {
        ...sale,
        kds_sync: 'uncertain',
        kds_post_started: true,
        kds_attempt_token: undefined,
        kds_attempt_owner: undefined,
      };
      await idbRequest(store.put(next));
      return next;
    });
    if (updated) recovered.push(updated);
  }
  if (recovered.length > 0) notifyKdsQueueChange();
  return recovered;
}

export async function acquireKdsLock(
  owner = tabOwner,
  now = Date.now()
): Promise<boolean> {
  return db.runReadWrite(['app_settings'], async (tx) => {
    const store = tx.objectStore('app_settings');
    const settings =
      ((await idbRequest(store.get('default'))) as AppSettings | undefined) || {
        id: 'default',
        pos_layout_locked: false,
        updated_at: new Date().toISOString(),
      };
    const held =
      !!settings.kds_lock_owner && (settings.kds_lock_expires_at || 0) > now;
    if (held) return false;
    await idbRequest(
      store.put({
        ...settings,
        id: 'default',
        kds_lock_owner: owner,
        kds_lock_expires_at: now + LOCK_TTL_MS,
        updated_at: new Date().toISOString(),
      })
    );
    return true;
  });
}

export async function releaseKdsLock(owner = tabOwner): Promise<void> {
  let released = false;
  await db.runReadWrite(['app_settings'], async (tx) => {
    const store = tx.objectStore('app_settings');
    const settings = (await idbRequest(store.get('default'))) as
      | AppSettings
      | undefined;
    if (!settings || settings.kds_lock_owner !== owner) return;
    await idbRequest(
      store.put({
        ...settings,
        kds_lock_owner: undefined,
        kds_lock_expires_at: undefined,
        updated_at: new Date().toISOString(),
      })
    );
    released = true;
  });
  if (released) announceLockRelease();
}

export async function persistKdsAttempt(
  saleId: string,
  owner = tabOwner
): Promise<Sale> {
  const claimed = await claimKdsAttempt(saleId, owner);
  return claimed.sale;
}

async function claimKdsAttempt(
  saleId: string,
  owner = tabOwner,
  automatic = false
): Promise<{ sale: Sale; token: string; mode: 'post' | 'put' }> {
  const claimed = await db.runReadWrite(['sales'], async (tx) => {
    const store = tx.objectStore('sales');
    const sale = (await idbRequest(store.get(saleId))) as Sale | undefined;
    if (!sale) throw new Error('Venta no encontrada');
    if (automatic && sale.kds_sync === 'synced') {
      throw new Error('La venta ya está sincronizada');
    }
    if (saleNeedsKdsReconcile(sale) && !persistedKdsOrderId(sale)) {
      throw new Error('El envío a cocina está incierto y requiere conciliación');
    }
    if (sale.kds_sync === 'sending') {
      throw new Error('Ya hay un envío a cocina en curso para esta venta');
    }
    const confirmed = persistedKdsOrderId(sale);
    const freshBudget = sale.kds_sync === 'synced';
    const used = freshBudget ? 0 : sale.kds_attempt_count || 0;
    if (used >= MAX_ATTEMPTS) {
      throw new Error('Se alcanzó el tope de reintentos de cocina');
    }
    const token = crypto.randomUUID();
    const updated: Sale = {
      ...sale,
      kds_sync: 'sending',
      kds_attempt_owner: owner,
      kds_attempt_token: token,
      kds_attempt_at: new Date().toISOString(),
      kds_post_started: confirmed ? false : sale.kds_post_started,
      kds_attempt_count: used + 1,
    };
    await idbRequest(store.put(updated));
    return { sale: updated, token, mode: confirmed ? 'put' as const : 'post' as const };
  });
  notifyKdsQueueChange();
  return claimed;
}

async function saleStillOwned(
  saleId: string,
  token: string
): Promise<Sale | null> {
  const sale = await db.get<Sale>('sales', saleId);
  if (!sale || sale.kds_attempt_token !== token || sale.kds_sync !== 'sending') {
    return null;
  }
  return sale;
}

async function writeIfOwned(
  saleId: string,
  token: string,
  patch: Partial<Sale>
): Promise<Sale | null> {
  return db.runReadWrite(['sales'], async (tx) => {
    const store = tx.objectStore('sales');
    const sale = (await idbRequest(store.get(saleId))) as Sale | undefined;
    if (!sale || sale.kds_attempt_token !== token || sale.kds_sync !== 'sending') {
      return null;
    }
    const updated = { ...sale, ...patch };
    await idbRequest(store.put(updated));
    return updated;
  }).then((updated) => {
    if (updated) notifyKdsQueueChange();
    return updated;
  });
}

async function markUncertainIfOwned(saleId: string, token: string): Promise<void> {
  await writeIfOwned(saleId, token, {
    kds_sync: 'uncertain',
    kds_post_started: true,
    kds_attempt_token: undefined,
  });
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, { ...init, signal: controller.signal });
    const body = await response.text();
    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function clearReconcileToken(saleId: string, patch: Partial<Sale>): Promise<void> {
  await db.runReadWrite(['sales'], async (tx) => {
    const store = tx.objectStore('sales');
    const sale = (await idbRequest(store.get(saleId))) as Sale | undefined;
    if (!sale) return;
    await idbRequest(
      store.put({
        ...sale,
        ...patch,
        kds_attempt_token: undefined,
        kds_attempt_owner: undefined,
      })
    );
  });
  notifyKdsQueueChange();
}

export async function reconcileKdsSale(
  saleId: string,
  action: 'retry-put' | 'mark-reconciled',
  orderId?: string
): Promise<void> {
  const persisted = await readPersistedSaleForKds(saleId);
  if (!persisted) throw new Error('Venta no encontrada');
  if (action === 'mark-reconciled') {
    await markSaleKdsSync(saleId, 'synced', orderId || persisted.sale.kds_order_id);
    await clearReconcileToken(saleId, {
      kds_sync: 'synced',
      kds_post_started: false,
      kds_post_without_id: false,
      kds_attempt_count: 0,
    });
    return;
  }
  const confirmed = usableKdsOrderId(orderId) || persistedKdsOrderId(persisted.sale);
  if (!confirmed) {
    throw new Error('PUT solo está permitido con un ID confirmado');
  }
  await markSaleKdsSync(saleId, 'pending', confirmed);
  await clearReconcileToken(saleId, {
    kds_order_id: confirmed,
    kds_sync: 'pending',
    kds_post_started: false,
    kds_post_without_id: false,
    kds_attempt_count: 0,
  });
  scheduleKdsDrain(0);
}

export async function sendSaleThroughQueue(
  saleId: string,
  fetchImpl: typeof fetch = fetch,
  options?: { automatic?: boolean }
): Promise<{ ok: boolean; uncertain: boolean; message: string }> {
  const automatic = options?.automatic === true;
  const persisted = await readPersistedSaleForKds(saleId);
  if (!persisted) {
    return { ok: false, uncertain: false, message: 'Venta no encontrada' };
  }
  const settings = await readSettings();
  const mode = resolveKdsMode(settings);
  if (mode === 'off') {
    return { ok: true, uncertain: false, message: 'KDS apagado' };
  }

  await recoverKdsAttempts();
  let current = (await readPersistedSaleForKds(saleId))?.sale;
  if (!current) {
    return { ok: false, uncertain: false, message: 'Venta no encontrada' };
  }
  if (automatic && current.kds_sync === 'synced') {
    return { ok: true, uncertain: false, message: 'Pedido ya sincronizado' };
  }
  if (saleNeedsKdsReconcile(current) && !persistedKdsOrderId(current)) {
    return {
      ok: false,
      uncertain: true,
      message: 'El envío a cocina quedó incierto. Conciliá el pedido antes de reenviar.',
    };
  }
  if (
    current.kds_sync !== 'synced' &&
    (current.kds_attempt_count || 0) >= MAX_ATTEMPTS
  ) {
    if (automatic || current.kds_sync !== 'failed') {
      return {
        ok: false,
        uncertain: current.kds_sync === 'uncertain',
        message: 'Se alcanzó el tope de reintentos de cocina',
      };
    }
    await db.runReadWrite(['sales'], async (tx) => {
      const sale = (await idbRequest(
        tx.objectStore('sales').get(saleId)
      )) as Sale | undefined;
      if (!sale || sale.kds_sync !== 'failed') return;
      await idbRequest(
        tx.objectStore('sales').put({
          ...sale,
          kds_attempt_count: 0,
        })
      );
    });
    const refreshed = (await readPersistedSaleForKds(saleId))?.sale;
    if (!refreshed) {
      return { ok: false, uncertain: false, message: 'Venta no encontrada' };
    }
    current = refreshed;
  }
  if (current.kds_sync === 'failed' && (current.kds_attempt_count || 0) > 0) {
    await new Promise((resolve) =>
      setTimeout(resolve, retryDelayMs(current.kds_attempt_count || 1))
    );
  }

  const locked = await acquireKdsLock();
  if (!locked) {
    const latest = await readSettings();
    scheduleKdsDrain(lockRemainingMs(latest, Date.now()), fetchImpl);
    return {
      ok: false,
      uncertain: false,
      message: 'Otra pestaña está enviando pedidos a cocina',
    };
  }

  try {
    let claimed: { sale: Sale; token: string; mode: 'post' | 'put' };
    try {
      claimed = await claimKdsAttempt(saleId, tabOwner, automatic);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'No se pudo reclamar el envío';
      if (automatic && message.includes('ya está sincronizada')) {
        return { ok: true, uncertain: false, message: 'Pedido ya sincronizado' };
      }
      return {
        ok: false,
        uncertain: message.includes('incierto'),
        message,
      };
    }

    const owned = await saleStillOwned(saleId, claimed.token);
    if (!owned) {
      return {
        ok: false,
        uncertain: true,
        message: 'El envío a cocina cambió de dueño antes de salir',
      };
    }

    const payload = await buildCurrentSaleKdsPayload(saleId);
    if (!payload) {
      await writeIfOwned(saleId, claimed.token, {
        kds_sync: 'failed',
        kds_post_started: false,
        kds_attempt_token: undefined,
      });
      scheduleKdsDrain(retryDelayMs(claimed.sale.kds_attempt_count || 1), fetchImpl);
      return { ok: false, uncertain: false, message: 'No se pudo armar el pedido' };
    }

    if (mode === 'local') {
      const storedOrderId = persistedKdsOrderId(owned);
      const orderId = storedOrderId || crypto.randomUUID();
      const localOrder: KDSOrder = {
        id: orderId,
        ...payload,
        scheduled_time: payload.scheduled_time ?? undefined,
        customer_name: payload.customer_name ?? undefined,
        order_type: payload.order_type ?? undefined,
        delivery_address: payload.delivery_address ?? undefined,
        status: 'pending',
      };
      await db.put('kds_orders', localOrder);
      notifyLocalKdsChange();
      const written = await writeIfOwned(saleId, claimed.token, {
        kds_sync: 'synced',
        kds_order_id: orderId,
        kds_post_started: false,
        kds_attempt_count: 0,
        kds_attempt_token: undefined,
      });
      if (!written) {
        return {
          ok: false,
          uncertain: true,
          message: 'Una respuesta tardía no pisó el envío vigente',
        };
      }
      scheduleKdsDrain(0, fetchImpl);
      return { ok: true, uncertain: false, message: 'Pedido local enviado' };
    }

    if (!settings.kds_url) {
      await writeIfOwned(saleId, claimed.token, {
        kds_sync: 'failed',
        kds_post_started: false,
        kds_attempt_token: undefined,
      });
      return { ok: false, uncertain: false, message: 'No hay URL de cocina' };
    }

    if (claimed.mode === 'put') {
      const storedOrderId = persistedKdsOrderId(owned);
      if (!storedOrderId) {
        await markUncertainIfOwned(saleId, claimed.token);
        return {
          ok: false,
          uncertain: true,
          message: 'PUT solo está permitido con un ID confirmado',
        };
      }
      try {
        const response = await fetchWithTimeout(
          fetchImpl,
          `${settings.kds_url}/api/orders/${storedOrderId}`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          }
        );
        if (!(await saleStillOwned(saleId, claimed.token))) {
          return {
            ok: false,
            uncertain: false,
            message: 'Una respuesta tardía no pisó el envío vigente',
          };
        }
        if (!response.ok) {
          await writeIfOwned(saleId, claimed.token, {
            kds_sync: 'failed',
            kds_order_id: storedOrderId,
            kds_attempt_token: undefined,
          });
          scheduleKdsDrain(
            retryDelayMs(claimed.sale.kds_attempt_count || 1),
            fetchImpl
          );
          return { ok: false, uncertain: false, message: 'La cocina rechazó la actualización' };
        }
        await writeIfOwned(saleId, claimed.token, {
          kds_sync: 'synced',
          kds_order_id: storedOrderId,
          kds_post_started: false,
          kds_attempt_count: 0,
          kds_attempt_token: undefined,
        });
        scheduleKdsDrain(0, fetchImpl);
        return { ok: true, uncertain: false, message: 'Pedido actualizado' };
      } catch {
        if (await saleStillOwned(saleId, claimed.token)) {
          await writeIfOwned(saleId, claimed.token, {
            kds_sync: 'failed',
            kds_order_id: storedOrderId,
            kds_attempt_token: undefined,
          });
          scheduleKdsDrain(
            retryDelayMs(claimed.sale.kds_attempt_count || 1),
            fetchImpl
          );
        }
        return { ok: false, uncertain: false, message: 'No se pudo actualizar cocina' };
      }
    }

    try {
      const started = await writeIfOwned(saleId, claimed.token, {
        kds_post_started: true,
      });
      if (!started) {
        return {
          ok: false,
          uncertain: true,
          message: 'El envío a cocina cambió de dueño antes de salir',
        };
      }
      const response = await fetchWithTimeout(
        fetchImpl,
        `${settings.kds_url}/api/orders`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );
      if (!(await saleStillOwned(saleId, claimed.token))) {
        return {
          ok: false,
          uncertain: true,
          message: 'Una respuesta tardía no pisó el envío vigente',
        };
      }
      if (!response.ok) {
        await markUncertainIfOwned(saleId, claimed.token);
        return {
          ok: false,
          uncertain: true,
          message:
            'El envío a cocina quedó incierto. Conciliá el pedido antes de reenviar.',
        };
      }
      let orderId: string | undefined;
      try {
        const body = await response.json();
        orderId =
          usableKdsOrderId(body?.order?.id) || usableKdsOrderId(body?.id);
      } catch {
        orderId = undefined;
      }
      if (!orderId) {
        await writeIfOwned(saleId, claimed.token, {
          kds_sync: 'uncertain',
          kds_post_started: true,
          kds_post_without_id: true,
          kds_attempt_token: undefined,
        });
        return {
          ok: false,
          uncertain: true,
          message: KDS_POST_WITHOUT_ID_MESSAGE,
        };
      }
      const written = await writeIfOwned(saleId, claimed.token, {
        kds_sync: 'synced',
        kds_order_id: orderId,
        kds_post_started: false,
        kds_post_without_id: false,
        kds_attempt_count: 0,
        kds_attempt_token: undefined,
      });
      if (!written) {
        return {
          ok: false,
          uncertain: true,
          message: 'Una respuesta tardía no pisó el envío vigente',
        };
      }
      scheduleKdsDrain(0, fetchImpl);
      return { ok: true, uncertain: false, message: 'Pedido enviado' };
    } catch {
      await markUncertainIfOwned(saleId, claimed.token);
      return {
        ok: false,
        uncertain: true,
        message: 'El envío a cocina quedó incierto. Conciliá el pedido antes de reenviar.',
      };
    }
  } finally {
    await releaseKdsLock();
  }
}

export async function drainKdsQueue(
  fetchImpl: typeof fetch = fetch
): Promise<{ pending: number; uncertain: number; failed: number }> {
  await recoverKdsAttempts();
  const sales = [
    ...(await salesBySync('pending')),
    ...(await salesBySync('failed')),
  ];
  for (const sale of sales) {
    if (saleNeedsKdsReconcile(sale) && !persistedKdsOrderId(sale)) {
      continue;
    }
    if (
      sale.kds_sync !== 'synced' &&
      (sale.kds_attempt_count || 0) >= MAX_ATTEMPTS
    ) {
      continue;
    }
    await sendSaleThroughQueue(sale.id, fetchImpl, { automatic: true });
  }
  const leftover = [
    ...(await salesBySync('pending')),
    ...(await salesBySync('failed')),
    ...(await salesBySync('sending')),
  ];
  const waiting = leftover.filter(saleNeedsAutomaticDrain);
  if (waiting.length > 0) {
    const settings = await readSettings();
    const now = Date.now();
    const lockHeld =
      !!settings.kds_lock_owner && (settings.kds_lock_expires_at || 0) > now;
    const retryWait = waiting.some(
      (sale) => sale.kds_sync === 'failed' && (sale.kds_attempt_count || 0) > 0
    )
      ? Math.min(
          ...waiting
            .filter(
              (sale) =>
                sale.kds_sync === 'failed' && (sale.kds_attempt_count || 0) > 0
            )
            .map((sale) => retryDelayMs(sale.kds_attempt_count || 1))
        )
      : 0;
    const pendingOrSending = waiting.some(
      (sale) => sale.kds_sync === 'pending' || sale.kds_sync === 'sending'
    );
    scheduleKdsDrain(
      lockHeld
        ? lockRemainingMs(settings, now)
        : pendingOrSending
          ? Math.max(250, retryWait)
          : retryWait,
      fetchImpl
    );
  }
  return {
    pending: (await salesBySync('pending')).length,
    uncertain: (await salesBySync('uncertain')).length,
    failed: (await salesBySync('failed')).length,
  };
}

export async function listUncertainKdsSales(): Promise<Sale[]> {
  const sales = [
    ...(await salesBySync('uncertain')),
    ...(await salesBySync('pending')),
    ...(await salesBySync('failed')),
  ];
  return sales.filter(
    (sale) => sale.kds_sync === 'uncertain' || saleNeedsKdsReconcile(sale)
  );
}
