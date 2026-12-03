import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CODE39, code39Svg, code39Width } from '../code39';
import { cardsHtml, defaultMeal, eatToday, isCardNo, parseBulk } from '../cards';
import type { MealCard } from '../types';

test('every Code 39 character is 9 elements with exactly 3 wide ones', () => {
  for (const [ch, pat] of Object.entries(CODE39)) {
    assert.equal(pat.length, 9, `length of ${ch}`);
    assert.equal([...pat].filter((e) => e === 'w').length, 3, `wide bars in ${ch}`);
    assert.match(pat, /^[nw]{9}$/);
  }
});

test('barcodes work for meal card numbers and reject unsupported characters', () => {
  const svg = code39Svg('NAA-S0007');
  assert.ok(svg.startsWith('<svg') && svg.includes('<rect'));
  assert.ok(code39Width('NAA-S0007') > code39Width('NAA-S07'));
  assert.equal(code39Svg('naa-s0007'), svg, 'lower case is encoded as upper case');
  assert.throws(() => code39Width('NAA_S0007'), /Cannot put/);
});

test('bulk lines: names, classes, spreadsheet tabs, blanks and duplicates', () => {
  const { rows, ignored } = parseBulk('Aisha Nakato, P2\nBen Okello\tP3\n\n  Carol  Auma ; P2 \n12\nAisha Nakato, P2\n', 'P1');
  assert.deepEqual(rows, [
    { name: 'Aisha Nakato', class: 'P2' },
    { name: 'Ben Okello', class: 'P3' },
    { name: 'Carol Auma', class: 'P2' },
  ]);
  assert.equal(ignored, 2, 'a bare number and a repeated person are ignored');
  assert.deepEqual(parseBulk('Dan Mugisha', 'P5').rows, [{ name: 'Dan Mugisha', class: 'P5' }], 'the class chosen on screen fills gaps');
});

test('breakfast before 11:00 East Africa Time, lunch after', () => {
  assert.equal(defaultMeal(new Date('2026-10-16T04:00:00Z')), 'breakfast');   // 07:00 EAT
  assert.equal(defaultMeal(new Date('2026-10-16T07:59:00Z')), 'breakfast');   // 10:59 EAT
  assert.equal(defaultMeal(new Date('2026-10-16T08:00:00Z')), 'lunch');       // 11:00 EAT
  assert.equal(defaultMeal(new Date('2026-10-16T21:30:00Z')), 'breakfast');   // 00:30 EAT next day
});

test('printable cards carry the name, number and escape HTML', () => {
  const card: MealCard = { id: 1, card_no: 'GAY-T0003', location_id: 2, holder_type: 'staff', full_name: 'Mr <b>Tom</b>', class_name: '', has_breakfast: true, has_lunch: false, active: true, created_at: '' };
  const html = cardsHtml([card], () => 'Gayaza', 'Breen Cafe');
  assert.ok(html.includes('GAY-T0003') && html.includes('Gayaza') && html.includes('STAFF MEAL CARD'));
  assert.ok(html.includes('Mr &lt;b&gt;Tom&lt;/b&gt;') && !html.includes('<b>Tom</b>'));
  assert.ok(html.includes('Breakfast') && !html.includes('Breakfast · Lunch'));
});

test('today in Kampala rolls over at 21:00 UTC', () => {
  assert.equal(eatToday(new Date('2026-10-16T20:59:00Z')), '2026-10-16');
  assert.equal(eatToday(new Date('2026-10-16T21:00:00Z')), '2026-10-17');
});

test('complete card numbers are recognised, partial ones are not', () => {
  assert.equal(isCardNo('NAA-S0007'), true);
  assert.equal(isCardNo(' gay-t12 '), true);
  assert.equal(isCardNo('NAA-X0007'), false);
  assert.equal(isCardNo('Aisha'), false);
  assert.equal(isCardNo('NAA-'), false);
});
