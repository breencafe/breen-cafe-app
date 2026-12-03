import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { fin } from '@/lib/financeApi';
import type { DocEntity, DocRow } from '@/lib/financeTypes';
import { openDocument, pickAndUpload } from '@/lib/docs';
import { dateTimeOf } from '@/lib/time';
import { C } from '@/lib/theme';
import { Btn, Card, ErrorBanner, Row, SectionTitle } from '@/components/ui';

/** Files attached to a record (scanned invoices, delivery notes, payment evidence). Stored privately; opened through a short-lived link. */
export function DocumentsCard({ entity, entityId, locationId, canUpload, title = 'Supporting documents', onChange }:
  { entity: DocEntity; entityId: string; locationId: number; canUpload: boolean; title?: string; onChange?: (count: number) => void }) {
  const [docs, setDocs] = useState<DocRow[] | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const load = useCallback(() => { fin.documents(entity, entityId).then((d) => { setDocs(d); onChange?.(d.length); }).catch((e) => setErr(e.message)); }, [entity, entityId, onChange]);
  useEffect(load, [load]);
  const upload = async () => {
    setBusy(true); setErr(null);
    try { await pickAndUpload(entity, entityId, locationId); load(); } catch (e) { setErr(e instanceof Error ? e.message : 'Upload failed'); } finally { setBusy(false); }
  };
  const open = (p: string) => openDocument(p).catch((e) => setErr(e instanceof Error ? e.message : 'Could not open the file'));
  return (
    <Card style={{ marginBottom: 12 }}>
      <SectionTitle>{title}</SectionTitle>
      {err && <ErrorBanner text={err} />}
      {docs && docs.length === 0 && <Text style={{ color: C.soft }}>Nothing attached yet.</Text>}
      {docs?.map((d) => (
        <Row key={d.id} style={{ justifyContent: 'space-between', paddingVertical: 6, borderTopWidth: 1, borderTopColor: C.line }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: C.brand, fontWeight: '700' }} onPress={() => open(d.storage_path)} numberOfLines={1}>{d.file_name}</Text>
            <Text style={{ color: C.faint, fontSize: 11 }}>{d.uploaded_by ?? 'Unknown'} · {dateTimeOf(d.uploaded_at)}</Text>
          </View>
          <Btn small kind="soft" icon="open-outline" label="Open" onPress={() => open(d.storage_path)} />
        </Row>
      ))}
      {canUpload && <View style={{ marginTop: 10 }}><Btn small kind="soft" icon="attach" label="Attach PDF or photo" loading={busy} onPress={upload} /></View>}
    </Card>
  );
}
