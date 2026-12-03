import type { Cell } from './csvCore';
import { ugx } from './money';
import type { MealKind, MealRates, MealReport, Settings } from './types';
import { addDays, ymd } from './time';

export const MEALS: { key: MealKind; label: string; icon: 'sunny' | 'restaurant' }[] = [
  { key: 'breakfast', label: 'Breakfast', icon: 'sunny' },
  { key: 'lunch', label: 'Lunch', icon: 'restaurant' },
];
export const mealLabel = (m: MealKind) => (m === 'breakfast' ? 'Breakfast' : 'Lunch');

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** "Fri 16 Oct" */
export const fmtDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = new Date(`${from}T12:00:00`); ymd(d) <= to && out.length < 400; d = addDays(d, 1)) out.push(ymd(d));
  return out;
}

export const NO_RATES: MealRates = { cost_breakfast: 0, cost_lunch: 0, price_breakfast: 0, price_lunch: 0 };
export const mealRate = (r: MealRates, kind: MealKind, what: 'cost' | 'price'): number => r[`${what}_${kind}`] || 0;
export const pricesSet = (r: MealRates) => MEALS.some((m) => mealRate(r, m.key, 'cost') > 0 || mealRate(r, m.key, 'price') > 0);

export function mealMoney(r: MealRates, breakfast: number, lunch: number) {
  return {
    cost: breakfast * mealRate(r, 'breakfast', 'cost') + lunch * mealRate(r, 'lunch', 'cost'),
    charge: breakfast * mealRate(r, 'breakfast', 'price') + lunch * mealRate(r, 'lunch', 'price'),
  };
}

export const periodLabel = (r: MealReport, meal: MealKind | null) =>
  `${fmtDay(r.from)}${r.from === r.to ? '' : ` to ${fmtDay(r.to)}`} · ${meal ? `${mealLabel(meal)} only` : 'Breakfast and lunch'}`;

export function mealCsvRows(r: MealReport, meal: MealKind | null, s: Settings, rates: MealRates): Cell[][] {
  const m = mealMoney(rates, r.breakfast, r.lunch);
  const days = eachDay(r.from, r.to);
  const by = new Map(r.daily.map((d) => [d.date, d]));
  return [
    ['School meal report', s.school_name || s.cafe_name], ['Period', `${r.from} to ${r.to}`], ['Meals', meal ? mealLabel(meal) : 'Breakfast and lunch'],
    [],
    ['Plates served', r.plates], ['Breakfast plates', r.breakfast], ['Lunch plates', r.lunch], ['Serving days', r.serving_days],
    ['Average plates per serving day', r.serving_days ? Math.round(r.plates / r.serving_days) : 0],
    ['Food cost (UGX)', m.cost || null], ['Amount to invoice (UGX)', m.charge || null],
    [],
    ['Date', 'Breakfast', 'Lunch', 'Total'], ...days.map((d): Cell[] => { const x = by.get(d); return [d, x?.breakfast ?? 0, x?.lunch ?? 0, (x?.breakfast ?? 0) + (x?.lunch ?? 0)]; }),
    ['Total', r.breakfast, r.lunch, r.plates],
    [],
    ['Class', 'Breakfast', 'Lunch', 'Total'], ...r.by_class.map((c): Cell[] => [c.class || 'No class', c.breakfast, c.lunch, c.plates]),
    [],
    ['Who was served', 'Breakfast', 'Lunch', 'Total'],
    ...(r.by_holder ?? []).map((h): Cell[] => [h.holder === 'student' ? 'Students (cards)' : h.holder === 'staff' ? 'Staff (cards)' : 'Counted by hand', h.breakfast, h.lunch, h.plates]),
    [],
    ['Branch', 'Breakfast', 'Lunch', 'Total'],
    ...(r.by_location ?? []).map((b): Cell[] => [b.name, b.breakfast, b.lunch, b.plates]),
  ];
}

