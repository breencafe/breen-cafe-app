/**
 * Pure-TypeScript OpenXML (.xlsx) Reader & Writer (zero external npm dependencies).
 * Works across Expo Native (iOS/Android), Web, and Node.js test environments.
 *
 * - Writing: Generates valid .xlsx (ZIP STORE) with multiple worksheets, header styling,
 *   number/integer/date formats, Excel formulas (=SUM, =AVERAGE, etc.), freeze panes,
 *   auto-filters, and auto-fitted column widths.
 * - Reading: Parses .xlsx ZIP archives (both STORE method 0 and DEFLATE method 8 via
 *   raw inflate) including sharedStrings.xml and sheet XMLs.
 */

export type XlsxCellValue = string | number | boolean | null | undefined;

export interface XlsxFormulaCell {
  formula: string;
  /** Optional cached value or format hint */
  numFmt?: 'int' | 'currency' | 'date' | 'pct';
}

export type XlsxCellInput = XlsxCellValue | XlsxFormulaCell;

export interface XlsxSheetSpec {
  name: string;
  headers?: string[];
  rows: XlsxCellInput[][];
  freezeHeader?: boolean;
  autoFilter?: boolean;
  colWidths?: number[];
}

const isFormula = (v: XlsxCellInput): v is XlsxFormulaCell =>
  typeof v === 'object' && v !== null && 'formula' in v;

const escXml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const colLetter = (idx0: number): string => {
  let n = idx0 + 1;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
};

/* ---------------- CRC32 & Minimal ZIP Builder ---------------- */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const utf8Encode = (str: string): Uint8Array => {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str);
  const out: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code < 0x80) out.push(code);
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else if (code < 0xd800 || code >= 0xe000) out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    else {
      i++;
      code = 0x10000 + (((code & 0x3ff) << 10) | (str.charCodeAt(i) & 0x3ff));
      out.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return new Uint8Array(out);
};

const utf8Decode = (bytes: Uint8Array): string => {
  if (typeof TextDecoder !== 'undefined') return new TextDecoder('utf-8').decode(bytes);
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return decodeURIComponent(escape(s));
};

export function buildZip(entries: { name: string; data: Uint8Array }[]): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const e of entries) {
    const nameBytes = utf8Encode(e.name);
    const crc = crc32(e.data);
    const size = e.data.length;

    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8
    lv.setUint16(8, 0, true);      // STORE
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);

    localParts.push(lh, e.data);

    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);

    centralParts.push(ch);
    offset += lh.length + size;
  }

  const centralSize = centralParts.reduce((a, b) => a + b.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const total = offset + centralSize + 22;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of localParts) { out.set(p, pos); pos += p.length; }
  for (const p of centralParts) { out.set(p, pos); pos += p.length; }
  out.set(eocd, pos);
  return out;
}

/* ---------------- XLSX Workbook Generator ---------------- */
const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="2">
    <numFmt numFmtId="164" formatCode="#,##0"/>
    <numFmt numFmtId="165" formatCode="0.0%"/>
  </numFmts>
  <fonts count="3">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF2A1A0E"/><name val="Calibri"/></font>
  </fonts>
  <fills count="4">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF602E0B"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFBF7F2"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFE7DED2"/></left>
      <right style="thin"><color rgb="FFE7DED2"/></right>
      <top style="thin"><color rgb="FFE7DED2"/></top>
      <bottom style="thin"><color rgb="FFE7DED2"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="5">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"><alignment horizontal="right"/></xf>
    <xf numFmtId="164" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1" applyBorder="1"><alignment horizontal="right"/></xf>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"><alignment horizontal="right"/></xf>
  </cellXfs>
</styleSheet>`;

function sanitizeSheetName(name: string, used: Set<string>): string {
  let clean = name.replace(/[\\/*?:[\]]/g, '').trim().slice(0, 31) || 'Sheet';
  let candidate = clean;
  let n = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = `_${n++}`;
    candidate = clean.slice(0, 31 - suffix.length) + suffix;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

export function generateXlsx(sheets: XlsxSheetSpec[]): Uint8Array {
  const usedNames = new Set<string>();
  const normalizedSheets = sheets.map((s) => ({
    ...s,
    safeName: sanitizeSheetName(s.name, usedNames),
  }));

  const entries: { name: string; data: Uint8Array }[] = [];

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${normalizedSheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n  ')}
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${normalizedSheets.map((s, i) => `<sheet name="${escXml(s.safeName)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('\n    ')}
  </sheets>
