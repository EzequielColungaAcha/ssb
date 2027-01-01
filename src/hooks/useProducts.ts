import { useState, useEffect } from 'react';
import {
  db,
  priceValuesDiffer,
  Product,
  recordPriceChange,
} from '../lib/indexeddb';

export function useProducts() {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadProducts();
  }, []);

  const loadProducts = async () => {
    try {
      await db.init();
      const data = await db.getAll<Product>('products');
      const sorted = data.sort((a, b) => {
        if (a.category !== b.category) return a.category.localeCompare(b.category);
        return a.name.localeCompare(b.name);
      });
      setProducts(sorted);
    } catch (error) {
      console.error('Error loading products:', error);
    } finally {
      setLoading(false);
    }
  };

  const addProduct = async (product: Omit<Product, 'id' | 'created_at' | 'updated_at'>) => {
    try {
      await db.init();
      const now = new Date().toISOString();
      const newProduct: Product = {
        ...product,
        id: crypto.randomUUID(),
        created_at: now,
        updated_at: now,
      };
      await db.add('products', newProduct);
      await loadProducts();
      return newProduct.id;
    } catch (error) {
      console.error('Error adding product:', error);
      throw error;
    }
  };

  const updateProduct = async (
    id: string,
    updates: Partial<Product>,
    options?: { recordHistory?: boolean }
  ) => {
    try {
      await db.init();
      const existing = await db.get<Product>('products', id);
      if (!existing) throw new Error('Product not found');

      const updated: Product = {
        ...existing,
        ...updates,
        updated_at: new Date().toISOString(),
      };
      await db.put('products', updated);

      if (options?.recordHistory !== false) {
        if (
          updates.price !== undefined &&
          priceValuesDiffer(existing.price, updated.price)
        ) {
          await recordPriceChange({
            entity_type: 'product',
            entity_id: id,
            field: 'price',
            previous_value: existing.price,
            new_value: updated.price,
          });
        }
        if (
          updates.production_cost !== undefined &&
          priceValuesDiffer(existing.production_cost, updated.production_cost)
        ) {
          await recordPriceChange({
            entity_type: 'product',
            entity_id: id,
            field: 'production_cost',
            previous_value: existing.production_cost,
            new_value: updated.production_cost,
          });
        }
      }

      await loadProducts();
    } catch (error) {
      console.error('Error updating product:', error);
      throw error;
    }
  };

  const deleteProduct = async (id: string) => {
    try {
      await db.init();
      await db.runReadWrite(['products', 'product_materia_prima'], async (tx) => {
        const links = await new Promise<Array<{ id: string }>>(
          (resolve, reject) => {
            const request = tx
              .objectStore('product_materia_prima')
              .index('product_id')
              .getAll(id);
            request.onsuccess = () =>
              resolve(request.result as Array<{ id: string }>);
            request.onerror = () => reject(request.error);
          }
        );
        for (const link of links) {
          await new Promise<void>((resolve, reject) => {
            const request = tx.objectStore('product_materia_prima').delete(link.id);
            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
          });
        }
        await new Promise<void>((resolve, reject) => {
          const request = tx.objectStore('products').delete(id);
          request.onsuccess = () => resolve();
          request.onerror = () => reject(request.error);
        });
      });
      await loadProducts();
    } catch (error) {
      console.error('Error deleting product:', error);
      throw error;
    }
  };

  const updateStock = async (id: string, delta: number) => {
    // Read current stock from database to avoid stale state issues
    await db.init();
    const product = await db.get<Product>('products', id);
    if (!product) return;

    const newStock = product.stock + delta;
    if (newStock < 0) {
      throw new Error('Insufficient stock');
    }

    // Update directly without triggering loadProducts (caller should refresh after all updates)
    const updated: Product = {
      ...product,
      stock: newStock,
      updated_at: new Date().toISOString(),
    };
    await db.put('products', updated);
  };

  return {
    products,
    loading,
    addProduct,
    updateProduct,
    deleteProduct,
    updateStock,
    refresh: loadProducts,
  };
}
