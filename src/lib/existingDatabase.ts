export const LEGACY_DB_NAME = 'POS_DB';

export const REQUIRED_BUSINESS_STORES = [
  'products',
  'sales',
  'sale_items',
  'logo_config',
] as const;

export interface RecoveredBusinessCandidate {
  id: string;
  dbName: string;
}

export function isRecoverableDatabaseName(name: string): boolean {
  return name === LEGACY_DB_NAME || name.startsWith('POS_DB_');
}

export function hasBusinessSchema(storeNames: ArrayLike<string>): boolean {
  const names = new Set(Array.from(storeNames));
  return REQUIRED_BUSINESS_STORES.every((store) => names.has(store));
}

export function pendingMarkerId(dbName: string): string {
  return `pending:${dbName}`;
}

export function isPendingMarkerId(id: string): boolean {
  return id.startsWith('pending:');
}

export function dbNameFromPendingMarkerId(id: string): string | null {
  return isPendingMarkerId(id) ? id.slice('pending:'.length) : null;
}

export function selectRecoverableCandidates<T extends { dbName: string }>(
  candidates: T[],
  registeredDbNames: Iterable<string>,
  pendingDbNames: Iterable<string>
): T[] {
  const registered = new Set(registeredDbNames);
  const pending = new Set(pendingDbNames);
  const seen = new Set<string>();
  const selected: T[] = [];

  for (const candidate of candidates) {
    if (!isRecoverableDatabaseName(candidate.dbName)) continue;
    if (registered.has(candidate.dbName) || pending.has(candidate.dbName)) {
      continue;
    }
    if (seen.has(candidate.dbName)) continue;
    seen.add(candidate.dbName);
    selected.push(candidate);
  }

  return selected;
}

export function chooseRecoveredActiveDbName(
  dbNames: string[],
  registryWasEmpty: boolean
): string | null {
  if (!registryWasEmpty || dbNames.length === 0) return null;
  if (dbNames.includes(LEGACY_DB_NAME)) return LEGACY_DB_NAME;
  return [...dbNames].sort((a, b) => a.localeCompare(b))[0] ?? null;
}

export function chooseActiveBusinessId(
  businesses: Array<{ id: string; created_at: string }>,
  activeId: string | null
): string | null {
  if (businesses.length === 0) return null;
  if (activeId && businesses.some((business) => business.id === activeId)) {
    return activeId;
  }
  return (
    [...businesses].sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
      ?.id ?? null
  );
}

export function businessesOfferedOnBootError<T extends { id: string }>(
  businesses: T[],
  failedActiveId: string | null
): T[] {
  if (!failedActiveId) return [...businesses];
  return businesses.filter((business) => business.id !== failedActiveId);
}

export function shouldOfferUnrecoverableDelete(input: {
  failedAttempts: number;
  blocked: boolean;
  knownBusiness: boolean;
  openFailed: boolean;
}): boolean {
  return (
    input.openFailed &&
    input.knownBusiness &&
    !input.blocked &&
    input.failedAttempts >= 2
  );
}

export function countOpenFailure(input: {
  previous: { id: string | null; count: number };
  attemptedBusinessId: string | null;
  openFailed: boolean;
  blocked: boolean;
}): { id: string | null; count: number } {
  if (!input.openFailed || !input.attemptedBusinessId || input.blocked) {
    return input.previous;
  }
  if (input.previous.id === input.attemptedBusinessId) {
    return {
      id: input.attemptedBusinessId,
      count: input.previous.count + 1,
    };
  }
  return { id: input.attemptedBusinessId, count: 1 };
}

const unresolvedBlockedOpens = new Map<string, number>();

export function blockedDatabaseOpenMessage(name: string): string {
  return `La base ${name} está bloqueada por otra conexión`;
}

export function hasUnresolvedBlockedOpen(name: string): boolean {
  return (unresolvedBlockedOpens.get(name) ?? 0) > 0;
}

export function noteUnresolvedBlockedOpen(name: string): void {
  unresolvedBlockedOpens.set(name, (unresolvedBlockedOpens.get(name) ?? 0) + 1);
}

export function releaseUnresolvedBlockedOpen(name: string): void {
  const current = unresolvedBlockedOpens.get(name) ?? 0;
  if (current <= 1) unresolvedBlockedOpens.delete(name);
  else unresolvedBlockedOpens.set(name, current - 1);
}

export function transactionComplete(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('La transacción se canceló'));
    transaction.onerror = () =>
      reject(transaction.error ?? new Error('La transacción falló'));
  });
}

function requestError(request: IDBRequest, fallback: string): Error {
  return request.error ?? new Error(fallback);
}

