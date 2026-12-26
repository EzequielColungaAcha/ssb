export const EVENT_MODE_CHANNEL = 'ssb-event-mode';
export const EVENT_MODE_NOTICE_EVENT = 'ssb-event-mode-changed';

/** Aviso para releer la propia base. El contenido no es el valor de Modo Evento. */
export const EVENT_MODE_NOTICE = { type: 'ssb-event-mode-reread' } as const;

export function eventModeFromSettings(
  settings: { event_mode?: boolean } | null | undefined
): boolean {
  return settings?.event_mode === true;
}

export type EventModeSettingsReader = () => Promise<
  { event_mode?: boolean } | null | undefined
>;

export async function readEventModeFromSettings(
  readSettings: EventModeSettingsReader
): Promise<boolean> {
  const settings = await readSettings();
  return eventModeFromSettings(settings);
}

export interface EventModeChannel {
  postMessage(message: unknown): void;
  close(): void;
  addEventListener(
    type: 'message',
    listener: (event: MessageEvent) => void
  ): void;
  removeEventListener(
    type: 'message',
    listener: (event: MessageEvent) => void
  ): void;
}

export interface EventModeHost {
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject
  ): void;
  dispatchEvent?(event: Event): boolean;
}

export interface EventModeDocument {
  visibilityState?: string;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject
  ): void;
}

export function openEventModeChannel(
  channelName: string = EVENT_MODE_CHANNEL,
  factory?: (name: string) => EventModeChannel | null
): EventModeChannel | null {
  if (factory) {
    try {
      return factory(channelName);
    } catch {
      return null;
    }
  }

  try {
    if (typeof BroadcastChannel === 'undefined') return null;
    return new BroadcastChannel(channelName);
  } catch {
    return null;
  }
}

export function subscribeEventModeSync(options: {
  refresh: () => void | Promise<void>;
  host?: EventModeHost | null;
  doc?: EventModeDocument | null;
  channel?: EventModeChannel | null;
}): () => void {
  const host =
    options.host === undefined
      ? typeof window !== 'undefined'
        ? window
        : null
      : options.host;
  const doc =
    options.doc === undefined
      ? typeof document !== 'undefined'
        ? document
        : null
      : options.doc;
  const channel =
    options.channel === undefined ? openEventModeChannel() : options.channel;

  const refreshFromOwnDb = () => {
    void options.refresh();
  };

  const onNotice = () => {
    refreshFromOwnDb();
  };

  const onFocus = () => {
    refreshFromOwnDb();
  };

  const onVisibility = () => {
    if (!doc || doc.visibilityState === 'visible') {
      refreshFromOwnDb();
    }
  };

  host?.addEventListener(EVENT_MODE_NOTICE_EVENT, onNotice);
  host?.addEventListener('focus', onFocus);
  doc?.addEventListener('visibilitychange', onVisibility);
  channel?.addEventListener('message', onNotice);

  return () => {
    host?.removeEventListener(EVENT_MODE_NOTICE_EVENT, onNotice);
    host?.removeEventListener('focus', onFocus);
    doc?.removeEventListener('visibilitychange', onVisibility);
    channel?.removeEventListener('message', onNotice);
    channel?.close();
  };
}

export function notifyEventModeChanged(options?: {
  host?: EventModeHost | null;
  channel?: EventModeChannel | null;
  channelName?: string;
}): void {
  const host =
    options?.host === undefined
      ? typeof window !== 'undefined'
        ? window
        : null
      : options.host;

  if (host?.dispatchEvent) {
    host.dispatchEvent(new Event(EVENT_MODE_NOTICE_EVENT));
  }

  const ownsChannel = options?.channel === undefined;
  const channel = ownsChannel
    ? openEventModeChannel(options?.channelName)
    : options.channel;

  try {
    channel?.postMessage(EVENT_MODE_NOTICE);
  } catch {
    // El canal es opcional: el foco y la relectura local siguen valiendo.
  } finally {
    if (ownsChannel) {
      channel?.close();
    }
  }
}
