import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVatRate } from '../financeUi';

test('accepts ordinary rates and tidies them', () => {
  assert.equal(parseVatRate('18'), '18');
  assert.equal(parseVatRate(' 18% '), '18');
  assert.equal(parseVatRate('7.50'), '7.5');
  assert.equal(parseVatRate('0'), '0');
  assert.equal(parseVatRate('07'), '7');
});

test('rejects anything the database would refuse', () => {
  for (const bad of ['', 'abc', '100', '-5', '18.123', '1,8', '.5', '18.', '1e1']) assert.equal(parseVatRate(bad), null, bad);
});
