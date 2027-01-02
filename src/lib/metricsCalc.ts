import type { Product, Sale, SaleItem } from './indexeddb';
import { amountToMinor, minorToPesosNumber } from './money';
import { comboSharePesos } from './comboShare';

export interface ProductSalesRow {
  product_id: string;
  product_name: string;
  quantity: number;
  revenue: number;
  profit: number;
}

export interface MetricsResult {
  filteredSales: Sale[];
  filteredSaleItems: SaleItem[];
  revenue: number;
  profit: number;
  productSales: ProductSalesRow[];
  saleRevenue: Map<string, number>;
}

function itemCategory(item: SaleItem, products: Product[]): string | undefined {
  if (item.category) return item.category;
  return products.find((product) => product.id === item.product_id)?.category;
}

function itemMatchesFilters(
  item: SaleItem,
  products: Product[],
  categoryFilter: string,
  productFilter: string
): boolean {
  if (productFilter !== 'all' && item.product_id !== productFilter) {
    return false;
  }
  if (categoryFilter === 'all') return true;
  const category = itemCategory(item, products);
  return category === categoryFilter;
}

function comboInstanceKey(item: SaleItem): string {
  return item.combo_instance_id || item.id;
}

export function attributableSaleRevenue(input: {
  sale: Sale;
  saleItems: SaleItem[];
  products: Product[];
  categoryFilter: string;
  productFilter: string;
}): number {
  return calculateFilteredMetrics({
    sales: [input.sale],
    saleItems: input.saleItems,
    products: input.products,
    categoryFilter: input.categoryFilter,
    productFilter: input.productFilter,
  }).revenue;
}

export function calculateFilteredMetrics(input: {
  sales: Sale[];
  saleItems: SaleItem[];
  products: Product[];
  categoryFilter: string;
  productFilter: string;
}): MetricsResult {
  const paidSales = input.sales.filter(
    (sale) => sale.payment_method !== 'unpaid'
  );
  const paidIds = new Set(paidSales.map((sale) => sale.id));
  const paidItems = input.saleItems.filter((item) => paidIds.has(item.sale_id));

  const matchingItems = paidItems.filter((item) =>
    itemMatchesFilters(
      item,
      input.products,
      input.categoryFilter,
      input.productFilter
    )
  );

  const filtersActive =
    input.categoryFilter !== 'all' || input.productFilter !== 'all';
  const matchingSaleIds = new Set(matchingItems.map((item) => item.sale_id));
  const filteredSales = filtersActive
    ? paidSales.filter((sale) => matchingSaleIds.has(sale.id))
    : paidSales;
  const filteredSaleIds = new Set(filteredSales.map((sale) => sale.id));
  const filteredSaleItems = matchingItems.filter((item) =>
    filteredSaleIds.has(item.sale_id)
  );

  const itemsBySale = new Map<string, SaleItem[]>();
  for (const item of paidItems) {
    if (!filteredSaleIds.has(item.sale_id)) continue;
    const list = itemsBySale.get(item.sale_id) || [];
    list.push(item);
    itemsBySale.set(item.sale_id, list);
  }

  const productSales = new Map<string, ProductSalesRow>();
  let revenueMinor = 0;
  let profitMinor = 0;
  const saleRevenue = new Map<string, number>();

  const addProduct = (
    item: SaleItem,
    quantity: number,
    itemRevenue: number,
    itemProfit: number
  ) => {
    const current = productSales.get(item.product_id) || {
      product_id: item.product_id,
      product_name: item.product_name,
      quantity: 0,
      revenue: 0,
      profit: 0,
    };
    current.quantity += quantity;
    current.revenue += itemRevenue;
    current.profit += itemProfit;
    productSales.set(item.product_id, current);
  };

  for (const sale of filteredSales) {
    const saleItems = itemsBySale.get(sale.id) || [];
    const comboGroups = new Map<string, SaleItem[]>();
    let saleMinor = 0;

    for (const item of saleItems) {
      if (item.combo_name || item.combo_instance_id) {
        const key = comboInstanceKey(item);
        const list = comboGroups.get(key) || [];
        list.push(item);
        comboGroups.set(key, list);
        continue;
      }

      if (
        !itemMatchesFilters(
          item,
          input.products,
          input.categoryFilter,
          input.productFilter
        )
      ) {
        continue;
      }

      const itemRevenue =
        item.subtotal || item.product_price * item.quantity;
      const itemProfit =
        (item.product_price - (item.production_cost || 0)) * item.quantity;
      addProduct(item, item.quantity, itemRevenue, itemProfit);
      saleMinor += amountToMinor(itemRevenue);
      profitMinor += amountToMinor(itemProfit);
    }

    for (const group of comboGroups.values()) {
      const comboPrice = group[0]?.combo_unit_price || 0;
      const shares = comboSharePesos(
        comboPrice,
        group.map((item) => ({
          id: item.id,
          line_id: item.line_id,
          product_price: item.product_price,
          quantity: item.quantity,
        }))
      );
      const matching = group.filter((item) =>
        itemMatchesFilters(
          item,
          input.products,
          input.categoryFilter,
          input.productFilter
        )
      );
      if (matching.length === 0) continue;

      for (const item of matching) {
        const itemRevenue = shares.get(item.id) || 0;
        const itemProfit =
          itemRevenue - (item.production_cost || 0) * item.quantity;
        addProduct(item, item.quantity, itemRevenue, itemProfit);
        saleMinor += amountToMinor(itemRevenue);
        profitMinor += amountToMinor(itemProfit);
      }
    }

    if (!filtersActive && sale.delivery_charge) {
      saleMinor += amountToMinor(sale.delivery_charge);
      profitMinor += amountToMinor(sale.delivery_charge);
    }

    revenueMinor += saleMinor;
    saleRevenue.set(sale.id, minorToPesosNumber(saleMinor));
  }

  return {
    filteredSales,
    filteredSaleItems,
    revenue: minorToPesosNumber(revenueMinor),
    profit: minorToPesosNumber(profitMinor),
    productSales: [...productSales.values()].sort(
      (a, b) => b.quantity - a.quantity
    ),
    saleRevenue,
  };
}
