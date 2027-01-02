const CHANNEL = 'ssb-kds-local';

export function notifyLocalKdsChange(): void {
  try {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(CHANNEL);
    channel.postMessage({ type: 'kds-local-changed' });
    channel.close();
  } catch {
    // A missing channel must not block the local kitchen write.
  }
}

export function subscribeLocalKdsChange(onChange: () => void): () => void {
  try {
    if (typeof BroadcastChannel === 'undefined') return () => {};
    const channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = () => onChange();
    return () => channel.close();
  } catch {
    return () => {};
  }
}

export function kdsReconnectDelayMs(attempt: number): number {
  return Math.min(30_000, 3000 * 2 ** Math.max(0, attempt));
}
