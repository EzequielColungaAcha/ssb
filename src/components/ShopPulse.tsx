import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  AppSettings,
  Combo,
  db,
  MateriaPrima,
  Preparation,
  Product,
  ProductMateriaPrima,
  ProductPreparation,
  Sale,
  SaleItem,
} from '../lib/indexeddb';
import {
  comboKeepsLess,
  keptAmount,
  marginLight,
  recipeCostFromLines,
  recipeLines,
  shopSnapshot,
  suggestedPrices,
  targetMarginPercent,
} from '../lib/costing';
import { resolveComboPrice } from '../lib/pricing';
import { formatPrice } from '../lib/utils';
import { MarginBadge } from './CostPanel';

export function ShopPulse({
  products,
  materiaPrima,
  productLinks,
  onApplyPrice,
}: {
  products: Product[];
  materiaPrima: MateriaPrima[];
  productLinks: Map<string, ProductMateriaPrima[]>;
  onApplyPrice?: (product: Product, price: number) => Promise<void>;
}) {
  const [sales, setSales] = useState<Sale[]>([]);
  const [combos, setCombos] = useState<Combo[]>([]);
  const [items, setItems] = useState<SaleItem[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [preparations, setPreparations] = useState<Preparation[]>([]);
  const [preparationUses, setPreparationUses] = useState<ProductPreparation[]>([]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      await db.init();
      const [loadedSales, saleItems, loadedCombos, stored, preps, uses] = await Promise.all([
        db.getAll<Sale>('sales'),
        db.getAll<SaleItem>('sale_items'),
        db.hasStore('combos') ? db.getAll<Combo>('combos') : [],
        db.get<AppSettings>('app_settings', 'default'),
        db.hasStore('preparations') ? db.getAll<Preparation>('preparations') : [],
        db.hasStore('product_preparations')
          ? db.getAll<ProductPreparation>('product_preparations')
          : [],
      ]);
      if (cancelled) return;
      setSales(loadedSales);
      setCombos(loadedCombos);
      setItems(saleItems);
      setSettings(stored || null);
      setPreparations(preps);
      setPreparationUses(uses);
    };
    load().catch((error) => console.error('Error al leer el pulso del local:', error));
    return () => {
      cancelled = true;
    };
  }, [products.map((product) => `${product.id}:${product.price}:${product.production_cost}`).join('|'), materiaPrima.length]);

  const snapshot = useMemo(
    () => shopSnapshot(settings, sales, items),
    [settings, sales, items]
  );

  const alerts = useMemo(() => {
    const rows = products
      .filter((product) => product.active)
      .map((product) => {
        const lines = recipeLines(
          productLinks.get(product.id) || [],
          materiaPrima,
          preparations,
          preparationUses.filter((use) => use.product_id === product.id)
        );
        const cost = product.uses_materia_prima
          ? recipeCostFromLines(lines) || product.production_cost
          : product.production_cost;
        const margin = targetMarginPercent(product, settings);
        const status = marginLight(product.price, cost, snapshot.fixedRate, margin);
        const suggested = suggestedPrices(cost, snapshot.fixedRate, margin);
        return { product, cost, status, suggested, margin };
      })
      .filter((row) => row.status !== 'ok' && row.cost > 0);

    const comboNotes = combos
      .filter((combo) => combo.active)
      .flatMap((combo) => {
        const selections = combo.slots.flatMap((slot) => {
          const product = products.find((item) => item.id === slot.default_product_id);
          if (!product) return [];
          return [
            {
              price: product.price,
              production_cost: product.production_cost,
              quantity: slot.quantity,
            },
          ];
        });
        if (selections.length === 0) return [];
        const comboPrice = resolveComboPrice(combo, selections);
        const cost = selections.reduce(
          (sum, item) => sum + item.production_cost * item.quantity,
          0
        );
        const separate = selections.reduce(
          (sum, item) => sum + item.price * item.quantity,
          0
        );
        if (!comboKeepsLess(comboPrice - cost, separate - cost)) return [];
        return [`${combo.name} deja menos que vender los productos sueltos`];
      });

    return { rows: rows.sort((a, b) => rank(a.status) - rank(b.status)), comboNotes };
  }, [products, productLinks, materiaPrima, preparations, preparationUses, settings, snapshot.fixedRate, combos]);

  if (!snapshot.fixedMonthly && alerts.rows.length === 0 && alerts.comboNotes.length === 0) {
    return null;
  }

  return (
    <div
      className='mx-4 mt-4 rounded-lg p-4 space-y-3'
      style={{
        backgroundColor: 'var(--color-background-secondary)',
        color: 'var(--color-text)',
      }}
    >
      {snapshot.fixedMonthly > 0 && (
        <div>
          <div className='text-xs font-semibold uppercase opacity-60'>Hoy</div>
          {snapshot.todayGoal ? (
            <div className='text-lg font-bold'>
              {snapshot.todayCount} de {snapshot.todayGoal} para cubrir los gastos fijos
            </div>
          ) : (
            <div className='text-sm opacity-70'>
              Cargá ventas este mes para calcular cuántas hacen falta para cubrir{' '}
              {formatPrice(snapshot.fixedMonthly)} de gastos fijos.
            </div>
          )}
          {snapshot.monthRevenue > 0 && (
            <div className='text-sm opacity-70'>
              Los fijos son el {Math.round(snapshot.fixedRate * 100)}% de lo facturado este mes.
            </div>
          )}
        </div>
      )}
      {(alerts.rows.length > 0 || alerts.comboNotes.length > 0) && (
        <div className='space-y-2'>
          <div className='text-xs font-semibold uppercase opacity-60'>Arreglá hoy</div>
          {alerts.rows.slice(0, 3).map((row) => (
            <div key={row.product.id} className='flex items-center justify-between gap-3 text-sm'>
              <div className='flex items-center gap-2 min-w-0'>
                <MarginBadge status={row.status} />
                <span className='truncate'>
                  {row.product.name}: te quedan{' '}
                  {formatSigned(keptAmount(row.product.price, row.cost, snapshot.fixedRate))}
                </span>
              </div>
              {onApplyPrice && row.suggested.ideal > 0 && (
                <button
                  type='button'
                  className='shrink-0 px-3 py-1 rounded-lg font-semibold'
                  style={{
                    backgroundColor: 'var(--color-primary)',
                    color: 'var(--color-on-primary)',
                  }}
                  onClick={() => {
                    onApplyPrice(row.product, row.suggested.ideal)
                      .then(() => toast.success(`${row.product.name} pasó a ${formatPrice(row.suggested.ideal)}`))
                      .catch(() => toast.error('No se pudo actualizar el precio'));
                  }}
                >
                  Subir a {formatPrice(row.suggested.ideal)}
                </button>
              )}
            </div>
          ))}
          {alerts.comboNotes.slice(0, 3).map((note) => (
            <div key={note} className='text-sm'>{note}</div>
          ))}
          {alerts.comboNotes.length > 3 && (
            <div className='text-sm opacity-70'>
              Y {alerts.comboNotes.length - 3} combos más dejan menos que venderlos sueltos.
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function formatSigned(amount: number): string {
  if (amount < 0) return `-${formatPrice(Math.abs(amount))}`;
  return formatPrice(amount);
}

function rank(status: 'ok' | 'review' | 'loss'): number {
  if (status === 'loss') return 0;
  if (status === 'review') return 1;
  return 2;
}
