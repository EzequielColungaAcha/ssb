import {
  DB_VERSION,
  LogoConfig,
  db,
  ensureBusinessStores,
} from './indexeddb';
import {
  LEGACY_DB_NAME,
  chooseActiveBusinessId,
  chooseRecoveredActiveDbName,
  createBusinessDatabase,
  dbNameFromPendingMarkerId,
  hasBusinessSchema,
  isRecoverableDatabaseName,
  openExistingDatabase,
  pendingMarkerId,
  selectRecoverableCandidates,
  transactionComplete,
} from './existingDatabase';
import { assertImportUnlocked } from './importLock';

const REGISTRY_NAME = 'POS_REGISTRY';
const REGISTRY_VERSION = 1;
const ACTIVE_ID = 'active';

export interface BusinessRecord {
  id: string;
  name: string;
  acronym: string;
  logo_image?: string;
  dbName: string;
  created_at: string;
}

interface ActivePointer {
  id: typeof ACTIVE_ID;
  business_id: string;
}

interface PendingCreation {
  id: string;
  dbName: string;
  business_id: string;
  created_at: string;
}

let registryDb: IDBDatabase | null = null;

function openRegistry(): Promise<IDBDatabase> {
  if (registryDb) return Promise.resolve(registryDb);

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(REGISTRY_NAME, REGISTRY_VERSION);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      registryDb = request.result;
      resolve(request.result);
    };
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains('businesses')) {
        database.createObjectStore('businesses', { keyPath: 'id' });
      }
      if (!database.objectStoreNames.contains('meta')) {
        database.createObjectStore('meta', { keyPath: 'id' });
      }
    };
  });
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore<T>(
  name: 'businesses' | 'meta',
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const database = await openRegistry();
  const transaction = database.transaction(name, mode);
  const completed =
    mode === 'readwrite' ? transactionComplete(transaction) : null;
  const result = await requestToPromise(run(transaction.objectStore(name)));
  if (completed) await completed;
  return result;
}

async function runRegistryWrite(
  run: (transaction: IDBTransaction) => void
): Promise<void> {
  const database = await openRegistry();
  const transaction = database.transaction(['businesses', 'meta'], 'readwrite');
  const completed = transactionComplete(transaction);
  try {
    run(transaction);
  } catch (error) {
    transaction.abort();
    throw error;
  }
  await completed;
}

export function suggestAcronym(name: string): string {
  const cleaned = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const words = cleaned.trim().split(/\s+/).filter(Boolean);
  const raw =
    words.length > 1
      ? words
          .slice(0, 3)
          .map((word) => word[0] || '')
          .join('')
      : cleaned.trim().slice(0, 3);
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5) || 'POS';
}

export async function listBusinesses(): Promise<BusinessRecord[]> {
  const rows = await withStore(
    'businesses',
    'readonly',
    (store) => store.getAll() as IDBRequest<BusinessRecord[]>
  );
  return rows.sort((a, b) => a.created_at.localeCompare(b.created_at));
}

async function readActiveId(): Promise<string | null> {
  const row = await withStore(
    'meta',
    'readonly',
    (store) => store.get(ACTIVE_ID) as IDBRequest<ActivePointer | undefined>
  );
  return row?.business_id ?? null;
}

export async function setActiveBusiness(id: string): Promise<void> {
  await withStore('meta', 'readwrite', (store) =>
    store.put({ id: ACTIVE_ID, business_id: id } satisfies ActivePointer)
  );
}

async function clearActiveBusiness(): Promise<void> {
  await withStore('meta', 'readwrite', (store) => store.delete(ACTIVE_ID));
}

export async function getActiveBusiness(): Promise<BusinessRecord | null> {
  const businesses = await listBusinesses();
  if (businesses.length === 0) return null;
  const activeId = chooseActiveBusinessId(businesses, await readActiveId());
  return businesses.find((business) => business.id === activeId) ?? null;
}

async function putBusiness(business: BusinessRecord): Promise<void> {
  await withStore('businesses', 'readwrite', (store) => store.put(business));
}

export async function syncActiveBranding(
  patch: Partial<Pick<BusinessRecord, 'name' | 'acronym' | 'logo_image'>>
): Promise<void> {
  const active = await getActiveBusiness();
  if (!active) return;
  await putBusiness({ ...active, ...patch });
}

async function listPendingDbNames(): Promise<string[]> {
  const rows = await withStore(
    'meta',
    'readonly',
    (store) => store.getAll() as IDBRequest<Array<PendingCreation | ActivePointer>>
  );
  return rows
    .map((row) => dbNameFromPendingMarkerId(row.id))
    .filter((name): name is string => Boolean(name));
}

async function listEnumeratedBusinessDatabaseNames(): Promise<string[]> {
  const factory = indexedDB as IDBFactory & {
    databases?: () => Promise<Array<{ name?: string }>>;
  };
  if (typeof factory.databases !== 'function') return [];

  try {
    const databases = await factory.databases();
    return databases
      .map((entry) => entry.name)
      .filter((name): name is string => Boolean(name))
      .filter(isRecoverableDatabaseName);
  } catch (error) {
    console.warn('No se pudieron enumerar las bases de negocio:', error);
    return [];
  }
}

