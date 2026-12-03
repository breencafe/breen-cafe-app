import type {
  Gender,
  HolderType,
  ImportRowNormalized,
  MemberStatus,
} from './types';
import { generateXlsx, parseXlsx } from './xlsxEngine';

export type CanonicalField =
  | 'member_no'
  | 'first_name'
  | 'middle_name'
  | 'last_name'
  | 'full_name'
  | 'gender'
  | 'class_name'
  | 'stream'
  | 'department'
  | 'designation'
  | 'academic_year'
  | 'contact'
  | 'has_breakfast'
  | 'has_lunch'
  | 'status';

export type ColumnMapping = Partial<Record<CanonicalField, number | null>>;

export const FIELD_LABELS: Record<CanonicalField, string> = {
  member_no: 'Admission / Staff No',
  first_name: 'First Name',
  middle_name: 'Middle Name',
  last_name: 'Last Name',
  full_name: 'Full Name',
  gender: 'Gender',
  class_name: 'Class / Grade',
  stream: 'Stream',
  department: 'Department',
  designation: 'Designation',
  academic_year: 'Academic Year',
  contact: 'Contact',
  has_breakfast: 'Breakfast Entitlement',
  has_lunch: 'Lunch Entitlement',
  status: 'Member Status',
};

const ALIASES: Record<CanonicalField, string[]> = {
  member_no: ['admission no', 'admission number', 'adm no', 'student id', 'student no', 'staff no', 'staff number', 'employee id', 'employee number', 'emp no', 'member no', 'id number'],
  first_name: ['first name', 'firstname', 'given name', 'fname'],
  middle_name: ['middle name', 'middlename', 'other name', 'mname'],
  last_name: ['last name', 'lastname', 'surname', 'family name', 'lname'],
  full_name: ['full name', 'fullname', 'student name', 'teacher name', 'staff name', 'member name', 'name'],
  gender: ['gender', 'sex'],
  class_name: ['class', 'grade', 'form', 'level', 'class name', 'class_name'],
  stream: ['stream', 'section', 'arm'],
  department: ['department', 'dept', 'faculty', 'unit'],
  designation: ['designation', 'title', 'role', 'position', 'job title'],
  academic_year: ['academic year', 'year', 'session', 'term year'],
  contact: ['contact', 'phone', 'telephone', 'parent contact', 'guardian contact', 'mobile', 'email'],
  has_breakfast: ['breakfast', 'breakfast entitlement', 'has breakfast', 'bfast'],
  has_lunch: ['lunch', 'lunch entitlement', 'has lunch'],
  status: ['status', 'member status', 'active'],
};

const normHeader = (h: string) => h.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Automatically detects column indices from header row variations. */
export function detectColumns(headers: string[], holderType: HolderType): ColumnMapping {
  const mapping: ColumnMapping = {};
  const normHeaders = headers.map(normHeader);

  (Object.keys(ALIASES) as CanonicalField[]).forEach((field) => {
    if (holderType === 'student' && (field === 'department' || field === 'designation')) return;
    if (holderType === 'staff' && (field === 'class_name' || field === 'stream')) return;

    const candidates = ALIASES[field];
    let matchedIdx: number | null = null;
    // Exact match first
    for (let i = 0; i < normHeaders.length; i++) {
      if (candidates.includes(normHeaders[i])) { matchedIdx = i; break; }
    }
    // Partial substring match fallback
    if (matchedIdx === null) {
      for (let i = 0; i < normHeaders.length; i++) {
        if (candidates.some((c) => normHeaders[i].includes(c))) { matchedIdx = i; break; }
      }
    }
    mapping[field] = matchedIdx;
  });

  return mapping;
}

