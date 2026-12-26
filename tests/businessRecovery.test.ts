import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  businessesOfferedOnBootError,
  countOpenFailure,
  shouldOfferUnrecoverableDelete,
  chooseActiveBusinessId,
  chooseRecoveredActiveDbName,
  dbNameFromPendingMarkerId,
  hasBusinessSchema,
  hasUnresolvedBlockedOpen,
  isRecoverableDatabaseName,
  noteUnresolvedBlockedOpen,
  pendingMarkerId,
  releaseUnresolvedBlockedOpen,
  selectRecoverableCandidates,
} from '../src/lib/existingDatabase.ts';

describe('business recovery selection', () => {
  it('recognizes legacy and uuid business database names', () => {
    assert.equal(isRecoverableDatabaseName('POS_DB'), true);
    assert.equal(isRecoverableDatabaseName('POS_DB_abc'), true);
    assert.equal(isRecoverableDatabaseName('POS_REGISTRY'), false);
  });

  it('requires the business object stores before adoption', () => {
    assert.equal(
      hasBusinessSchema(['products', 'sales', 'sale_items', 'logo_config']),
      true
    );
    assert.equal(hasBusinessSchema(['products', 'logo_config']), false);
  });

  it('keeps POS_DB recoverable even when the registry already has businesses', () => {
    const selected = selectRecoverableCandidates(
      [{ dbName: 'POS_DB' }, { dbName: 'POS_DB_other' }],
      ['POS_DB_other'],
      []
    );
    assert.deepEqual(
      selected.map((item) => item.dbName),
      ['POS_DB']
    );
  });

  it('excludes pending and failed creations from automatic recovery', () => {
    const pending = pendingMarkerId('POS_DB_failed');
    assert.equal(dbNameFromPendingMarkerId(pending), 'POS_DB_failed');

    const selected = selectRecoverableCandidates(
      [{ dbName: 'POS_DB' }, { dbName: 'POS_DB_failed' }],
      [],
      ['POS_DB_failed']
    );
    assert.deepEqual(
      selected.map((item) => item.dbName),
      ['POS_DB']
    );
  });

  it('deduplicates recovered databases by dbName', () => {
    const selected = selectRecoverableCandidates(
      [{ dbName: 'POS_DB' }, { dbName: 'POS_DB' }, { dbName: 'POS_DB_a' }],
      [],
      []
    );
    assert.deepEqual(
      selected.map((item) => item.dbName),
      ['POS_DB', 'POS_DB_a']
    );
  });

  it('activates POS_DB first and otherwise uses a stable name order', () => {
    assert.equal(
      chooseRecoveredActiveDbName(['POS_DB_b', 'POS_DB', 'POS_DB_a'], true),
      'POS_DB'
    );
    assert.equal(
      chooseRecoveredActiveDbName(['POS_DB_b', 'POS_DB_a'], true),
      'POS_DB_a'
    );
    assert.equal(chooseRecoveredActiveDbName(['POS_DB'], false), null);
  });

  it('keeps a valid active pointer and otherwise uses the pre-recovery fallback', () => {
    const previous = [
      { id: 'older', created_at: '2026-01-01T00:00:00.000Z' },
      { id: 'newer', created_at: '2026-02-01T00:00:00.000Z' },
    ];

    assert.equal(chooseActiveBusinessId(previous, 'older'), 'older');
    assert.equal(chooseActiveBusinessId(previous, null), 'newer');
    assert.equal(chooseActiveBusinessId(previous, 'missing'), 'newer');
    assert.equal(chooseActiveBusinessId([], null), null);
  });

  it('offers the other registered businesses after a boot error', () => {
    const businesses = [
      { id: 'original', name: 'Tienda Original' },
      { id: 'broken', name: 'Tienda Rota' },
    ];

    assert.deepEqual(
      businessesOfferedOnBootError(businesses, 'broken').map((item) => item.id),
      ['original']
    );
    assert.deepEqual(
      businessesOfferedOnBootError(businesses, null).map((item) => item.id),
      ['original', 'broken']
    );
    assert.deepEqual(businessesOfferedOnBootError([], 'broken'), []);
  });

  it('offers delete only after a retry still cannot open a known unblocked business', () => {
    assert.equal(
      shouldOfferUnrecoverableDelete({
        failedAttempts: 1,
        blocked: false,
        knownBusiness: true,
        openFailed: true,
      }),
      false
    );
    assert.equal(
      shouldOfferUnrecoverableDelete({
        failedAttempts: 2,
        blocked: false,
        knownBusiness: true,
        openFailed: true,
      }),
      true
    );
    assert.equal(
      shouldOfferUnrecoverableDelete({
        failedAttempts: 2,
        blocked: true,
        knownBusiness: true,
        openFailed: true,
      }),
      false
    );
    assert.equal(
      shouldOfferUnrecoverableDelete({
        failedAttempts: 2,
        blocked: false,
        knownBusiness: false,
        openFailed: true,
      }),
      false
    );
  });

  it('does not offer delete after repeated registry failures with a healthy fallback store', () => {
    let state = { id: null as string | null, count: 0 };
    const fallbackStoreId = 'healthy-store';

    for (let attempt = 0; attempt < 2; attempt += 1) {
      state = countOpenFailure({
        previous: state,
        attemptedBusinessId: null,
        openFailed: false,
        blocked: false,
      });
      assert.equal(state.count, 0);
      assert.equal(
        shouldOfferUnrecoverableDelete({
          failedAttempts: state.count,
          blocked: false,
          knownBusiness: Boolean(fallbackStoreId),
          openFailed: false,
        }),
        false
      );
    }
  });

  it('rejects a retry while a blocked open for that database is still pending', () => {
    const name = 'POS_DB_blocked_retry';
    assert.equal(hasUnresolvedBlockedOpen(name), false);
    noteUnresolvedBlockedOpen(name);
    assert.equal(hasUnresolvedBlockedOpen(name), true);
    releaseUnresolvedBlockedOpen(name);
    assert.equal(hasUnresolvedBlockedOpen(name), false);
  });
});