function readLogoFromDatabase(
  database: IDBDatabase
): Promise<LogoConfig | undefined> {
  return new Promise((resolve, reject) => {
    if (!database.objectStoreNames.contains('logo_config')) {
      resolve(undefined);
      return;
    }
    const transaction = database.transaction('logo_config', 'readonly');
    const request = transaction.objectStore('logo_config').getAll();
    request.onsuccess = () => {
      const rows = request.result as LogoConfig[];
      resolve(rows[0]);
    };
    request.onerror = () => reject(request.error);
  });
}

function businessFromLogo(
  dbName: string,
  logo: LogoConfig | undefined
): BusinessRecord {
  const acronym = logo?.acronym?.trim();
  const name =
    dbName === LEGACY_DB_NAME
      ? acronym && acronym !== 'SSB'
        ? acronym
        : 'Súper Smash Burger'
      : acronym || dbName;

  return {
    id: crypto.randomUUID(),
    name,
    acronym: acronym || (dbName === LEGACY_DB_NAME ? 'SSB' : 'POS'),
    logo_image: undefined,
    dbName,
    created_at: new Date().toISOString(),
  };
}

async function inspectRecoverableDatabase(
  dbName: string
): Promise<BusinessRecord | null> {
  const database = await openExistingDatabase(dbName);
  if (!database) return null;

  try {
    if (!hasBusinessSchema(database.objectStoreNames)) return null;
    const logo = await readLogoFromDatabase(database);
    return businessFromLogo(dbName, logo);
  } finally {
    database.close();
  }
}

async function recoverOrphanBusinesses(): Promise<{
  inspectionFailed: boolean;
  inspectionError: unknown;
  businesses: BusinessRecord[];
}> {
  const registered = await listBusinesses();
  const pending = await listPendingDbNames();
  const enumerated = await listEnumeratedBusinessDatabaseNames();
  const names = [LEGACY_DB_NAME, ...enumerated];
  const candidates = selectRecoverableCandidates(
    names.map((dbName) => ({ dbName })),
    registered.map((business) => business.dbName),
    pending
  );

  const recovered: BusinessRecord[] = [];
  let inspectionFailed = false;
  let inspectionError: unknown = null;
  for (const candidate of candidates) {
    try {
      const business = await inspectRecoverableDatabase(candidate.dbName);
      if (business) recovered.push(business);
    } catch (error) {
      inspectionFailed = true;
      if (inspectionError == null) inspectionError = error;
      console.warn(
        'No se pudo inspeccionar la base huérfana:',
        candidate.dbName,
        error
      );
    }
  }
  if (recovered.length === 0) {
    return { inspectionFailed, inspectionError, businesses: registered };
  }

  await runRegistryWrite((transaction) => {
    const businessStore = transaction.objectStore('businesses');
    const metaStore = transaction.objectStore('meta');
    const existingRequest = businessStore.getAll();
    const pendingRequest = metaStore.getAll();
    let existing: BusinessRecord[] | null = null;
    let pendingRows: Array<{ id: string; business_id?: string }> | null = null;

    const commitRecovery = () => {
      if (!existing || !pendingRows) return;
      const pendingNames = pendingRows
        .map((row) => dbNameFromPendingMarkerId(row.id))
        .filter((name): name is string => Boolean(name));
      const fresh = selectRecoverableCandidates(
        recovered,
        existing.map((business) => business.dbName),
        pendingNames
      );
      for (const business of fresh) businessStore.put(business);

      if (existing.length === 0) {
        const activeDbName = chooseRecoveredActiveDbName(
          fresh.map((business) => business.dbName),
          true
        );
        const active = fresh.find((business) => business.dbName === activeDbName);
        if (active) {
          metaStore.put({
            id: ACTIVE_ID,
            business_id: active.id,
          } satisfies ActivePointer);
        }
        return;
      }

      const activeId =
        pendingRows.find((row) => row.id === ACTIVE_ID)?.business_id ?? null;
      const pointerIsValid = Boolean(
        activeId && existing.some((business) => business.id === activeId)
      );
      if (pointerIsValid) return;

      const fallbackId = chooseActiveBusinessId(existing, null);
      if (!fallbackId) return;
      metaStore.put({
        id: ACTIVE_ID,
        business_id: fallbackId,
      } satisfies ActivePointer);
    };

    existingRequest.onsuccess = () => {
      existing = existingRequest.result as BusinessRecord[];
      try {
        commitRecovery();
      } catch (error) {
        transaction.abort();
        console.error(error);
      }
    };
    pendingRequest.onsuccess = () => {
      pendingRows = pendingRequest.result as Array<{
        id: string;
        business_id?: string;
      }>;
      try {
        commitRecovery();
      } catch (error) {
        transaction.abort();
        console.error(error);
      }
    };
  });

  return {
    inspectionFailed,
    inspectionError,
    businesses: await listBusinesses(),
  };
}

