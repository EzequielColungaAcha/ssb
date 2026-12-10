import { useEffect, useState } from 'react';
import { Plus, Save, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { db, MateriaPrima, Preparation, PreparationItem } from '../lib/indexeddb';
import { preparationUnitCost } from '../lib/costing';
import { formatPrice } from '../lib/utils';

const emptyItem = (): PreparationItem => ({ materia_prima_id: '', quantity: 1 });

export function PreparationsPanel({
  materiaPrima,
  onChanged,
}: {
  materiaPrima: MateriaPrima[];
  onChanged: (preparationId: string) => Promise<void>;
}) {
  const [preparations, setPreparations] = useState<Preparation[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [yieldQuantity, setYieldQuantity] = useState('1');
  const [items, setItems] = useState<PreparationItem[]>([emptyItem()]);

  const load = async () => {
    await db.init();
    if (!db.hasStore('preparations')) return;
    setPreparations(await db.getAll<Preparation>('preparations'));
  };

  useEffect(() => {
    load().catch((error) => console.error(error));
  }, [materiaPrima.length]);

  const reset = () => {
    setEditingId(null);
    setName('');
    setYieldQuantity('1');
    setItems([emptyItem()]);
  };

  const save = async () => {
    const parsedYield = parseFloat(yieldQuantity);
    const cleanItems = items.filter((item) => item.materia_prima_id && item.quantity > 0);
    if (!name.trim() || !(parsedYield > 0) || cleanItems.length === 0) {
      toast.error('Completá el nombre, el rendimiento y al menos un insumo');
      return;
    }
    await db.init();
    const now = new Date().toISOString();
    const id = editingId || crypto.randomUUID();
    const row: Preparation = {
      id,
      name: name.trim(),
      yield_quantity: parsedYield,
      items: cleanItems,
      created_at: preparations.find((item) => item.id === id)?.created_at || now,
      updated_at: now,
    };
    await db.put('preparations', row);
    await onChanged(id);
    await load();
    reset();
    toast.success('Preparación guardada');
  };

  const remove = async (id: string) => {
    await db.init();
    const uses = db.hasStore('product_preparations')
      ? await db.getAllByIndex('product_preparations', 'preparation_id', id)
      : [];
    if (uses.length > 0) {
      toast.error('Está usada en un producto');
      return;
    }
    await db.delete('preparations', id);
    await load();
  };

  return (
    <section className='mt-8'>
      <h2 className='text-xl font-bold mb-1'>Preparaciones</h2>
      <p className='text-sm opacity-70 mb-4'>
        Una receta que se usa adentro de varios productos. El rendimiento es cuántas unidades salen de esa tanda.
      </p>
      <div
        className='rounded-lg p-4 mb-4 space-y-3'
        style={{ backgroundColor: 'var(--color-background-secondary)' }}
      >
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder='Nombre, por ejemplo Medallón'
          className='w-full px-3 py-2 rounded-lg border'
          style={fieldStyle}
        />
        <label className='block text-sm'>
          Rinde
          <input
            type='number'
            min='0.01'
            step='0.01'
            value={yieldQuantity}
            onChange={(event) => setYieldQuantity(event.target.value)}
            className='mt-1 w-full px-3 py-2 rounded-lg border'
            style={fieldStyle}
          />
        </label>
        {items.map((item, index) => (
          <div key={index} className='flex gap-2'>
            <select
              value={item.materia_prima_id}
              onChange={(event) => {
                const next = [...items];
                next[index] = { ...item, materia_prima_id: event.target.value };
                setItems(next);
              }}
              className='select-chevron flex-1 px-3 py-2 rounded-lg border'
              style={fieldStyle}
            >
              <option value=''>Insumo</option>
              {materiaPrima.map((mp) => (
                <option key={mp.id} value={mp.id}>{mp.name}</option>
              ))}
            </select>
            <input
              type='number'
              min='0'
              step='0.01'
              value={item.quantity}
              onChange={(event) => {
                const next = [...items];
                next[index] = { ...item, quantity: parseFloat(event.target.value) || 0 };
                setItems(next);
              }}
              className='w-28 px-3 py-2 rounded-lg border'
              style={fieldStyle}
            />
          </div>
        ))}
        <div className='flex gap-2'>
          <button
            type='button'
            onClick={() => setItems([...items, emptyItem()])}
            className='px-3 py-2 rounded-lg text-sm font-semibold flex items-center gap-1'
            style={{ backgroundColor: 'var(--color-background-accent)' }}
          >
            <Plus size={16} /> Insumo
          </button>
          <button
            type='button'
            onClick={save}
            className='px-3 py-2 rounded-lg text-sm font-semibold flex items-center gap-1'
            style={{ backgroundColor: 'var(--color-primary)', color: 'var(--color-on-primary)' }}
          >
            <Save size={16} /> Guardar
          </button>
          {editingId && (
            <button type='button' onClick={reset} className='px-3 py-2 rounded-lg' style={{ backgroundColor: 'var(--color-background-accent)' }}>
              <X size={16} />
            </button>
          )}
        </div>
      </div>
      <div className='space-y-2'>
        {preparations.map((preparation) => (
          <div
            key={preparation.id}
            className='rounded-lg p-3 flex items-center justify-between gap-3'
            style={{ backgroundColor: 'var(--color-background-secondary)' }}
          >
            <button
              type='button'
              className='text-left'
              onClick={() => {
                setEditingId(preparation.id);
                setName(preparation.name);
                setYieldQuantity(String(preparation.yield_quantity));
                setItems(preparation.items.length ? preparation.items : [emptyItem()]);
              }}
            >
              <div className='font-semibold'>{preparation.name}</div>
              <div className='text-sm opacity-70'>
                Rinde {preparation.yield_quantity} · {formatPrice(preparationUnitCost(preparation, materiaPrima))} c/u
              </div>
            </button>
            <button type='button' onClick={() => remove(preparation.id)} aria-label={`Borrar ${preparation.name}`}>
              <Trash2 size={16} />
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

const fieldStyle = {
  backgroundColor: 'var(--color-background)',
  color: 'var(--color-text)',
  borderColor: 'var(--color-background-accent)',
};