export function openExistingDatabase(
  name: string
): Promise<IDBDatabase | null> {
  if (hasUnresolvedBlockedOpen(name)) {
    return Promise.reject(new Error(blockedDatabaseOpenMessage(name)));
  }

  return new Promise((resolve, reject) => {
    let missing = false;
    let settled = false;
    let blocked = false;
    const request = indexedDB.open(name);

    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      action();
    };

    request.onupgradeneeded = (event) => {
      if (event.oldVersion === 0) {
        missing = true;
        request.transaction?.abort();
      }
    };
    request.onblocked = () => {
      if (settled) return;
      settled = true;
      blocked = true;
      noteUnresolvedBlockedOpen(name);
      reject(new Error(blockedDatabaseOpenMessage(name)));
    };
    request.onsuccess = () => {
      if (settled) {
        request.result.close();
        if (blocked) releaseUnresolvedBlockedOpen(name);
        return;
      }
      finish(() => resolve(request.result));
    };
    request.onerror = () => {
      if (settled) {
        if (blocked) releaseUnresolvedBlockedOpen(name);
        return;
      }
      finish(() => {
        if (missing) resolve(null);
        else reject(requestError(request, `No se pudo abrir ${name}`));
      });
    };
  });
}

export function openExistingDatabaseAtVersion(
  name: string,
  version: number,
  upgrade: (database: IDBDatabase, transaction: IDBTransaction) => void
): Promise<IDBDatabase> {
  if (hasUnresolvedBlockedOpen(name)) {
    return Promise.reject(new Error(blockedDatabaseOpenMessage(name)));
  }

  return new Promise((resolve, reject) => {
    let missing = false;
    let settled = false;
    let blocked = false;
    const request = indexedDB.open(name, version);

    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      action();
    };

    request.onupgradeneeded = (event) => {
      if (event.oldVersion === 0) {
        missing = true;
        request.transaction?.abort();
        return;
      }
      if (!request.transaction) {
        request.transaction?.abort();
        return;
      }
      upgrade(request.result, request.transaction);
    };
    request.onblocked = () => {
      if (settled) return;
      settled = true;
      blocked = true;
      noteUnresolvedBlockedOpen(name);
      reject(new Error(blockedDatabaseOpenMessage(name)));
    };
    request.onsuccess = () => {
      if (settled) {
        request.result.close();
        if (blocked) releaseUnresolvedBlockedOpen(name);
        return;
      }
      finish(() => resolve(request.result));
    };
    request.onerror = () => {
      if (settled) {
        if (blocked) releaseUnresolvedBlockedOpen(name);
        return;
      }
      finish(() => {
        if (missing) {
          reject(new Error(`No se encontró la base ${name}`));
          return;
        }
        reject(requestError(request, `No se pudo abrir ${name}`));
      });
    };
  });
}

export async function openRegisteredBusinessDatabase(
  name: string,
  version: number,
  upgrade: (database: IDBDatabase, transaction: IDBTransaction) => void
): Promise<IDBDatabase> {
  const existing = await openExistingDatabase(name);
  if (!existing) {
    throw new Error(`No se encontró la base ${name}`);
  }

  const currentVersion = existing.version;
  existing.close();

  if (currentVersion > version) {
    throw new Error(`La base ${name} tiene una versión más nueva`);
  }

  return openExistingDatabaseAtVersion(name, version, upgrade);
}

export function createBusinessDatabase(
  name: string,
  version: number,
  upgrade: (database: IDBDatabase, transaction: IDBTransaction) => void
): Promise<IDBDatabase> {
  if (hasUnresolvedBlockedOpen(name)) {
    return Promise.reject(new Error(blockedDatabaseOpenMessage(name)));
  }

  return new Promise((resolve, reject) => {
    let created = false;
    let settled = false;
    let blocked = false;
    const request = indexedDB.open(name, version);

    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      action();
    };

    request.onupgradeneeded = (event) => {
      if (event.oldVersion !== 0) {
        request.transaction?.abort();
        return;
      }
      created = true;
      if (!request.transaction) {
        request.transaction?.abort();
        return;
      }
      upgrade(request.result, request.transaction);
    };
    request.onblocked = () => {
      if (settled) return;
      settled = true;
      blocked = true;
      noteUnresolvedBlockedOpen(name);
      reject(new Error(blockedDatabaseOpenMessage(name)));
    };
    request.onsuccess = () => {
      const database = request.result;
      if (settled) {
        database.close();
        if (blocked) releaseUnresolvedBlockedOpen(name);
        return;
      }
      if (!created) {
        database.close();
        finish(() =>
          reject(new Error(`La base ${name} ya existía y no se reutilizó`))
        );
        return;
      }
      finish(() => resolve(database));
    };
    request.onerror = () => {
      if (settled) {
        if (blocked) releaseUnresolvedBlockedOpen(name);
        return;
      }
      finish(() =>
        reject(requestError(request, `No se pudo crear la base ${name}`))
      );
    };
  });
}
