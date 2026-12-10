import { CostLine, MarginLight, PriceSplit, SuggestedPrices } from '../lib/costing';
import { formatPrice } from '../lib/utils';

const LIGHT_LABEL: Record<MarginLight, string> = {
  ok: 'OK',
  review: 'Revisar',
  loss: 'Perdés',
};

const LIGHT_COLOR: Record<MarginLight, string> = {
  ok: '#15803d',
  review: '#b45309',
  loss: '#b91c1c',
};

export function MarginBadge({ status }: { status: MarginLight }) {
  return (
    <span
      className='text-xs font-bold px-2 py-0.5 rounded-full'
      style={{ backgroundColor: LIGHT_COLOR[status], color: '#fff' }}
    >
      {LIGHT_LABEL[status]}
    </span>
  );
}

export function CostPanel({
  lines,
  cost,
  price,
  split,
  kept,
  suggested,
  status,
}: {
  lines: CostLine[];
  cost: number;
  price: number;
  split: PriceSplit;
  kept: number;
  suggested: SuggestedPrices;
  status: MarginLight;
}) {
  const heaviest = lines[0];
  return (
    <div
      className='rounded-lg p-4 space-y-3'
      style={{ backgroundColor: 'var(--color-background-accent)' }}
    >
      <div className='flex items-center justify-between gap-2'>
        <div>
          <div className='text-xs font-semibold uppercase opacity-60'>Te cuesta</div>
          <div className='text-2xl font-bold'>
            {formatPrice(cost)}
          </div>
          {heaviest && heaviest.share > 0 && (
            <div className='text-sm opacity-70'>
              Lo que más pesa: {heaviest.name} ({Math.round(heaviest.share * 100)}%)
            </div>
          )}
        </div>
        <MarginBadge status={status} />
      </div>
      {lines.length > 0 && (
        <ul className='space-y-1 text-sm'>
          {lines.map((line) => (
            <li key={`${line.name}-${line.quantity}`} className='flex justify-between gap-3'>
              <span>
                {line.name} · {formatQty(line.quantity)} {line.unitLabel}
              </span>
              <span className='shrink-0'>
                {formatPrice(line.cost)} · {Math.round(line.share * 100)}%
              </span>
            </li>
          ))}
        </ul>
      )}
      {price > 0 && (
        <div className='text-sm'>
          <div className='font-semibold mb-1'>Cada $100 del precio</div>
          <div>Receta {Math.round(split.recipe * 100)}%</div>
          <div>Fijos {Math.round(split.fixed * 100)}%</div>
          <div>Ganancia {Math.round(split.profit * 100)}% · te quedan {kept < 0 ? `-${formatPrice(Math.abs(kept))}` : formatPrice(kept)}</div>
        </div>
      )}
      {suggested.possible && (
        <div className='text-sm'>
          <div className='font-semibold mb-1'>Precio sugerido</div>
          <div>Mínimo {formatPrice(suggested.minimum)}</div>
          <div>Ideal {formatPrice(suggested.ideal)}</div>
          <div>Alto {formatPrice(suggested.high)}</div>
        </div>
      )}
    </div>
  );
}

function formatQty(quantity: number): string {
  return Number.isInteger(quantity)
    ? String(quantity)
    : quantity.toLocaleString('es-AR', { maximumFractionDigits: 2 });
}
