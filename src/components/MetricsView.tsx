import React, { useState, useEffect, useCallback } from 'react';
import {
  TrendingUp,
  DollarSign,
  ShoppingCart,
  Package,
  Filter,
  BarChart3,
  Clock,
} from 'lucide-react';
import { useProducts } from '../hooks/useProducts';
import { useMateriaPrima } from '../hooks/useMateriaPrima';
import {
  db,
  Sale,
  SaleItem,
  ProductMateriaPrima,
  Product,
  MateriaPrima,
} from '../lib/indexeddb';
import { calculateFilteredMetrics } from '../lib/metricsCalc';
import { availableRecipeStock, snapshotFromCatalog } from '../lib/saleStock';
import { formatPrice, formatNumber } from '../lib/utils';
import { resolveDateRange } from '../lib/dateFilter';
import { SalesChart } from './SalesChart';
import { ProductDossier } from './ProductDossier';
import { ViewLoader } from './LoadingScreen';

interface ProductSales {
  product_id: string;
  product_name: string;
  quantity: number;
  revenue: number;
  profit: number;
}

function InventoryCategoryStats({
  category,
  products,
  materiaPrima,
  links,
}: {
  category: string;
  products: Product[];
  materiaPrima: MateriaPrima[];
  links: ProductMateriaPrima[];
}) {
  const [stats, setStats] = React.useState({
    totalStock: 0,
    totalValue: 0,
    totalCost: 0,
    productCount: 0,
  });

  React.useEffect(() => {
    const categoryProducts = products.filter((p) => p.category === category);
    const regularProducts = categoryProducts.filter((p) => !p.uses_materia_prima);
    const materiaPrimaProducts = categoryProducts.filter(
      (p) => p.uses_materia_prima
    );
    const linksByProduct = new Map<string, ProductMateriaPrima[]>();
    for (const link of links) {
      const list = linksByProduct.get(link.product_id) || [];
      list.push(link);
      linksByProduct.set(link.product_id, list);
    }
    const snapshot = snapshotFromCatalog(products, materiaPrima, linksByProduct);

    let totalStock = 0;
    let totalValue = 0;
    let totalCost = 0;
    for (const product of regularProducts) {
      totalStock += product.stock;
      totalValue += product.price * product.stock;
      totalCost += product.production_cost * product.stock;
    }

    if (materiaPrimaProducts.length > 0) {
      const productMPIds = materiaPrimaProducts.map((product) =>
        (linksByProduct.get(product.id) || []).map((link) => link.materia_prima_id)
      );
      const allMPIds = productMPIds.flat();
      const hasSharedIngredients = allMPIds.length !== new Set(allMPIds).size;
      if (hasSharedIngredients) {
        let maxStock = 0;
        for (const product of materiaPrimaProducts) {
          maxStock = Math.max(
            maxStock,
            availableRecipeStock(product.id, snapshot)
          );
        }
        const avgPrice =
          materiaPrimaProducts.reduce((sum, p) => sum + p.price, 0) /
          materiaPrimaProducts.length;
        const avgCost =
          materiaPrimaProducts.reduce((sum, p) => sum + p.production_cost, 0) /
          materiaPrimaProducts.length;
        totalStock += maxStock;
        totalValue += avgPrice * maxStock;
        totalCost += avgCost * maxStock;
      } else {
        for (const product of materiaPrimaProducts) {
          const availableStock = availableRecipeStock(product.id, snapshot);
          totalStock += availableStock;
          totalValue += product.price * availableStock;
          totalCost += product.production_cost * availableStock;
        }
      }
    }

    setStats({
      totalStock,
      totalValue,
      totalCost,
      productCount: categoryProducts.length,
    });
  }, [category, products, materiaPrima, links]);

  const potentialProfit = stats.totalValue - stats.totalCost;
  return (
    <div
      className='p-4 rounded-lg'
      style={{ backgroundColor: 'var(--color-background-accent)' }}
    >
      <div className='flex justify-between items-center mb-2'>
        <div
          className='font-semibold capitalize'
          style={{ color: 'var(--color-text)' }}
        >
          {category}
        </div>
        <div className='text-sm' style={{ color: 'var(--color-text)', opacity: 0.7 }}>
          {stats.productCount} productos
        </div>
      </div>
      <div className='flex justify-between text-sm'>
        <span style={{ color: 'var(--color-text)', opacity: 0.7 }}>
          Unidades Totales:
        </span>
        <span className='font-bold' style={{ color: 'var(--color-text)' }}>
          {formatNumber(stats.totalStock)}
        </span>
      </div>
      <div className='flex justify-between text-sm'>
        <span style={{ color: 'var(--color-text)', opacity: 0.7 }}>
          Costo Total:
        </span>
        <span className='font-bold' style={{ color: 'var(--color-text)' }}>
          {formatPrice(stats.totalCost)}
        </span>
      </div>
      <div className='flex justify-between text-sm'>
        <span style={{ color: 'var(--color-text)', opacity: 0.7 }}>
          Valor de Venta:
        </span>
        <span className='font-bold' style={{ color: 'var(--color-text)' }}>
          {formatPrice(stats.totalValue)}
        </span>
      </div>
      <div
        className='flex justify-between text-sm mt-2 pt-2 border-t'
        style={{ borderColor: 'var(--color-primary)' }}
      >
        <span style={{ color: 'var(--color-text)', opacity: 0.7 }}>
          Ganancia Potencial:
        </span>
        <span className='font-bold' style={{ color: 'var(--color-accent)' }}>
          {formatPrice(potentialProfit)}
        </span>
      </div>
    </div>
  );
}

