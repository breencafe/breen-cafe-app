import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eat, toCsv } from '../csvCore';

test('plain values, numbers and blanks', () => {
  assert.equal(toCsv([['Name', 'Qty'], ['Latte', 3], ['Tea', null], ['Mocha', undefined]]), 'Name,Qty\r\nLatte,3\r\nTea,\r\nMocha,');
});

test('commas, quotes and line breaks are quoted', () => {
  assert.equal(toCsv([['a,b', 'say "hi"', 'two\nlines']]), '"a,b","say ""hi""","two\nlines"');
});

test('text that looks like a formula is neutralised, numbers are not', () => {
  assert.equal(toCsv([['=1+1', '+256700', '@cmd', '-note']]), "'=1+1,'+256700,'@cmd,'-note");
  assert.equal(toCsv([[-5000, 0]]), '-5000,0');
});

test('non-finite numbers become empty cells', () => {
  assert.equal(toCsv([[Number.NaN, Number.POSITIVE_INFINITY]]), ',');
});

test('eat() shows East Africa Time whatever the phone clock says', () => {
  assert.equal(eat('2026-10-16T21:30:00Z'), '2026-10-17 00:30');
  assert.equal(eat('2026-10-16T05:00:00.000Z'), '2026-10-16 08:00');
  assert.equal(eat(null), '');
  assert.equal(eat('not a date'), '');
});
