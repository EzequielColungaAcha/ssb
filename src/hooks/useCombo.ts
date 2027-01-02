import { useState, useEffect, useCallback } from 'react';
import { db, Combo, ComboSlot, Product } from '../lib/indexeddb';
import { resolveComboPrice } from '../lib/pricing';
import { bumpCatalogEpoch } from '../lib/catalogEpoch';

export interface VariableIngredientSelection {
  materia_prima_id: string;
  name: string;
  quantity: number;
  unit_price: number;
}

export interface ComboSelection {
  slotId: string;
  slotName: string;
  productId: string;
  productName: string;
  productPrice: number;
  removedIngredients: string[];
  variableIngredients?: VariableIngredientSelection[];
}

export function useCombo() {
  const [combos, setCombos] = useState<Combo[]>([]);
  const [loading, setLoading] = useState(true);

  const loadCombos = useCallback(async () => {
    try {
      await db.init();
      if (!db.hasStore('combos')) {
        console.warn('combos store not found, database needs upgrade');
        setCombos([]);
        setLoading(false);
        return;
      }
      const data = await db.getAll<Combo>('combos');
      const sorted = data.sort((a, b) => a.name.localeCompare(b.name));
      setCombos(sorted);
    } catch (error) {
      console.error('Error loading combos:', error);
      setCombos([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCombos();
  }, [loadCombos]);

  const addCombo = async (
    combo: Omit<Combo, 'id' | 'created_at' | 'updated_at'>
  ) => {
    try {
      await db.init();
      const now = new Date().toISOString();
      const newCombo: Combo = {
        ...combo,
        id: crypto.randomUUID(),
        created_at: now,
        updated_at: now,
      };
      await db.add('combos', newCombo);
      bumpCatalogEpoch();
      await loadCombos();
      return newCombo.id;
    } catch (error) {
      console.error('Error adding combo:', error);
      throw error;
    }
  };

  const updateCombo = async (id: string, updates: Partial<Combo>) => {
    try {
      await db.init();
      const existing = await db.get<Combo>('combos', id);
      if (!existing) throw new Error('Combo not found');

      const updated: Combo = {
        ...existing,
        ...updates,
        updated_at: new Date().toISOString(),
      };
      await db.put('combos', updated);
      bumpCatalogEpoch();
      await loadCombos();
    } catch (error) {
      console.error('Error updating combo:', error);
      throw error;
    }
  };

  const deleteCombo = async (id: string) => {
    try {
      await db.init();
      await db.delete('combos', id);
      bumpCatalogEpoch();
      await loadCombos();
    } catch (error) {
      console.error('Error deleting combo:', error);
      throw error;
    }
  };

  // Batch update combos without reloading for each one
  const updateCombosOrder = useCallback(async (
    orderUpdates: Array<{ id: string; display_order: number }>
  ) => {
    try {
      await db.init();
      await db.runReadWrite(['combos'], async (tx) => {
        for (const update of orderUpdates) {
          const existing = (await new Promise<Combo | undefined>((resolve, reject) => {
            const request = tx.objectStore('combos').get(update.id);
            request.onsuccess = () => resolve(request.result as Combo | undefined);
            request.onerror = () => reject(request.error);
          }));
          if (!existing) continue;
          await new Promise<void>((resolve, reject) => {
            const request = tx.objectStore('combos').put({
              ...existing,
              display_order: update.display_order,
              updated_at: new Date().toISOString(),
            });
            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
          });
        }
      });
      // Reload only once after all updates
      bumpCatalogEpoch();
      await loadCombos();
    } catch (error) {
      console.error('Error updating combos order:', error);
      throw error;
    }
  }, [loadCombos]);

  const calculateComboPrice = useCallback(
    async (
      combo: Combo,
      selectedProducts: Array<{ productId: string; quantity: number }>
    ): Promise<number> => {
      if (combo.price_type === 'fixed') {
        return combo.fixed_price || 0;
      }

      try {
        await db.init();
        const selections = [];
        const products = await db.getMany<Product>(
          'products',
          selectedProducts.map((selection) => selection.productId)
        );

        for (let index = 0; index < selectedProducts.length; index++) {
          const product = products[index];
          const selection = selectedProducts[index];
          if (product) {
            selections.push({
              price: product.price,
              production_cost: product.production_cost,
              quantity: selection.quantity,
            });
          }
        }

        return resolveComboPrice(combo, selections);
      } catch (error) {
        console.error('Error calculating combo price:', error);
        return 0;
      }
    },
    []
  );

  const getDefaultSelections = useCallback(
    async (combo: Combo): Promise<ComboSelection[]> => {
      try {
        await db.init();
        const selections: ComboSelection[] = [];
        const products = await db.getMany<Product>(
          'products',
          combo.slots.map((slot) => slot.default_product_id)
        );

        for (let index = 0; index < combo.slots.length; index++) {
          const slot = combo.slots[index];
          const product = products[index];
          if (product) {
            for (let i = 0; i < slot.quantity; i++) {
              selections.push({
                slotId: slot.id,
                slotName: slot.name,
                productId: product.id,
                productName: product.name,
                productPrice: product.price,
                removedIngredients: [],
              });
            }
          }
        }

        return selections;
      } catch (error) {
        console.error('Error getting default selections:', error);
        return [];
      }
    },
    []
  );

  const getSlotProducts = useCallback(
    async (slot: ComboSlot): Promise<Product[]> => {
      try {
        await db.init();
        const rows = await db.getMany<Product>('products', slot.product_ids);
        return rows.filter(
          (product): product is Product => Boolean(product && product.active)
        );
      } catch (error) {
        console.error('Error getting slot products:', error);
        return [];
      }
    },
    []
  );

  return {
    combos,
    loading,
    addCombo,
    updateCombo,
    deleteCombo,
    updateCombosOrder,
    calculateComboPrice,
    getDefaultSelections,
    getSlotProducts,
    refresh: loadCombos,
  };
}
