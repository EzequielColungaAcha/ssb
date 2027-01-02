import { lazy, Suspense, useState, useEffect } from 'react';
import {
  Store,
  Package,
  BarChart3,
  Settings,
  History,
  Wallet,
  ChevronLeft,
  ChevronRight,
  Moon,
  Sun,
  Beef,
} from 'lucide-react';
import { Toaster } from 'sonner';
import { ThemeProvider, useTheme } from './contexts/ThemeContext';
import { LogoProvider, useLogo } from './contexts/LogoContext';
import { BusinessProvider } from './contexts/BusinessContext';
import { BusinessSwitcher } from './components/BusinessSwitcher';
import { POSView } from './components/POSView';
import { LoadingScreen, ViewLoader } from './components/LoadingScreen';
import { isPosBusy, subscribePosBusy } from './lib/posBusy';
import { acceptAppUpdateAndReload } from './lib/appUpdate';
import { translations as t } from './lib/translations';
import { db } from './lib/indexeddb';
import { useEventMode } from './hooks/useEventMode';

const ProductsView = lazy(() =>
  import('./components/ProductsView').then((module) => ({
    default: module.ProductsView,
  }))
);
const SalesView = lazy(() =>
  import('./components/SalesView').then((module) => ({
    default: module.SalesView,
  }))
);
const MetricsView = lazy(() =>
  import('./components/MetricsView').then((module) => ({
    default: module.MetricsView,
  }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((module) => ({
    default: module.SettingsView,
  }))
);
const CashDrawerView = lazy(() =>
  import('./components/CashDrawerView').then((module) => ({
    default: module.CashDrawerView,
  }))
);
const MateriaPrimaView = lazy(() =>
  import('./components/MateriaPrimaView').then((module) => ({
    default: module.MateriaPrimaView,
  }))
);

function SidebarClock() {
  const [currentTime, setCurrentTime] = useState('');

  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      const hours = String(now.getHours()).padStart(2, '0');
      const minutes = String(now.getMinutes()).padStart(2, '0');
      setCurrentTime(`${hours}:${minutes}`);
    };
    updateTime();
    const msUntilNextMinute = 60000 - (Date.now() % 60000);
    let interval: ReturnType<typeof setInterval> | undefined;
    const timeout = setTimeout(() => {
      updateTime();
      interval = setInterval(updateTime, 60000);
    }, msUntilNextMinute);
    return () => {
      clearTimeout(timeout);
      if (interval) clearInterval(interval);
    };
  }, []);

  return <>{currentTime}</>;
}

type View =
  | 'pos'
  | 'products'
  | 'materiaprima'
  | 'sales'
  | 'metrics'
  | 'cashdrawer'
  | 'settings';

