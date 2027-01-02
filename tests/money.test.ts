import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  amountToMinor,
  minorToDecimalText,
  parseDecimalToMinor,
} from '../src/lib/money.ts';

describe('money minor units', () => {
  it('converts exact two-decimal amounts', () => {
    assert.equal(parseDecimalToMinor('1.00'), 100);
    assert.equal(parseDecimalToMinor('-1.00'), -100);
    assert.equal(parseDecimalToMinor('1'), 100);
    assert.equal(parseDecimalToMinor('0.10'), 10);
  });

  it('rounds half away from zero and nearby cents', () => {
    assert.equal(parseDecimalToMinor('1.005'), 101);
    assert.equal(parseDecimalToMinor('-1.005'), -101);
    assert.equal(parseDecimalToMinor('1.004'), 100);
    assert.equal(parseDecimalToMinor('-1.004'), -100);
    assert.equal(parseDecimalToMinor('1.006'), 101);
    assert.equal(parseDecimalToMinor('-1.006'), -101);
  });

  it('converts catalog numbers without multiplying a binary float by 100', () => {
    assert.equal(amountToMinor(1000), 100000);
    assert.equal(amountToMinor(1.005), 101);
    assert.equal(amountToMinor(-1.005), -101);
    assert.equal(amountToMinor('1.005'), 101);
  });

  it('writes minor units as a two-decimal text', () => {
    assert.equal(minorToDecimalText(101), '1.01');
    assert.equal(minorToDecimalText(-101), '-1.01');
    assert.equal(minorToDecimalText(100), '1.00');
  });
});