</workbook>`;

  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${normalizedSheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('\n  ')}
  <Relationship Id="rId${normalizedSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  entries.push(
    { name: '[Content_Types].xml', data: utf8Encode(contentTypes) },
    { name: '_rels/.rels', data: utf8Encode(rootRels) },
    { name: 'xl/workbook.xml', data: utf8Encode(workbookXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: utf8Encode(wbRels) },
    { name: 'xl/styles.xml', data: utf8Encode(STYLES_XML) },
  );

  normalizedSheets.forEach((sheet, idx) => {
    const allRows: XlsxCellInput[][] = [];
    const hasHeaders = !!(sheet.headers && sheet.headers.length > 0);
    if (hasHeaders && sheet.headers) allRows.push(sheet.headers);
    for (const r of sheet.rows) allRows.push(r);

    const maxCols = Math.max(1, ...allRows.map((r) => r.length));
    const widths: number[] = Array.from({ length: maxCols }, (_, c) => sheet.colWidths?.[c] ?? 12);

    allRows.forEach((row) => {
      row.forEach((cell, c) => {
        if (sheet.colWidths?.[c]) return;
        const txt = isFormula(cell) ? '123,456' : cell == null ? '' : String(cell);
        widths[c] = Math.min(42, Math.max(widths[c], txt.length + 4));
      });
    });

    const colsXml = `<cols>${widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`;
    const freezeXml = sheet.freezeHeader && hasHeaders
      ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
      : `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`;

    const rowsXml = allRows.map((row, rIdx) => {
      const rowNum = rIdx + 1;
      const isHeaderRow = hasHeaders && rIdx === 0;
      const cellsXml = row.map((cell, cIdx) => {
        if (cell === null || cell === undefined || cell === '') return '';
        const ref = `${colLetter(cIdx)}${rowNum}`;
        if (isHeaderRow) {
          return `<c r="${ref}" t="inlineStr" s="1"><is><t>${escXml(String(cell))}</t></is></c>`;
        }
        if (isFormula(cell)) {
          const style = cell.numFmt === 'pct' ? 4 : 3;
          const cleanFormula = cell.formula.startsWith('=') ? cell.formula.slice(1) : cell.formula;
          return `<c r="${ref}" s="${style}"><f>${escXml(cleanFormula)}</f></c>`;
        }
        if (typeof cell === 'number' && Number.isFinite(cell)) {
          return `<c r="${ref}" s="2"><v>${cell}</v></c>`;
        }
        if (typeof cell === 'boolean') {
          return `<c r="${ref}" t="b" s="0"><v>${cell ? 1 : 0}</v></c>`;
        }
        return `<c r="${ref}" t="inlineStr" s="0"><is><t>${escXml(String(cell))}</t></is></c>`;
      }).filter(Boolean).join('');
      return `<row r="${rowNum}"${isHeaderRow ? ' ht="24" customHeight="1"' : ''}>${cellsXml}</row>`;
    }).join('');

    const autoFilterXml = sheet.autoFilter && hasHeaders && allRows.length > 0
      ? `<autoFilter ref="A1:${colLetter(maxCols - 1)}${allRows.length}"/>`
      : '';

    const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  ${freezeXml}
  ${colsXml}
  <sheetData>${rowsXml}</sheetData>
  ${autoFilterXml}
</worksheet>`;

    entries.push({ name: `xl/worksheets/sheet${idx + 1}.xml`, data: utf8Encode(sheetXml) });
  });

  return buildZip(entries);
}

/* ---------------- Minimal XLSX Reader (supports STORE + DEFLATE in Node/Web) ---------------- */
function readZipEntries(bytes: Uint8Array, inflateFn?: (raw: Uint8Array) => Uint8Array): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 0;
  while (pos + 30 <= bytes.length) {
    const sig = dv.getUint32(pos, true);
    if (sig !== 0x04034b50) break;
    const method = dv.getUint16(pos + 8, true);
    const compSize = dv.getUint32(pos + 18, true);
    const nameLen = dv.getUint16(pos + 26, true);
    const extraLen = dv.getUint16(pos + 28, true);
    const name = utf8Decode(bytes.subarray(pos + 30, pos + 30 + nameLen));
    const dataStart = pos + 30 + nameLen + extraLen;
    const comp = bytes.subarray(dataStart, dataStart + compSize);
    if (method === 0) {
      out.set(name, comp);
    } else if (method === 8 && inflateFn) {
      out.set(name, inflateFn(comp));
    }
    pos = dataStart + compSize;
  }
  return out;
}

const unescXml = (s: string): string =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