export async function bootBusinessSession(): Promise<{
  active: BusinessRecord | null;
  businesses: BusinessRecord[];
}> {
  const recovery = await recoverOrphanBusinesses();
  const existing = recovery.businesses;
  if (existing.length === 0) {
    if (recovery.inspectionFailed) {
      throw recovery.inspectionError instanceof Error
        ? recovery.inspectionError
        : new Error('No se pudo inspeccionar una base de negocio.');
    }
    return { active: null, businesses: [] };
  }

  const storedActiveId = await readActiveId();
  const activeId = chooseActiveBusinessId(existing, storedActiveId);
  const active = existing.find((business) => business.id === activeId) ?? null;
  if (active && storedActiveId !== active.id) {
    await setActiveBusiness(active.id);
  }
  return { active, businesses: existing };
}

export async function ensureActiveBusiness(): Promise<BusinessRecord | null> {
  const session = await bootBusinessSession();
  return session.active;
}

async function writePendingCreation(business: BusinessRecord): Promise<void> {
  await withStore('meta', 'readwrite', (store) =>
    store.put({
      id: pendingMarkerId(business.dbName),
      dbName: business.dbName,
      business_id: business.id,
      created_at: business.created_at,
    } satisfies PendingCreation)
  );
}

async function writeLogo(
  database: IDBDatabase,
  business: BusinessRecord
): Promise<void> {
  const transaction = database.transaction('logo_config', 'readwrite');
  const completed = transactionComplete(transaction);
  transaction.objectStore('logo_config').add({
    id: crypto.randomUUID(),
    acronym: business.acronym,
    logo_image: business.logo_image,
    updated_at: new Date().toISOString(),
  } satisfies LogoConfig);
  await completed;
}

async function commitCreatedBusiness(business: BusinessRecord): Promise<void> {
  await runRegistryWrite((transaction) => {
    transaction.objectStore('businesses').put(business);
    transaction.objectStore('meta').put({
      id: ACTIVE_ID,
      business_id: business.id,
    } satisfies ActivePointer);
    transaction.objectStore('meta').delete(pendingMarkerId(business.dbName));
  });
}

export async function createBusiness(input: {
  name: string;
  acronym?: string;
  logo_image?: string;
}): Promise<BusinessRecord> {
  const name = input.name.trim();
  if (!name) throw new Error('El nombre del negocio es obligatorio');

  const id = crypto.randomUUID();
  const acronym = (input.acronym || suggestAcronym(name)).trim() || 'POS';
  const business: BusinessRecord = {
    id,
    name,
    acronym,
    logo_image: input.logo_image,
    dbName: `POS_DB_${id}`,
    created_at: new Date().toISOString(),
  };

  await writePendingCreation(business);

  const database = await createBusinessDatabase(
    business.dbName,
    DB_VERSION,
    ensureBusinessStores
  );
  try {
    await writeLogo(database, business);
  } finally {
    database.close();
  }

  const stored = { ...business, logo_image: undefined };
  await commitCreatedBusiness(stored);
  return stored;
}

export async function activateBusiness(
  id: string,
  options?: { confirmCart?: boolean }
): Promise<void> {
  const { isPosCheckoutBusy, isPosCartOpen } = await import('./posBusy');
  if (isPosCheckoutBusy()) {
    throw new Error('Hay un cobro en curso');
  }
  if (isPosCartOpen() && !options?.confirmCart) {
    throw new Error('Hay un pedido abierto');
  }
  await db.init();
  assertImportUnlocked(db.databaseName);
  try {
    const settings = await db.get<{
      import_lock_owner?: string;
      import_lock_expires_at?: number;
    }>('app_settings', 'default');
    if (
      settings?.import_lock_owner &&
      (settings.import_lock_expires_at || 0) > Date.now()
    ) {
      throw new Error('Hay una importación en curso');
    }
  } catch (error) {
    if (error instanceof Error && error.message === 'Hay una importación en curso') {
      throw error;
    }
  }
  await setActiveBusiness(id);
  db.close();
  window.location.reload();
}

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: unknown) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve();
    };
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => finish();
    request.onerror = () => finish(request.error);
    request.onblocked = () => {
      finish(
        new Error(`No se pudo borrar ${name} porque hay otra conexión abierta`)
      );
    };
  });
}

export async function deleteBusiness(id: string): Promise<void> {
  const { isPosCheckoutBusy, isPosCartOpen } = await import('./posBusy');
  if (isPosCheckoutBusy()) {
    throw new Error('Hay un cobro en curso');
  }
  if (isPosCartOpen()) {
    throw new Error('Hay un pedido abierto');
  }
  await db.init();
  assertImportUnlocked(db.databaseName);
  const businesses = await listBusinesses();
  const target = businesses.find((business) => business.id === id);
  if (!target) return;

  db.close();
  await deleteDatabase(target.dbName);

  await withStore('businesses', 'readwrite', (store) => store.delete(id));

  const remaining = (await listBusinesses()).sort((a, b) =>
    b.created_at.localeCompare(a.created_at)
  );
  if (remaining.length > 0) {
    await setActiveBusiness(remaining[0].id);
  } else {
    await clearActiveBusiness();
  }
  window.location.reload();
}
