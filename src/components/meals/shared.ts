import { C } from '@/lib/theme';
import { addDays, ymd } from '@/lib/time';
import type { MealKind } from '@/lib/types';

export type Preset = 'today' | '7d' | '30d' | 'month' | 'lastmonth';
export const PRESETS: Record<Preset, string> = { today: 'Today', '7d': 'Last 7 days', '30d': 'Last 30 days', month: 'This month', lastmonth: 'Last month' };
export function presetRange(p: Preset): [string, string] {
  const t = new Date();
  if (p === 'today') return [ymd(t), ymd(t)];
  if (p === '7d') return [ymd(addDays(t, -6)), ymd(t)];
  if (p === '30d') return [ymd(addDays(t, -29)), ymd(t)];
  if (p === 'month') return [ymd(new Date(t.getFullYear(), t.getMonth(), 1)), ymd(t)];
  return [ymd(new Date(t.getFullYear(), t.getMonth() - 1, 1)), ymd(new Date(t.getFullYear(), t.getMonth(), 0))];
}
export const MEAL_COLOR: Record<MealKind, string> = { get breakfast() { return C.accent; }, get lunch() { return C.sidebar; } };