/** RFC-4180 compliant CSV/TSV parser handling BOM, quotes, and delimiters. */
export function parseDelimitedText(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/)[0] ?? '';
  const tabCount = (firstLine.match(/\t/g) ?? []).length;
  const semiCount = (firstLine.match(/;/g) ?? []).length;
  const commaCount = (firstLine.match(/,/g) ?? []).length;
  const delim = tabCount > commaCount && tabCount >= semiCount ? '\t' : semiCount > commaCount ? ';' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else cell += ch;
    } else {
      if (ch === '"') inQuotes = true;
      else if (ch === delim) { row.push(cell.trim()); cell = ''; }
      else if (ch === '\r' && text[i + 1] === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; i++; }
      else if (ch === '\n' || ch === '\r') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c !== ''));
}

export function parseImportFile(
  bytesOrText: Uint8Array | string,
  fileName: string,
): { headers: string[]; dataRows: string[][]; fileType: 'xlsx' | 'csv' } {
  const isXlsx = fileName.toLowerCase().endsWith('.xlsx') || fileName.toLowerCase().endsWith('.xlsm');
  if (isXlsx && bytesOrText instanceof Uint8Array) {
    const sheets = parseXlsx(bytesOrText);
    const target = sheets.find((s) => /student|teacher|staff|member/i.test(s.name)) ?? sheets[0];
    if (!target || target.rows.length === 0) return { headers: [], dataRows: [], fileType: 'xlsx' };
    const [headers, ...dataRows] = target.rows;
    return { headers, dataRows, fileType: 'xlsx' };
  }
  const text = typeof bytesOrText === 'string' ? bytesOrText : new TextDecoder('utf-8').decode(bytesOrText);
  const rows = parseDelimitedText(text);
  if (rows.length === 0) return { headers: [], dataRows: [], fileType: 'csv' };
  const [headers, ...dataRows] = rows;
  return { headers, dataRows, fileType: 'csv' };
}

const parseBool = (val: string, defaultVal = true): boolean => {
  const v = val.trim().toLowerCase();
  if (!v) return defaultVal;
  if (['yes', 'y', 'true', '1', 'eligible', 'included', 'active'].includes(v)) return true;
  if (['no', 'n', 'false', '0', 'none', 'excluded', 'not eligible'].includes(v)) return false;
  return defaultVal;
};

const parseGender = (val: string): Gender => {
  const v = val.trim().toLowerCase();
  if (v === 'm' || v === 'male' || v === 'boy') return 'male';
  if (v === 'f' || v === 'female' || v === 'girl') return 'female';
  if (v === 'other') return 'other';
  return '';
};

const parseStatus = (val: string): MemberStatus => {
  const v = val.trim().toLowerCase();
  if (v === 'inactive' || v === 'disabled') return 'inactive';
  if (v === 'suspended') return 'suspended';
  if (v === 'archived') return 'archived';
  return 'active';
};

/** Normalizes raw spreadsheet rows into validated ImportRowNormalized items with in-file duplicate detection. */
export function normalizeImportRows(
  dataRows: string[][],
  mapping: ColumnMapping,
  holderType: HolderType,
): ImportRowNormalized[] {
  const seenNos = new Set<string>();
  const seenNames = new Set<string>();

  return dataRows.map((row, i) => {
    const get = (f: CanonicalField): string => {
      const idx = mapping[f];
      return idx !== null && idx !== undefined && idx >= 0 ? (row[idx] ?? '').replace(/\s+/g, ' ').trim() : '';
    };

    const member_no = get('member_no').slice(0, 40);
    const first_name = get('first_name').slice(0, 40);
    const middle_name = get('middle_name').slice(0, 40);
    const last_name = get('last_name').slice(0, 40);
    const rawFull = get('full_name');
    const constructedFull = [first_name, middle_name, last_name].filter(Boolean).join(' ');
    const full_name = (rawFull || constructedFull).replace(/\s+/g, ' ').trim().slice(0, 80);

    const gender = parseGender(get('gender'));
    const class_name = holderType === 'student' ? get('class_name').slice(0, 30) : '';
    const stream = holderType === 'student' ? get('stream').slice(0, 30) : '';
    const department = holderType === 'staff' ? get('department').slice(0, 50) : '';
    const designation = holderType === 'staff' ? get('designation').slice(0, 50) : '';
    const academic_year = get('academic_year').slice(0, 20) || String(new Date().getFullYear());
    const contact = get('contact').slice(0, 60);
    const has_breakfast = parseBool(get('has_breakfast'), true);
    const has_lunch = parseBool(get('has_lunch'), true);
    const status = parseStatus(get('status'));

    const errors: string[] = [];
    if (!full_name) errors.push('Missing full name');
    if (holderType === 'student' && !class_name) errors.push('Missing class');
    if (holderType === 'staff' && !department) errors.push('Missing department');

    if (member_no) {
      const k = member_no.toUpperCase();
      if (seenNos.has(k)) errors.push(`Duplicate ${holderType === 'student' ? 'admission' : 'staff'} number in file`);
      else seenNos.add(k);
    }
    if (full_name) {
      const nk = `${full_name.toLowerCase()}|${(class_name || department).toLowerCase()}`;
      if (seenNames.has(nk)) errors.push('Duplicate name & class/department in file');
      else seenNames.add(nk);
    }

    return {
      row_number: i + 2,
      member_no,
      first_name,
      middle_name,
      last_name,
      full_name,
      gender,
      class_name,
      stream,
      department,
      designation,
      academic_year,
      contact,
      has_breakfast,
      has_lunch,
      status,
      resolution: 'create',
      errors,
      duplicate: null,
    };
  });
}