/** Printable report (same layout idea as the MealRoll report: KPI cards, plates per day, by class, day by day). */
export function mealReportHtml(r: MealReport, meal: MealKind | null, s: Settings, rates: MealRates): string {
  const m = mealMoney(rates, r.breakfast, r.lunch);
  const days = eachDay(r.from, r.to);
  const by = new Map(r.daily.map((d) => [d.date, d]));
  const max = Math.max(1, ...r.daily.map((d) => d.breakfast + d.lunch));
  const topClass = Math.max(1, ...r.by_class.map((c) => c.plates));
  const show = (k: MealKind) => !meal || meal === k;
  const kpi = (k: string, v: string, sub: string) => `<div class="kpi"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div><div class="s">${esc(sub)}</div></div>`;
  const bars = days.length > 45 ? '' : days.map((d) => {
    const x = by.get(d); const b = x?.breakfast ?? 0, l = x?.lunch ?? 0;
    return `<div class="col"><div class="stack" style="height:${Math.round(((b + l) / max) * 100)}%">` +
      `${show('lunch') && l ? `<div style="flex:${l};background:#602e0b"></div>` : ''}${show('breakfast') && b ? `<div style="flex:${b};background:#eaba7d"></div>` : ''}</div>` +
      `<div class="lab">${d.slice(8)}</div></div>`;
  }).join('');
  return `<html><head><meta charset="utf-8"/><style>
body{font-family:-apple-system,Helvetica,Arial,sans-serif;padding:28px;color:#2a1a0e}
h1{font-size:22px;margin:0 0 2px}h2{font-size:15px;margin:0 0 10px}.m{color:#7a6a5b;font-size:12px;margin-bottom:16px}
.grid{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:12px}.kpi{flex:1 1 45%;border:1px solid #e7ded2;border-radius:12px;padding:12px}
.k{font-size:12px;color:#7a6a5b}.v{font-size:26px;font-weight:800;margin:4px 0}.s{font-size:11px;color:#7a6a5b}
.card{border:1px solid #e7ded2;border-radius:12px;padding:14px;margin-bottom:12px;page-break-inside:avoid}
.chart{display:flex;align-items:flex-end;gap:3px;height:150px}.col{flex:1;display:flex;flex-direction:column;justify-content:flex-end;height:100%;align-items:center}
.stack{width:100%;display:flex;flex-direction:column;border-radius:3px;overflow:hidden;min-height:2px}.lab{font-size:8px;color:#7a6a5b;margin-top:3px}
.leg{font-size:11px;color:#7a6a5b;margin-top:8px}.dot{display:inline-block;width:9px;height:9px;border-radius:2px;margin:0 4px 0 10px}
.row{display:flex;align-items:center;gap:10px;margin:7px 0;font-size:13px}.row .n{width:80px;font-weight:700}.bar{flex:1;height:10px;background:#eee7dd;border-radius:5px;overflow:hidden}.bar i{display:block;height:100%;background:#602e0b}.row .q{width:50px;text-align:right;font-weight:800}
table{width:100%;border-collapse:collapse;font-size:12px}th,td{padding:6px 4px;border-bottom:1px solid #e7ded2;text-align:right}th:first-child,td:first-child{text-align:left}.t td{font-weight:800}
</style></head><body>
<h1>School meal report</h1><div class="m">${esc(periodLabel(r, meal))} · ${esc(s.school_name || s.cafe_name)} · Printed ${new Date().toLocaleString('en-GB')}</div>
<div class="grid">
${kpi('Plates served', String(r.plates), `${show('breakfast') ? `${r.breakfast} breakfast` : ''}${show('breakfast') && show('lunch') ? ' · ' : ''}${show('lunch') ? `${r.lunch} lunch` : ''}`)}
${kpi('Serving days', String(r.serving_days), `of ${days.length} days`)}
${kpi('Average per day', String(r.serving_days ? Math.round(r.plates / r.serving_days) : 0), 'on serving days')}
${kpi('Food cost', m.cost ? ugx(m.cost) : '–', m.cost ? `Invoice value ${ugx(m.charge)}` : 'Set prices on the School meals screen')}
</div>
<div class="card"><h2>Plates per day</h2><div class="chart">${bars || '<div class="s">Too many days to chart. See the table below.</div>'}</div>
<div class="leg">${show('breakfast') ? '<span class="dot" style="background:#eaba7d"></span>Breakfast' : ''}${show('lunch') ? '<span class="dot" style="background:#602e0b"></span>Lunch' : ''}</div></div>
<div class="card"><h2>By class</h2>${r.by_class.map((c) => `<div class="row"><div class="n">${esc(c.class || 'No class')}</div><div class="bar"><i style="width:${Math.max(3, (c.plates / topClass) * 100)}%"></i></div><div class="q">${c.plates}</div></div>`).join('') || '<div class="s">No plates recorded</div>'}</div>
<div class="card"><h2>Day by day</h2><table><tr><th>Date</th>${show('breakfast') ? '<th>Breakfast</th>' : ''}${show('lunch') ? '<th>Lunch</th>' : ''}<th>Total</th></tr>
${r.daily.map((d) => `<tr><td>${esc(fmtDay(d.date))}</td>${show('breakfast') ? `<td>${d.breakfast}</td>` : ''}${show('lunch') ? `<td>${d.lunch}</td>` : ''}<td>${d.breakfast + d.lunch}</td></tr>`).join('')}
<tr class="t"><td>Total</td>${show('breakfast') ? `<td>${r.breakfast}</td>` : ''}${show('lunch') ? `<td>${r.lunch}</td>` : ''}<td>${r.plates}</td></tr></table></div>
</body></html>`;
}
