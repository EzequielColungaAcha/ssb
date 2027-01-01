import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  capitalizeCustomerName,
  formatScheduledTimeInput,
  isValidScheduledTime,
} from '../src/lib/posOrderFields.ts';

describe('POS order fields', () => {
  it('capitalizes the first letter of each customer-name word', () => {
    assert.equal(capitalizeCustomerName('juan perez'), 'Juan Perez');
    assert.equal(capitalizeCustomerName('JUAN'), 'JUAN');
    assert.equal(capitalizeCustomerName('ana-maria'), 'Ana-Maria');
    assert.equal(capitalizeCustomerName('  juan'), '  Juan');
    assert.equal(capitalizeCustomerName(''), '');
  });

  it('formats a scheduled time from up to four digits', () => {
    assert.equal(formatScheduledTimeInput('2030'), '20:30');
    assert.equal(formatScheduledTimeInput('20:30'), '20:30');
    assert.equal(formatScheduledTimeInput('2'), '2');
    assert.equal(formatScheduledTimeInput('20'), '20');
    assert.equal(formatScheduledTimeInput('2460'), '23:59');
    assert.equal(formatScheduledTimeInput('203099'), '20:30');
  });

  it('accepts an empty time and a complete 24-hour HH:MM value', () => {
    assert.equal(isValidScheduledTime(''), true);
    assert.equal(isValidScheduledTime('20:30'), true);
    assert.equal(isValidScheduledTime('00:00'), true);
    assert.equal(isValidScheduledTime('23:59'), true);
    assert.equal(isValidScheduledTime('20'), false);
    assert.equal(isValidScheduledTime('20:3'), false);
    assert.equal(isValidScheduledTime('24:00'), false);
  });
});
