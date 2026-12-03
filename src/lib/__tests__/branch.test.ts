import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hiddenBranchNames, soldAt } from '../branch';

const items = [{ id: 1, name: 'Latte' }, { id: 2, name: 'Pizza' }, { id: 3, name: 'Soda' }];
const hidden = [{ menu_item_id: 2, location_id: 3 }, { menu_item_id: 3, location_id: 3 }, { menu_item_id: 3, location_id: 2 }];
const branches = [{ id: 1, name: 'Naalya' }, { id: 2, name: 'Gayaza' }, { id: 3, name: 'Jinja' }];

test('everything is sold everywhere unless hidden', () => {
  assert.deepEqual(soldAt(items, hidden, 1).map((i) => i.id), [1, 2, 3]);
  assert.deepEqual(soldAt(items, [], 3).map((i) => i.id), [1, 2, 3]);
});

test('a hidden item disappears only at that branch', () => {
  assert.deepEqual(soldAt(items, hidden, 3).map((i) => i.id), [1]);
  assert.deepEqual(soldAt(items, hidden, 2).map((i) => i.id), [1, 2]);
});

test('no branch means the whole menu (used by the menu manager)', () => {
  assert.deepEqual(soldAt(items, hidden, null).map((i) => i.id), [1, 2, 3]);
  assert.deepEqual(soldAt(items, hidden, undefined).map((i) => i.id), [1, 2, 3]);
});

test('branch names for the "Not at ..." badge', () => {
  assert.deepEqual(hiddenBranchNames(3, hidden, branches), ['Jinja', 'Gayaza']);
  assert.deepEqual(hiddenBranchNames(1, hidden, branches), []);
  assert.deepEqual(hiddenBranchNames(2, [{ menu_item_id: 2, location_id: 9 }], branches), ['?']);
});