export function MetricsView() {
  const { products } = useProducts();
  const { materiaPrima } = useMateriaPrima();
  const metricsGeneration = React.useRef(0);
  const [loading, setLoading] = useState(true);
  const [rangeSales, setRangeSales] = useState<Sale[]>([]);
  const [saleRevenue, setSaleRevenue] = useState<Map<string, number>>(
    () => new Map()
  );

  const [topProducts, setTopProducts] = useState<ProductSales[]>([]);
  const [allSoldProducts, setAllSoldProducts] = useState<ProductSales[]>([]);
  const [mostProfitableProducts, setMostProfitableProducts] = useState<
    ProductSales[]
  >([]);
  const [totalProfit, setTotalProfit] = useState(0);
  const [filteredRevenue, setFilteredRevenue] = useState(0);
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [productFilter, setProductFilter] = useState<string>('all');
  const [dateFilter, setDateFilter] = useState<string>('all');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [specificDate, setSpecificDate] = useState<string>('');
  const [filteredSalesState, setFilteredSalesState] = useState<Sale[]>([]);

  const [chartSaleItems, setChartSaleItems] = useState<SaleItem[]>([]);

  const calculateMetrics = useCallback(async () => {
    const generation = ++metricsGeneration.current;
    await db.init();
    const range = resolveDateRange({
      dateFilter,
      startDate,
      endDate,
      specificDate,
    });
    if (dateFilter === 'custom' && startDate && endDate && startDate > endDate) {
      setRangeSales([]);
      setFilteredSalesState([]);
      setChartSaleItems([]);
      setSaleRevenue(new Map());
      setTotalProfit(0);
      setFilteredRevenue(0);
      setAllSoldProducts([]);
      setTopProducts([]);
      setMostProfitableProducts([]);
      setLoading(false);
      return;
    }
    const dateFilteredSales = range
      ? await db.getAllByIndexRange<Sale>(
          'sales',
          'completed_at',
          IDBKeyRange.bound(range.start.toISOString(), range.end.toISOString(), false, true)
        )
      : await db.getAllByIndex<Sale>('sales', 'completed_at');
    const saleItems = (
      await Promise.all(
        dateFilteredSales.map((sale) =>
          db.getAllByIndex<SaleItem>('sale_items', 'sale_id', sale.id)
        )
      )
    ).flat();
    if (generation !== metricsGeneration.current) return;

    const result = calculateFilteredMetrics({
      sales: dateFilteredSales,
      saleItems,
      products,
      categoryFilter,
      productFilter,
    });
    if (generation !== metricsGeneration.current) return;

    setRangeSales(dateFilteredSales);
    setFilteredSalesState(result.filteredSales);
    setChartSaleItems(saleItems);
    setSaleRevenue(result.saleRevenue);
    setTotalProfit(result.profit);
    setFilteredRevenue(result.revenue);
    setAllSoldProducts(result.productSales);
    setTopProducts(result.productSales.slice(0, 5));
    setMostProfitableProducts(
      [...result.productSales].sort((a, b) => b.profit - a.profit).slice(0, 5)
    );
    setLoading(false);
  }, [
    categoryFilter,
    dateFilter,
    endDate,
    productFilter,
    products,
    specificDate,
    startDate,
  ]);
  const filteredProducts =
    categoryFilter === 'all'
      ? products
      : products.filter((p) => p.category === categoryFilter);

  const inventoryFilteredProducts =
    productFilter === 'all'
      ? filteredProducts
      : filteredProducts.filter((p) => p.id === productFilter);

  const totalRevenue = filteredRevenue;
  const totalSales = filteredSalesState.length;
  const averageSale = totalSales > 0 ? totalRevenue / totalSales : 0;

  // Calculate delivery time metrics
  const deliveryMetrics = (() => {
    const deliverySales = filteredSalesState.filter(
      (sale) =>
        sale.order_type === 'delivery' &&
        sale.scheduled_time &&
        sale.delivered_at
    );

    if (deliverySales.length === 0) {
      return {
        count: 0,
        averageDelay: 0,
        onTimeCount: 0,
        lateCount: 0,
        earlyCount: 0,
        onTimePercentage: 0,
      };
    }

    let totalDelayMinutes = 0;
    let onTimeCount = 0;
    let lateCount = 0;
    let earlyCount = 0;

    deliverySales.forEach((sale) => {
      const scheduled = new Date(sale.scheduled_time!).getTime();
      const delivered = new Date(sale.delivered_at!).getTime();
      const diffMinutes = (delivered - scheduled) / (1000 * 60);

      totalDelayMinutes += diffMinutes;

      // Consider "on time" if within 5 minutes
      if (Math.abs(diffMinutes) <= 5) {
        onTimeCount++;
      } else if (diffMinutes > 5) {
        lateCount++;
      } else {
        earlyCount++;
      }
    });

    return {
      count: deliverySales.length,
      averageDelay: totalDelayMinutes / deliverySales.length,
      onTimeCount,
      lateCount,
      earlyCount,
      onTimePercentage: (onTimeCount / deliverySales.length) * 100,
    };
  })();

  const productsWithoutRawMaterials = inventoryFilteredProducts.filter(
    (p) => !p.uses_materia_prima
  );
  const productsInventoryValue = productsWithoutRawMaterials.reduce(
    (sum, product) => sum + product.production_cost * product.stock,
    0
  );

  const [productMateriaPrimaLinks, setProductMateriaPrimaLinks] = useState<
    ProductMateriaPrima[]
  >([]);

  const filteredRawMaterials = (() => {
    if (productFilter !== 'all') {
      const selectedProduct = products.find((p) => p.id === productFilter);
      if (selectedProduct && selectedProduct.uses_materia_prima) {
        const links = productMateriaPrimaLinks.filter(
          (link) => link.product_id === productFilter
        );
        const materiaPrimaIds = links.map((link) => link.materia_prima_id);
        return materiaPrima.filter((mp) => materiaPrimaIds.includes(mp.id));
      }
      return [];
    }

    if (categoryFilter === 'all') {
      return materiaPrima;
    }

    const categoryProducts = products.filter(
      (p) => p.uses_materia_prima && p.category === categoryFilter
    );
    const productIds = categoryProducts.map((p) => p.id);
    const links = productMateriaPrimaLinks.filter((link) =>
      productIds.includes(link.product_id)
    );
    const materiaPrimaIds = links.map((link) => link.materia_prima_id);
    return materiaPrima.filter((mp) => materiaPrimaIds.includes(mp.id));
  })();

  const rawMaterialsValue = filteredRawMaterials.reduce(
    (sum, mp) => sum + mp.cost_per_unit * mp.stock,
    0
  );

  const totalInventoryValue = productsInventoryValue + rawMaterialsValue;

  const categories = [
    { value: 'all', label: 'Todas las Categorías' },
    { value: 'hamburguesas', label: 'Hamburguesas' },
    { value: 'papas fritas', label: 'Papas Fritas' },
    { value: 'bebidas', label: 'Bebidas' },
  ];

  const dateFilters = [
    { value: 'all', label: 'Todo el tiempo' },
    { value: 'today', label: 'Hoy' },
    { value: 'yesterday', label: 'Ayer' },
    { value: 'last7', label: 'Últimos 7 días' },
    { value: 'last30', label: 'Últimos 30 días' },
    { value: 'thisMonth', label: 'Este mes' },
    { value: 'lastMonth', label: 'Mes pasado' },
    { value: 'specific', label: 'Fecha específica' },
    { value: 'custom', label: 'Rango personalizado' },
  ];

  useEffect(() => {
    const loadLinks = async () => {
      await db.init();
      const links = await db.getAll<ProductMateriaPrima>(
        'product_materia_prima'
      );
      setProductMateriaPrimaLinks(links);
    };
    loadLinks();
  }, []);

  useEffect(() => {
    calculateMetrics();
  }, [
    categoryFilter,
    productFilter,
    dateFilter,
    startDate,
    endDate,
    specificDate,
    calculateMetrics,
  ]);

  useEffect(() => {
    setProductFilter('all');
  }, [categoryFilter]);

  if (loading) return <ViewLoader />;

  return (
    <div className='p-6'>
      <div className='mb-6'>
        <h1
          className='text-3xl font-bold flex items-center gap-3'
          style={{ color: 'var(--color-text)' }}
        >
          <BarChart3 style={{ color: 'var(--color-primary)' }} />
          Métricas y Análisis
        </h1>
        <p className='opacity-60 mt-2' style={{ color: 'var(--color-text)' }}>
          Analizá el rendimiento de tu negocio con métricas detalladas y
          reportes visuales. El día va de 8:00 a 8:00.
        </p>
        <div className='flex flex-wrap items-center gap-3'>
          <div className='flex items-center gap-2'>
            <Filter size={20} style={{ color: 'var(--color-text)' }} />
            <span
              className='text-sm opacity-60'
              style={{ color: 'var(--color-text)' }}
            >
              Categoría:
            </span>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className='select-chevron px-4 py-2 rounded-lg border font-semibold'
              style={{
                backgroundColor: 'var(--color-background-accent)',
                color: 'var(--color-text)',
                borderColor: 'var(--color-primary)',
              }}
            >
              {categories.map((cat) => (
                <option key={cat.value} value={cat.value}>
                  {cat.label}
                </option>
              ))}
            </select>
          </div>

          {categoryFilter !== 'all' && (
            <div className='flex items-center gap-2'>
              <span
                className='text-sm opacity-60'
                style={{ color: 'var(--color-text)' }}
              >
                Producto:
              </span>
              <select
                value={productFilter}
                onChange={(e) => setProductFilter(e.target.value)}
                className='select-chevron px-4 py-2 rounded-lg border font-semibold'
                style={{
                  backgroundColor: 'var(--color-background-accent)',
                  color: 'var(--color-text)',
                  borderColor: 'var(--color-primary)',
                }}
              >
                <option value='all'>Todos los productos</option>
                {filteredProducts.map((product) => (
                  <option key={product.id} value={product.id}>
                    {product.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className='flex items-center gap-2'>
            <span
              className='text-sm opacity-60'
              style={{ color: 'var(--color-text)' }}
            >
              Fecha:
            </span>
            <select
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className='select-chevron px-4 py-2 rounded-lg border font-semibold'
              style={{
                backgroundColor: 'var(--color-background-accent)',
                color: 'var(--color-text)',
                borderColor: 'var(--color-primary)',
              }}
            >
              {dateFilters.map((filter) => (
                <option key={filter.value} value={filter.value}>
                  {filter.label}
                </option>
              ))}
            </select>
          </div>

          {dateFilter === 'specific' && (
            <input
              type='date'
              value={specificDate}
              onChange={(e) => setSpecificDate(e.target.value)}
              className='px-4 py-2 rounded-lg border'
              style={{
                backgroundColor: 'var(--color-background-accent)',
                color: 'var(--color-text)',
                borderColor: 'var(--color-primary)',
              }}
            />
          )}

          {dateFilter === 'custom' && startDate && endDate && startDate > endDate && (
            <p className='text-sm font-semibold' style={{ color: 'var(--color-accent)' }}>
              La fecha inicial no puede ser posterior a la fecha final.
            </p>
          )}

          {dateFilter === 'custom' && (
            <>
              <input
                type='date'
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className='px-4 py-2 rounded-lg border'
                style={{
                  backgroundColor: 'var(--color-background-accent)',
                  color: 'var(--color-text)',
                  borderColor: 'var(--color-primary)',
                }}
              />
              <span
                className='text-sm opacity-60'
                style={{ color: 'var(--color-text)' }}
              >
                a
              </span>
              <input
                type='date'
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className='px-4 py-2 rounded-lg border'
                style={{
                  backgroundColor: 'var(--color-background-accent)',
                  color: 'var(--color-text)',
                  borderColor: 'var(--color-primary)',
                }}
              />
            </>
          )}
        </div>
      </div>

      <div className='grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-4 mb-6'>
        <div
          className='rounded-lg shadow-md p-4'
          style={{ backgroundColor: 'var(--color-background-secondary)' }}
        >
          <div className='flex items-center justify-between mb-1'>
            <div
              className='opacity-60 text-xs'
              style={{ color: 'var(--color-text)' }}
            >
              Ingresos Totales
            </div>
            <DollarSign size={18} style={{ color: 'var(--color-primary)' }} />
          </div>
          <div
            className='text-xl font-bold'
            style={{ color: 'var(--color-text)' }}
          >
            {formatPrice(totalRevenue)}
          </div>
        </div>

        <div
          className='rounded-lg shadow-md p-4'
          style={{ backgroundColor: 'var(--color-background-secondary)' }}
        >
          <div className='flex items-center justify-between mb-1'>
            <div
              className='opacity-60 text-xs'
              style={{ color: 'var(--color-text)' }}
            >
              Ventas Totales
            </div>
            <ShoppingCart size={18} style={{ color: 'var(--color-primary)' }} />
          </div>
          <div
            className='text-xl font-bold'
            style={{ color: 'var(--color-text)' }}
          >
            {totalSales}
          </div>
        </div>

        <div
          className='rounded-lg shadow-md p-4'
          style={{ backgroundColor: 'var(--color-background-secondary)' }}
        >
          <div className='flex items-center justify-between mb-1'>
            <div
              className='opacity-60 text-xs'
              style={{ color: 'var(--color-text)' }}
            >
              Venta Promedio
            </div>
            <TrendingUp size={18} style={{ color: 'var(--color-primary)' }} />
          </div>
          <div
            className='text-xl font-bold'
            style={{ color: 'var(--color-text)' }}
          >
            {formatPrice(averageSale)}
          </div>
        </div>

        <div
          className='rounded-lg shadow-md p-4'
          style={{ backgroundColor: 'var(--color-background-secondary)' }}
        >
          <div className='flex items-center justify-between mb-1'>
            <div
              className='opacity-60 text-xs'
              style={{ color: 'var(--color-text)' }}
            >
              Ganancia Total
            </div>
            <TrendingUp size={18} style={{ color: 'var(--color-primary)' }} />
          </div>
          <div
            className='text-xl font-bold'
            style={{ color: 'var(--color-text)' }}
          >
            {formatPrice(totalProfit)}
          </div>
        </div>

        <div
          className='rounded-lg shadow-md p-4'
          style={{ backgroundColor: 'var(--color-background-secondary)' }}
        >
          <div className='flex items-center justify-between mb-1'>
            <div
              className='opacity-60 text-xs'
              style={{ color: 'var(--color-text)' }}
            >
              Valor Inventario
            </div>
            <Package size={18} style={{ color: 'var(--color-primary)' }} />
          </div>
          <div
            className='text-xl font-bold'
            style={{ color: 'var(--color-text)' }}
          >
            {formatPrice(totalInventoryValue)}
          </div>
        </div>

        {/* Delivery Time Metric */}
        <div
          className='rounded-lg shadow-md p-4'
          style={{ backgroundColor: 'var(--color-background-secondary)' }}
        >
          <div className='flex items-center justify-between mb-1'>
            <div
              className='opacity-60 text-xs'
              style={{ color: 'var(--color-text)' }}
            >
              Tiempo Entrega
            </div>
            <Clock size={18} style={{ color: 'var(--color-primary)' }} />
          </div>
          {deliveryMetrics.count > 0 ? (
            <div>
              <div
                className='text-xl font-bold'
                style={{
                  color:
                    Math.abs(deliveryMetrics.averageDelay) <= 5
                      ? '#10b981'
                      : deliveryMetrics.averageDelay > 0
                      ? '#ef4444'
                      : '#3b82f6',
                }}
              >
                {deliveryMetrics.averageDelay > 0 ? '+' : ''}
                {Math.round(deliveryMetrics.averageDelay)} min
              </div>
              <div
                className='text-xs space-y-0.5'
                style={{ color: 'var(--color-text)', opacity: 0.7 }}
              >
                <div>
                  A tiempo: {deliveryMetrics.onTimeCount} (
                  {deliveryMetrics.onTimePercentage.toFixed(0)}%)
                </div>
                <div>
                  Tarde: {deliveryMetrics.lateCount} | Temp:{' '}
                  {deliveryMetrics.earlyCount}
                </div>
              </div>
            </div>
          ) : (
            <div
              className='text-sm'
              style={{ color: 'var(--color-text)', opacity: 0.6 }}
            >
              Sin datos
            </div>
          )}
        </div>
      </div>

      <p className='mb-3 text-sm' style={{ color: 'var(--color-text)' }}>
        Estadísticas: desde las 08:00, hasta las 08:00 del día siguiente, sin
        incluir ese instante.
      </p>
      <div className='mb-6'>
        <SalesChart
          sales={filteredSalesState}
          saleItems={chartSaleItems}
          products={products}
          categoryFilter={categoryFilter}
          productFilter={productFilter}
          saleRevenue={saleRevenue}
        />
      </div>

      <div className='grid grid-cols-1 lg:grid-cols-2 gap-6'>
        <div
          className='rounded-lg shadow-md p-6'
          style={{ backgroundColor: 'var(--color-background-secondary)' }}
        >
          <h2
            className='text-xl font-bold mb-4'
            style={{ color: 'var(--color-text)' }}
          >
            Productos Más Rentables
          </h2>
          <div className='space-y-4'>
            {mostProfitableProducts.length === 0 ? (
              <div
                className='text-center py-8'
                style={{ color: 'var(--color-text)', opacity: 0.6 }}
              >
                Aún no hay ventas de productos
              </div>
            ) : (
              mostProfitableProducts.map((product, index) => (
                <div
                  key={product.product_id}
                  className='p-4 rounded-lg'
                  style={{ backgroundColor: 'var(--color-background-accent)' }}
                >
                  <div className='flex items-center gap-3 mb-2'>
                    <div
                      className='w-8 h-8 rounded-full flex items-center justify-center font-bold'
                      style={{
                        backgroundColor: 'var(--color-primary)',
                        color: 'var(--color-on-primary)',
                      }}
                    >
                      {index + 1}
                    </div>
                    <div className='flex-1'>
                      <div
                        className='font-semibold'
                        style={{ color: 'var(--color-text)' }}
                      >
                        {product.product_name}
                      </div>
                      <div
                        className='text-sm opacity-60 mt-1'
                        style={{ color: 'var(--color-text)' }}
                      >
                        {formatNumber(product.quantity)} unidad/es vendidas
                      </div>
                      <div
                        className='text-xs mt-1 opacity-60'
                        style={{ color: 'var(--color-text)' }}
                      >
                        Ingreso: {formatPrice(product.revenue)}
                      </div>
                    </div>
                    <div className='text-right'>
                      <div
                        className='text-xs opacity-60 mb-1'
                        style={{ color: 'var(--color-text)' }}
                      >
                        Ganancia
                      </div>
                      <div
                        className='text-lg font-bold'
                        style={{ color: 'var(--color-primary)' }}
                      >
                        {formatPrice(product.profit)}
                      </div>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div
          className='rounded-lg shadow-md p-6'
          style={{ backgroundColor: 'var(--color-background-secondary)' }}
        >
          <h2
            className='text-xl font-bold mb-4'
            style={{ color: 'var(--color-text)' }}
          >
            Productos Más Vendidos
          </h2>
          <div className='space-y-4'>
            {topProducts.length === 0 ? (
              <div
                className='text-center py-8'
                style={{ color: 'var(--color-text)', opacity: 0.6 }}
              >
                Aún no hay ventas de productos
              </div>
            ) : (
              topProducts.map((product, index) => (
                <div
                  key={product.product_id}
                  className='p-4 rounded-lg'
                  style={{ backgroundColor: 'var(--color-background-accent)' }}
                >
                  <div className='flex items-center gap-3 mb-2'>
                    <div
                      className='w-8 h-8 rounded-full flex items-center justify-center font-bold'
                      style={{
                        backgroundColor: 'var(--color-primary)',
                        color: 'var(--color-on-primary)',
                      }}
                    >
                      {index + 1}
                    </div>
                    <div className='flex-1'>
                      <div
                        className='font-semibold'
                        style={{ color: 'var(--color-text)' }}
                      >
                        {product.product_name}
                      </div>
                      <div
                        className='text-sm opacity-60 mt-1'
                        style={{ color: 'var(--color-text)' }}
                      >
                        {formatNumber(product.quantity)} unidad/es vendidas
                      </div>
                      <div
                        className='text-xs mt-1 opacity-60'
                        style={{ color: 'var(--color-text)' }}
                      >
                        Ingreso: {formatPrice(product.revenue)}
                      </div>
                    </div>
                    <div className='text-right'>
                      <div
                        className='text-xs opacity-60 mb-1'
                        style={{ color: 'var(--color-text)' }}
                      >
                        Ganancia
                      </div>
                      <div
                        className='text-lg font-bold'
                        style={{ color: 'var(--color-primary)' }}
                      >
                        {formatPrice(product.profit)}
                      </div>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div
          className='rounded-lg shadow-md p-6 flex flex-col'
          style={{ backgroundColor: 'var(--color-background-secondary)' }}
        >
          <h2
            className='text-xl font-bold mb-4'
            style={{ color: 'var(--color-text)' }}
          >
            Productos Vendidos
          </h2>
          <div
            className='space-y-4 overflow-y-auto scrollbar-hide'
            style={{ maxHeight: '500px' }}
          >
            {allSoldProducts.length === 0 ? (
              <div
                className='text-center py-8'
                style={{ color: 'var(--color-text)', opacity: 0.6 }}
              >
                Aún no hay ventas de productos
              </div>
            ) : (
              (() => {
                const productsByCategory = allSoldProducts.reduce(
                  (acc, product) => {
                    const productInfo = products.find(
                      (p) => p.id === product.product_id
                    );
                    const category = productInfo?.category || 'N/A';
                    if (!acc[category]) {
                      acc[category] = [];
                    }
                    acc[category].push(product);
                    return acc;
                  },
                  {} as Record<string, typeof topProducts>
                );

                const categoryOrder = ['hamburguesas', 'papas fritas', 'bebidas'];
                const sortedCategories = Object.keys(productsByCategory).sort((a, b) => {
                  const indexA = categoryOrder.indexOf(a.toLowerCase());
                  const indexB = categoryOrder.indexOf(b.toLowerCase());
                  // If both are in the order list, sort by their position
                  if (indexA !== -1 && indexB !== -1) return indexA - indexB;
                  // If only a is in the list, it comes first
                  if (indexA !== -1) return -1;
                  // If only b is in the list, it comes first
                  if (indexB !== -1) return 1;
                  // Otherwise sort alphabetically
                  return a.localeCompare(b);
                });

                return sortedCategories.map((category) => (
                  <div key={category} className='space-y-2'>
                    <div
                      className='font-semibold text-sm uppercase tracking-wide opacity-60 px-2'
                      style={{ color: 'var(--color-text)' }}
                    >
                      {category}
                    </div>
                    {productsByCategory[category].map((product) => (
                      <div
                        key={product.product_id}
                        className='flex justify-between items-center p-3 rounded-lg'
                        style={{
                          backgroundColor: 'var(--color-background-accent)',
                        }}
                      >
                        <div className='flex-1'>
                          <div
                            className='font-semibold'
                            style={{ color: 'var(--color-text)' }}
                          >
                            {product.product_name}
                          </div>
                        </div>
                        <div className='text-right'>
                          <div
                            className='text-lg font-bold'
                            style={{ color: 'var(--color-primary)' }}
                          >
                            {formatNumber(product.quantity)}
                          </div>
                          <div
                            className='text-xs opacity-60'
                            style={{ color: 'var(--color-text)' }}
                          >
                            unidad/es
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ));
              })()
            )}
          </div>
        </div>

        <div
          className='rounded-lg shadow-md p-6'
          style={{ backgroundColor: 'var(--color-background-secondary)' }}
        >
          <h2
            className='text-xl font-bold mb-4'
            style={{ color: 'var(--color-text)' }}
          >
            Estado del Inventario
          </h2>
          <div className='space-y-4'>
            {(categoryFilter === 'all'
              ? ['hamburguesas', 'papas fritas', 'bebidas']
              : [categoryFilter]
            ).map((category) => (
              <InventoryCategoryStats
                key={category}
                category={category}
                products={products}
                materiaPrima={materiaPrima}
                links={productMateriaPrimaLinks}
              />
            ))}
          </div>
        </div>
      </div>

      <ProductDossier
        products={products}
        materiaPrima={materiaPrima}
        sales={rangeSales}
        saleItems={chartSaleItems}
        dateFilter={dateFilter}
        startDate={startDate}
        endDate={endDate}
        specificDate={specificDate}
      />
    </div>
  );
}
