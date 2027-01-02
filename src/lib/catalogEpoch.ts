let epoch = 0;
const STAMP_KEY = 'ssb-catalog-stamp';

export function bumpCatalogEpoch(): void {
  epoch += 1;
  try {
    localStorage.setItem(STAMP_KEY, `${Date.now()}:${epoch}:${Math.random()}`);
  } catch {
    // Other tabs still see the in-memory epoch of this tab.
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(STAMP_KEY));
  }
}

export function readCatalogEpoch(): number {
  return epoch;
}

export function readCatalogStamp(): string {
  try {
    return localStorage.getItem(STAMP_KEY) || '';
  } catch {
    return '';
  }
}

export const CATALOG_STAMP_KEY = STAMP_KEY;
