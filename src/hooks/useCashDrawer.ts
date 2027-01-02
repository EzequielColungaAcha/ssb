import { useState, useEffect, useCallback } from 'react';
import { db, CashDrawer, CashMovement } from '../lib/indexeddb';
import {
  findOptimalChange,
  type ChangeBreakdown,
} from '../lib/cashChange';
import {
  adjustBillQuantity as adjustBillQuantityTx,
  closeCashDrawer,
  setBillQuantity as setBillQuantityTx,
} from '../lib/saleCheckout';
import { bumpCatalogEpoch } from '../lib/catalogEpoch';

export interface CashDrawerBill {
  id: string;
  denomination: number;
  quantity: number;
  updated_at: string;
}

export type { ChangeBreakdown };

const BILL_DENOMINATIONS = [
  10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000,
];

export function useCashDrawer() {
  const [bills, setBills] = useState<CashDrawerBill[]>([]);
  const [loading, setLoading] = useState(true);

  const initializeBills = useCallback(async () => {
    await db.init();
    await db.runReadWrite(['cash_drawer'], async (tx) => {
      const store = tx.objectStore('cash_drawer');
      const rows = (await new Promise<CashDrawer[]>((resolve, reject) => {
        const request = store.getAll();
        request.onsuccess = () => resolve(request.result as CashDrawer[]);
        request.onerror = () => reject(request.error);
      }));
      const present = new Set(rows.map((row) => row.denomination));
      for (const denomination of BILL_DENOMINATIONS) {
        if (present.has(denomination)) continue;
        await new Promise<void>((resolve, reject) => {
          const request = store.add({
            id: crypto.randomUUID(),
            denomination,
            quantity: 0,
            updated_at: new Date().toISOString(),
          });
          request.onsuccess = () => resolve();
          request.onerror = () => reject(request.error);
        });
      }
    });
  }, []);

  const loadBills = useCallback(async () => {
    try {
      await db.init();
      let data = await db.getAll<CashDrawer>('cash_drawer');
      const present = new Set(data.map((row) => row.denomination));
      const missing = BILL_DENOMINATIONS.filter(
        (denomination) => !present.has(denomination)
      );
      if (missing.length > 0) {
        await initializeBills();
        data = await db.getAll<CashDrawer>('cash_drawer');
      }
      const mapped: CashDrawerBill[] = data.map((d) => ({
        id: d.id,
        denomination: d.denomination,
        quantity: d.quantity,
        updated_at: d.updated_at,
      }));
      const sorted = mapped.sort((a, b) => b.denomination - a.denomination);
      setBills(sorted);
    } catch (error) {
      console.error('Error loading cash drawer:', error);
    } finally {
      setLoading(false);
    }
  }, [initializeBills]);

  const ensureBillExists = async (denomination: number) => {
    await db.init();
    const existing = await db.getAllByIndex<CashDrawer>(
      'cash_drawer',
      'denomination',
      denomination
    );
    if (existing.length === 0) {
      const newBill: CashDrawer = {
        id: crypto.randomUUID(),
        denomination,
        quantity: 0,
        updated_at: new Date().toISOString(),
      };
      await db.add('cash_drawer', newBill);
    }
  };

  const logMovement = async (
    type: CashMovement['movement_type'],
    billsIn?: Record<string, number>,
    billsOut?: Record<string, number>,
    saleId?: string,
    notes?: string
  ) => {
    try {
      await db.init();
      const movement: CashMovement = {
        id: crypto.randomUUID(),
        movement_type: type,
        bills_in: billsIn,
        bills_out: billsOut,
        sale_id: saleId,
        notes: notes,
        created_at: new Date().toISOString(),
      };
      await db.add('cash_movements', movement);
    } catch (error) {
      console.error('Error logging cash movement:', error);
    }
  };

  const updateBillQuantity = async (
    denomination: number,
    quantity: number,
    logType?: CashMovement['movement_type'],
    description?: string
  ) => {
    try {
      await setBillQuantityTx(denomination, quantity, logType, description);
      bumpCatalogEpoch();
      await loadBills();
    } catch (error) {
      console.error('Error updating bill quantity:', error);
      throw error;
    }
  };

  const updateBillQuantityOnly = async (
    denomination: number,
    quantity: number
  ) => {
    await ensureBillExists(denomination);
    await db.init();
    const existing = await db.getAllByIndex<CashDrawer>(
      'cash_drawer',
      'denomination',
      denomination
    );
    if (existing.length > 0) {
      const bill = existing[0];
      const updated: CashDrawer = {
        ...bill,
        quantity,
        updated_at: new Date().toISOString(),
      };
      await db.put('cash_drawer', updated);
    }
  };

  const addBills = async (
    denomination: number,
    quantity: number,
    saleId?: string
  ) => {
    await adjustBillQuantityTx(
      denomination,
      quantity,
      saleId ? 'sale' : 'manual_add'
    );
    bumpCatalogEpoch();
    await loadBills();
  };

  const removeBills = async (
    denomination: number,
    quantity: number,
    saleId?: string
  ) => {
    await adjustBillQuantityTx(
      denomination,
      -quantity,
      saleId ? 'change_given' : 'manual_remove'
    );
    bumpCatalogEpoch();
    await loadBills();
  };

  const calculateOptimalChange = useCallback(
    (changeAmount: number): ChangeBreakdown[] | null => {
      return findOptimalChange(changeAmount, bills);
    },
    [bills]
  );

  const processChange = async (
    changeBreakdown: ChangeBreakdown[],
    saleId: string
  ) => {
    try {
      if (!changeBreakdown || changeBreakdown.length === 0) {
        return;
      }

      for (const item of changeBreakdown) {
        const bill = bills.find((b) => b.denomination === item.bill_value);
        if (bill && bill.quantity >= item.quantity) {
          await updateBillQuantityOnly(
            item.bill_value,
            bill.quantity - item.quantity
          );
        }
      }

      const billsOutRecord: Record<string, number> = {};
      changeBreakdown.forEach((item) => {
        billsOutRecord[item.bill_value.toString()] = item.quantity;
      });

      await logMovement('change_given', undefined, billsOutRecord, saleId);
      await loadBills();
    } catch (error) {
      console.error('Error processing change:', error);
      throw error;
    }
  };

  const processCashReceived = async (billHistory: number[], saleId: string) => {
    try {
      const billCounts: { [key: number]: number } = {};

      billHistory.forEach((billValue) => {
        billCounts[billValue] = (billCounts[billValue] || 0) + 1;
      });

      for (const [value, count] of Object.entries(billCounts)) {
        const denomination = parseInt(value);
        const bill = bills.find((b) => b.denomination === denomination);
        if (bill) {
          await updateBillQuantityOnly(denomination, bill.quantity + count);
        }
      }

      const billsInRecord: Record<string, number> = {};
      Object.entries(billCounts).forEach(([value, count]) => {
        billsInRecord[value] = count;
      });

      await logMovement('sale', billsInRecord, undefined, saleId);
      await loadBills();

      return billCounts;
    } catch (error) {
      console.error('Error processing cash received:', error);
      throw error;
    }
  };

  const getTotalCash = () => {
    return bills.reduce(
      (sum, bill) => sum + bill.denomination * bill.quantity,
      0
    );
  };

  const getCashMovements = useCallback(async (): Promise<CashMovement[]> => {
    try {
      await db.init();
      const data = await db.getAll<CashMovement>('cash_movements');
      return data
        .sort(
          (a, b) =>
            new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
        )
        .slice(0, 100);
    } catch (error) {
      console.error('Error loading cash movements:', error);
      return [];
    }
  }, []);

  const resetCashDrawer = async () => {
    try {
      await closeCashDrawer();
      bumpCatalogEpoch();
      await loadBills();
    } catch (error) {
      console.error('Error resetting cash drawer:', error);
      throw error;
    }
  };

  useEffect(() => {
    loadBills();
  }, [loadBills]);

  return {
    bills,
    loading,
    updateBillQuantity,
    addBills,
    removeBills,
    calculateOptimalChange,
    processChange,
    processCashReceived,
    getTotalCash,
    getCashMovements,
    resetCashDrawer,
    refresh: loadBills,
  };
}
