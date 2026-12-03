import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, humanDuration, mmss, secondsSince, ymd } from '../time';

test('ymd and addDays work across month and year ends', () => {
  assert.equal(ymd(new Date(2026, 0, 5)), '2026-01-05');
  assert.equal(ymd(addDays(new Date(2026, 11, 31), 1)), '2027-01-01');
  assert.equal(ymd(addDays(new Date(2026, 2, 1), -1)), '2026-02-28');
});

test('durations', () => {
  assert.equal(mmss(125), '2:05');
  assert.equal(humanDuration(null), '–');
  assert.equal(humanDuration(45), '45s');
  assert.equal(humanDuration(125), '2m 05s');
  assert.equal(secondsSince('2026-10-16T10:00:00Z', Date.parse('2026-10-16T10:01:30Z')), 90);
});
