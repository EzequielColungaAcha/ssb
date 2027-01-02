const CHANNEL = 'ssb-kds-queue';
const listeners = new Set<() => void>();

export function notifyKdsQueueChange(): void {
  for (const listener of listeners) listener();
  try {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(CHANNEL);
    channel.postMessage({ type: 'kds-queue-changed' });
    channel.close();
  } catch {
    // A missing channel must not block the kitchen queue write.
  }
}

export function subscribeKdsQueueChange(onChange: () => void): () => void {
  listeners.add(onChange);
  let channel: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(CHANNEL);
      channel.onmessage = () => onChange();
    }
  } catch {
    channel = null;
  }
  return () => {
    listeners.delete(onChange);
    channel?.close();
  };
}
