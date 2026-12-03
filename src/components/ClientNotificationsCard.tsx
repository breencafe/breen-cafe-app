import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '@/context/Auth';
import { ugx } from '@/lib/money';
import { C, PAY_COLOR, STATUS_COLOR } from '@/lib/theme';
import { timeOf } from '@/lib/time';
import type { Order } from '@/lib/types';
import { Badge, Card, Row, SectionTitle } from './ui';

/**
 * In-app notifications & receipts feed for customers:
 * shows recent receipts, order status updates, staff notes, and cafe announcements.
 */
export function ClientNotificationsCard({
  orders,
  onOpenOrder,
}: {
  orders: Order[];
  onOpenOrder: (orderId: number) => void;
}) {
  const { settings } = useAuth();
  const recent = orders.slice(0, 3);
  if (recent.length === 0 && !settings.receipt_footer && !settings.cafe_phone) return null;

  return (
    <Card style={{ marginBottom: 14 }}>
      <Row style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <Row style={{ alignItems: 'center', gap: 8 }}>
          <View
            style={{
              width: 32,
              height: 32,
              borderRadius: 10,
              backgroundColor: C.brandSoft,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Ionicons name="notifications-outline" size={18} color={C.brand} />
          </View>
          <SectionTitle>Receipts &amp; important notices</SectionTitle>
        </Row>
        {recent.length > 0 && <Badge label={`${recent.length} recent`} fg={C.brand} bg={C.brandSoft} />}
      </Row>

      {recent.map((o, idx) => {
        const st = STATUS_COLOR[o.status];
        const ps = PAY_COLOR[o.payment_status];
        return (
          <Pressable
            key={o.id}
            onPress={() => onOpenOrder(o.id)}
            style={({ pressed }) => ({
              paddingVertical: 10,
              borderTopWidth: idx === 0 ? 0 : 1,
              borderTopColor: C.line,
              opacity: pressed ? 0.75 : 1,
            })}
          >
            <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ fontWeight: '700', color: C.ink }}>
                Receipt {o.number} · {ugx(o.total)}
              </Text>
              <Text style={{ color: C.soft, fontSize: 12 }}>{timeOf(o.created_at)}</Text>
            </Row>
            <Row style={{ flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
              <Badge label={st.label} fg={st.fg} bg={st.bg} />
              <Badge label={ps.label} fg={ps.fg} bg={ps.bg} />
            </Row>
            {!!o.note && (
              <Text style={{ color: C.warn, fontSize: 12, marginTop: 4 }}>
                Note: {o.note}
              </Text>
            )}
            <Text style={{ color: C.brand, fontSize: 12, fontWeight: '600', marginTop: 4 }}>
              Tap to view, print, or download receipt →
            </Text>
          </Pressable>
        );
      })}

      {(!!settings.receipt_footer || !!settings.cafe_phone) && (
        <View
          style={{
            marginTop: 8,
            paddingTop: 8,
            borderTopWidth: 1,
            borderTopColor: C.line,
            gap: 2,
          }}
        >
          <Text style={{ fontSize: 11, fontWeight: '700', color: C.soft }}>
            CAFE COMMUNICATION
          </Text>
          {!!settings.receipt_footer && (
            <Text style={{ fontSize: 12, color: C.ink }}>{settings.receipt_footer}</Text>
          )}
          {!!settings.cafe_phone && (
            <Text style={{ fontSize: 12, color: C.soft }}>
              Support / Orders: {settings.cafe_phone}
            </Text>
          )}
        </View>
      )}
    </Card>
  );
}