function AppContent() {
  const [currentView, setCurrentView] = useState<View>('pos');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [posMounted, setPosMounted] = useState(true);
  const { eventMode } = useEventMode();
  const { loading: logoLoading } = useLogo();
  const { theme, toggleTheme, isLoading: themeLoading } = useTheme();

  useEffect(() => {
    const checkDatabase = async () => {
      try {
        await db.init();
        if (
          !db.hasStore('materia_prima') ||
          !db.hasStore('product_materia_prima')
        ) {
          setNeedsRefresh(true);
        }
      } catch (error) {
        console.error('Database check error:', error);
      }
    };

    checkDatabase();
  }, []);

  useEffect(() => {
    if (currentView === 'pos') setPosMounted(true);
  }, [currentView]);

  useEffect(() => {
    return subscribePosBusy(() => {
      const pending = (window as Window & { __ssbPendingReload?: boolean })
        .__ssbPendingReload;
      if (pending && !isPosBusy()) {
        acceptAppUpdateAndReload();
      }
    });
  }, []);

  if (logoLoading || themeLoading) {
    return <LoadingScreen />;
  }

  const navigation = [
    { id: 'pos' as View, label: t.nav.pos, icon: Store },
    { id: 'cashdrawer' as View, label: t.nav.cashDrawer, icon: Wallet },
    { id: 'sales' as View, label: t.nav.sales, icon: History },
    { id: 'products' as View, label: t.nav.products, icon: Package },
    { id: 'materiaprima' as View, label: 'Materia Prima', icon: Beef },
    { id: 'metrics' as View, label: t.nav.metrics, icon: BarChart3 },
    { id: 'settings' as View, label: t.nav.settings, icon: Settings },
  ];

  const renderOtherView = () => {
    switch (currentView) {
      case 'products':
        return <ProductsView />;
      case 'materiaprima':
        return <MateriaPrimaView />;
      case 'sales':
        return <SalesView />;
      case 'metrics':
        return <MetricsView />;
      case 'cashdrawer':
        return <CashDrawerView />;
      case 'settings':
        return <SettingsView />;
      default:
        return null;
    }
  };

  return (
    <div
      className='flex h-screen'
      style={{
        backgroundColor: 'var(--color-background)',
        color: 'var(--color-text)',
      }}
    >
      {needsRefresh && (
        <div
          className='fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50'
          style={{ zIndex: 9999 }}
        >
          <div
            className='rounded-lg shadow-lg p-8 max-w-md'
            style={{ backgroundColor: 'var(--color-background-secondary)' }}
          >
            <h2
              className='text-2xl font-bold mb-4'
              style={{ color: 'var(--color-primary)' }}
            >
              Actualización Requerida
            </h2>
            <p className='mb-6' style={{ color: 'var(--color-text)' }}>
              La base de datos necesita actualizarse para soportar las nuevas
              funciones de Materia Prima. Por favor, recargá la página para
              continuar.
            </p>
            <button
              onClick={() => window.location.reload()}
              className='w-full px-4 py-3 rounded-lg text-white font-semibold'
              style={{ backgroundColor: 'var(--color-primary)' }}
            >
              Recargar Página
            </button>
          </div>
        </div>
      )}
      <nav
        className={`${
          sidebarCollapsed ? 'w-20' : 'w-72'
        } relative z-20 shadow-lg flex flex-col transition-all duration-300`}
        style={{ backgroundColor: 'var(--color-background-secondary)' }}
      >
        <div className='p-4 border-b dark:border-gray-700'>
          <BusinessSwitcher collapsed={sidebarCollapsed} />
          <div
            className={`mt-3 ${
              sidebarCollapsed
                ? 'text-xl flex justify-center'
                : 'text-3xl text-center'
            } font-mono font-bold`}
            style={{ color: 'var(--color-text)' }}
          >
            <SidebarClock />
          </div>
        </div>

        <div className='flex-1 min-h-0 overflow-y-auto p-3 space-y-2'>
          {navigation.map((item) => {
            const Icon = item.icon;
            const isActive = currentView === item.id;

            return (
              <button
                key={item.id}
                onClick={() => setCurrentView(item.id)}
                className={`w-full flex items-center ${
                  sidebarCollapsed
                    ? 'justify-center px-2 py-1'
                    : 'gap-4 px-5 py-4'
                } rounded-lg transition-all ${
                  isActive ? 'text-white shadow-lg' : 'hover:opacity-80'
                }`}
                style={
                  isActive
                    ? {
                        backgroundColor: 'var(--color-primary)',
                        minHeight: '56px',
                        color: 'var(--color-on-primary)',
                      }
                    : { color: 'var(--color-text)', minHeight: '56px' }
                }
                title={
                  sidebarCollapsed
                    ? item.id === 'materiaprima' && eventMode
                      ? 'Materia Prima · Modo Evento activo'
                      : item.label
                    : undefined
                }
                aria-label={
                  item.id === 'materiaprima' && eventMode
                    ? 'Materia Prima, Modo Evento activo'
                    : item.label
                }
              >
                <span className='relative inline-flex'>
                  <Icon size={24} />
                  {item.id === 'materiaprima' && eventMode && (
                    <span
                      className='absolute -top-0.5 -right-1 h-2.5 w-2.5 rounded-full'
                      style={{
                        backgroundColor: 'var(--color-accent)',
                        boxShadow: isActive
                          ? '0 0 0 2px var(--color-primary)'
                          : '0 0 0 2px var(--color-background-secondary)',
                      }}
                      aria-hidden
                    />
                  )}
                </span>
                {!sidebarCollapsed && (
                  <span className='font-semibold text-base'>{item.label}</span>
                )}
              </button>
            );
          })}
        </div>

        <div className='p-3 border-t dark:border-gray-700 space-y-2'>
          <button
            onClick={toggleTheme}
            className='w-full flex items-center justify-center gap-2 py-3 rounded-lg hover:opacity-80 transition-all'
            style={{ color: 'var(--color-text)', minHeight: '52px' }}
            title={
              theme === 'light'
                ? 'Cambiar a modo oscuro'
                : 'Cambiar a modo claro'
            }
          >
            {theme === 'light' ? <Moon size={24} /> : <Sun size={24} />}
          </button>
          <button
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            className='w-full flex items-center justify-center gap-2 py-3 rounded-lg hover:opacity-80 transition-all'
            style={{ color: 'var(--color-text)', minHeight: '52px' }}
            title={
              sidebarCollapsed
                ? 'Expandir barra lateral'
                : 'Contraer barra lateral'
            }
          >
            {sidebarCollapsed ? (
              <ChevronRight size={24} />
            ) : (
              <ChevronLeft size={24} />
            )}
            {!sidebarCollapsed && (
              <span className='text-base font-medium'>{t.nav.collapse}</span>
            )}
          </button>
        </div>
      </nav>

      <main className='flex-1 min-h-0 overflow-y-auto scrollbar-hide'>
        {posMounted && (
          <div
            className={currentView === 'pos' ? 'h-full' : 'hidden'}
            aria-hidden={currentView !== 'pos'}
          >
            <POSView visible={currentView === 'pos'} />
          </div>
        )}
        {currentView !== 'pos' && (
          <Suspense fallback={<ViewLoader />}>{renderOtherView()}</Suspense>
        )}
      </main>
    </div>
  );
}

function App() {
  return (
    <BusinessProvider>
      <ThemeProvider>
        <LogoProvider>
          <AppContent />
          <Toaster position='top-center' richColors duration={1000} />
        </LogoProvider>
      </ThemeProvider>
    </BusinessProvider>
  );
}

export default App;