export function studentTemplateCsv(): string {
  return [
    'Admission Number,First Name,Middle Name,Last Name,Full Name,Gender,Class,Stream,Academic Year,Contact,Breakfast Entitlement,Lunch Entitlement,Member Status',
    'ADM-2026-001,Aisha,,Nakato,Aisha Nakato,Female,P4,North,2026,0772000001,Yes,Yes,Active',
    'ADM-2026-002,Brian,Kato,Ssemogerere,Brian Kato Ssemogerere,Male,P6,East,2026,,No,Yes,Active',
  ].join('\r\n');
}

export function staffTemplateCsv(): string {
  return [
    'Staff Number,First Name,Middle Name,Last Name,Full Name,Gender,Department,Designation,Contact,Breakfast Entitlement,Lunch Entitlement,Member Status',
    'STF-2026-001,Grace,,Namukasa,Grace Namukasa,Female,Teaching,Senior Teacher,0701000002,Yes,Yes,Active',
    'STF-2026-002,Samuel,,Okello,Samuel Okello,Male,Administration,Bursar,,No,Yes,Active',
  ].join('\r\n');
}

export function buildMemberTemplateXlsx(holderType: HolderType): Uint8Array {
  if (holderType === 'student') {
    return generateXlsx([
      {
        name: 'Students',
        headers: ['Admission Number', 'First Name', 'Middle Name', 'Last Name', 'Full Name', 'Gender', 'Class', 'Stream', 'Academic Year', 'Contact', 'Breakfast Entitlement', 'Lunch Entitlement', 'Member Status'],
        rows: [
          ['ADM-2026-001', 'Aisha', '', 'Nakato', { formula: 'TRIM(B2&IF(C2="",""," "&C2)&IF(D2="",""," "&D2))' }, 'Female', 'P4', 'North', '2026', '0772000001', 'Yes', 'Yes', 'Active'],
        ],
        freezeHeader: true,
        autoFilter: true,
      },
    ]);
  }
  return generateXlsx([
    {
      name: 'Teachers and Staff',
      headers: ['Staff Number', 'First Name', 'Middle Name', 'Last Name', 'Full Name', 'Gender', 'Department', 'Designation', 'Contact', 'Breakfast Entitlement', 'Lunch Entitlement', 'Member Status'],
      rows: [
        ['STF-2026-001', 'Grace', '', 'Namukasa', { formula: 'TRIM(B2&IF(C2="",""," "&C2)&IF(D2="",""," "&D2))' }, 'Female', 'Teaching', 'Senior Teacher', '0701000002', 'Yes', 'Yes', 'Active'],
      ],
      freezeHeader: true,
      autoFilter: true,
    },
  ]);
}
