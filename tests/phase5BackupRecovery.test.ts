import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { db, DB_VERSION } from '../src/lib/indexeddb.ts';
import { alignSeries } from '../src/lib/priceHistory.ts';
import { resetTestDatabase, seedCatalog } from './helpers/idb.ts';

describe('phase 5 backup, history alignment and schema', () => {
  beforeEach(async () => {
    await resetTestDatabase();
    await seedCatalog({ productStock: 4 });
  });

  it('opens schema version 12 with the kitchen sync index', async () => {
    assert.equal(DB_VERSION, 12);
    const pending = await db.getAllByIndex('sales', 'kds_sync', 'pending');
    assert.equal(pending.length, 0);
  });

  it('exports with progress and imports the same synthetic copy', async () => {
    const steps: string[] = [];
    const exported = await db.exportData((step) => {
      steps.push(step.store);
    });
    assert.ok(exported);
    const json = exported.parts.join('');
    const parsed = JSON.parse(json) as { products: unknown[]; sales: unknown[] };
    assert.equal(parsed.products.length, 1);
    assert.ok(steps.includes('sales'));
    const imported: string[] = [];
    await db.importData(json, {
      confirmReplaceNewer: true,
      onProgress: (step) => imported.push(step.store),
    });
    const products = await db.getAll('products');
    assert.equal(products.length, 1);
    assert.ok(imported.includes('products'));
  });

  it('aligns price series with one cursor per series', () => {
    const rows = alignSeries([
      {
        id: 'a',
        points: [
          { at: '2026-01-01T00:00:00.000Z', value: 10 },
          { at: '2026-01-03T00:00:00.000Z', value: 12 },
        ],
      },
      {
        id: 'b',
        points: [{ at: '2026-01-02T00:00:00.000Z', value: 7 }],
      },
    ]);
    assert.equal(rows.length, 3);
    assert.equal(rows[1].a, 10);
    assert.equal(rows[1].b, 7);
    assert.equal(rows[2].a, 12);
  });
});
