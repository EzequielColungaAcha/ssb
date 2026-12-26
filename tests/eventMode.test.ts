import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  EVENT_MODE_NOTICE,
  EVENT_MODE_NOTICE_EVENT,
  eventModeFromSettings,
  notifyEventModeChanged,
  openEventModeChannel,
  readEventModeFromSettings,
  subscribeEventModeSync,
  type EventModeChannel,
} from '../src/lib/eventMode.ts';

class FakeChannel implements EventModeChannel {
  posted: unknown[] = [];
  closed = false;
  private listeners = new Set<(event: MessageEvent) => void>();

  postMessage(message: unknown): void {
    this.posted.push(message);
  }

  close(): void {
    this.closed = true;
  }

  addEventListener(
    _type: 'message',
    listener: (event: MessageEvent) => void
  ): void {
    this.listeners.add(listener);
  }

  removeEventListener(
    _type: 'message',
    listener: (event: MessageEvent) => void
  ): void {
    this.listeners.delete(listener);
  }

  emit(data: unknown): void {
    const event = { data } as MessageEvent;
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}

function wait(ms = 20): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('event mode settings', () => {
  it('defaults to off when settings or event_mode are missing', async () => {
    assert.equal(eventModeFromSettings(undefined), false);
    assert.equal(eventModeFromSettings(null), false);
    assert.equal(eventModeFromSettings({}), false);
    assert.equal(eventModeFromSettings({ event_mode: false }), false);
    assert.equal(
      await readEventModeFromSettings(async () => undefined),
      false
    );
  });

  it('is on only when event_mode is true', async () => {
    assert.equal(eventModeFromSettings({ event_mode: true }), true);
    assert.equal(
      await readEventModeFromSettings(async () => ({ event_mode: true })),
      true
    );
  });
});

describe('event mode sync', () => {
  it('treats BroadcastChannel as a notice and re-reads the local value', async () => {
    const channel = new FakeChannel();
    const host = new EventTarget();
    let localEnabled = false;
    const seen: boolean[] = [];

    const unsubscribe = subscribeEventModeSync({
      refresh: async () => {
        seen.push(
          await readEventModeFromSettings(async () => ({
            event_mode: localEnabled,
          }))
        );
      },
      host,
      doc: null,
      channel,
    });

    channel.emit({ event_mode: true, enabled: true });
    await wait();
    assert.deepEqual(seen, [false]);

    localEnabled = true;
    channel.emit(EVENT_MODE_NOTICE);
    await wait();
    assert.deepEqual(seen, [false, true]);

    unsubscribe();
  });

  it('re-reads on focus and on becoming visible', async () => {
    const host = new EventTarget();
    const doc = new EventTarget() as EventTarget & { visibilityState: string };
    doc.visibilityState = 'hidden';
    let reads = 0;

    const unsubscribe = subscribeEventModeSync({
      refresh: () => {
        reads += 1;
      },
      host,
      doc,
      channel: null,
    });

    host.dispatchEvent(new Event('focus'));
    assert.equal(reads, 1);

    doc.dispatchEvent(new Event('visibilitychange'));
    assert.equal(reads, 1);

    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    assert.equal(reads, 2);

    unsubscribe();
  });

  it('cleans up listeners and closes the channel', async () => {
    const channel = new FakeChannel();
    const host = new EventTarget();
    let reads = 0;

    const unsubscribe = subscribeEventModeSync({
      refresh: () => {
        reads += 1;
      },
      host,
      doc: null,
      channel,
    });

    unsubscribe();
    assert.equal(channel.closed, true);

    channel.emit(EVENT_MODE_NOTICE);
    host.dispatchEvent(new Event('focus'));
    host.dispatchEvent(new Event(EVENT_MODE_NOTICE_EVENT));
    await wait();
    assert.equal(reads, 0);
  });

  it('keeps working when BroadcastChannel is unavailable', () => {
    const host = new EventTarget();
    let reads = 0;
    const unsubscribe = subscribeEventModeSync({
      refresh: () => {
        reads += 1;
      },
      host,
      doc: null,
      channel: openEventModeChannel('ssb-event-mode-missing', () => {
        throw new Error('BroadcastChannel unavailable');
      }),
    });

    host.dispatchEvent(new Event('focus'));
    assert.equal(reads, 1);
    unsubscribe();
  });

  it('posts only a reread notice, not a foreign event_mode value', () => {
    const channel = new FakeChannel();
    const host = new EventTarget();
    let notices = 0;
    host.addEventListener(EVENT_MODE_NOTICE_EVENT, () => {
      notices += 1;
    });

    notifyEventModeChanged({ host, channel });

    assert.equal(notices, 1);
    assert.deepEqual(channel.posted, [EVENT_MODE_NOTICE]);
    assert.equal(channel.closed, false);
  });

  it('syncs two tabs through BroadcastChannel without trusting the payload', async () => {
    if (typeof BroadcastChannel === 'undefined') return;

    const channelName = `ssb-event-mode-test-${Date.now()}`;
    let tabAValue = false;
    let tabBValue = true;
    const tabBChannel = new BroadcastChannel(channelName);
    const unsubscribeB = subscribeEventModeSync({
      refresh: async () => {
        tabBValue = await readEventModeFromSettings(async () => ({
          event_mode: tabAValue,
        }));
      },
      host: new EventTarget(),
      doc: null,
      channel: tabBChannel,
    });

    const tabAChannel = new BroadcastChannel(channelName);
    tabAValue = true;
    notifyEventModeChanged({
      host: new EventTarget(),
      channel: tabAChannel,
    });
    await wait(40);
    assert.equal(tabBValue, true);

    tabAChannel.postMessage({ event_mode: false });
    tabAValue = true;
    await wait(40);
    assert.equal(tabBValue, true);

    unsubscribeB();
    tabAChannel.close();
  });
});
