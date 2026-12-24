/**
 * crypto.randomUUID() is limited to secure contexts (HTTPS or localhost).
 * The POS is also opened over LAN HTTP, where that method is missing.
 */
function randomUUIDFallback(): `${string}-${string}-${string}-${string}-${string}` {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function installRandomUUIDPolyfill(): void {
  if (typeof crypto === 'undefined' || typeof crypto.randomUUID === 'function') {
    return;
  }

  Object.defineProperty(crypto, 'randomUUID', {
    value: randomUUIDFallback,
    configurable: true,
  });
}

installRandomUUIDPolyfill();
