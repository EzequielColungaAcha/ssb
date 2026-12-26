import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { db } from '../lib/indexeddb';
import {
  BusinessRecord,
  activateBusiness,
  deleteBusiness,
  ensureActiveBusiness,
  getActiveBusiness,
  listBusinesses,
} from '../lib/businessRegistry';
import {
  businessesOfferedOnBootError,
  countOpenFailure,
  shouldOfferUnrecoverableDelete,
} from '../lib/existingDatabase';
import { LoadingScreen } from '../components/LoadingScreen';
import { CreateBusinessForm } from '../components/CreateBusinessForm';

interface BusinessContextType {
  business: BusinessRecord;
  businesses: BusinessRecord[];
  applyLocal: (
    patch: Partial<Pick<BusinessRecord, 'name' | 'acronym' | 'logo_image'>>
  ) => void;
}

const BusinessContext = createContext<BusinessContextType | undefined>(undefined);

export function BusinessProvider({ children }: { children: ReactNode }) {
  const [booting, setBooting] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [business, setBusiness] = useState<BusinessRecord | null>(null);
  const [businesses, setBusinesses] = useState<BusinessRecord[]>([]);
  const [escapeBusinesses, setEscapeBusinesses] = useState<BusinessRecord[]>(
    []
  );
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [failedBusiness, setFailedBusiness] = useState<BusinessRecord | null>(
    null
  );
  const [offerDelete, setOfferDelete] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const activeIdRef = useRef<string | null>(null);
  const bootIdRef = useRef(0);
  const failedBootRef = useRef<{ id: string | null; count: number }>({
    id: null,
    count: 0,
  });

  const boot = useCallback(async () => {
    const bootId = ++bootIdRef.current;
    let failedActiveId: string | null = null;
    let openFailed = false;
    setBooting(true);
    setBootError(null);
    setEscapeBusinesses([]);
    setSwitchingId(null);
    setOfferDelete(false);
    setConfirmDelete(false);
    setConfirmText('');
    setDeleteError(null);
    try {
      const active = await ensureActiveBusiness();
      if (bootId !== bootIdRef.current) return;
      if (!active) {
        setBusiness(null);
        setBusinesses([]);
        setFailedBusiness(null);
        activeIdRef.current = null;
        failedBootRef.current = { id: null, count: 0 };
        return;
      }
      failedActiveId = active.id;
      try {
        await db.init(active.dbName);
      } catch (openError) {
        openFailed = true;
        throw openError;
      }
      if (bootId !== bootIdRef.current) return;
      activeIdRef.current = active.id;
      setBusiness(active);
      setFailedBusiness(null);
      failedBootRef.current = { id: null, count: 0 };
      const rows = await listBusinesses();
      if (bootId !== bootIdRef.current) return;
      setBusinesses(rows);
    } catch (error) {
      if (bootId !== bootIdRef.current) return;
      console.error('Error al abrir el negocio activo:', error);
      const blocked =
        error instanceof Error && error.message.includes('está bloqueada');
      setBusiness(null);
      setBootError(
        error instanceof Error && error.message.startsWith('No se encontró la base')
          ? 'No se encontró la base del negocio. No se creó una base vacía de reemplazo.'
          : blocked
            ? 'La base del negocio está bloqueada por otra conexión.'
            : 'No se pudo abrir el negocio.'
      );
      try {
        const rows = await listBusinesses();
        if (bootId !== bootIdRef.current) return;
        let navigationId = failedActiveId;
        if (!navigationId) {
          const active = await getActiveBusiness();
          if (bootId !== bootIdRef.current) return;
          navigationId = active?.id ?? null;
        }
        setEscapeBusinesses(businessesOfferedOnBootError(rows, navigationId));
        const failed = openFailed
          ? (rows.find((item) => item.id === failedActiveId) ?? null)
          : null;
        setFailedBusiness(failed);
        failedBootRef.current = countOpenFailure({
          previous: failedBootRef.current,
          attemptedBusinessId: failedActiveId,
          openFailed,
          blocked,
        });
        setOfferDelete(
          shouldOfferUnrecoverableDelete({
            failedAttempts: failedBootRef.current.count,
            blocked,
            knownBusiness: Boolean(failed),
            openFailed,
          })
        );
      } catch (listError) {
        if (bootId !== bootIdRef.current) return;
        console.error(
          'No se pudieron leer los negocios registrados:',
          listError
        );
        setFailedBusiness(null);
        setEscapeBusinesses([]);
        setOfferDelete(false);
      }
    } finally {
      if (bootId === bootIdRef.current) setBooting(false);
    }
  }, []);

  const openEscapeBusiness = useCallback(async (id: string) => {
    setSwitchingId(id);
    try {
      await activateBusiness(id);
    } catch (error) {
      console.error('No se pudo abrir el otro negocio:', error);
      setSwitchingId(null);
    }
  }, []);

  const handleDeleteFailedBusiness = useCallback(async () => {
    if (
      !failedBusiness ||
      confirmText !== failedBusiness.name ||
      deleting ||
      switchingId
    ) {
      return;
    }
    try {
      setDeleting(true);
      setDeleteError(null);
      await deleteBusiness(failedBusiness.id);
    } catch (error) {
      console.error('No se pudo eliminar el negocio:', error);
      setDeleteError('No se pudo eliminar el negocio');
      setDeleting(false);
    }
  }, [confirmText, deleting, failedBusiness, switchingId]);

  useEffect(() => {
    void boot();
    return () => {
      bootIdRef.current += 1;
    };
  }, [boot]);

  const applyLocal = useCallback(
    (patch: Partial<Pick<BusinessRecord, 'name' | 'acronym' | 'logo_image'>>) => {
      const id = activeIdRef.current;
      if (!id) return;
      setBusiness((current) =>
        current && current.id === id ? { ...current, ...patch } : current
      );
      setBusinesses((current) =>
        current.map((item) => (item.id === id ? { ...item, ...patch } : item))
      );
    },
    []
  );

  if (booting) return <LoadingScreen />;

  if (bootError) {
    const busy = switchingId !== null || deleting;
    const matches =
      failedBusiness !== null && confirmText === failedBusiness.name;

    return (
      <div
        className='min-h-screen flex items-center justify-center p-6'
        style={{
          backgroundColor: 'var(--color-background)',
          color: 'var(--color-text)',
        }}
      >
        <div
          className='w-full max-w-md rounded-lg shadow-lg p-6'
          style={{ backgroundColor: 'var(--color-background-secondary)' }}
        >
          <h1
            className='text-2xl font-bold mb-2'
            style={{ color: 'var(--color-primary)' }}
          >
            No se pudo abrir el negocio
          </h1>
          <p className='text-sm opacity-70 mb-4'>{bootError}</p>
          <button
            type='button'
            onClick={() => void boot()}
            disabled={busy}
            className='w-full px-4 py-3 rounded-lg font-semibold disabled:opacity-50'
            style={{
              backgroundColor: 'var(--color-primary)',
              color: 'var(--color-on-primary, #fff)',
            }}
          >
            Reintentar
          </button>
          {escapeBusinesses.length > 0 && (
            <div className='mt-4 space-y-2'>
              <p className='text-sm opacity-70'>
                También podés abrir otro negocio:
              </p>
              {escapeBusinesses.map((item) => (
                <button
                  key={item.id}
                  type='button'
                  disabled={busy}
                  onClick={() => void openEscapeBusiness(item.id)}
                  className='w-full flex items-center gap-2 px-3 py-2 rounded-lg text-left disabled:opacity-50'
                  style={{
                    backgroundColor: 'var(--color-background-accent)',
                    color: 'var(--color-text)',
                  }}
                >
                  <span className='text-xs font-bold w-10 shrink-0'>
                    {item.acronym}
                  </span>
                  <span className='text-sm font-medium truncate'>
                    {switchingId === item.id ? 'Abriendo...' : item.name}
                  </span>
                </button>
              ))}
            </div>
          )}
          {offerDelete && failedBusiness && (
            <div className='mt-4 space-y-3'>
              {!confirmDelete ? (
                <button
                  type='button'
                  disabled={busy}
                  onClick={() => setConfirmDelete(true)}
                  className='w-full px-4 py-3 rounded-lg font-semibold disabled:opacity-50'
                  style={{
                    backgroundColor: '#dc2626',
                    color: '#fff',
                  }}
                >
                  Eliminar {failedBusiness.name}
                </button>
              ) : (
                <div className='space-y-3'>
                  <p className='text-sm'>
                    Esto borra {failedBusiness.name} y lo que haya quedado de
                    ese negocio. No se puede deshacer.
                  </p>
                  <p className='text-sm'>
                    Escribí <strong>{failedBusiness.name}</strong> para
                    confirmar:
                  </p>
                  <input
                    type='text'
                    value={confirmText}
                    onChange={(event) => setConfirmText(event.target.value)}
                    placeholder={failedBusiness.name}
                    disabled={deleting}
                    className='w-full rounded-lg px-3 py-2 border'
                    style={{
                      backgroundColor: 'var(--color-background)',
                      color: 'var(--color-text)',
                      borderColor: 'var(--color-background-accent)',
                    }}
                  />
                  {deleteError && (
                    <p className='text-sm text-red-600'>{deleteError}</p>
                  )}
                  <div className='flex gap-2'>
                    <button
                      type='button'
                      onClick={() => void handleDeleteFailedBusiness()}
                      disabled={!matches || deleting || switchingId !== null}
                      className='flex-1 px-4 py-3 rounded-lg font-semibold disabled:opacity-50'
                      style={{
                        backgroundColor: '#dc2626',
                        color: '#fff',
                      }}
                    >
                      {deleting ? 'Eliminando...' : 'Eliminar negocio'}
                    </button>
                    <button
                      type='button'
                      disabled={deleting}
                      onClick={() => {
                        setConfirmDelete(false);
                        setConfirmText('');
                        setDeleteError(null);
                      }}
                      className='px-4 py-3 rounded-lg font-semibold disabled:opacity-50'
                      style={{
                        backgroundColor: 'var(--color-background-accent)',
                        color: 'var(--color-text)',
                      }}
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (!business) {
    return (
      <div
        className='min-h-screen flex items-center justify-center p-6'
        style={{
          backgroundColor: 'var(--color-background)',
          color: 'var(--color-text)',
        }}
      >
        <div
          className='w-full max-w-md rounded-lg shadow-lg p-6'
          style={{ backgroundColor: 'var(--color-background-secondary)' }}
        >
          <h1
            className='text-2xl font-bold mb-2'
            style={{ color: 'var(--color-primary)' }}
          >
            Crear negocio
          </h1>
          <p className='text-sm opacity-70 mb-4'>
            Todavía no hay un negocio. Creá el primero para empezar a vender.
          </p>
          <CreateBusinessForm />
        </div>
      </div>
    );
  }

  return (
    <BusinessContext.Provider value={{ business, businesses, applyLocal }}>
      {children}
    </BusinessContext.Provider>
  );
}

export function useBusiness() {
  const context = useContext(BusinessContext);
  if (!context) {
    throw new Error('useBusiness must be used within a BusinessProvider');
  }
  return context;
}
