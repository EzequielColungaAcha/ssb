import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { db, type AppSettings, type Sale } from '../src/lib/indexeddb.ts';
import { checkoutSale, toCheckoutItems } from '../src/lib/saleCheckout.ts';
import {
  acquireKdsLock,
  drainKdsQueue,
  listUncertainKdsSales,
  persistKdsAttempt,
  recoverKdsAttempts,
  reconcileKdsSale,
  sendSaleThroughQueue,
  releaseKdsLock,
  startKdsQueueConsumer,
  stopKdsQueueConsumer,
} from '../src/lib/kdsQueue.ts';
import { subscribeKdsQueueChange } from '../src/lib/kdsQueueNotice.ts';
import { queryCashMovementsPage } from '../src/lib/cashMovementsPage.ts';
import { kdsReconnectDelayMs } from '../src/lib/kdsLocalNotice.ts';
import { resetTestDatabase, seedCatalog } from './helpers/idb.ts';

function plainItem() {
  return toCheckoutItems([
    {
      product_id: 'prod-plain',
      product_name: 'Gaseosa',
      product_price: 1000,
      production_cost: 400,
      quantity: 1,
      category: 'bebidas',
    },
  ]);
}

async function enableServerKds(url = 'http://kds.test') {
  await db.put('app_settings', {
    ...((await db.get<AppSettings>('app_settings', 'default')) as AppSettings),
    kds_mode: 'server',
    kds_url: url,
  });
}

async function expireLock(owner: string) {
  await db.put('app_settings', {
    ...((await db.get<AppSettings>('app_settings', 'default')) as AppSettings),
    kds_lock_owner: owner,
    kds_lock_expires_at: Date.now() - 1,
  });
}

