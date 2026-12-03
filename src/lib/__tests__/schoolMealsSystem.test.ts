import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildMemberTemplateXlsx,
  detectColumns,
  normalizeImportRows,
  parseDelimitedText,
  parseImportFile,
  staffTemplateCsv,
  studentTemplateCsv,
} from '../schoolMealsImport';
import {
  buildComprehensiveExcelReport,
  comprehensiveMealReportHtml,
  computeReportRange,
  reconcileReport,
} from '../schoolMealsReports';
import { generateXlsx, parseXlsx } from '../xlsxEngine';
import type { ComprehensiveMealReport } from '../types';

test('xlsxEngine: generates and parses multi-sheet workbook with formulas', () => {
  const bytes = generateXlsx([
    {
      name: 'Summary',
      headers: ['Item', 'Count'],
      rows: [
        ['Breakfast', 120],
        ['Lunch', 250],
        ['Total', { formula: 'SUM(B2:B3)' }],
      ],
      freezeHeader: true,
      autoFilter: true,
    },
  ]);
  assert.ok(bytes.length > 500);
  const parsed = parseXlsx(bytes);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].name, 'Summary');
  assert.equal(parsed[0].rows[0][0], 'Item');
  assert.equal(parsed[0].rows[1][1], '120');
  assert.equal(parsed[0].rows[2][1], '250');
});

test('schoolMealsImport: detects column variations and normalizes students', () => {
  const csv = [
    'Student ID,Student Name,Grade,Stream,Breakfast,Lunch',
    'ADM-01,  Aisha   Nakato ,P4,North,Yes,Yes',
    'ADM-01,Aisha Nakato,P4,North,Yes,Yes',
    ',,P5,East,No,Yes',
  ].join('\n');

  const parsed = parseImportFile(csv, 'students.csv');
  assert.equal(parsed.fileType, 'csv');
  const map = detectColumns(parsed.headers, 'student');
  assert.equal(map.member_no, 0);
  assert.equal(map.full_name, 1);
  assert.equal(map.class_name, 2);
  assert.equal(map.stream, 3);
  assert.equal(map.has_breakfast, 4);
  assert.equal(map.has_lunch, 5);

  const rows = normalizeImportRows(parsed.dataRows, map, 'student');
  assert.equal(rows.length, 3);
  assert.equal(rows[0].full_name, 'Aisha Nakato');
  assert.equal(rows[0].errors.length, 0);
  assert.ok(rows[1].errors.some((e) => e.includes('Duplicate')));
  assert.ok(rows[2].errors.includes('Missing full name'));
});

test('schoolMealsImport: parses generated .xlsx template for staff', () => {
  const xlsxBytes = buildMemberTemplateXlsx('staff');
  const parsed = parseImportFile(xlsxBytes, 'staff.xlsx');
  assert.equal(parsed.fileType, 'xlsx');
  const map = detectColumns(parsed.headers, 'staff');
  assert.equal(map.member_no, 0);
  assert.equal(map.department, 6);
  const csvRows = parseDelimitedText(staffTemplateCsv());
  assert.equal(csvRows.length, 3);
  assert.equal(parseDelimitedText(studentTemplateCsv()).length, 3);
});

test('schoolMealsReports: date presets distinguish Calendar YTD vs Academic YTD', () => {
  // 2026-01-15 in EAT
  const jan15 = new Date('2026-01-15T09:00:00Z');
  const [calFrom, calTo] = computeReportRange('this_year', 2, jan15);
  const [acadFrom, acadTo] = computeReportRange('academic_ytd', 2, jan15);
  assert.equal(calFrom, '2026-01-01');
  assert.equal(calTo, '2026-01-15');
  assert.equal(acadFrom, '2025-02-01');
  assert.equal(acadTo, '2026-01-15');
});

test('schoolMealsReports: reconciles totals and builds multi-sheet Excel & PDF HTML', () => {
  const sample: ComprehensiveMealReport = {
    from: '2026-11-01',
    to: '2026-11-30',
    summary: {
      total_transactions: 30,
      unique_members_served: 18,
      breakfast_count: 12,
      lunch_count: 18,
      other_count: 0,
      student_transactions: 24,
      staff_transactions: 6,
      student_unique: 14,
      staff_unique: 4,
      reversed_count: 1,
      cancelled_count: 0,
      serving_days: 2,
      total_registered_students: 50,
      total_registered_staff: 10,
      total_active_members: 60,
      members_not_served_count: 42,
    },
    daily: [
      { date: '2026-11-02', breakfast: 6, lunch: 9, other: 0, total: 15, students: 12, staff: 3, unique_members: 10 },
      { date: '2026-11-03', breakfast: 6, lunch: 9, other: 0, total: 15, students: 12, staff: 3, unique_members: 10 },
    ],
    weekly: [
      { week_start: '2026-11-02', breakfast: 12, lunch: 18, other: 0, total: 30, students: 24, staff: 6, unique_members: 18 },
    ],
    monthly: [
      { month: '2026-11', breakfast: 12, lunch: 18, other: 0, total: 30, students: 24, staff: 6, unique_members: 18 },
    ],
    by_class: [{ class: 'P4', breakfast: 10, lunch: 14, other: 0, total: 24, unique_members: 14 }],
    by_department: [{ department: 'Teaching', breakfast: 2, lunch: 4, other: 0, total: 6, unique_members: 4 }],
    by_branch: [{ location_id: 1, name: 'Naalya', breakfast: 12, lunch: 18, other: 0, total: 30, students: 24, staff: 6, unique_members: 18 }],
    unserved: [],
    reversed: [],
    transactions: [],
  };

  const rec = reconcileReport(sample);
  assert.equal(rec.matchesTotal, true);

  const wbBytes = buildComprehensiveExcelReport(sample, {
    schoolName: 'Breen Demo School',
    branchName: 'Naalya',
    generatedBy: 'Owner',
    reportTitle: 'Monthly Report',
  });
  const parsed = parseXlsx(wbBytes);
  assert.equal(parsed.length, 9);
  assert.equal(parsed[0].name, 'Summary Dashboard');

  const html = comprehensiveMealReportHtml(sample, {
    title: 'Monthly Report',
    schoolName: 'Breen Demo School',
    branchName: 'Naalya',
    generatedBy: 'Owner',
    filtersSummary: 'All',
  });
  assert.ok(html.includes('BREEN CAFE'));
  assert.ok(html.includes('Naalya'));
});
