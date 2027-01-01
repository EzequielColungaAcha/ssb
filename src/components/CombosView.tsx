import React, { useState, useEffect, useCallback } from 'react';
import { Plus, Edit2, Trash2, Save, X, Package, Download, Eye, EyeOff, Power, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { useCombo } from '../hooks/useCombo';
import { useProducts } from '../hooks/useProducts';
import { useMateriaPrima } from '../hooks/useMateriaPrima';
import { Combo, ComboSlot, AppSettings, db } from '../lib/indexeddb';
import { formatPrice } from '../lib/utils';
import {
  applyDiscount,
  calculatedFixedComboPriceIsSellable,
  defaultComboSelectionsFromSlots,
  isPositiveFiniteRoundedPrice,
  isValidMarkup,
  priceFromMarkup,
  resolveComboPrice,
} from '../lib/pricing';
import {
  applyPriceTypeChange,
  keepLegacyPercentageDiscount,
} from '../lib/comboForm';
import { ViewLoader } from './LoadingScreen';

interface SlotFormData {
  id: string;
  name: string;
  is_dynamic: boolean;
  product_ids: string[];
  default_product_id: string;
  quantity: number;
}

export function CombosView() {
  const { combos, addCombo, updateCombo, deleteCombo, loading } = useCombo();
  const { products } = useProducts();
  const { getProductMateriaPrima, materiaPrima } = useMateriaPrima();
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formData, setFormData] = useState({
    name: '',
    description: '',
    price_type: 'fixed' as 'fixed' | 'markup' | 'calculated',
    fixed_price: '',
    markup_percent: '',
    discount_type: 'percentage' as 'percentage' | 'fixed',
    discount_value: '',
    active: true,
  });
  const [slots, setSlots] = useState<SlotFormData[]>([]);
  const [legacyPercentageCombo, setLegacyPercentageCombo] = useState(false);
  const [legacyPercentageValue, setLegacyPercentageValue] = useState('');
  const [convertToFixedAmount, setConvertToFixedAmount] = useState(false);

  const activeProducts = products.filter((p) => p.active);

  // Hide combos from POS toggle
  const [hideCombos, setHideCombos] = useState(false);

  useEffect(() => {
    const load = async () => {
      try {
        await db.init();
        const settings = await db.get<AppSettings>('app_settings', 'default');
        if (settings?.hide_combos !== undefined) {
          setHideCombos(settings.hide_combos);
        }
      } catch (error) {
        console.error('Error loading hide_combos setting:', error);
      }
    };
    load();
  }, []);

  const toggleCombosVisibility = useCallback(async () => {
    try {
      await db.init();
      const settings = await db.get<AppSettings>('app_settings', 'default');
      const newValue = !hideCombos;
      const updatedSettings: AppSettings = {
        ...(settings || { id: 'default', pos_layout_locked: false, updated_at: new Date().toISOString() }),
        hide_combos: newValue,
        updated_at: new Date().toISOString(),
      };
      await db.put('app_settings', updatedSettings);
      setHideCombos(newValue);
      toast.success(newValue ? 'Combos ocultos en POS' : 'Combos visibles en POS');
    } catch (error) {
      console.error('Error toggling combos visibility:', error);
      toast.error('Error al cambiar visibilidad');
    }
  }, [hideCombos]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (slots.length === 0) {
      toast.error('Agregá al menos un slot al combo');
      return;
    }

    for (const slot of slots) {
      if (slot.product_ids.length === 0) {
        toast.error(`El slot "${slot.name}" debe tener al menos un producto`);
        return;
      }
      if (!slot.default_product_id) {
        toast.error(
          `El slot "${slot.name}" debe tener un producto por defecto`
        );
        return;
      }
    }

    if (
      formData.price_type === 'markup' &&
      !isValidMarkup(parseFloat(formData.markup_percent))
    ) {
      toast.error('El markup debe ser mayor a 0 y menor a 100');
      return;
    }

    const keepLegacyPercentage = keepLegacyPercentageDiscount(
      formData.price_type,
      legacyPercentageCombo,
      convertToFixedAmount
    );

    let calculatedAmount = 0;
    if (formData.price_type === 'calculated' && !keepLegacyPercentage) {
      const rawAmount = formData.discount_value.trim();
      calculatedAmount = Number(rawAmount);
      if (
        rawAmount === '' ||
        !Number.isFinite(calculatedAmount) ||
        calculatedAmount < 0
      ) {
        toast.error('Ingresá un monto a restar mayor o igual a 0');
        return;
      }

      const defaultSelections = defaultComboSelectionsFromSlots(slots, products);
      if (
        !calculatedFixedComboPriceIsSellable(
          {
            price_type: 'calculated',
            discount_type: 'fixed',
            discount_value: calculatedAmount,
          },
          defaultSelections
        )
      ) {
        toast.error(
          'El precio final del combo debe ser un número mayor a 0 con los productos por defecto'
        );
        return;
      }
    }

    try {
      const comboSlots: ComboSlot[] = slots.map((s) => ({
        id: s.id,
        name: s.name,
        is_dynamic: s.is_dynamic,
        product_ids: s.product_ids,
        default_product_id: s.default_product_id,
        quantity: s.quantity,
      }));

      const priceFields =
        formData.price_type === 'markup'
          ? {
              price_type: 'markup' as const,
              fixed_price: undefined,
              markup_percent: parseFloat(formData.markup_percent),
              discount_type: formData.discount_type,
              discount_value: parseFloat(formData.discount_value) || 0,
            }
          : formData.price_type === 'calculated'
            ? {
                price_type: 'calculated' as const,
                fixed_price: undefined,
                markup_percent: undefined,
                discount_type: keepLegacyPercentage
                  ? ('percentage' as const)
                  : ('fixed' as const),
                discount_value: keepLegacyPercentage
                  ? parseFloat(legacyPercentageValue) || 0
                  : calculatedAmount,
              }
            : {
                price_type: 'fixed' as const,
                fixed_price: parseFloat(formData.fixed_price),
                markup_percent: undefined,
                discount_type: undefined,
                discount_value: undefined,
              };

      if (editingId) {
        await updateCombo(editingId, {
          name: formData.name,
          description: formData.description,
          ...priceFields,
          slots: comboSlots,
          active: formData.active,
        });
        toast.success('Combo actualizado exitosamente');
      } else {
        await addCombo({
          name: formData.name,
          description: formData.description,
          ...priceFields,
          slots: comboSlots,
          active: formData.active,
        });
        toast.success('Combo creado exitosamente');
      }

      handleCancel();
    } catch (error) {
      toast.error('Error al guardar el combo');
      console.error(error);
    }
  };

  const handleEdit = (combo: Combo) => {
    setFormData({
      name: combo.name,
      description: combo.description || '',
      price_type:
        combo.price_type === 'markup' || combo.price_type === 'calculated'
          ? combo.price_type
          : 'fixed',
      fixed_price: combo.fixed_price?.toString() || '',
      markup_percent: combo.markup_percent?.toString() || '',
      discount_type:
        combo.price_type === 'calculated'
          ? combo.discount_type || 'fixed'
          : combo.discount_type || 'percentage',
      discount_value: combo.discount_value?.toString() || '',
      active: combo.active,
    });
    const isLegacyPercentage =
      combo.price_type === 'calculated' && combo.discount_type === 'percentage';
    setLegacyPercentageCombo(isLegacyPercentage);
    setLegacyPercentageValue(combo.discount_value?.toString() || '');
    setConvertToFixedAmount(false);
    setSlots(
      combo.slots.map((s) => ({
        id: s.id,
        name: s.name,
        is_dynamic: s.is_dynamic,
        product_ids: s.product_ids,
        default_product_id: s.default_product_id,
        quantity: s.quantity,
      }))
    );
    setEditingId(combo.id);
    setShowForm(true);
  };

  const handleDelete = async (id: string) => {
    toast('Eliminar Combo', {
      description: '¿Estás seguro de que deseas eliminar este combo?',
      action: {
        label: 'Eliminar',
        onClick: async () => {
          try {
            await deleteCombo(id);
            toast.success('Combo eliminado exitosamente');
          } catch (error) {
            toast.error('Error al eliminar el combo');
            console.error(error);
          }
        },
      },
      cancel: {
        label: 'Cancelar',
        onClick: () => {},
      },
    });
  };

  const handleToggleActive = async (combo: Combo) => {
    try {
      await updateCombo(combo.id, { active: !combo.active });
      toast.success(combo.active ? 'Combo desactivado' : 'Combo activado');
    } catch {
      toast.error('Error al cambiar estado');
    }
  };

  const handleDuplicateCombo = async (combo: Combo) => {
    try {
      await addCombo({
        name: combo.name + ' (Copia)',
        description: combo.description,
        price_type: combo.price_type,
        fixed_price: combo.fixed_price,
        markup_percent: combo.markup_percent,
        discount_type: combo.discount_type,
        discount_value: combo.discount_value,
        slots: combo.slots.map((s) => ({
          ...s,
          id: crypto.randomUUID(),
        })),
        active: combo.active,
      });
      toast.success('Combo duplicado exitosamente');
    } catch (error) {
      toast.error('Error al duplicar el combo');
      console.error(error);
    }
  };

  const handleCancel = () => {
    setFormData({
      name: '',
      description: '',
      price_type: 'fixed',
      fixed_price: '',
      markup_percent: '',
      discount_type: 'percentage',
      discount_value: '',
      active: true,
    });
    setSlots([]);
    setLegacyPercentageCombo(false);
    setLegacyPercentageValue('');
    setConvertToFixedAmount(false);
    setShowForm(false);
    setEditingId(null);
  };

  const addSlot = () => {
    setSlots([
      ...slots,
      {
        id: crypto.randomUUID(),
        name: '',
        is_dynamic: false,
        product_ids: [],
        default_product_id: '',
        quantity: 1,
      },
    ]);
  };

  const removeSlot = (index: number) => {
    setSlots(slots.filter((_, i) => i !== index));
  };

  const updateSlot = (
    index: number,
    field: keyof SlotFormData,
    value: string | boolean | string[] | number
  ) => {
    const updated = [...slots];
    (updated[index] as unknown as Record<string, unknown>)[field] = value;

    // If changing products, ensure default is still valid
    if (field === 'product_ids') {
      const productIds = value as string[];
      if (!productIds.includes(updated[index].default_product_id)) {
        updated[index].default_product_id = productIds[0] || '';
      }
    }

    setSlots(updated);
  };

  const toggleProductInSlot = (index: number, productId: string) => {
    const slot = slots[index];
    const newProductIds = slot.product_ids.includes(productId)
      ? slot.product_ids.filter((id) => id !== productId)
      : [...slot.product_ids, productId];
    updateSlot(index, 'product_ids', newProductIds);
  };

  const exportCombosForWeb = async () => {
    try {
      const exportData = await Promise.all(
        combos
          .filter((c) => c.active)
          .map(async (combo) => {
            const slotsData = await Promise.all(
              combo.slots.map(async (slot) => {
                const slotProducts = await Promise.all(
                  slot.product_ids.map(async (productId) => {
                    const product = products.find((p) => p.id === productId);
                    if (!product) return null;

                    let ingredients: Array<{
                      id: string;
                      name: string;
                      is_variable?: boolean;
                      min_quantity?: number;
                      max_quantity?: number;
                      default_quantity?: number;
                      price_per_unit?: number;
                    }> = [];
                    if (product.uses_materia_prima) {
                      const productIngredients = await getProductMateriaPrima(
                        productId
                      );
                      ingredients = productIngredients
                        .filter((i) => i.removable || i.is_variable)
                        .map((i) => {
                          const mp = materiaPrima.find(
                            (m) => m.id === i.materia_prima_id
                          );
                          const base = {
                            id: i.materia_prima_id,
                            name: mp?.name || 'Desconocido',
                          };

                          if (i.is_variable) {
                            return {
                              ...base,
                              is_variable: true,
                              min_quantity: i.min_quantity ?? 1,
                              max_quantity: i.max_quantity ?? 5,
                              default_quantity: i.default_quantity ?? 1,
                              price_per_unit: i.price_per_unit ?? 0,
                            };
                          }

                          return base;
                        });
                    }

                    return {
                      id: product.id,
                      name: product.name,
                      price: product.price,
                      ingredients,
                    };
                  })
                );

                return {
                  id: slot.id,
                  name: slot.name,
                  is_dynamic: slot.is_dynamic,
                  quantity: slot.quantity,
                  default_product_id: slot.default_product_id,
                  products: slotProducts.filter(Boolean),
                };
              })
            );

            return {
              id: combo.id,
              name: combo.name,
              description: combo.description || '',
              price_type: combo.price_type,
              fixed_price: combo.fixed_price,
              markup_percent: combo.markup_percent,
              discount_type: combo.discount_type,
              discount_value: combo.discount_value,
              slots: slotsData,
            };
          })
      );

      const jsonString = JSON.stringify(exportData, null, 2);
      const blob = new Blob([jsonString], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'combos.json';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      toast.success('Combos exportados exitosamente');
    } catch (error) {
      console.error('Error exporting combos:', error);
      toast.error('Error al exportar combos');
    }
  };

  const getProductName = (productId: string) => {
    const product = products.find((p) => p.id === productId);
    return product?.name || 'Producto no encontrado';
  };

  const comboCostPreview = slots.reduce((sum, slot) => {
    const product = products.find((p) => p.id === slot.default_product_id);
    return sum + (product?.production_cost || 0) * slot.quantity;
  }, 0);
  const comboMarkupPercent = parseFloat(formData.markup_percent);
  const comboPriceWithMarkup = priceFromMarkup(
    comboCostPreview,
    comboMarkupPercent
  );
  const comboFinalPrice = Math.round(
    applyDiscount(
      comboPriceWithMarkup,
      formData.discount_type,
      parseFloat(formData.discount_value) || 0
    )
  );
  const defaultSlotSelections = defaultComboSelectionsFromSlots(slots, products);
  const comboProductsSum = defaultSlotSelections.reduce(
    (sum, selection) => sum + selection.price * selection.quantity,
    0
  );
  const keepLegacyPercentagePreview = keepLegacyPercentageDiscount(
    formData.price_type,
    legacyPercentageCombo,
    convertToFixedAmount
  );
  const calculatedPreviewAmount = Number(formData.discount_value);
  const comboCalculatedPrice = resolveComboPrice(
    {
      price_type: 'calculated',
      discount_type: keepLegacyPercentagePreview ? 'percentage' : 'fixed',
      discount_value: keepLegacyPercentagePreview
        ? parseFloat(legacyPercentageValue) || 0
        : Number.isFinite(calculatedPreviewAmount)
          ? calculatedPreviewAmount
          : 0,
    },
    defaultSlotSelections
  );

  if (loading) {
    return <ViewLoader />;
  }

  return (
    <div className='p-6'>
      <div className='flex justify-between items-center mb-6'>
        <div className='mb-6'>
          <h1
            className='text-3xl font-bold flex items-center gap-3'
            style={{ color: 'var(--color-text)' }}
          >
            <Package style={{ color: 'var(--color-primary)' }} />
            Combos
          </h1>
          <p className='opacity-60 mt-2' style={{ color: 'var(--color-text)' }}>
            Creá combos de productos con descuentos
          </p>
        </div>
        {!showForm && (
          <div className='flex gap-2'>
            <button
              onClick={toggleCombosVisibility}
              className='flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors'
              style={{
                backgroundColor: hideCombos
                  ? 'var(--color-background-accent)'
                  : 'var(--color-primary)',
                color: hideCombos
                  ? 'var(--color-text)'
                  : 'var(--color-on-primary)',
              }}
              title={
                hideCombos
                  ? 'Oculto en POS — clic para mostrar'
                  : 'Visible en POS — clic para ocultar'
              }
            >
              {hideCombos ? <EyeOff size={16} /> : <Eye size={16} />}
              {hideCombos ? 'Oculto en POS' : 'Visible en POS'}
            </button>
            <button
              onClick={exportCombosForWeb}
              className='flex items-center gap-2 px-4 py-2 rounded-lg font-semibold'
              style={{
                backgroundColor: 'var(--color-background-accent)',
                color: 'var(--color-text)',
              }}
              title='Exportar combos para la web de clientes'
            >
              <Download size={20} />
              Exportar Web
            </button>
            <button
              onClick={() => {
                setLegacyPercentageCombo(false);
                setLegacyPercentageValue('');
                setConvertToFixedAmount(false);
                setShowForm(true);
              }}
              className='flex items-center gap-2 px-4 py-2 rounded-lg text-white font-semibold'
              style={{
                backgroundColor: 'var(--color-primary)',
                color: 'var(--color-on-primary)',
              }}
            >
              <Plus size={20} />
              Nuevo Combo
            </button>
          </div>
        )}
      </div>

      {/* Combo Form Modal */}
      {showForm && (
        <div className='fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm'>
          <div
            className='w-full max-w-3xl max-h-[90vh] overflow-auto rounded-xl shadow-2xl p-6 mx-4'
            style={{ backgroundColor: 'var(--color-background-secondary)' }}
          >
            <h2
              className='text-xl font-bold mb-4'
              style={{ color: 'var(--color-text)' }}
            >
              {editingId ? 'Editar Combo' : 'Nuevo Combo'}
            </h2>
            <form onSubmit={handleSubmit} className='space-y-4'>
              {/* Name */}
              <div>
                <label
                  className='block text-sm font-medium mb-1'
                  style={{ color: 'var(--color-text)' }}
                >
                  Nombre del Combo
                </label>
                <input
                  type='text'
                  required
                  value={formData.name}
                  onChange={(e) =>
                    setFormData({ ...formData, name: e.target.value })
                  }
                  className='w-full px-3 py-2 border rounded-lg'
                  style={{
                    backgroundColor: 'var(--color-background-accent)',
                    color: 'var(--color-text)',
                    borderColor: 'var(--color-text)',
                  }}
                  placeholder='Ej: Combo Familiar'
                />
              </div>

              {/* Description */}
              <div>
                <label
                  className='block text-sm font-medium mb-1'
                  style={{ color: 'var(--color-text)' }}
                >
                  Descripción (opcional)
                </label>
                <textarea
                  value={formData.description}
                  onChange={(e) =>
                    setFormData({ ...formData, description: e.target.value })
                  }
                  rows={2}
                  className='w-full px-3 py-2 border rounded-lg resize-none'
                  style={{
                    backgroundColor: 'var(--color-background-accent)',
                    color: 'var(--color-text)',
                    borderColor: 'var(--color-text)',
                  }}
                />
              </div>

              {/* Price Type */}
              <div>
                <label
                  className='block text-sm font-medium mb-2'
                  style={{ color: 'var(--color-text)' }}
                >
                  Tipo de Precio
                </label>
                <div className='flex flex-wrap gap-4'>
                  <label className='flex items-center gap-2 cursor-pointer'>
                    <input
                      type='radio'
                      name='price_type'
                      value='fixed'
                      checked={formData.price_type === 'fixed'}
                      onChange={() => {
                        const next = applyPriceTypeChange(formData, 'fixed', {
                          legacyPercentageCombo,
                          legacyPercentageValue,
                          convertToFixedAmount,
                        });
                        setFormData(next.form);
                        setLegacyPercentageCombo(next.legacy.legacyPercentageCombo);
                        setLegacyPercentageValue(next.legacy.legacyPercentageValue);
                        setConvertToFixedAmount(next.legacy.convertToFixedAmount);
                      }}
                      className='w-4 h-4'
                    />
                    <span style={{ color: 'var(--color-text)' }}>
                      Precio Fijo
                    </span>
                  </label>
                  <label className='flex items-center gap-2 cursor-pointer'>
                    <input
                      type='radio'
                      name='price_type'
                      value='markup'
                      checked={formData.price_type === 'markup'}
                      onChange={() => {
                        const next = applyPriceTypeChange(formData, 'markup', {
                          legacyPercentageCombo,
                          legacyPercentageValue,
                          convertToFixedAmount,
                        });
                        setFormData(next.form);
                        setLegacyPercentageCombo(next.legacy.legacyPercentageCombo);
                        setLegacyPercentageValue(next.legacy.legacyPercentageValue);
                        setConvertToFixedAmount(next.legacy.convertToFixedAmount);
                      }}
                      className='w-4 h-4'
                    />
                    <span style={{ color: 'var(--color-text)' }}>
                      Markup (%)
                    </span>
                  </label>
                  <label className='flex items-center gap-2 cursor-pointer'>
                    <input
                      type='radio'
                      name='price_type'
                      value='calculated'
                      checked={formData.price_type === 'calculated'}
                      onChange={() => {
                        const next = applyPriceTypeChange(
                          formData,
                          'calculated',
                          {
                            legacyPercentageCombo,
                            legacyPercentageValue,
                            convertToFixedAmount,
                          }
                        );
                        setFormData(next.form);
                        setLegacyPercentageCombo(next.legacy.legacyPercentageCombo);
                        setLegacyPercentageValue(next.legacy.legacyPercentageValue);
                        setConvertToFixedAmount(next.legacy.convertToFixedAmount);
                      }}
                      className='w-4 h-4'
                    />
                    <span style={{ color: 'var(--color-text)' }}>
                      Suma de productos − monto fijo
                    </span>
                  </label>
                </div>
              </div>

              {/* Fixed Price */}
              {formData.price_type === 'fixed' && (
                <div>
                  <label
                    className='block text-sm font-medium mb-1'
                    style={{ color: 'var(--color-text)' }}
                  >
                    Precio del Combo
                  </label>
                  <input
                    type='number'
                    required
                    min='0'
                    step='0.01'
                    value={formData.fixed_price}
                    onChange={(e) =>
                      setFormData({ ...formData, fixed_price: e.target.value })
                    }
                    className='w-full px-3 py-2 border rounded-lg'
                    style={{
                      backgroundColor: 'var(--color-background-accent)',
                      color: 'var(--color-text)',
                      borderColor: 'var(--color-text)',
                    }}
                  />
                </div>
              )}

              {formData.price_type === 'calculated' && (
                <div className='space-y-4'>
                  {legacyPercentageCombo && !convertToFixedAmount ? (
                    <div
                      className='p-3 rounded-lg space-y-2'
                      style={{
                        backgroundColor: 'var(--color-background-accent)',
                      }}
                    >
                      <p
                        className='text-sm'
                        style={{ color: 'var(--color-text)' }}
                      >
                        Este combo usa un descuento porcentual de{' '}
                        {legacyPercentageValue || '0'}%. Guardar sin convertir
                        conserva ese porcentaje.
                      </p>
                      <label className='flex items-center gap-2 cursor-pointer'>
                        <input
                          type='checkbox'
                          checked={convertToFixedAmount}
                          onChange={(e) => {
                            setConvertToFixedAmount(e.target.checked);
                            if (e.target.checked) {
                              setFormData({
                                ...formData,
                                discount_type: 'fixed',
                                discount_value: '',
                              });
                            }
                          }}
                          className='w-4 h-4'
                        />
                        <span style={{ color: 'var(--color-text)' }}>
                          Convertir a monto fijo
                        </span>
                      </label>
                    </div>
                  ) : (
                    <div>
                      <label
                        className='block text-sm font-medium mb-1'
                        style={{ color: 'var(--color-text)' }}
                      >
                        Monto a restar ($)
                      </label>
                      <input
                        type='number'
                        required
                        min='0'
                        step='0.01'
                        value={formData.discount_value}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            discount_type: 'fixed',
                            discount_value: e.target.value,
                          })
                        }
                        className='w-full px-3 py-2 border rounded-lg'
                        style={{
                          backgroundColor: 'var(--color-background-accent)',
                          color: 'var(--color-text)',
                          borderColor: 'var(--color-text)',
                        }}
                        placeholder='200'
                      />
                      {legacyPercentageCombo && convertToFixedAmount && (
                        <button
                          type='button'
                          onClick={() => {
                            setConvertToFixedAmount(false);
                            setFormData({
                              ...formData,
                              discount_type: 'percentage',
                              discount_value: legacyPercentageValue,
                            });
                          }}
                          className='mt-2 text-sm underline'
                          style={{ color: 'var(--color-text)' }}
                        >
                          Mantener descuento porcentual
                        </button>
                      )}
                    </div>
                  )}

                  <div
                    className='p-3 rounded-lg space-y-1'
                    style={{
                      backgroundColor: 'var(--color-background-accent)',
                    }}
                  >
                    <p
                      className='text-sm'
                      style={{ color: 'var(--color-text)' }}
                    >
                      Suma de productos por defecto:{' '}
                      {formatPrice(comboProductsSum)}
                    </p>
                    <p
                      className='text-sm'
                      style={{ color: 'var(--color-text)' }}
                    >
                      {keepLegacyPercentagePreview
                        ? `Descuento: ${legacyPercentageValue || '0'}%`
                        : `Monto a restar: ${formatPrice(
                            Number.isFinite(calculatedPreviewAmount)
                              ? calculatedPreviewAmount
                              : 0
                          )}`}
                    </p>
                    <p
                      className='text-sm font-medium'
                      style={{ color: 'var(--color-text)' }}
                    >
                      Precio final:{' '}
                      <span
                        className='font-bold'
                        style={{ color: 'var(--color-primary)' }}
                      >
                        {formatPrice(comboCalculatedPrice)}
                      </span>
                    </p>
                    {!keepLegacyPercentagePreview &&
                      !isPositiveFiniteRoundedPrice(comboCalculatedPrice) && (
                        <p
                          className='text-sm'
                          style={{ color: 'var(--color-text)' }}
                        >
                          El precio final debe ser un número mayor a 0 con los
                          productos por defecto.
                        </p>
                      )}
                  </div>
                </div>
              )}

              {formData.price_type === 'markup' && (
                <div className='space-y-4'>
                  <div>
                    <label
                      className='block text-sm font-medium mb-1'
                      style={{ color: 'var(--color-text)' }}
                    >
                      Markup (%)
                    </label>
                    <input
                      type='number'
                      required
                      min='0.01'
                      max='99.99'
                      step='0.01'
                      value={formData.markup_percent}
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          markup_percent: e.target.value,
                        })
                      }
                      className='w-full px-3 py-2 border rounded-lg'
                      style={{
                        backgroundColor: 'var(--color-background-accent)',
                        color: 'var(--color-text)',
                        borderColor: 'var(--color-text)',
                      }}
                      placeholder='50'
                    />
                  </div>

                  <div className='grid grid-cols-2 gap-4'>
                    <div>
                      <label
                        className='block text-sm font-medium mb-1'
                        style={{ color: 'var(--color-text)' }}
                      >
                        Tipo de Descuento
                      </label>
                      <select
                        value={formData.discount_type}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            discount_type: e.target.value as
                              | 'percentage'
                              | 'fixed',
                          })
                        }
                        className='w-full px-3 py-2 border rounded-lg'
                        style={{
                          backgroundColor: 'var(--color-background-accent)',
                          color: 'var(--color-text)',
                          borderColor: 'var(--color-text)',
                        }}
                      >
                        <option value='percentage'>Porcentaje (%)</option>
                        <option value='fixed'>Monto Fijo ($)</option>
                      </select>
                    </div>
                    <div>
                      <label
                        className='block text-sm font-medium mb-1'
                        style={{ color: 'var(--color-text)' }}
                      >
                        Valor del Descuento
                      </label>
                      <input
                        type='number'
                        min='0'
                        step='0.01'
                        value={formData.discount_value}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            discount_value: e.target.value,
                          })
                        }
                        className='w-full px-3 py-2 border rounded-lg'
                        style={{
                          backgroundColor: 'var(--color-background-accent)',
                          color: 'var(--color-text)',
                          borderColor: 'var(--color-text)',
                        }}
                        placeholder={
                          formData.discount_type === 'percentage' ? '10' : '500'
                        }
                      />
                    </div>
                  </div>

                  <div
                    className='p-3 rounded-lg space-y-1'
                    style={{
                      backgroundColor: 'var(--color-background-accent)',
                    }}
                  >
                    <p
                      className='text-sm'
                      style={{ color: 'var(--color-text)' }}
                    >
                      Costo del combo: {formatPrice(comboCostPreview)}
                    </p>
                    <p
                      className='text-sm'
                      style={{ color: 'var(--color-text)' }}
                    >
                      Precio con markup: {formatPrice(comboPriceWithMarkup)}
                    </p>
                    <p
                      className='text-sm font-medium'
                      style={{ color: 'var(--color-text)' }}
                    >
                      Precio final:{' '}
                      <span
                        className='font-bold'
                        style={{ color: 'var(--color-primary)' }}
                      >
                        {formatPrice(comboFinalPrice)}
                      </span>
                    </p>
                    {formData.markup_percent &&
                      !isValidMarkup(comboMarkupPercent) && (
                        <p className='text-sm text-red-500'>
                          El markup debe ser mayor a 0 y menor a 100
                        </p>
                      )}
                  </div>
                </div>
              )}

              {/* Active */}
              <div className='flex items-center gap-2'>
                <input
                  type='checkbox'
                  id='combo_active'
                  checked={formData.active}
                  onChange={(e) =>
                    setFormData({ ...formData, active: e.target.checked })
                  }
                  className='w-4 h-4'
                />
                <label
                  htmlFor='combo_active'
                  className='text-sm font-medium'
                  style={{ color: 'var(--color-text)' }}
                >
                  Combo activo
                </label>
              </div>

              {/* Slots */}
              <div
                className='border rounded-lg p-4'
                style={{ borderColor: 'var(--color-text)' }}
              >
                <div className='flex justify-between items-center mb-3'>
                  <h3
                    className='font-semibold'
                    style={{ color: 'var(--color-text)' }}
                  >
                    Slots del Combo
                  </h3>
                  <button
                    type='button'
                    onClick={addSlot}
                    className='flex items-center gap-1 px-3 py-1 rounded text-sm text-white'
                    style={{ backgroundColor: 'var(--color-primary)' }}
                  >
                    <Plus size={16} />
                    Agregar Slot
                  </button>
                </div>

                {slots.length === 0 ? (
                  <p
                    className='text-sm opacity-60 text-center py-4'
                    style={{ color: 'var(--color-text)' }}
                  >
                    No hay slots. Agregá al menos uno.
                  </p>
                ) : (
                  <div className='space-y-4'>
                    {slots.map((slot, index) => (
                      <div
                        key={slot.id}
                        className='border rounded-lg p-3'
                        style={{
                          borderColor: 'var(--color-text)',
                          opacity: 0.9,
                        }}
                      >
                        <div className='flex justify-between items-start mb-2'>
                          <span
                            className='text-sm font-medium'
                            style={{ color: 'var(--color-text)' }}
                          >
                            Slot {index + 1}
                          </span>
                          <button
                            type='button'
                            onClick={() => removeSlot(index)}
                            className='text-red-500 hover:text-red-700'
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>

                        <div className='grid grid-cols-2 gap-3 mb-3'>
                          <div>
                            <label
                              className='block text-xs mb-1'
                              style={{ color: 'var(--color-text)' }}
                            >
                              Nombre del Slot
                            </label>
                            <input
                              type='text'
                              required
                              value={slot.name}
                              onChange={(e) =>
                                updateSlot(index, 'name', e.target.value)
                              }
                              className='w-full px-2 py-1 border rounded text-sm'
                              style={{
                                backgroundColor:
                                  'var(--color-background-accent)',
                                color: 'var(--color-text)',
                                borderColor: 'var(--color-text)',
                              }}
                              placeholder='Ej: Hamburguesa'
                            />
                          </div>
                          <div>
                            <label
                              className='block text-xs mb-1'
                              style={{ color: 'var(--color-text)' }}
                            >
                              Cantidad
                            </label>
                            <input
                              type='number'
                              required
                              min='1'
                              value={slot.quantity}
                              onChange={(e) =>
                                updateSlot(
                                  index,
                                  'quantity',
                                  parseInt(e.target.value) || 1
                                )
                              }
                              className='w-full px-2 py-1 border rounded text-sm'
                              style={{
                                backgroundColor:
                                  'var(--color-background-accent)',
                                color: 'var(--color-text)',
                                borderColor: 'var(--color-text)',
                              }}
                            />
                          </div>
                        </div>

                        <div className='flex items-center gap-2 mb-3'>
                          <input
                            type='checkbox'
                            id={`dynamic_${slot.id}`}
                            checked={slot.is_dynamic}
                            onChange={(e) =>
                              updateSlot(index, 'is_dynamic', e.target.checked)
                            }
                            className='w-4 h-4'
                          />
                          <label
                            htmlFor={`dynamic_${slot.id}`}
                            className='text-sm'
                            style={{ color: 'var(--color-text)' }}
                          >
                            Permitir elegir entre opciones
                          </label>
                        </div>

                        <div className='mb-3'>
                          <label
                            className='block text-xs mb-1'
                            style={{ color: 'var(--color-text)' }}
                          >
                            {slot.is_dynamic
                              ? 'Productos disponibles'
                              : 'Producto'}
                          </label>
                          <div
                            className='max-h-32 overflow-y-auto border rounded p-2'
                            style={{ borderColor: 'var(--color-text)' }}
                          >
                            {activeProducts.length === 0 ? (
                              <p
                                className='text-xs opacity-60'
                                style={{ color: 'var(--color-text)' }}
                              >
                                No hay productos activos
                              </p>
                            ) : (
                              activeProducts.map((product) => (
                                <label
                                  key={product.id}
                                  className='flex items-center gap-2 py-1 cursor-pointer hover:bg-black/5 rounded px-1'
                                >
                                  <input
                                    type={
                                      slot.is_dynamic ? 'checkbox' : 'radio'
                                    }
                                    name={`slot_product_${slot.id}`}
                                    checked={slot.product_ids.includes(
                                      product.id
                                    )}
                                    onChange={() => {
                                      if (slot.is_dynamic) {
                                        toggleProductInSlot(index, product.id);
                                      } else {
                                        setSlots((current) =>
                                          current.map((slot, slotIndex) =>
                                            slotIndex === index
                                              ? {
                                                  ...slot,
                                                  product_ids: [product.id],
                                                  default_product_id: product.id,
                                                }
                                              : slot
                                          )
                                        );
                                      }
                                    }}
                                    className='w-3 h-3'
                                  />
                                  <span
                                    className='text-sm'
                                    style={{ color: 'var(--color-text)' }}
                                  >
                                    {product.name} -{' '}
                                    {formatPrice(product.price)}
                                  </span>
                                </label>
                              ))
                            )}
                          </div>
                        </div>

                        {slot.is_dynamic && slot.product_ids.length > 1 && (
                          <div>
                            <label
                              className='block text-xs mb-1'
                              style={{ color: 'var(--color-text)' }}
                            >
                              Producto por defecto
                            </label>
                            <select
                              value={slot.default_product_id}
                              onChange={(e) =>
                                updateSlot(
                                  index,
                                  'default_product_id',
                                  e.target.value
                                )
                              }
                              className='w-full px-2 py-1 border rounded text-sm'
                              style={{
                                backgroundColor:
                                  'var(--color-background-accent)',
                                color: 'var(--color-text)',
                                borderColor: 'var(--color-text)',
                              }}
                            >
                              {slot.product_ids.map((productId) => (
                                <option key={productId} value={productId}>
                                  {getProductName(productId)}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Form Actions */}
              <div className='flex gap-3 pt-4'>
                <button
                  type='button'
                  onClick={handleCancel}
                  className='flex-1 flex items-center justify-center gap-2 px-4 py-2 border rounded-lg'
                  style={{
                    borderColor: 'var(--color-text)',
                    color: 'var(--color-text)',
                  }}
                >
                  <X size={18} />
                  Cancelar
                </button>
                <button
                  type='submit'
                  className='flex-1 flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-white font-semibold'
                  style={{ backgroundColor: 'var(--color-primary)' }}
                >
                  <Save size={18} />
                  {editingId ? 'Guardar' : 'Crear Combo'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Combos List */}
      {combos.length === 0 ? (
        <div
          className='text-center py-12 rounded-xl'
          style={{ backgroundColor: 'var(--color-background-secondary)' }}
        >
          <Package
            size={48}
            className='mx-auto mb-4 opacity-50'
            style={{ color: 'var(--color-text)' }}
          />
          <p className='opacity-60' style={{ color: 'var(--color-text)' }}>
            No hay combos creados
          </p>
          <button
            onClick={() => setShowForm(true)}
            className='mt-4 px-4 py-2 rounded-lg text-white font-semibold'
            style={{ backgroundColor: 'var(--color-primary)' }}
          >
            Crear primer combo
          </button>
        </div>
      ) : (
        <div className='grid gap-4'>
          {combos.map((combo) => (
            <div
              key={combo.id}
              className='rounded-xl p-4'
              style={{
                backgroundColor: 'var(--color-background-secondary)',
                opacity: combo.active ? 1 : 0.6,
              }}
            >
              <div className='flex justify-between items-start'>
                <div className='flex-1'>
                  <div className='flex items-center gap-2'>
                    <h3
                      className='font-bold text-lg'
                      style={{ color: 'var(--color-text)' }}
                    >
                      {combo.name}
                    </h3>
                    {!combo.active && (
                      <span
                        className='text-xs px-2 py-0.5 rounded'
                        style={{
                          backgroundColor: 'var(--color-background-accent)',
                          color: 'var(--color-text)',
                        }}
                      >
                        Inactivo
                      </span>
                    )}
                  </div>
                  {combo.description && (
                    <p
                      className='text-sm opacity-70 mt-1'
                      style={{ color: 'var(--color-text)' }}
                    >
                      {combo.description}
                    </p>
                  )}
                  <div className='flex flex-wrap gap-2 mt-2'>
                    {combo.slots.map((slot) => (
                      <span
                        key={slot.id}
                        className='text-xs px-2 py-1 rounded'
                        style={{
                          backgroundColor: 'var(--color-background-accent)',
                          color: 'var(--color-text)',
                        }}
                      >
                        {slot.quantity}x {slot.name}
                        {slot.is_dynamic &&
                          ` (${slot.product_ids.length} opc.)`}
                      </span>
                    ))}
                  </div>
                </div>
                <div className='flex items-center gap-4'>
                  <div className='text-right'>
                    <p
                      className='font-bold text-lg'
                      style={{ color: 'var(--color-primary)' }}
                    >
                      {formatPrice(
                        resolveComboPrice(
                          combo,
                          defaultComboSelectionsFromSlots(combo.slots, products)
                        )
                      )}
                    </p>
                    {combo.price_type !== 'fixed' &&
                      combo.discount_value ? (
                      <p
                        className='text-xs opacity-70'
                        style={{ color: 'var(--color-text)' }}
                      >
                        {combo.discount_type === 'percentage'
                          ? `-${combo.discount_value}%`
                          : `-${formatPrice(combo.discount_value)}`}
                      </p>
                    ) : null}
                  </div>
                  <div className='flex gap-2'>
                    <button
                      onClick={() => handleEdit(combo)}
                      className='flex justify-center items-center p-2 rounded-lg transition-colors'
                      style={{
                        backgroundColor: 'var(--color-background-accent)',
                        color: 'var(--color-text)',
                      }}
                      title='Editar'
                    >
                      <Edit2 size={18} />
                    </button>
                    <button
                      onClick={() => handleDuplicateCombo(combo)}
                      className='flex justify-center items-center p-2 rounded-lg transition-colors'
                      style={{
                        backgroundColor: 'var(--color-background-accent)',
                        color: 'var(--color-text)',
                      }}
                      title='Duplicar'
                    >
                      <Copy size={18} />
                    </button>
                    <button
                      onClick={() => handleToggleActive(combo)}
                      className='flex justify-center items-center p-2 rounded-lg transition-colors'
                      style={{
                        backgroundColor: combo.active
                          ? 'var(--color-background-accent)'
                          : 'var(--color-primary)',
                        color: combo.active
                          ? 'var(--color-text)'
                          : 'var(--color-on-primary)',
                      }}
                      title={combo.active ? 'Desactivar' : 'Activar'}
                    >
                      <Power size={18} />
                    </button>
                    <button
                      onClick={() => handleDelete(combo.id)}
                      className='flex justify-center items-center p-2 rounded-lg bg-red-100 text-red-600 hover:bg-red-200 transition-colors'
                      title='Eliminar'
                    >
                      <Trash2 size={18} />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
