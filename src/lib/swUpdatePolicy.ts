export const SSB_CACHE_PREFIX = 'ssb-pos-app-';

export function isSsbCacheName(name: string): boolean {
  return name.startsWith(SSB_CACHE_PREFIX);
}

export function oldSsbCachesToDelete(
  cacheNames: string[],
  currentCacheName: string,
  allWindowClientsAccepted: boolean
): string[] {
  if (!allWindowClientsAccepted) return [];
  return cacheNames.filter(
    (name) => isSsbCacheName(name) && name !== currentCacheName
  );
}

export function shouldAcceptUpdateNow(posBusy: boolean): boolean {
  return !posBusy;
}