describe('review 2 kitchen recovery and drain', () => {
  beforeEach(async () => {
    await resetTestDatabase();
    await seedCatalog({ productStock: 20 });
  });

  it('recovers an abandoned PUT with a confirmed id as retryable', async () => {
    await enableServerKds();
    const sale = await checkoutSale({
      checkoutId: 'abandoned-put',
      items: plainItem(),
      paymentMethod: 'online',
      eventMode: false,
    });
    await db.put('sales', {
      ...sale,
      kds_sync: 'sending',
      kds_order_id: 'order-confirmed',
      kds_attempt_owner: 'closed-tab',
      kds_attempt_token: 'old-token',
      kds_post_started: false,
      kds_attempt_count: 1,
    });
    await expireLock('closed-tab');
    const recovered = await recoverKdsAttempts();
    assert.equal(recovered.length, 1);
    assert.equal(recovered[0]?.kds_sync, 'failed');
    assert.equal(recovered[0]?.kds_order_id, 'order-confirmed');
    assert.equal(recovered[0]?.kds_attempt_token, undefined);
    const methods: string[] = [];
    const result = await sendSaleThroughQueue(sale.id, (async (_url, init) => {
      methods.push(String(init?.method));
      return new Response('{}', { status: 200 });
    }) as typeof fetch);
    assert.equal(result.ok, true);
    assert.deepEqual(methods, ['PUT']);
    const stored = await db.get<Sale>('sales', sale.id);
    assert.equal(stored?.kds_sync, 'synced');
    assert.equal(stored?.kds_attempt_count, 0);
  });

  it('recovers an ambiguous abandoned POST as uncertain and does not resend it', async () => {
    await enableServerKds();
    const sale = await checkoutSale({
      checkoutId: 'abandoned-post',
      items: plainItem(),
      paymentMethod: 'online',
      eventMode: false,
    });
    await persistKdsAttempt(sale.id, 'closed-tab');
    await db.put('sales', {
      ...((await db.get<Sale>('sales', sale.id)) as Sale),
      kds_post_started: true,
    });
    await expireLock('closed-tab');
    const recovered = await recoverKdsAttempts();
    assert.equal(recovered[0]?.kds_sync, 'uncertain');
    assert.equal(recovered[0]?.kds_attempt_token, undefined);
    let posts = 0;
    const result = await sendSaleThroughQueue(sale.id, (async () => {
      posts += 1;
      return new Response(JSON.stringify({ id: 'late' }), { status: 200 });
    }) as typeof fetch);
    assert.equal(result.uncertain, true);
    assert.equal(posts, 0);
  });

  it('does not list a live sending attempt as uncertain', async () => {
    await enableServerKds();
    const sale = await checkoutSale({
      checkoutId: 'live-send',
      items: plainItem(),
      paymentMethod: 'online',
      eventMode: false,
    });
    await persistKdsAttempt(sale.id, 'other-tab');
    await db.put('sales', {
      ...((await db.get<Sale>('sales', sale.id)) as Sale),
      kds_post_started: true,
    });
    await db.put('app_settings', {
      ...((await db.get<AppSettings>('app_settings', 'default')) as AppSettings),
      kds_lock_owner: 'other-tab',
      kds_lock_expires_at: Date.now() + 10_000,
    });
    const listed = await listUncertainKdsSales();
    assert.equal(listed.length, 0);
    const live = await db.get<Sale>('sales', sale.id);
    assert.equal(live?.kds_sync, 'sending');
  });

  it('ignores a late write after recovery invalidates the token', async () => {
    await enableServerKds();
    const sale = await checkoutSale({
      checkoutId: 'late-write',
      items: plainItem(),
      paymentMethod: 'online',
      eventMode: false,
    });
    const claimed = await persistKdsAttempt(sale.id, 'closed-tab');
    const token = claimed.kds_attempt_token;
    assert.ok(token);
    await expireLock('closed-tab');
    await recoverKdsAttempts();
    await db.runReadWrite(['sales'], async (tx) => {
      const store = tx.objectStore('sales');
      const current = (await new Promise<Sale>((resolve, reject) => {
        const request = store.get(sale.id);
        request.onsuccess = () => resolve(request.result as Sale);
        request.onerror = () => reject(request.error);
      }));
      if (current.kds_attempt_token === token && current.kds_sync === 'sending') {
        store.put({ ...current, kds_sync: 'synced', kds_order_id: 'late' });
      }
    });
    const stored = await db.get<Sale>('sales', sale.id);
    assert.equal(stored?.kds_sync, 'uncertain');
    assert.equal(stored?.kds_order_id, undefined);
  });

  it('resets the attempt budget after success and after a new valid resend', async () => {
    await enableServerKds();
    const sale = await checkoutSale({
      checkoutId: 'budget',
      items: plainItem(),
      paymentMethod: 'online',
      eventMode: false,
    });
    const okFetch = (async () =>
      new Response(JSON.stringify({ id: 'order-budget' }), {
        status: 200,
      })) as typeof fetch;
    const first = await sendSaleThroughQueue(sale.id, okFetch);
    assert.equal(first.ok, true);
    for (let i = 0; i < 6; i++) {
      const again = await sendSaleThroughQueue(sale.id, (async () =>
        new Response('{}', { status: 200 })) as typeof fetch);
      assert.equal(again.ok, true);
    }
    const stored = await db.get<Sale>('sales', sale.id);
    assert.equal(stored?.kds_sync, 'synced');
    assert.equal(stored?.kds_attempt_count, 0);
  });

  it('does not mark a missing kitchen URL as a started POST', async () => {
    await db.put('app_settings', {
      ...((await db.get<AppSettings>('app_settings', 'default')) as AppSettings),
      kds_mode: 'server',
      kds_url: '',
    });
    const sale = await checkoutSale({
      checkoutId: 'no-url',
      items: plainItem(),
      paymentMethod: 'online',
      eventMode: false,
    });
    let posts = 0;
    const result = await sendSaleThroughQueue(sale.id, (async () => {
      posts += 1;
      return new Response('{}', { status: 200 });
    }) as typeof fetch);
    const stored = await db.get<Sale>('sales', sale.id);
    assert.equal(result.ok, false);
    assert.equal(result.uncertain, false);
    assert.equal(posts, 0);
    assert.equal(stored?.kds_sync, 'failed');
    assert.equal(stored?.kds_post_started, false);
    const listed = await listUncertainKdsSales();
    assert.equal(listed.length, 0);
  });

  it('clears the token when reconciling an uncertain sale', async () => {
    await enableServerKds();
    const sale = await checkoutSale({
      checkoutId: 'reconcile-token',
      items: plainItem(),
      paymentMethod: 'online',
      eventMode: false,
    });
    await db.put('sales', {
      ...sale,
      kds_sync: 'uncertain',
      kds_post_started: true,
      kds_attempt_token: 'stale-token',
    });
    await reconcileKdsSale(sale.id, 'mark-reconciled', 'order-ok');
    const stored = await db.get<Sale>('sales', sale.id);
    assert.equal(stored?.kds_sync, 'synced');
    assert.equal(stored?.kds_attempt_token, undefined);
    assert.equal(stored?.kds_attempt_count, 0);
  });

  it('drains a second sale after the lock is released without a manual retry', async () => {
    await enableServerKds();
    const first = await checkoutSale({
      checkoutId: 'drain-1',
      items: plainItem(),
      paymentMethod: 'online',
      eventMode: false,
    });
    const second = await checkoutSale({
      checkoutId: 'drain-2',
      items: plainItem(),
      paymentMethod: 'online',
      eventMode: false,
    });
    assert.equal(await acquireKdsLock('other-tab'), true);
    const blocked = await sendSaleThroughQueue(second.id, (async () =>
      new Response(JSON.stringify({ id: 'nope' }), { status: 200 })) as typeof fetch);
    assert.equal(blocked.ok, false);
    assert.match(blocked.message, /Otra pestaña/);
    await db.put('app_settings', {
      ...((await db.get<AppSettings>('app_settings', 'default')) as AppSettings),
      kds_lock_owner: undefined,
      kds_lock_expires_at: undefined,
    });
    const posts: string[] = [];
    await drainKdsQueue((async (url) => {
      posts.push(String(url));
      return new Response(JSON.stringify({ id: `order-${posts.length}` }), {
        status: 200,
      });
    }) as typeof fetch);
    const storedFirst = await db.get<Sale>('sales', first.id);
    const storedSecond = await db.get<Sale>('sales', second.id);
    assert.equal(storedFirst?.kds_sync, 'synced');
    assert.equal(storedSecond?.kds_sync, 'synced');
    assert.equal(posts.length, 2);
  });

  it('times out while reading a delayed kitchen body', async () => {
    await enableServerKds();
    const sale = await checkoutSale({
      checkoutId: 'body-timeout',
      items: plainItem(),
      paymentMethod: 'online',
      eventMode: false,
    });
    const started = Date.now();
    const result = await sendSaleThroughQueue(sale.id, (async (_url, init) => {
      const signal = init?.signal;
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Headers(),
        text: () =>
          new Promise<string>((_resolve, reject) => {
            const timer = setTimeout(() => resolveLater(), 20_000);
            function resolveLater() {
              reject(new Error('body arrived too late'));
            }
            signal?.addEventListener('abort', () => {
              clearTimeout(timer);
              reject(new DOMException('Aborted', 'AbortError'));
            });
          }),
        json: async () => ({}),
      } as Response;
    }) as typeof fetch);
    const elapsed = Date.now() - started;
    assert.equal(result.uncertain, true);
    assert.equal(elapsed < 12_000, true);
    const stored = await db.get<Sale>('sales', sale.id);
    assert.equal(stored?.kds_sync, 'uncertain');
  });

  it('resolves movement sale numbers without one transaction per sale', async () => {
    const at = new Date().toISOString();
    for (let i = 1; i <= 3; i++) {
      await db.put('sales', {
        id: `sale-${i}`,
        sale_number: String(i),
        total_amount: 100,
        payment_method: 'cash',
        completed_at: at,
        created_at: at,
      } satisfies Sale);
      await db.put('cash_movements', {
        id: `mov-${i}`,
        movement_type: 'sale',
        sale_id: `sale-${i}`,
        created_at: at,
      });
    }
    const original = db.get.bind(db);
    let gets = 0;
    db.get = (async (store: string, id: string) => {
      if (store === 'sales') gets += 1;
      return original(store, id);
    }) as typeof db.get;
    try {
      const page = await queryCashMovementsPage({ pageSize: 100 });
      assert.equal(page.saleNumbers['sale-1'], '1');
      assert.equal(page.saleNumbers['sale-3'], '3');
      assert.equal(gets, 0);
    } finally {
      db.get = original;
    }
  });

  async function readsAfterInitialDrain(
    fetchImpl: typeof fetch
  ): Promise<{ reads: number; sends: number }> {
    const original = db.getAllByIndex.bind(db);
    let reads = 0;
    db.getAllByIndex = (async (store: string, index: string, query?: IDBValidKey) => {
      reads += 1;
      return original(store, index, query);
    }) as typeof db.getAllByIndex;
    let sends = 0;
    try {
      startKdsQueueConsumer((async (url, init) => {
        sends += 1;
        return fetchImpl(url, init);
      }) as typeof fetch);
      await new Promise((resolve) => setTimeout(resolve, 300));
      const afterDrain = reads;
      await new Promise((resolve) => setTimeout(resolve, 2500));
      assert.equal(reads, afterDrain);
      stopKdsQueueConsumer();
      const afterStop = reads;
      await new Promise((resolve) => setTimeout(resolve, 400));
      assert.equal(reads, afterStop);
      return { reads: afterDrain, sends };
    } finally {
      db.getAllByIndex = original;
      stopKdsQueueConsumer();
    }
  }

  it('stays idle for 2.5 seconds when the kitchen queue is empty', async () => {
    await enableServerKds();
    const result = await readsAfterInitialDrain(
      (async () => new Response('{}', { status: 200 })) as typeof fetch
    );
    assert.equal(result.sends, 0);
    assert.equal(result.reads > 0, true);
  });

  it('stays idle for 2.5 seconds when the only kitchen sale already exhausted its attempts', async () => {
    await enableServerKds();
    const sale = await checkoutSale({
      checkoutId: 'exhausted-idle',
      items: plainItem(),
      paymentMethod: 'online',
      eventMode: false,
    });
    await db.put('sales', {
      ...sale,
      kds_sync: 'failed',
      kds_order_id: 'order-exhausted',
      kds_attempt_count: 5,
      kds_post_started: false,
    });
    const result = await readsAfterInitialDrain(
      (async () => new Response('{}', { status: 200 })) as typeof fetch
    );
    assert.equal(result.sends, 0);
    const stored = await db.get<Sale>('sales', sale.id);
    assert.equal(stored?.kds_sync, 'failed');
    assert.equal(stored?.kds_attempt_count, 5);
  });

  it('drains a pending sale when the consumer starts', async () => {
    await enableServerKds();
    const sale = await checkoutSale({
      checkoutId: 'startup-pending',
      items: plainItem(),
      paymentMethod: 'online',
      eventMode: false,
    });
    assert.equal(sale.kds_sync, 'pending');
    let posts = 0;
    startKdsQueueConsumer((async (_url, init) => {
      if (init?.method === 'POST') posts += 1;
      return new Response(JSON.stringify({ id: 'order-startup' }), { status: 200 });
    }) as typeof fetch);
    const started = Date.now();
    let stored = await db.get<Sale>('sales', sale.id);
    while (stored?.kds_sync !== 'synced' && Date.now() - started < 2000) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      stored = await db.get<Sale>('sales', sale.id);
    }
    stopKdsQueueConsumer();
    assert.equal(stored?.kds_sync, 'synced');
    assert.equal(posts, 1);
  });

  it('waits for the other tab lock and then drains once', async () => {
    await enableServerKds();
    const sale = await checkoutSale({
      checkoutId: 'two-tab-lock',
      items: plainItem(),
      paymentMethod: 'online',
      eventMode: false,
    });
    assert.equal(await acquireKdsLock('other-tab'), true);
    await db.put('app_settings', {
      ...((await db.get<AppSettings>('app_settings', 'default')) as AppSettings),
      kds_lock_owner: 'other-tab',
      kds_lock_expires_at: Date.now() + 400,
    });
    let posts = 0;
    startKdsQueueConsumer((async (_url, init) => {
      if (init?.method === 'POST') posts += 1;
      return new Response(JSON.stringify({ id: 'order-two-tab' }), { status: 200 });
    }) as typeof fetch);
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(posts, 0);
    assert.equal((await db.get<Sale>('sales', sale.id))?.kds_sync, 'pending');
    await releaseKdsLock('other-tab');
    const started = Date.now();
    let stored = await db.get<Sale>('sales', sale.id);
    while (stored?.kds_sync !== 'synced' && Date.now() - started < 2000) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      stored = await db.get<Sale>('sales', sale.id);
    }
    stopKdsQueueConsumer();
    assert.equal(stored?.kds_sync, 'synced');
    assert.equal(posts, 1);
  });

  it('does not let an automatic checkout send claim a sale that is already synced', async () => {
    await enableServerKds();
    const sale = await checkoutSale({
      checkoutId: 'checkout-synced',
      items: plainItem(),
      paymentMethod: 'online',
      eventMode: false,
    });
    await db.put('sales', {
      ...sale,
      kds_sync: 'synced',
      kds_order_id: 'order-checkout',
      kds_attempt_count: 0,
    });
    let puts = 0;
    const automatic = await sendSaleThroughQueue(
      sale.id,
      (async (_url, init) => {
        if (init?.method === 'PUT') puts += 1;
        return new Response('{}', { status: 200 });
      }) as typeof fetch,
      { automatic: true }
    );
    assert.equal(automatic.ok, true);
    assert.equal(puts, 0);
    const manual = await sendSaleThroughQueue(sale.id, (async (_url, init) => {
      if (init?.method === 'PUT') puts += 1;
      return new Response(JSON.stringify({ id: 'order-checkout' }), { status: 200 });
    }) as typeof fetch);
    assert.equal(manual.ok, true);
    assert.equal(puts, 1);
  });

  it('notices an uncertain sale that the consumer marks in the background', async () => {
    await enableServerKds();
    const sale = await checkoutSale({
      checkoutId: 'background-uncertain',
      items: plainItem(),
      paymentMethod: 'online',
      eventMode: false,
    });
    let notices = 0;
    const stop = subscribeKdsQueueChange(() => {
      notices += 1;
    });
    try {
      startKdsQueueConsumer((async () => new Response('no', { status: 500 })) as typeof fetch);
      const started = Date.now();
      let stored = await db.get<Sale>('sales', sale.id);
      while (stored?.kds_sync !== 'uncertain' && Date.now() - started < 2000) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        stored = await db.get<Sale>('sales', sale.id);
      }
      assert.equal(stored?.kds_sync, 'uncertain');
      assert.equal(notices > 0, true);
    } finally {
      stop();
      stopKdsQueueConsumer();
    }
  });

  it('does not let an automatic drain claim a sale that became synced', async () => {
    await enableServerKds();
    const sale = await checkoutSale({
      checkoutId: 'stale-drain',
      items: plainItem(),
      paymentMethod: 'online',
      eventMode: false,
    });
    await db.put('sales', {
      ...sale,
      kds_sync: 'failed',
      kds_order_id: 'order-stale',
      kds_attempt_count: 1,
      kds_post_started: false,
    });
    let puts = 0;
    const pending = sendSaleThroughQueue(
      sale.id,
      (async (_url, init) => {
        if (init?.method === 'PUT') puts += 1;
        return new Response('{}', { status: 200 });
      }) as typeof fetch,
      { automatic: true }
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    await db.put('sales', {
      ...((await db.get<Sale>('sales', sale.id)) as Sale),
      kds_sync: 'synced',
      kds_order_id: 'order-stale',
      kds_attempt_count: 0,
    });
    const automatic = await pending;
    assert.equal(automatic.ok, true);
    assert.equal(puts, 0);
    const manual = await sendSaleThroughQueue(sale.id, (async (_url, init) => {
      if (init?.method === 'PUT') puts += 1;
      return new Response('{}', { status: 200 });
    }) as typeof fetch);
    assert.equal(manual.ok, true);
    assert.equal(puts, 1);
  });

  it('grows the websocket reconnect wait and caps it', () => {
    assert.equal(kdsReconnectDelayMs(0), 3000);
    assert.equal(kdsReconnectDelayMs(1), 6000);
    assert.equal(kdsReconnectDelayMs(2), 12000);
    assert.equal(kdsReconnectDelayMs(8), 30000);
  });
});
