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
  ensureActiveBusiness,
  getActiveBusiness,
  listBusinesses,
} from '../lib/businessRegistry';
import { businessesOfferedOnBootError } from '../lib/existingDatabase';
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
  const activeIdRef = useRef<string | null>(null);
  const bootIdRef = useRef(0);

  const boot = useCallback(async () => {
    const bootId = ++bootIdRef.current;
    let failedActiveId: string | null = null;
    setBooting(true);
    setBootError(null);
    setEscapeBusinesses([]);
    setSwitchingId(null);
    try {
      const active = await ensureActiveBusiness();
      if (bootId !== bootIdRef.current) return;
      if (!active) {
        setBusiness(null);
        setBusinesses([]);
        activeIdRef.current = null;
        return;
      }
      failedActiveId = active.id;
      await db.init(active.dbName);
      if (bootId !== bootIdRef.current) return;
      activeIdRef.current = active.id;
      setBusiness(active);
      const rows = await listBusinesses();
      if (bootId !== bootIdRef.current) return;
      setBusinesses(rows);
    } catch (error) {
      if (bootId !== bootIdRef.current) return;
      console.error('Error al abrir el negocio activo:', error);
      setBusiness(null);
      setBootError(
        error instanceof Error && error.message.startsWith('No se encontró la base')
          ? 'No se encontró la base del negocio. No se creó una base vacía de reemplazo.'
          : error instanceof Error && error.message.includes('está bloqueada')
            ? 'La base del negocio está bloqueada por otra conexión.'
            : 'No se pudo abrir el negocio.'
      );
      try {
        const rows = await listBusinesses();
        if (bootId !== bootIdRef.current) return;
        let activeId = failedActiveId;
        if (!activeId) {
          const active = await getActiveBusiness();
          if (bootId !== bootIdRef.current) return;
          activeId = active?.id ?? null;
        }
        setEscapeBusinesses(businessesOfferedOnBootError(rows, activeId));
      } catch (listError) {
        if (bootId !== bootIdRef.current) return;
        console.error(
          'No se pudieron leer los negocios registrados:',
          listError
        );
        setEscapeBusinesses([]);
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
            disabled={switchingId !== null}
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
                  disabled={switchingId !== null}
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
