import type { Product, Sale, SaleItem } from './indexeddb';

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
  let revenue = 0;
  let profit = 0;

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

      const itemRevenue = item.subtotal || item.product_price * item.quantity;
      const itemProfit =
        (item.product_price - (item.production_cost || 0)) * item.quantity;
      addProduct(item, item.quantity, itemRevenue, itemProfit);
      revenue += itemRevenue;
      profit += itemProfit;
    }

    for (const group of comboGroups.values()) {
      const matching = group.filter((item) =>
        itemMatchesFilters(
          item,
          input.products,
          input.categoryFilter,
          input.productFilter
        )
      );
      if (matching.length === 0) continue;

      const listTotal = group.reduce(
        (sum, item) => sum + item.product_price * item.quantity,
        0
      );
      const matchTotal = matching.reduce(
        (sum, item) => sum + item.product_price * item.quantity,
        0
      );
      const comboPrice = group[0]?.combo_unit_price || 0;
      const share = listTotal > 0 ? matchTotal / listTotal : 1;
      const comboRevenue = filtersActive ? comboPrice * share : comboPrice;
      const comboCost = matching.reduce(
        (sum, item) => sum + (item.production_cost || 0) * item.quantity,
        0
      );
      const fullCost = group.reduce(
        (sum, item) => sum + (item.production_cost || 0) * item.quantity,
        0
      );

      revenue += comboRevenue;
      profit += comboRevenue - (filtersActive ? comboCost : fullCost);

      for (const item of matching) {
        const itemList = item.product_price * item.quantity;
        const itemShare = listTotal > 0 ? itemList / listTotal : 0;
        const itemRevenue = comboPrice * itemShare;
        const itemProfit =
          itemRevenue - (item.production_cost || 0) * item.quantity;
        addProduct(item, item.quantity, itemRevenue, itemProfit);
      }
    }

    if (!filtersActive && sale.delivery_charge) {
      revenue += sale.delivery_charge;
      profit += sale.delivery_charge;
    }
  }

  return {
    filteredSales,
    filteredSaleItems,
    revenue,
    profit,
    productSales: [...productSales.values()].sort(
      (a, b) => b.quantity - a.quantity
    ),
  };
}
