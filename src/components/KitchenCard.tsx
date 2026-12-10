import { useState } from 'react';
import { Printer } from 'lucide-react';
import { CostLine, recipeLines } from '../lib/costing';
import {
  db,
  MateriaPrima,
  Preparation,
  Product,
  ProductMateriaPrima,
  ProductPreparation,
} from '../lib/indexeddb';

export function formatRecipeLine(line: Pick<CostLine, 'name' | 'quantity' | 'unitLabel'>): string {
  const quantity = Number.isInteger(line.quantity)
    ? String(line.quantity)
    : line.quantity.toLocaleString('es-AR', { maximumFractionDigits: 2 });
  return `${line.name} · ${quantity} ${line.unitLabel}`;
}

export async function loadKitchenPayload(productId: string): Promise<{
  assembly_steps?: string;
  recipe_lines: string[];
}> {
  await db.init();
  const product = await db.get<Product>('products', productId);
  if (!product) return { recipe_lines: [] };
  const [links, materiaPrima, preparations, uses] = await Promise.all([
    db.hasStore('product_materia_prima')
      ? db.getAllByIndex<ProductMateriaPrima>('product_materia_prima', 'product_id', productId)
      : [],
    db.hasStore('materia_prima') ? db.getAll<MateriaPrima>('materia_prima') : [],
    db.hasStore('preparations') ? db.getAll<Preparation>('preparations') : [],
    db.hasStore('product_preparations')
      ? db.getAllByIndex<ProductPreparation>('product_preparations', 'product_id', productId)
      : [],
  ]);
  return {
    assembly_steps: product.assembly_steps,
    recipe_lines: recipeLines(links, materiaPrima, preparations, uses).map(formatRecipeLine),
  };
}

export function printKitchenCard(name: string, lines: string[], steps: string) {
  const stepHtml = steps
    .split('\n')
    .map((step) => step.trim())
    .filter(Boolean)
    .map((step) => `<li>${escapeHtml(step)}</li>`)
    .join('');
  const lineHtml = lines.map((line) => `<li>${escapeHtml(line)}</li>`).join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Ficha de armado · ${escapeHtml(name)}</title>
    <style>
      body { font-family: sans-serif; margin: 24px; color: #111; }
      h1 { font-size: 28px; margin: 0 0 4px; }
      h2 { font-size: 14px; letter-spacing: .08em; text-transform: uppercase; margin: 24px 0 8px; }
      li { margin: 4px 0; font-size: 16px; }
    </style></head><body>
    <p style="letter-spacing:.08em;text-transform:uppercase;font-size:12px">Ficha de armado</p>
    <h1>${escapeHtml(name)}</h1>
    <h2>Receta</h2><ul>${lineHtml || '<li>Sin insumos</li>'}</ul>
    <h2>Armado</h2><ol>${stepHtml || '<li>Sin pasos</li>'}</ol>
    </body></html>`;
  const page = window.open('', '_blank', 'noopener,noreferrer');
  if (!page) return;
  page.document.write(html);
  page.document.close();
  page.focus();
  page.print();
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function KitchenCard({
  name,
  lines,
  steps,
}: {
  name: string;
  lines: string[];
  steps: string;
}) {
  const [open, setOpen] = useState(false);
  const stepList = steps
    .split('\n')
    .map((step) => step.trim())
    .filter(Boolean);

  return (
    <>
      <button
        type='button'
        onClick={() => setOpen(true)}
        className='px-3 py-2 rounded-lg text-sm font-semibold'
        style={{
          backgroundColor: 'var(--color-background-accent)',
          color: 'var(--color-text)',
        }}
      >
        Ficha de armado para la cocina
      </button>
      {open && (
        <div
          className='fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-4'
          onClick={() => setOpen(false)}
        >
          <div
            role='dialog'
            aria-modal='true'
            aria-label={`Ficha de armado de ${name}`}
            className='w-full max-w-md rounded-lg shadow-xl p-5'
            style={{
              backgroundColor: 'var(--color-background-secondary)',
              color: 'var(--color-text)',
            }}
            onClick={(event) => event.stopPropagation()}
          >
            <p className='text-xs font-semibold uppercase tracking-wide opacity-60'>
              Ficha de armado
            </p>
            <h2 className='text-2xl font-bold mb-4'>{name || 'Producto'}</h2>
            <h3 className='text-sm font-semibold uppercase mb-2'>Receta</h3>
            <ul className='mb-4 space-y-1'>
              {lines.length === 0 && <li className='opacity-60'>Sin insumos</li>}
              {lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <h3 className='text-sm font-semibold uppercase mb-2'>Armado</h3>
            <ol className='mb-5 list-decimal pl-5 space-y-1'>
              {stepList.length === 0 && <li className='opacity-60'>Sin pasos</li>}
              {stepList.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <div className='flex gap-2'>
              <button
                type='button'
                onClick={() => printKitchenCard(name || 'Producto', lines, steps)}
                className='flex-1 flex items-center justify-center gap-2 px-3 py-2 rounded-lg font-semibold'
                style={{
                  backgroundColor: 'var(--color-primary)',
                  color: 'var(--color-on-primary)',
                }}
              >
                <Printer size={16} />
                Imprimir o guardar PDF
              </button>
              <button
                type='button'
                onClick={() => setOpen(false)}
                className='px-3 py-2 rounded-lg'
                style={{ backgroundColor: 'var(--color-background-accent)' }}
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function KitchenDetails({
  steps,
  lines,
}: {
  steps?: string;
  lines?: string[];
}) {
  const stepList = (steps || '')
    .split('\n')
    .map((step) => step.trim())
    .filter(Boolean);
  if (stepList.length === 0 && (!lines || lines.length === 0)) return null;
  return (
    <details className='mt-1 text-xs'>
      <summary className='cursor-pointer font-semibold'>Ficha de armado</summary>
      {lines && lines.length > 0 && (
        <ul className='mt-1 space-y-0.5'>
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {stepList.length > 0 && (
        <ol className='mt-1 list-decimal pl-4 space-y-0.5'>
          {stepList.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      )}
    </details>
  );
}
