import React, { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { api } from '@/lib/api';
import { useAuth } from '@/context/Auth';
import { saveCsv } from '@/lib/csv';
import { saveBinaryFile } from '@/lib/saveBinary';
import {
  buildMemberTemplateXlsx,
  CanonicalField,
  ColumnMapping,
  detectColumns,
  FIELD_LABELS,
  normalizeImportRows,
  parseImportFile,
  staffTemplateCsv,
  studentTemplateCsv,
} from '@/lib/schoolMealsImport';
import type { DuplicateResolution, HolderType, ImportRowNormalized } from '@/lib/types';
import { Badge, Btn, Card, Chip, ErrorBanner, Field, Row, Screen, SectionTitle, Segmented, Stat, SuccessBanner, Title, useIsWide } from '@/components/ui';
import { C } from '@/lib/theme';

type Step = 'upload' | 'mapping' | 'preview' | 'results';

export default function BulkImportScreen() {
  const { location, locations } = useAuth();
  const wide = useIsWide();

  const [step, setStep] = useState<Step>('upload');
  const [holderType, setHolderType] = useState<HolderType>('student');
  const [branchId, setBranchId] = useState<number | null>(location?.id ?? null);
  const [fileName, setFileName] = useState('');
  const [fileType, setFileType] = useState<'xlsx' | 'csv' | 'paste'>('csv');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [previewRows, setPreviewRows] = useState<ImportRowNormalized[]>([]);
  const [pasteText, setPasteText] = useState('');
  const [progress, setProgress] = useState('');
  const [summary, setSummary] = useState<{ batch_id: number; total: number; created: number; updated: number; skipped: number; errors: number } | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const pickFile = async () => {
    setErr('');
    try {
      const res = await DocumentPicker.getDocumentAsync({
        type: [
          'text/csv',
          'text/comma-separated-values',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'application/vnd.ms-excel.sheet.macroEnabled.12',
          '*/*',
        ],
        copyToCacheDirectory: true,
      });
      if (res.canceled || !res.assets?.length) return;
      const asset = res.assets[0];
      const fetched = await fetch(asset.uri);
      const buf = new Uint8Array(await fetched.arrayBuffer());
      const parsed = parseImportFile(buf, asset.name);
      if (parsed.headers.length === 0) {
        setErr('The selected file appears empty.');
        return;
      }
      setFileName(asset.name);
      setFileType(parsed.fileType);
      setHeaders(parsed.headers);
      setRawRows(parsed.dataRows);
      setMapping(detectColumns(parsed.headers, holderType));
      setStep('mapping');
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const loadFromPaste = () => {
    setErr('');
    const parsed = parseImportFile(pasteText, 'pasted-members.csv');
    if (parsed.headers.length === 0 || parsed.dataRows.length === 0) {
      setErr('Paste CSV/tab-separated rows including a header row.');
      return;
    }
    setFileName('pasted-members.csv');
    setFileType('paste');
    setHeaders(parsed.headers);
    setRawRows(parsed.dataRows);
    setMapping(detectColumns(parsed.headers, holderType));
    setStep('mapping');
  };

  const buildPreview = async () => {
    setBusy(true);
    setErr('');
    try {
      const normalized = normalizeImportRows(rawRows, mapping, holderType);
      const dupes = await api.mealBulkCheckDuplicates(
        branchId,
        holderType,
        normalized.map((r) => ({ member_no: r.member_no, full_name: r.full_name, class_name: r.class_name, department: r.department })),
      );
      const dupeMap = new Map(dupes.map((d) => [d.row_index, d]));
      const merged = normalized.map((r, idx) => {
        const d = dupeMap.get(idx + 1) ?? null;
        return { ...r, duplicate: d, resolution: (d ? 'skip' : 'create') as DuplicateResolution };
      });
      setPreviewRows(merged);
      setStep('preview');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const setResolution = (idx: number, resolution: DuplicateResolution) => {
    setPreviewRows((prev) => prev.map((r, i) => (i === idx ? { ...r, resolution } : r)));
  };

  const runImport = async () => {
    const valid = previewRows.filter((r) => r.errors.length === 0);
    if (valid.length === 0) {
      setErr('Fix validation errors before importing.');
      return;
    }
    setBusy(true);
    setErr('');
    const CHUNK = 500;
    let total = 0, created = 0, updated = 0, skipped = 0, errors = 0, lastBatchId = 0;
    try {
      for (let i = 0; i < valid.length; i += CHUNK) {
        const chunk = valid.slice(i, i + CHUNK);
        setProgress(`Importing rows ${i + 1}–${Math.min(i + CHUNK, valid.length)} of ${valid.length}…`);
        const res = await api.mealBulkImport({
          location: branchId,
          holderType,
          fileName,
          fileType,
          columnMapping: mapping as Record<string, unknown>,
          rows: chunk,
        });
        lastBatchId = res.batch_id;
        total += res.total;
        created += res.created;
        updated += res.updated;
        skipped += res.skipped;
        errors += res.errors;
      }
      setSummary({ batch_id: lastBatchId, total, created, updated, skipped, errors });
      setStep('results');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
      setProgress('');
    }
  };

  const fieldsForType = (Object.keys(FIELD_LABELS) as CanonicalField[]).filter((f) =>
    holderType === 'student' ? f !== 'department' && f !== 'designation' : f !== 'class_name' && f !== 'stream'
  );

  return (
    <Screen pad={false}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: wide ? 24 : 14, paddingBottom: 48 }}>
        <Title sub="Import hundreds or thousands of students or staff from Excel (.xlsx) or CSV with duplicate detection">
          Bulk Member Import
        </Title>

        {err ? <ErrorBanner text={err} /> : null}
        {progress ? <SuccessBanner text={progress} /> : null}

        {step === 'upload' && (
          <>
            <Card style={{ marginBottom: 14 }}>
              <SectionTitle>1. Select Category & Target Branch</SectionTitle>
              <View style={{ maxWidth: 300, marginBottom: 12 }}>
                <Segmented<HolderType>
                  value={holderType}
                  onChange={setHolderType}
                  options={[{ value: 'student', label: 'Students' }, { value: 'staff', label: 'Teachers & Staff' }]}
                />
              </View>
              <Row style={{ flexWrap: 'wrap', gap: 6, marginBottom: 14 }}>
                {locations.map((l) => <Chip key={l.id} label={l.name} active={branchId === l.id} onPress={() => setBranchId(l.id)} />)}
              </Row>

              <SectionTitle>2. Download Import Template</SectionTitle>
              <Row style={{ flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
                <Btn
                  small
                  kind="soft"
                  icon="download"
                  label={`Download ${holderType} Excel (.xlsx)`}
                  onPress={() => saveBinaryFile(
                    `breen-${holderType}-template.xlsx`,
                    buildMemberTemplateXlsx(holderType),
                    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                  )}
                />
                <Btn
                  small
                  kind="soft"
                  icon="document-text"
                  label={`Download ${holderType} CSV`}
                  onPress={() => saveCsv(`breen-${holderType}-template.csv`, holderType === 'student' ? studentTemplateCsv() : staffTemplateCsv())}
                />
              </Row>

              <SectionTitle>3. Upload Excel (.xlsx) or CSV File</SectionTitle>
              <Btn icon="cloud-upload" label="Choose .xlsx or .csv File" onPress={pickFile} />
            </Card>

            <Card>
              <SectionTitle>Or Paste CSV / Spreadsheet Rows</SectionTitle>
              <Field
                label="Include header row on line 1"
                value={pasteText}
                onChangeText={setPasteText}
                multiline
                numberOfLines={6}
                placeholder="Admission Number,Full Name,Class,Stream,Breakfast,Lunch"
                style={{ minHeight: 110, textAlignVertical: 'top' }}
              />
              <Btn kind="soft" label="Parse Pasted Rows" onPress={loadFromPaste} />
            </Card>
          </>
        )}

        {step === 'mapping' && (
          <Card>
            <SectionTitle>Column Mapping · {fileName} ({rawRows.length} rows)</SectionTitle>
            <Text style={{ color: C.soft, fontSize: 12, marginBottom: 12 }}>
              Auto-detected columns are highlighted. Tap any header chip to adjust mapping before previewing.
            </Text>
            {fieldsForType.map((f) => (
              <View key={f} style={{ marginBottom: 12 }}>
                <Text style={{ fontWeight: '700', color: C.ink, marginBottom: 4 }}>{FIELD_LABELS[f]}</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                  <Chip label="(Ignore)" active={mapping[f] === null || mapping[f] === undefined} onPress={() => setMapping((m) => ({ ...m, [f]: null }))} />
                  {headers.map((h, idx) => (
                    <Chip key={`${f}-${idx}`} label={h || `Col ${idx + 1}`} active={mapping[f] === idx} onPress={() => setMapping((m) => ({ ...m, [f]: idx }))} />
                  ))}
                </ScrollView>
              </View>
            ))}
            <Row style={{ gap: 8, marginTop: 10 }}>
              <Btn kind="soft" label="Back" onPress={() => setStep('upload')} />
              <Btn label="Preview & Check Duplicates" loading={busy} onPress={buildPreview} />
            </Row>
          </Card>
        )}

        {step === 'preview' && (
          <>
            <Row style={{ flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
              <Stat label="Total Rows" value={String(previewRows.length)} icon="list" />
              <Stat label="Ready (New)" value={String(previewRows.filter((r) => r.errors.length === 0 && !r.duplicate).length)} icon="checkmark-circle" color={C.good} />
              <Stat label="Duplicates Found" value={String(previewRows.filter((r) => !!r.duplicate).length)} icon="copy" color={C.warn} />
              <Stat label="Validation Errors" value={String(previewRows.filter((r) => r.errors.length > 0).length)} icon="alert-circle" color={C.bad} />
            </Row>

            <Card style={{ marginBottom: 14 }}>
              <SectionTitle>Import Preview (First 100 rows shown)</SectionTitle>
              {previewRows.slice(0, 100).map((r, idx) => (
                <View key={idx} style={{ paddingVertical: 10, borderTopWidth: idx === 0 ? 0 : 1, borderTopColor: C.line }}>
                  <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                    <Text style={{ fontWeight: '700', color: C.ink }}>
                      Row {r.row_number}: {r.full_name || '(Missing Name)'} {r.member_no ? `(${r.member_no})` : ''}
                    </Text>
                    {r.errors.length > 0 ? (
                      <Badge label={r.errors.join(', ')} fg={C.bad} bg={C.badSoft} />
                    ) : r.duplicate ? (
                      <Badge label={`Duplicate of ${r.duplicate.existing_card_no}`} fg={C.warn} bg={C.warnSoft} />
                    ) : (
                      <Badge label="Ready" fg={C.good} bg={C.goodSoft} />
                    )}
                  </Row>
                  <Text style={{ fontSize: 12, color: C.soft, marginTop: 2 }}>
                    {holderType === 'student' ? `${r.class_name} ${r.stream}`.trim() : `${r.department} ${r.designation}`.trim()} ·
                    Breakfast: {r.has_breakfast ? 'Yes' : 'No'} · Lunch: {r.has_lunch ? 'Yes' : 'No'}
                  </Text>
                  {r.duplicate && (
                    <Row style={{ gap: 6, marginTop: 6 }}>
                      {(['skip', 'update'] as DuplicateResolution[]).map((res) => (
                        <Chip key={res} label={res === 'skip' ? 'Skip duplicate' : 'Update existing'} active={r.resolution === res} onPress={() => setResolution(idx, res)} />
                      ))}
                    </Row>
                  )}
                </View>
              ))}
              <Row style={{ gap: 8, marginTop: 14 }}>
                <Btn kind="soft" label="Adjust Mapping" onPress={() => setStep('mapping')} />
                <Btn label="Confirm & Import Batch" loading={busy} onPress={runImport} />
              </Row>
            </Card>
          </>
        )}

        {step === 'results' && summary && (
          <Card>
            <SectionTitle>Import Complete (Batch #{summary.batch_id})</SectionTitle>
            <Row style={{ flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
              <Stat label="Processed" value={String(summary.total)} icon="layers" />
              <Stat label="Created" value={String(summary.created)} icon="checkmark-circle" color={C.good} />
              <Stat label="Updated" value={String(summary.updated)} icon="refresh" />
              <Stat label="Skipped" value={String(summary.skipped)} icon="remove-circle" color={C.warn} />
              <Stat label="Errors" value={String(summary.errors)} icon="alert-circle" color={C.bad} />
            </Row>
            <Btn label="Import Another File" onPress={() => { setStep('upload'); setSummary(null); setPreviewRows([]); }} />
          </Card>
        )}
      </ScrollView>
    </Screen>
  );
}
