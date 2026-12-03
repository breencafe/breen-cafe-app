import test from 'node:test';
import assert from 'node:assert/strict';
import { exportAuditorPackXlsx } from '../xlsxEngine';

test('auditor pack freezes and styles the header row of every sheet', () => {
  const bytes = exportAuditorPackXlsx([{ name: 'AP Ageing', columns: ['Supplier', 'Total'], rows: [['Roastery Ltd', 120000]] }]);
  const text = Buffer.from(bytes).toString('latin1');           // entries are stored uncompressed
  assert.ok(text.includes('state="frozen"'), 'header row is frozen');
  assert.ok(text.includes('<autoFilter ref="A1:B2"/>'), 'filter covers header + data');
  assert.ok(text.includes('s="1"'), 'header cells use the header style');
});
