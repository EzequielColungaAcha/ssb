import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Calendar,
  Package,
  History,
  User,
  Monitor,
  Truck,
  Home,
  MapPin,
  Clock,
  CreditCard,
  Banknote,
  Smartphone,
  Filter,
  X,
  DollarSign,
} from 'lucide-react';
import { useCashDrawer } from '../hooks/useCashDrawer';
import { settleUnpaidSale } from '../lib/saleCheckout';
import { amountToMinor, cashDuePesos, minorToPesosNumber } from '../lib/money';
import { resendSaleToKds } from '../lib/kdsResend';
import { db, Sale, SaleItem } from '../lib/indexeddb';
import { querySalesPage } from '../lib/salesPage';
import { formatPrice, formatNumber } from '../lib/utils';
import { useTheme } from '../contexts/ThemeContext';
import { toast } from 'sonner';
import { ViewLoader } from './LoadingScreen';

// Filter types
type PaymentMethodFilter = 'cash' | 'online' | 'card' | 'on_delivery';
type OrderTypeFilter = 'pickup' | 'delivery' | 'all';
type PaymentStatusFilter = 'paid' | 'unpaid' | 'all';

// Payment method labels for consistent display
const PAYMENT_LABELS: Record<string, string> = {
  cash: 'Efectivo',
  online: 'Transferencia',
  card: 'Tarjeta',
  on_delivery: 'Contra Entrega',
  unpaid: 'Sin Pagar',
};

// Bill denominations for Argentina
const BILL_DENOMINATIONS = [20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10];

