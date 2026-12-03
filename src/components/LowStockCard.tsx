import React from 'react';
import { Text, View } from 'react-native';
import { lowStockItems } from '@/lib/api';
import { C } from '@/lib/theme';
import { useAuth } from '@/context/Auth';
import { usePolling } from '@/hooks/usePolling';
import { Badge, Card, ErrorBanner, Row, SectionTitle } from './ui';

/** Menu items at or below the alert level, per branch. Hidden when everything is stocked. */
export function LowStockCard({ threshold = 5 }: { threshold?: number }) {
  const { locations } = useAuth();
  const q = usePolling(() => lowStockItems(null, threshold), 30000, [threshold]);
  const rows = q.data ?? [];
  const branchName = (id: number | null) => (id == null ? '' : locations.find((l) => l.id === id)?.name ?? '');
  if (q.error) return <ErrorBanner text={q.error} onRetry={() => q.refresh(true)} />;
  if (rows.length === 0) return null;
  return (
    <Card style={{ borderColor: C.warn, marginBottom: 12 }}>
      <SectionTitle right={<Badge label={`${rows.length} low`} fg={C.warn} bg={C.warnSoft} />}>Menu items running low</SectionTitle>
      {rows.slice(0, 12).map((r) => (
        <Row key={`${r.menu_item_id}-${r.location_id ?? 'all'}`} style={{ justifyContent: 'space-between', paddingVertical: 6, borderTopWidth: 1, borderTopColor: C.line }}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: C.ink, fontWeight: '700' }}>{r.name}</Text>
            <Text style={{ color: C.soft, fontSize: 12 }}>{r.category}{branchName(r.location_id) ? ` · ${branchName(r.location_id)}` : ''}</Text>
          </View>
          <Text style={{ fontWeight: '800', color: r.stock <= 0 ? C.bad : C.warn }}>{r.stock <= 0 ? 'Sold out' : `${r.stock} left`}</Text>
        </Row>
      ))}
      {rows.length > 12 && <Text style={{ color: C.soft, marginTop: 6 }}>and {rows.length - 12} more</Text>}
    </Card>
  );
}
