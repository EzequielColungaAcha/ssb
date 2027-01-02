const PREFIX = 'ssb-import-lock:';

export const IMPORT_LOCK_MS = 10 * 60_000;

type ImportLock = { owner: string; expiresAt: number };

const memoryLocks = new Map<string, ImportLock>();

function storageKey(dbName: string): string {
  return PREFIX + dbName;
}

function readStorage(dbName: string): ImportLock | null {
  try {
    const raw = localStorage.getItem(storageKey(dbName));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ImportLock>;
    if (typeof parsed.owner !== 'string' || typeof parsed.expiresAt !== 'number') {
      return null;
    }
    return { owner: parsed.owner, expiresAt: parsed.expiresAt };
  } catch {
    return null;
  }
}

export function readImportLock(dbName: string): ImportLock | null {
  const lock = readStorage(dbName) ?? memoryLocks.get(dbName) ?? null;
  if (!lock || lock.expiresAt <= Date.now()) return null;
  return lock;
}

export function publishImportLock(
  dbName: string,
  owner: string,
  expiresAt: number
): void {
  const lock = { owner, expiresAt };
  memoryLocks.set(dbName, lock);
  try {
    localStorage.setItem(storageKey(dbName), JSON.stringify(lock));
  } catch {
    // The in-memory lock still covers this realm when storage is unavailable.
  }
}

export function clearImportLock(dbName: string, owner: string): void {
  const current = readImportLock(dbName) ?? memoryLocks.get(dbName) ?? readStorage(dbName);
  if (current && current.owner !== owner) return;
  memoryLocks.delete(dbName);
  try {
    const stored = readStorage(dbName);
    if (!stored || stored.owner === owner) {
      localStorage.removeItem(storageKey(dbName));
    }
  } catch {
    // Storage may be unavailable in tests.
  }
}

export function clearImportLocksForTests(): void {
  memoryLocks.clear();
  try {
    const keys: string[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key?.startsWith(PREFIX)) keys.push(key);
    }
    for (const key of keys) localStorage.removeItem(key);
  } catch {
    // Storage may be unavailable in tests.
  }
}

export function assertImportUnlocked(dbName: string | null): void {
  if (!dbName) return;
  if (readImportLock(dbName)) {
    throw new Error('Hay una importación en curso');
  }
}