export function SalesView() {
  const { theme } = useTheme();
  const { calculateOptimalChange, refresh: refreshCashDrawer } = useCashDrawer();
  const [selectedSale, setSelectedSale] = useState<Sale | null>(null);
  const [saleItems, setSaleItems] = useState<SaleItem[]>([]);
  const [sendingKds, setSendingKds] = useState(false);
  const [page, setPage] = useState(0);
  const pageSize = 30;
  const [pageRows, setPageRows] = useState<Sale[]>([]);
  const [matchedCount, setMatchedCount] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [reloadToken, setReloadToken] = useState(0);
  const refresh = useCallback(async () => {
    setReloadToken((value) => value + 1);
  }, []);
  const getSaleItems = useCallback(async (saleId: string) => {
    await db.init();
    return db.getAllByIndex<SaleItem>('sale_items', 'sale_id', saleId);
  }, []);

  // Filter state
  const [showFilters, setShowFilters] = useState(false);
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [paymentMethodFilters, setPaymentMethodFilters] = useState<Set<PaymentMethodFilter>>(new Set());
  const [orderTypeFilter, setOrderTypeFilter] = useState<OrderTypeFilter>('all');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<PaymentStatusFilter>('all');

  // Mark as paid state
  const [markPaymentMethod, setMarkPaymentMethod] = useState<
    'cash' | 'online' | 'card' | 'on_delivery'
  >('cash');
  const [markCashReceived, setMarkCashReceived] = useState(0);
  const [markBillHistory, setMarkBillHistory] = useState<number[]>([]);

  const filteredSales = pageRows;

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const result = await querySalesPage({
        page,
        pageSize,
        filters: {
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
          paymentMethods: [...paymentMethodFilters],
          orderType: orderTypeFilter,
          paymentStatus: paymentStatusFilter,
        },
      });
      if (cancelled) return;
      setPageRows(result.rows);
      setMatchedCount(result.matched);
      setTotalCount(result.total);
      setLoading(false);
    };
    load().catch((error) => {
      console.error(error);
      if (!cancelled) setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [
    dateFrom,
    dateTo,
    orderTypeFilter,
    page,
    pageSize,
    paymentMethodFilters,
    paymentStatusFilter,
    reloadToken,
  ]);

  useEffect(() => {
    setPage(0);
  }, [dateFrom, dateTo, paymentMethodFilters, orderTypeFilter, paymentStatusFilter]);

  // Toggle payment method filter
  const togglePaymentMethodFilter = (method: PaymentMethodFilter) => {
    setPaymentMethodFilters((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(method)) {
        newSet.delete(method);
      } else {
        newSet.add(method);
      }
      return newSet;
    });
  };

  // Clear all filters
  const clearFilters = () => {
    setDateFrom('');
    setDateTo('');
    setPaymentMethodFilters(new Set());
    setOrderTypeFilter('all');
    setPaymentStatusFilter('all');
  };

  // Check if any filters are active
  const hasActiveFilters = dateFrom || dateTo || paymentMethodFilters.size > 0 || orderTypeFilter !== 'all' || paymentStatusFilter !== 'all';

  const loadSaleItems = useCallback(
    async (saleId: string) => {
      const items = await getSaleItems(saleId);
      setSaleItems((current) =>
        selectedSaleIdRef.current === saleId ? items : current
      );
    },
    [getSaleItems]
  );
  const selectedSaleIdRef = useRef<string | null>(null);

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleString('es-AR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  };

  useEffect(() => {
    selectedSaleIdRef.current = selectedSale?.id ?? null;
    if (selectedSale) {
      loadSaleItems(selectedSale.id);
      // Reset mark as paid state when selecting a new sale
      setMarkPaymentMethod('cash');
      setMarkCashReceived(0);
      setMarkBillHistory([]);
    }
  }, [loadSaleItems, selectedSale]);

  // Calculate change for mark as paid
  const markChange = useMemo(() => {
    if (!selectedSale) return 0;
    return minorToPesosNumber(
      amountToMinor(markCashReceived) - amountToMinor(cashDuePesos(selectedSale.total_amount))
    );
  }, [selectedSale, markCashReceived]);

  // Calculate change breakdown
  const markChangeBreakdown = useMemo(() => {
    if (markChange <= 0) return markChange === 0 ? [] : null;
    return calculateOptimalChange(markChange);
  }, [markChange, calculateOptimalChange]);

  const addMarkCash = (amount: number) => {
    setMarkCashReceived((prev) => prev + amount);
    setMarkBillHistory((prev) => [...prev, amount]);
  };

  const undoLastMarkBill = () => {
    if (markBillHistory.length > 0) {
      const lastBill = markBillHistory[markBillHistory.length - 1];
      setMarkCashReceived((prev) => prev - lastBill);
      setMarkBillHistory((prev) => prev.slice(0, -1));
    }
  };

  const resetMarkCash = () => {
    setMarkCashReceived(0);
    setMarkBillHistory([]);
  };

  const canMarkAsPaid = () => {
    if (!selectedSale || selectedSale.payment_method !== 'unpaid') return false;
    if (markPaymentMethod !== 'cash') return true;
    if (markCashReceived < cashDuePesos(selectedSale.total_amount)) return false;
    if (markChange > 0 && !markChangeBreakdown) return false;
    return true;
  };

  const settlingRef = useRef(false);
  const handleMarkAsPaid = async () => {
    if (!selectedSale || !canMarkAsPaid() || settlingRef.current) return;
    settlingRef.current = true;

    try {
      const updatedSale = await settleUnpaidSale({
        saleId: selectedSale.id,
        paymentMethod: markPaymentMethod,
        cashReceived: markPaymentMethod === 'cash' ? markCashReceived : undefined,
        billHistory: markPaymentMethod === 'cash' ? markBillHistory : undefined,
        changeBreakdown:
          markPaymentMethod === 'cash'
            ? markChangeBreakdown || undefined
            : undefined,
      });
      setSelectedSale(updatedSale);
      await refresh();
      await refreshCashDrawer();

      // Reset state
      setMarkCashReceived(0);
      setMarkBillHistory([]);
      setMarkPaymentMethod('cash');

      toast.success('¡Pago registrado correctamente!');
    } catch (error) {
      console.error('Error marking sale as paid:', error);
      if (!(error instanceof Error && error.message === 'Esta venta ya fue cobrada')) {
        toast.error('Error al registrar el pago');
      }
    } finally {
      settlingRef.current = false;
    }
  };

  const sendSaleToKDS = async () => {
    if (!selectedSale || saleItems.length === 0) {
      toast.error('No hay venta seleccionada o la venta no tiene artículos');
      return;
    }
    if (sendingKds) return;

    setSendingKds(true);
    try {
      const result = await resendSaleToKds(selectedSale, saleItems);
      const refreshed = await db.get<Sale>('sales', selectedSale.id);
      if (refreshed) setSelectedSale(refreshed);
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
    } catch (error) {
      console.error('Error sending sale to KDS:', error);
      toast.error('Error al enviar la venta a KDS');
    } finally {
      setSendingKds(false);
    }
  };

  if (loading) {
    return <ViewLoader />;
  }

  return (
    <div className='p-6 h-full min-h-0 flex flex-col max-lg:h-auto'>
      <div className='mb-6 shrink-0'>
        <div className='flex items-center justify-between'>
          <div>
            <h1
              className='text-3xl font-bold flex items-center gap-3'
              style={{ color: 'var(--color-text)' }}
            >
              <History style={{ color: 'var(--color-primary)' }} />
              Historial de Ventas
            </h1>
            <p className='opacity-60 mt-2' style={{ color: 'var(--color-text)' }}>
              Consultá el registro completo de todas las transacciones realizadas
            </p>
            <p className='text-sm mt-1' style={{ color: 'var(--color-text)' }}>
              Historial: desde las 00:00, hasta las 00:00 del día siguiente, sin
              incluir ese instante.
            </p>
          </div>
          <button
            onClick={() => setShowFilters(!showFilters)}
            className='flex items-center gap-2 px-4 py-2 rounded-lg font-semibold transition-all'
            style={{
              backgroundColor: hasActiveFilters ? 'var(--color-accent)' : 'var(--color-background-secondary)',
              color: hasActiveFilters ? 'var(--color-on-accent)' : 'var(--color-text)',
            }}
          >
            <Filter size={18} />
            Filtros
            {hasActiveFilters && (
              <span
                className='w-5 h-5 rounded-full text-xs flex items-center justify-center'
                style={{
                  backgroundColor: 'var(--color-on-accent)',
                  color: 'var(--color-accent)',
                }}
              >
                {(dateFrom ? 1 : 0) + (dateTo ? 1 : 0) + paymentMethodFilters.size + (orderTypeFilter !== 'all' ? 1 : 0) + (paymentStatusFilter !== 'all' ? 1 : 0)}
              </span>
            )}
          </button>
        </div>

        {/* Filter Panel */}
        {showFilters && (
          <div
            className='mt-4 p-4 rounded-lg'
            style={{ backgroundColor: 'var(--color-background-secondary)' }}
          >
            <div className='flex items-center justify-between mb-4'>
              <h3
                className='font-semibold'
                style={{ color: 'var(--color-text)' }}
              >
                Filtros
              </h3>
              {hasActiveFilters && (
                <button
                  onClick={clearFilters}
                  className='text-sm flex items-center gap-1 hover:opacity-80'
                  style={{ color: 'var(--color-primary)' }}
                >
                  <X size={14} />
                  Limpiar filtros
                </button>
              )}
            </div>

            <div className='grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4'>
              {/* Date Range */}
              <div>
                <label
                  className='block text-sm font-medium mb-2'
                  style={{ color: 'var(--color-text)' }}
                >
                  Fecha desde
                </label>
                <input
                  type='date'
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className='w-full px-3 py-2 rounded-lg'
                  style={{
                    backgroundColor: 'var(--color-background)',
                    color: 'var(--color-text)',
                    border: '1px solid var(--color-background-accent)',
                  }}
                />
              </div>
              <div>
                <label
                  className='block text-sm font-medium mb-2'
                  style={{ color: 'var(--color-text)' }}
                >
                  Fecha hasta
                </label>
                <input
                  type='date'
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className='w-full px-3 py-2 rounded-lg'
                  style={{
                    backgroundColor: 'var(--color-background)',
                    color: 'var(--color-text)',
                    border: '1px solid var(--color-background-accent)',
                  }}
                />
              </div>

              {/* Order Type */}
              <div>
                <label
                  className='block text-sm font-medium mb-2'
                  style={{ color: 'var(--color-text)' }}
                >
                  Tipo de pedido
                </label>
                <div className='flex gap-1'>
                  {(['all', 'pickup', 'delivery'] as OrderTypeFilter[]).map((type) => (
                    <button
                      key={type}
                      onClick={() => setOrderTypeFilter(type)}
                      className='flex-1 px-2 py-2 rounded-lg text-xs font-semibold transition-all'
                      style={{
                        backgroundColor: orderTypeFilter === type ? 'var(--color-accent)' : 'var(--color-background)',
                        color: orderTypeFilter === type ? 'var(--color-on-accent)' : 'var(--color-text)',
                      }}
                    >
                      {type === 'all' ? 'Todos' : type === 'pickup' ? 'Retiro' : 'Delivery'}
                    </button>
                  ))}
                </div>
              </div>

              {/* Payment Status */}
              <div>
                <label
                  className='block text-sm font-medium mb-2'
                  style={{ color: 'var(--color-text)' }}
                >
                  Estado de pago
                </label>
                <div className='flex gap-1'>
                  {(['all', 'paid', 'unpaid'] as PaymentStatusFilter[]).map((status) => (
                    <button
                      key={status}
                      onClick={() => setPaymentStatusFilter(status)}
                      className='flex-1 px-2 py-2 rounded-lg text-xs font-semibold transition-all'
                      style={{
                        backgroundColor: paymentStatusFilter === status ? 'var(--color-accent)' : 'var(--color-background)',
                        color: paymentStatusFilter === status ? 'var(--color-on-accent)' : 'var(--color-text)',
                      }}
                    >
                      {status === 'all' ? 'Todos' : status === 'paid' ? 'Pagado' : 'Sin pagar'}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Payment Methods */}
            <div className='mt-4'>
              <label
                className='block text-sm font-medium mb-2'
                style={{ color: 'var(--color-text)' }}
              >
                Método de pago
              </label>
              <div className='flex flex-wrap gap-2'>
                {(
                  [
                    { key: 'cash', label: 'Efectivo', icon: Banknote },
                    { key: 'online', label: 'Transferencia', icon: Smartphone },
                    { key: 'card', label: 'Tarjeta', icon: CreditCard },
                    { key: 'on_delivery', label: 'Contra Entrega', icon: Truck },
                  ] as const
                ).map(({ key, label, icon: Icon }) => (
                  <button
                    key={key}
                    onClick={() => togglePaymentMethodFilter(key)}
                    className='flex items-center gap-1 px-3 py-2 rounded-lg text-sm font-semibold transition-all'
                    style={{
                      backgroundColor: paymentMethodFilters.has(key) ? 'var(--color-accent)' : 'var(--color-background)',
                      color: paymentMethodFilters.has(key) ? 'var(--color-on-accent)' : 'var(--color-text)',
                    }}
                  >
                    <Icon size={14} />
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      <div className='grid grid-cols-1 lg:grid-cols-2 gap-6 lg:flex-1 lg:min-h-0'>
        <div
          className='rounded-lg shadow-md p-6 flex flex-col min-h-0 overflow-hidden max-lg:max-h-[calc(100dvh-6rem)] lg:h-full'
          style={{ backgroundColor: 'var(--color-background-secondary)' }}
        >
          <div className='flex justify-between items-center mb-4 shrink-0'>
            <h2
              className='text-xl font-bold'
              style={{ color: 'var(--color-text)' }}
            >
              Ventas Recientes
            </h2>
            <span
              className='text-sm opacity-60'
              style={{ color: 'var(--color-text)' }}
            >
              {matchedCount} {matchedCount === 1 ? 'venta' : 'ventas'}
              {hasActiveFilters && ` (de ${totalCount})`}
            </span>
          </div>
          <div className='space-y-3 flex-1 min-h-0 overflow-y-auto scrollbar-hide'>
            {filteredSales.length === 0 ? (
              <div className='text-center text-gray-400 py-8'>
                {hasActiveFilters ? 'No hay ventas que coincidan con los filtros' : 'Aún no hay ventas'}
              </div>
            ) : (
              filteredSales
                .map((sale) => (
                <div
                  key={sale.id}
                  onClick={() => setSelectedSale(sale)}
                  className={`p-4 rounded-lg cursor-pointer transition-all ${
                    selectedSale?.id === sale.id ? '' : 'hover:opacity-70'
                  } ${sale.payment_method === 'unpaid' ? 'border-l-4' : ''}`}
                  style={{
                    backgroundColor:
                      selectedSale?.id === sale.id
                        ? 'var(--color-primary)'
                        : sale.payment_method === 'unpaid'
                        ? 'var(--color-accent-light, rgba(239, 68, 68, 0.1))'
                        : 'var(--color-background-accent)',
                    color:
                      selectedSale?.id === sale.id
                        ? 'var(--color-on-primary)'
                        : 'var(--color-text)',
                    borderLeftColor:
                      sale.payment_method === 'unpaid' ? '#ef4444' : undefined,
                  }}
                >
                  <div className='flex justify-between items-start mb-2'>
                    <div className='flex items-center gap-3'>
                      <div
                        className='text-2xl font-bold'
                        style={{
                          color:
                            selectedSale?.id === sale.id
                              ? 'var(--color-on-primary)'
                              : 'var(--color-text)',
                        }}
                      >
                        #{parseInt(
                            sale.sale_number.replace(/^S-/, '')
                          ).toLocaleString('es-AR')}
                      </div>
                      {sale.payment_method === 'unpaid' && (
                        <span
                          className='text-xs px-2 py-0.5 rounded-full font-bold'
                          style={{
                            backgroundColor: '#ef4444',
                            color: 'white',
                          }}
                        >
                          SIN PAGAR
                        </span>
                      )}
                    </div>
                    <div className='text-lg font-bold'>
                      {formatPrice(sale.total_amount)}
                    </div>
                  </div>
                  <div className='text-sm opacity-90 flex items-center gap-2'>
                    <Calendar size={14} />
                    {formatDate(sale.completed_at)}
                  </div>
                  <div className='text-sm opacity-90 mt-1'>
                    Pago:{' '}
                    {PAYMENT_LABELS[sale.payment_method] || sale.payment_method}
                    {sale.cash_received &&
                      ` | Recibido: ${formatPrice(sale.cash_received)}`}
                  </div>
                  {/* Customer name and order type */}
                  <div className='flex items-center gap-2 mt-2 flex-wrap'>
                    {sale.customer_name && (
                      <span className='text-xs flex items-center gap-1 opacity-80'>
                        <User size={12} />
                        {sale.customer_name}
                      </span>
                    )}
                    {sale.order_type && (
                      <span
                        className='text-xs px-2 py-0.5 rounded-full font-medium flex items-center gap-1'
                        style={{
                          backgroundColor:
                            sale.order_type === 'delivery'
                              ? '#3b82f6'
                              : '#10b981',
                          color: 'white',
                        }}
                      >
                        {sale.order_type === 'delivery' ? (
                          <>
                            <Truck size={10} /> Delivery
                          </>
                        ) : (
                          <>
                            <Home size={10} /> Retiro
                          </>
                        )}
                      </span>
                    )}
                  </div>
                </div>
              ))
            )}
            {matchedCount > pageSize && (
              <div className='flex items-center justify-between pt-3'>
                <button
                  onClick={() => setPage((current) => Math.max(0, current - 1))}
                  disabled={page === 0}
                  className='px-3 py-2 rounded-lg disabled:opacity-40'
                  style={{
                    backgroundColor: 'var(--color-background-accent)',
                    color: 'var(--color-text)',
                  }}
                >
                  Anterior
                </button>
                <span className='text-sm' style={{ color: 'var(--color-text)' }}>
                  {page + 1} / {Math.ceil(matchedCount / pageSize)}
                </span>
                <button
                  onClick={() =>
                    setPage((current) =>
                      Math.min(
                        Math.ceil(matchedCount / pageSize) - 1,
                        current + 1
                      )
                    )
                  }
                  disabled={(page + 1) * pageSize >= matchedCount}
                  className='px-3 py-2 rounded-lg disabled:opacity-40'
                  style={{
                    backgroundColor: 'var(--color-background-accent)',
                    color: 'var(--color-text)',
                  }}
                >
                  Siguiente
                </button>
              </div>
            )}
          </div>
        </div>

        <div
          className='rounded-lg shadow-md p-6 flex flex-col min-h-0 overflow-hidden max-lg:max-h-[calc(100dvh-6rem)] lg:h-full'
          style={{ backgroundColor: 'var(--color-background-secondary)' }}
        >
          <h2
            className='text-xl font-bold mb-4 shrink-0'
            style={{ color: 'var(--color-text)' }}
          >
            Detalles de Venta
          </h2>
          <div className='flex-1 min-h-0 overflow-y-auto scrollbar-hide'>
          {selectedSale ? (
            <div>
              <div
                className='mb-6 p-4 rounded-lg'
                style={{
                  backgroundColor: 'var(--color-primary)',
                  color: 'var(--color-on-primary)',
                }}
              >
                <div className='text-sm opacity-90 mb-1'>Venta</div>
                <div className='text-2xl font-bold mb-3'>
                  #
                  {parseInt(
                    selectedSale.sale_number.replace(/^S-/, '')
                  ).toLocaleString('es-AR')}
                </div>
                <div className='grid grid-cols-2 gap-4 text-sm'>
                  <div>
                    <div className='opacity-90'>Fecha</div>
                    <div className='font-semibold'>
                      {formatDate(selectedSale.completed_at)}
                    </div>
                  </div>
                  <div>
                    <div className='opacity-90'>Pago</div>
                    <div className='font-semibold'>
                      {PAYMENT_LABELS[selectedSale.payment_method] ||
                        selectedSale.payment_method}
                    </div>
                  </div>
                  {selectedSale.customer_name && (
                    <div>
                      <div className='opacity-90'>Cliente</div>
                      <div className='font-semibold flex items-center gap-1'>
                        <User size={12} />
                        {selectedSale.customer_name}
                      </div>
                    </div>
                  )}
                  {selectedSale.order_type && (
                    <div>
                      <div className='opacity-90'>Tipo</div>
                      <div className='font-semibold flex items-center gap-1'>
                        {selectedSale.order_type === 'delivery' ? (
                          <>
                            <Truck size={12} /> Delivery
                          </>
                        ) : (
                          <>
                            <Home size={12} /> Retiro
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>
                {selectedSale.delivery_address && (
                  <div className='mt-3 text-sm'>
                    <div className='opacity-90'>Dirección</div>
                    <div className='font-semibold flex items-center gap-1'>
                      <MapPin size={12} />
                      {selectedSale.delivery_address}
                    </div>
                  </div>
                )}
                {selectedSale.scheduled_time && (
                  <div className='mt-3 text-sm'>
                    <div className='opacity-90'>Hora programada</div>
                    <div className='font-semibold flex items-center gap-1'>
                      <Clock size={12} />
                      {new Date(selectedSale.scheduled_time).toLocaleTimeString(
                        'es-AR',
                        { hour: '2-digit', minute: '2-digit', hour12: false }
                      )}
                    </div>
                  </div>
                )}
                {selectedSale.delivered_at && (
                  <div className='mt-3 text-sm'>
                    <div className='opacity-90'>Entregado</div>
                    <div className='font-semibold'>
                      {formatDate(selectedSale.delivered_at)}
                    </div>
                  </div>
                )}
              </div>

              <div className='mb-4'>
                <h3
                  className='font-semibold mb-3 flex items-center gap-2'
                  style={{ color: 'var(--color-text)' }}
                >
                  <Package size={18} />
                  Artículos
                </h3>
                <div className='space-y-2'>
                  {(() => {
                    // Group items by combo_instance_id (for combos) or leave as standalone
                    const comboInstanceGroups: Map<string, { comboName: string; items: typeof saleItems }> = new Map();
                    const standaloneItems: typeof saleItems = [];

                    saleItems.forEach((item) => {
                      if (item.combo_instance_id && item.combo_name) {
                        // New format: use combo_instance_id
                        const existing = comboInstanceGroups.get(item.combo_instance_id);
                        if (existing) {
                          existing.items.push(item);
                        } else {
                          comboInstanceGroups.set(item.combo_instance_id, {
                            comboName: item.combo_name,
                            items: [item],
                          });
                        }
                      } else if (item.combo_name && !item.combo_instance_id) {
                        const slot = item.combo_slot_index;
                        let targetKey: string | null = null;
                        comboInstanceGroups.forEach((group, key) => {
                          if (!key.startsWith(`legacy-${item.combo_name}-`)) return;
                          const last = group.items[group.items.length - 1];
                          const lastSlot = last?.combo_slot_index;
                          if (slot === undefined || lastSlot === undefined || slot > lastSlot) {
                            targetKey = key;
                          }
                        });
                        if (targetKey) {
                          comboInstanceGroups.get(targetKey)?.items.push(item);
                        } else {
                          comboInstanceGroups.set(
                            `legacy-${item.combo_name}-${item.id}`,
                            {
                              comboName: item.combo_name,
                              items: [item],
                            }
                          );
                        }
                      } else {
                        standaloneItems.push(item);
                      }
                    });

                    // Helper to create a signature for a combo instance (for grouping identical combos)
                    const getItemSignature = (item: (typeof saleItems)[0]) => {
                      const removed = [...(item.removed_ingredients || [])]
                        .sort()
                        .join(',');
                      return `${item.product_name}|${removed}`;
                    };

                    // Create signature for grouping identical combos
                    // Sort by combo_slot_index to ensure consistent ordering for signature
                    const getComboInstanceSignature = (
                      items: typeof saleItems
                    ) => {
                      // Sort by slot index for consistent signature (identical combos should match)
                      const sortedItems = [...items].sort((a, b) => 
                        (a.combo_slot_index ?? 0) - (b.combo_slot_index ?? 0)
                      );
                      return sortedItems.map(getItemSignature).join('::');
                    };

                    // Process combo instances and group identical ones
                    type ComboInstance = {
                      comboName: string;
                      items: typeof saleItems;
                      quantity: number;
                      unitPrice: number;
                      total: number;
                    };

                    const processedCombos: ComboInstance[] = [];
                    const signatureMap = new Map<string, ComboInstance>();

                    comboInstanceGroups.forEach(({ comboName, items }) => {
                      const signature = `${comboName}::${getComboInstanceSignature(items)}`;
                      // Use combo_unit_price if available, otherwise fall back to sum of products
                      const comboUnitPrice = items[0]?.combo_unit_price;
                      const instanceTotal = comboUnitPrice !== undefined
                        ? comboUnitPrice
                        : items.reduce((sum, item) => sum + item.subtotal, 0);
                      const existing = signatureMap.get(signature);
                      if (existing) {
                        existing.quantity++;
                        existing.total += instanceTotal;
                      } else {
                        const newCombo: ComboInstance = {
                          comboName,
                          items,
                          quantity: 1,
                          unitPrice: instanceTotal,
                          total: instanceTotal,
                        };
                        signatureMap.set(signature, newCombo);
                        processedCombos.push(newCombo);
                      }
                    });

                    return (
                      <>
                        {/* Render combo groups */}
                        {processedCombos.map((combo, comboIdx) => (
                          <div
                            key={`${combo.comboName}-${comboIdx}`}
                            className='p-3 rounded-lg'
                            style={{
                              backgroundColor: 'var(--color-background-accent)',
                            }}
                          >
                            {/* Combo header */}
                            <div className='flex justify-between items-center mb-2'>
                              <div
                                className='font-bold flex items-center gap-2'
                                style={{ color: 'var(--color-text)' }}
                              >
                                <span
                                  className='text-xs px-1.5 py-0.5 rounded'
                                  style={{
                                    backgroundColor: 'var(--color-accent)',
                                    color: 'var(--color-on-accent)',
                                  }}
                                >
                                  {combo.quantity > 1
                                    ? `${combo.quantity}x COMBO`
                                    : 'COMBO'}
                                </span>
                                {combo.comboName}
                              </div>
                              <div
                                className='font-bold'
                                style={{ color: 'var(--color-text)' }}
                              >
                                {combo.quantity > 1 ? (
                                  <span>
                                    {formatPrice(combo.unitPrice)} × {combo.quantity} = {formatPrice(combo.total)}
                                  </span>
                                ) : (
                                  <span>{formatPrice(combo.total)}</span>
                                )}
                              </div>
                            </div>
                            {/* Combo products - sorted by slot index for proper order */}
                            <div
                              className='pl-3 border-l-2 space-y-1'
                              style={{
                                borderColor: 'var(--color-accent)',
                              }}
                            >
                              {[...combo.items]
                                .sort((a, b) => (a.combo_slot_index ?? 0) - (b.combo_slot_index ?? 0))
                                .map((item, itemIdx) => (
                                <div key={itemIdx}>
                                  <div
                                    className='text-sm'
                                    style={{ color: 'var(--color-text)' }}
                                  >
                                    {item.product_name}
                                  </div>
                                  {item.removed_ingredients &&
                                    item.removed_ingredients.length > 0 && (
                                      <div
                                        className='text-xs italic'
                                        style={{
                                          color: 'var(--color-primary)',
                                        }}
                                      >
                                        Sin:{' '}
                                        {item.removed_ingredients.join(', ')}
                                      </div>
                                    )}
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}

                        {/* Render standalone items */}
                        {standaloneItems.map((item) => (
                          <div
                            key={item.id}
                            className='p-3 rounded-lg'
                            style={{
                              backgroundColor: 'var(--color-background-accent)',
                            }}
                          >
                            <div className='flex justify-between items-center'>
                              <div>
                                <div
                                  className='font-semibold'
                                  style={{ color: 'var(--color-text)' }}
                                >
                                  {item.product_name}
                                </div>
                                <div
                                  className='text-sm opacity-60'
                                  style={{ color: 'var(--color-text)' }}
                                >
                                  {formatPrice(item.product_price)} ×{' '}
                                  {formatNumber(item.quantity)}
                                </div>
                              </div>
                              <div
                                className='font-bold'
                                style={{ color: 'var(--color-text)' }}
                              >
                                {formatPrice(item.subtotal)}
                              </div>
                            </div>
                            {item.removed_ingredients &&
                              item.removed_ingredients.length > 0 && (
                                <div
                                  className='text-xs italic mt-1'
                                  style={{ color: 'var(--color-primary)' }}
                                >
                                  Sin: {item.removed_ingredients.join(', ')}
                                </div>
                              )}
                          </div>
                        ))}
                      </>
                    );
                  })()}
                </div>
              </div>

              <div className='border-t pt-4 space-y-2'>
                <div
                  className='flex justify-between text-lg'
                  style={{ color: 'var(--color-text)' }}
                >
                  <span>Total:</span>
                  <span className='font-bold'>
                    {formatPrice(selectedSale.total_amount)}
                  </span>
                </div>
                {cashDuePesos(selectedSale.total_amount) !==
                  selectedSale.total_amount && (
                  <div
                    className='flex justify-between text-sm'
                    style={{ color: 'var(--color-text)' }}
                  >
                    <span>A cobrar:</span>
                    <span className='font-bold'>
                      {formatPrice(cashDuePesos(selectedSale.total_amount))}
                    </span>
                  </div>
                )}
                {selectedSale.cash_received && (
                  <>
                    <div className='pt-2'>
                      <div
                        className='flex justify-between text-sm mb-2'
                        style={{ color: 'var(--color-text)' }}
                      >
                        <span className='font-semibold'>
                          Efectivo Recibido:
                        </span>
                        <span className='font-bold'>
                          {formatPrice(selectedSale.cash_received)}
                        </span>
                      </div>
                      {selectedSale.bills_received &&
                        Object.keys(selectedSale.bills_received).length > 0 && (
                          <div className='ml-4 mt-1 flex flex-wrap gap-1'>
                            {Object.entries(selectedSale.bills_received)
                              .sort(([a], [b]) => Number(b) - Number(a))
                              .map(([denomination, quantity]) => (
                                <span
                                  key={denomination}
                                  className={`text-xs px-2 py-1 rounded ${
                                    theme === 'light'
                                      ? 'bg-emerald-800 text-emerald-100 ring-1 ring-emerald-900'
                                      : 'bg-emerald-100 text-emerald-800 ring-1 ring-emerald-200'
                                  }`}
                                >
                                  {formatNumber(quantity)}x{' '}
                                  {formatPrice(Number(denomination))}
                                </span>
                              ))}
                          </div>
                        )}
                    </div>

                    <div className='pt-2'>
                      <div className='flex justify-between text-sm dark:text-gray-300 mb-2'>
                        <span className='font-semibold'>Cambio Entregado:</span>
                        <span className='font-bold'>
                          {formatPrice(selectedSale.change_given || 0)}
                        </span>
                      </div>
                      {selectedSale.bills_change &&
                        Object.keys(selectedSale.bills_change).length > 0 && (
                          <div className='ml-4 mt-1 flex flex-wrap gap-1'>
                            {Object.entries(selectedSale.bills_change)
                              .sort(([a], [b]) => Number(b) - Number(a))
                              .map(([denomination, quantity]) => (
                                <span
                                  key={denomination}
                                  className={`text-xs px-2 py-1 rounded ${
                                    theme === 'light'
                                      ? 'bg-rose-800 text-rose-100 ring-1 ring-rose-900'
                                      : 'bg-rose-100 text-rose-800 ring-1 ring-rose-200'
                                  }`}
                                >
                                  {formatNumber(quantity)}x{' '}
                                  {formatPrice(Number(denomination))}
                                </span>
                              ))}
                          </div>
                        )}
                    </div>
                  </>
                )}
              </div>

              {/* Send to KDS Button */}
              <div className='mt-6'>
                <button
                  onClick={sendSaleToKDS}
                  disabled={!selectedSale || saleItems.length === 0 || sendingKds}
                  className='w-full py-3 rounded-lg font-bold disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 transition-all'
                  style={{
                    backgroundColor: 'var(--color-primary)',
                    color: 'var(--color-on-primary)',
                  }}
                >
                  <Monitor size={18} />
                  Enviar a KDS
                </button>
              </div>

              {/* Mark as Paid Section - Only shows for unpaid sales */}
              {selectedSale.payment_method === 'unpaid' && (
                <div
                  className='mt-6 p-4 rounded-lg border-2 border-dashed'
                  style={{ borderColor: 'var(--color-accent)' }}
                >
                  <h3
                    className='font-bold mb-4 flex items-center gap-2'
                    style={{ color: 'var(--color-text)' }}
                  >
                    <DollarSign size={18} />
                    Marcar como Pagado
                  </h3>

                  {/* Payment Method Selector */}
                  <div className='grid grid-cols-2 gap-2 mb-4'>
                    <button
                      onClick={() => setMarkPaymentMethod('cash')}
                      className='py-2 px-3 rounded-lg font-semibold flex items-center justify-center gap-2 transition-all text-sm'
                      style={
                        markPaymentMethod === 'cash'
                          ? {
                              backgroundColor: 'var(--color-primary)',
                              color: 'var(--color-on-primary)',
                            }
                          : {
                              backgroundColor: 'var(--color-background-accent)',
                              color: 'var(--color-text)',
                            }
                      }
                    >
                      <Banknote size={16} />
                      Efectivo
                    </button>
                    <button
                      onClick={() => setMarkPaymentMethod('online')}
                      className='py-2 px-3 rounded-lg font-semibold flex items-center justify-center gap-2 transition-all text-sm'
                      style={
                        markPaymentMethod === 'online'
                          ? {
                              backgroundColor: 'var(--color-primary)',
                              color: 'var(--color-on-primary)',
                            }
                          : {
                              backgroundColor: 'var(--color-background-accent)',
                              color: 'var(--color-text)',
                            }
                      }
                    >
                      <Smartphone size={16} />
                      Transferencia
                    </button>
                    <button
                      onClick={() => setMarkPaymentMethod('card')}
                      className='py-2 px-3 rounded-lg font-semibold flex items-center justify-center gap-2 transition-all text-sm'
                      style={
                        markPaymentMethod === 'card'
                          ? {
                              backgroundColor: 'var(--color-primary)',
                              color: 'var(--color-on-primary)',
                            }
                          : {
                              backgroundColor: 'var(--color-background-accent)',
                              color: 'var(--color-text)',
                            }
                      }
                    >
                      <CreditCard size={16} />
                      Tarjeta
                    </button>
                    <button
                      onClick={() => setMarkPaymentMethod('on_delivery')}
                      className='py-2 px-3 rounded-lg font-semibold flex items-center justify-center gap-2 transition-all text-sm'
                      style={
                        markPaymentMethod === 'on_delivery'
                          ? {
                              backgroundColor: 'var(--color-primary)',
                              color: 'var(--color-on-primary)',
                            }
                          : {
                              backgroundColor: 'var(--color-background-accent)',
                              color: 'var(--color-text)',
                            }
                      }
                    >
                      <Truck size={16} />
                      Contra Entrega
                    </button>
                  </div>

                  {/* Cash Calculator - Only for cash payment */}
                  {markPaymentMethod === 'cash' && (
                    <div className='mb-4'>
                      <div className='flex items-center justify-between mb-2'>
                        <span
                          className='text-sm'
                          style={{ color: 'var(--color-text)' }}
                        >
                          Efectivo Recibido:
                        </span>
                        <span
                          className='font-bold'
                          style={{ color: 'var(--color-text)' }}
                        >
                          {formatPrice(markCashReceived)}
                        </span>
                      </div>

                      {/* Bill denomination buttons */}
                      <div className='grid grid-cols-4 gap-2 mb-3'>
                        {BILL_DENOMINATIONS.map((denom) => (
                          <button
                            key={denom}
                            onClick={() => addMarkCash(denom)}
                            className='py-2 rounded-lg text-xs font-semibold transition-all hover:opacity-80'
                            style={{
                              backgroundColor: 'var(--color-background-accent)',
                              color: 'var(--color-text)',
                            }}
                          >
                            {formatPrice(denom)}
                          </button>
                        ))}
                      </div>

                      {/* Undo and Reset buttons */}
                      <div className='flex gap-2 mb-3'>
                        <button
                          onClick={undoLastMarkBill}
                          disabled={markBillHistory.length === 0}
                          className='flex-1 py-2 rounded-lg text-sm font-semibold disabled:opacity-50'
                          style={{
                            backgroundColor: 'var(--color-background-accent)',
                            color: 'var(--color-text)',
                          }}
                        >
                          Deshacer
                        </button>
                        <button
                          onClick={resetMarkCash}
                          disabled={markCashReceived === 0}
                          className='flex-1 py-2 rounded-lg text-sm font-semibold disabled:opacity-50'
                          style={{
                            backgroundColor: 'var(--color-background-accent)',
                            color: 'var(--color-text)',
                          }}
                        >
                          Reiniciar
                        </button>
                      </div>

                      {/* Change display */}
                      {markCashReceived >= cashDuePesos(selectedSale.total_amount) && (
                        <div
                          className='p-3 rounded-lg'
                          style={{
                            backgroundColor: 'var(--color-background-accent)',
                          }}
                        >
                          <div
                            className='flex justify-between mb-2'
                            style={{ color: 'var(--color-text)' }}
                          >
                            <span>Cambio:</span>
                            <span className='font-bold'>
                              {formatPrice(markChange)}
                            </span>
                          </div>
                          {markChangeBreakdown && markChange > 0 && (
                            <div className='flex flex-wrap gap-1'>
                              {markChangeBreakdown.map((b, idx) => (
                                <span
                                  key={idx}
                                  className='text-xs px-2 py-1 rounded'
                                  style={{
                                    backgroundColor: 'var(--color-accent)',
                                    color: 'var(--color-on-accent)',
                                  }}
                                >
                                  {b.quantity}x {formatPrice(b.bill_value)}
                                </span>
                              ))}
                            </div>
                          )}
                          {!markChangeBreakdown && markChange > 0 && (
                            <div
                              className='text-xs text-center opacity-70'
                              style={{ color: 'var(--color-text)' }}
                            >
                              No se puede dar cambio exacto
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Confirm Button */}
                  <button
                    onClick={handleMarkAsPaid}
                    disabled={!canMarkAsPaid()}
                    className='w-full py-3 rounded-lg font-bold disabled:opacity-50 disabled:cursor-not-allowed'
                    style={{
                      backgroundColor: 'var(--color-primary)',
                      color: 'var(--color-on-primary)',
                    }}
                  >
                    Confirmar Pago
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className='text-center text-gray-400 py-12'>
              Selecciona una venta para ver detalles
            </div>
          )}
          </div>
        </div>
      </div>
    </div>
  );
}
