import { Linking, Platform, Share } from 'react-native';
import type { ComprehensiveMealReport } from './types';
import type { ReportTable } from './financeReports';

export async function shareTextReport(title: string, text: string, viaWhatsApp = false): Promise<void> {
  if (viaWhatsApp) {
    const url = `https://wa.me/?text=${encodeURIComponent(text)}`;
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.open(url, '_blank');
      return;
    }
    await Linking.openURL(url);
    return;
  }

  if (Platform.OS === 'web' && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text });
      return;
    } catch { /* user cancelled or unsupported */ }
  }

  if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
    await navigator.clipboard.writeText(text);
    return;
  }

  await Share.share({ title, message: text });
}

export function formatMealReportSummary(r: ComprehensiveMealReport, schoolName: string, branchName: string): string {
  const s = r.summary;
  const avg = s.serving_days > 0 ? Math.round(s.total_transactions / s.serving_days) : 0;
  const lines = [
    `*BREEN CAFE · SCHOOL MEALS REPORT*`,
    `${schoolName} (${branchName})`,
    `Period: ${r.from} to ${r.to}`,
    ``,
    `• Total Meals Served: *${s.total_transactions.toLocaleString()}* (${s.breakfast_count} Breakfast · ${s.lunch_count} Lunch)`,
    `• Unique Members: *${s.unique_members_served.toLocaleString()}* (${s.student_unique} Students · ${s.staff_unique} Staff)`,
    `• Daily Average: *${avg.toLocaleString()}* across ${s.serving_days} serving days`,
    `• Not Served / Reversed: ${s.members_not_served_count} / ${s.reversed_count}`,
  ];
  if (r.by_branch.length > 0) {
    lines.push('', '*By Branch:*');
    r.by_branch.forEach((b) => lines.push(`  - ${b.name}: ${b.total} (${b.breakfast} B / ${b.lunch} L)`));
  }
  return lines.join('\n');
}

export function formatFinanceReportSummary(t: ReportTable): string {
  const totals = t.rows.filter((r) => r.kind === 'total' || r.kind === 'subtotal').slice(-5);
  const lines = [
    `*BREEN CAFE · ${t.title.toUpperCase()}*`,
    t.subtitle,
    '',
    ...totals.map((r) => `• ${r.cells[0]}: *${r.cells[r.cells.length - 1]}*`),
  ];
  return lines.join('\n');
}