function colRefToIndex(ref: string): number {
  const m = /^([A-Z]+)/i.exec(ref);
  if (!m) return 0;
  const letters = m[1].toUpperCase();
  let n = 0;
  for (let i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
  return n - 1;
}

export interface ParsedXlsxSheet {
  name: string;
  rows: string[][];
}

export function parseXlsx(bytes: Uint8Array, inflateFn?: (raw: Uint8Array) => Uint8Array): ParsedXlsxSheet[] {
  let effectiveInflate = inflateFn;
  if (!effectiveInflate && typeof globalThis !== 'undefined') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const zlib = require('zlib') as { inflateRawSync: (b: Uint8Array) => Uint8Array };
      if (zlib?.inflateRawSync) effectiveInflate = (b) => new Uint8Array(zlib.inflateRawSync(b));
    } catch { /* non-Node environment */ }
  }

  const files = readZipEntries(bytes, effectiveInflate);
  const sharedStrings: string[] = [];
  const ssBytes = files.get('xl/sharedStrings.xml');
  if (ssBytes) {
    const ssXml = utf8Decode(ssBytes);
    const siMatches = ssXml.match(/<si\b[^>]*>[\s\S]*?<\/si>/g) ?? [];
    for (const si of siMatches) {
      const tMatches = si.match(/<t\b[^>]*>([\s\S]*?)<\/t>/g) ?? [];
      sharedStrings.push(tMatches.map((t) => unescXml(t.replace(/<[^>]+>/g, ''))).join(''));
    }
  }

  const wbXml = files.get('xl/workbook.xml') ? utf8Decode(files.get('xl/workbook.xml')!) : '';
  const sheetNames: string[] = [];
  const sheetTagRe = /<sheet\b[^>]*name="([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = sheetTagRe.exec(wbXml)) !== null) sheetNames.push(unescXml(m[1]));

  const sheetFiles = Array.from(files.keys())
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));

  return sheetFiles.map((fileKey, idx) => {
    const xml = utf8Decode(files.get(fileKey)!);
    const rows: string[][] = [];
    const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
    let rm: RegExpExecArray | null;
    while ((rm = rowRe.exec(xml)) !== null) {
      const rowArr: string[] = [];
      const cellRe = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
      let cm: RegExpExecArray | null;
      while ((cm = cellRe.exec(rm[1])) !== null) {
        const attrs = cm[1];
        const body = cm[2];
        const refMatch = /r="([A-Z0-9]+)"/i.exec(attrs);
        const typeMatch = /t="([^"]+)"/i.exec(attrs);
        const colIdx = refMatch ? colRefToIndex(refMatch[1]) : rowArr.length;
        const cType = typeMatch ? typeMatch[1] : '';

        let val = '';
        if (cType === 'inlineStr') {
          const tMatches = body.match(/<t\b[^>]*>([\s\S]*?)<\/t>/g) ?? [];
          val = tMatches.map((t) => unescXml(t.replace(/<[^>]+>/g, ''))).join('');
        } else {
          const vMatch = /<v>([\s\S]*?)<\/v>/.exec(body);
          if (vMatch) {
            const raw = vMatch[1];
            if (cType === 's') val = sharedStrings[Number(raw)] ?? '';
            else if (cType === 'b') val = raw === '1' ? 'TRUE' : 'FALSE';
            else val = unescXml(raw);
          }
        }
        while (rowArr.length <= colIdx) rowArr.push('');
        rowArr[colIdx] = val;
      }
      if (rowArr.some((v) => v.trim() !== '')) rows.push(rowArr);
    }
    return { name: sheetNames[idx] ?? `Sheet${idx + 1}`, rows };
  });
}

export function exportFinanceReportXlsx(report: {
  title: string;
  subtitle?: string;
  columns: string[];
  rows: { cells: string[]; kind?: string }[];
  notes?: string[];
}): Uint8Array {
  const rows: XlsxCellInput[][] = [
    [report.title],
    ...(report.subtitle ? [[report.subtitle]] : []),
    [],
    report.columns,
    ...report.rows.map((r) => r.cells),
  ];
  if (report.notes && report.notes.length > 0) {
    rows.push([]);
    for (const n of report.notes) rows.push([n]);
  }
  const sheetName = (report.title || 'Report').replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || 'Report';
  return generateXlsx([{
    name: sheetName,
    rows,
    colWidths: report.columns.map((_, i) => (i === 0 ? 34 : 18)),
  }]);
}

export interface AuditorSheetInput {
  name: string;
  columns: string[];
  rows: (string | number | boolean | null | undefined)[][];
}

/** Builds a multi-sheet .xlsx Auditor Pack (Ledger, Journals, Trial Balance, AP/AR Ageing, VAT). */
export function exportAuditorPackXlsx(sheets: AuditorSheetInput[]): Uint8Array {
  return generateXlsx(
    sheets.map((s) => ({
      name: s.name.replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || 'Sheet',
      headers: s.columns,
      rows: s.rows,
      freezeHeader: true,
      autoFilter: true,
      colWidths: s.columns.map((_, i) => (i === 0 ? 32 : 18)),
    })),
  );
}
