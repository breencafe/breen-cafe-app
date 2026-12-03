import { code39Svg } from './code39';
import type { HolderType, MealCard } from './types';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const holderLabel = (t: HolderType) => (t === 'student' ? 'Student' : 'Staff');

export interface BulkRow { name: string; class: string }

/**
 * Turns pasted lines into people. Accepts "Aisha Nakato", "Aisha Nakato, P2", "Aisha Nakato; P2" or a tab (copied from a spreadsheet).
 * A class chosen on the screen is used for any line that does not have its own.
 */
export function parseBulk(text: string, defaultClass = ''): { rows: BulkRow[]; ignored: number } {
  const rows: BulkRow[] = []; let ignored = 0;
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split(/\t|;|,/).map((p) => p.trim());
    const name = (parts[0] ?? '').replace(/\s+/g, ' ').slice(0, 80);
    const cls = (parts[1] || defaultClass).replace(/\s+/g, ' ').slice(0, 30);
    if (!name || /^\d+$/.test(name)) { ignored += 1; continue; }              // blank, or just a row number
    const key = `${name.toLowerCase()}|${cls.toLowerCase()}`;
    if (seen.has(key)) { ignored += 1; continue; }                            // same person listed twice
    seen.add(key); rows.push({ name, class: cls });
  }
  return { rows, ignored };
}

/** Which meal is probably being served: breakfast before 11:00 East Africa Time, lunch after. */
export const defaultMeal = (now = new Date()): 'breakfast' | 'lunch' => {
  const eatHour = (now.getUTCHours() + 3) % 24;
  return eatHour < 11 ? 'breakfast' : 'lunch';
};

/** Today's date in Kampala (UTC+3) as YYYY-MM-DD, whatever the phone's own clock zone is. */
export const eatToday = (now = new Date()): string => new Date(now.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);

/** Looks like a complete card number, e.g. NAA-S0007 (so a scanner's Enter can serve straight away). */
export const isCardNo = (t: string): boolean => /^[A-Za-z]{3}-[STst]\d{1,6}$/.test(t.trim());

/** Cards as printable, credit-card sized pieces, two per row on A4. */
export function cardsHtml(cards: MealCard[], locationName: (id: number) => string, cafeName: string): string {
  const one = (c: MealCard) => `
    <div class="card ${c.holder_type}">
      <div class="head"><span>${esc(cafeName)}</span><span>${esc(locationName(c.location_id))}</span></div>
      <div class="body">
        <div class="type">${holderLabel(c.holder_type).toUpperCase()} MEAL CARD</div>
        <div class="name">${esc(c.full_name)}</div>
        <div class="cls">${c.holder_type === 'student' ? esc(c.class_name || '') : 'Staff'}</div>
        <div class="meals">${c.has_breakfast ? 'Breakfast' : ''}${c.has_breakfast && c.has_lunch ? ' · ' : ''}${c.has_lunch ? 'Lunch' : ''}</div>
      </div>
      <div class="foot"><div class="bc">${code39Svg(c.card_no, { height: 34, module: 1.25 })}</div><div class="no">${esc(c.card_no)}</div></div>
    </div>`;
  return `<html><head><meta charset="utf-8"/><style>
@page{size:A4;margin:10mm}
body{margin:0;font-family:-apple-system,Helvetica,Arial,sans-serif;color:#2a1a0e}
.sheet{display:flex;flex-wrap:wrap;gap:5mm}
.card{width:85.6mm;height:54mm;border:1px solid #602e0b;border-radius:3.5mm;overflow:hidden;display:flex;flex-direction:column;page-break-inside:avoid;background:#fff}
.head{background:#602e0b;color:#eaba7d;display:flex;justify-content:space-between;padding:2mm 4mm;font-weight:800;font-size:9pt}
.staff .head{background:#3e1d07}
.body{flex:1;padding:2.5mm 4mm 0}
.type{font-size:6.5pt;letter-spacing:.6px;color:#7a6a5b;font-weight:700}
.name{font-size:13pt;font-weight:800;margin-top:1mm;line-height:1.1}
.cls{font-size:10pt;font-weight:700;color:#7c3e10;margin-top:.8mm}
.meals{font-size:7.5pt;color:#7a6a5b;margin-top:.8mm}
.foot{display:flex;align-items:center;justify-content:space-between;padding:0 4mm 2.5mm;gap:3mm}
.bc svg{display:block;max-width:52mm;height:9mm}
.no{font-family:Courier,monospace;font-weight:800;font-size:11pt}
</style></head><body><div class="sheet">${cards.map(one).join('')}</div></body></html>`;
}
