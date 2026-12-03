import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { api } from '@/lib/api';
import { C } from '@/lib/theme';
import { dateTimeOf } from '@/lib/time';
import { usePolling } from '@/hooks/usePolling';
import { Badge, Btn, Card, ErrorBanner, Row, SectionTitle } from './ui';

/** Owner-only list of crashes reported by staff and customer phones. */
export function AppErrorsCard() {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<number | null>(null);
  const q = usePolling(() => (open ? api.appErrors(30) : Promise.resolve([])), 0, [open]);
  const rows = q.data ?? [];
  return (
    <Card>
      <SectionTitle right={<Btn small kind="ghost" label={open ? 'Hide' : 'Show'} onPress={() => setOpen((o) => !o)} />}>App problems</SectionTitle>
      <Text style={{ color: C.soft }}>Crashes reported from phones. If the same problem keeps appearing, send it to your developer.</Text>
      {open && (
        <View style={{ marginTop: 10 }}>
          {q.error && <ErrorBanner text={q.error} onRetry={() => q.refresh()} />}
          {!q.loading && rows.length === 0 && !q.error && <Text style={{ color: C.good, fontWeight: '700' }}>No problems reported.</Text>}
          {rows.map((e) => (
            <Pressable key={e.id} onPress={() => setExpanded(expanded === e.id ? null : e.id)} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.line }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text numberOfLines={expanded === e.id ? undefined : 1} style={{ flex: 1, color: C.ink, fontWeight: '600' }}>{e.message}</Text>
                <Badge label={e.platform || '?'} fg={C.soft} bg={C.mute} />
              </Row>
              <Text style={{ color: C.soft, fontSize: 12 }}>{dateTimeOf(e.at)} · v{e.app_version || '?'}{e.screen ? ` · ${e.screen}` : ''}</Text>
              {expanded === e.id && !!e.stack && <Text selectable style={{ color: C.soft, fontSize: 11, marginTop: 6 }}>{e.stack}</Text>}
            </Pressable>
          ))}
        </View>
      )}
    </Card>
  );
}
