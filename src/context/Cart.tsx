import React, { createContext, useContext, useMemo, useState } from 'react';
import type { Discount, MenuItem, OrderType } from '@/lib/types';
import { orderTotals } from '@/lib/money';

export interface CartLine { item: MenuItem; qty: number; note: string }
interface CartCtx {
  lines: CartLine[];
  orderType: OrderType; setOrderType: (t: OrderType) => void;
  table: string; setTable: (v: string) => void;
  customerName: string; setCustomerName: (v: string) => void;
  phone: string; setPhone: (v: string) => void;
  address: string; setAddress: (v: string) => void;
  deliveryFee: string; setDeliveryFee: (v: string) => void;
  note: string; setNote: (v: string) => void;
  waiterId: string | null; setWaiterId: (v: string | null) => void;
  discount: Discount | null; setDiscount: (d: Discount | null) => void;
  add: (item: MenuItem) => void; dec: (id: number) => void; remove: (id: number) => void;
  setLineNote: (id: number, note: string) => void;
  clear: () => void;
  count: number;
  totals: ReturnType<typeof orderTotals>;
}
const Ctx = createContext<CartCtx>(null as unknown as CartCtx);
export const useCart = () => useContext(Ctx);

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [lines, setLines] = useState<CartLine[]>([]);
  const [orderType, setOrderType] = useState<OrderType>('dine_in');
  const [table, setTable] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [deliveryFee, setDeliveryFee] = useState('');
  const [note, setNote] = useState('');
  const [waiterId, setWaiterId] = useState<string | null>(null);
  const [discount, setDiscount] = useState<Discount | null>(null);

  const add = (item: MenuItem) => setLines((ls) => {
    const found = ls.find((l) => l.item.id === item.id);
    if (found) {
      const max = item.track_stock ? item.stock : 99;
      return ls.map((l) => (l.item.id === item.id ? { ...l, qty: Math.min(l.qty + 1, max) } : l));
    }
    return item.track_stock && item.stock < 1 ? ls : [...ls, { item, qty: 1, note: '' }];
  });
  const dec = (id: number) => setLines((ls) => ls.flatMap((l) => (l.item.id !== id ? [l] : l.qty > 1 ? [{ ...l, qty: l.qty - 1 }] : [])));
  const remove = (id: number) => setLines((ls) => ls.filter((l) => l.item.id !== id));
  const setLineNote = (id: number, n: string) => setLines((ls) => ls.map((l) => (l.item.id === id ? { ...l, note: n } : l)));
  const clear = () => {
    setLines([]); setTable(''); setCustomerName(''); setPhone(''); setAddress(''); setDeliveryFee('');
    setNote(''); setDiscount(null); setWaiterId(null);
  };

  const subtotal = lines.reduce((s, l) => s + l.item.price * l.qty, 0);
  const fee = Math.floor(Number(deliveryFee.replace(/[^0-9]/g, '')) || 0);
  const totals = useMemo(() => orderTotals(subtotal, discount, fee, orderType), [subtotal, discount, fee, orderType]);
  const count = lines.reduce((s, l) => s + l.qty, 0);

  const value: CartCtx = {
    lines, orderType, setOrderType, table, setTable, customerName, setCustomerName, phone, setPhone,
    address, setAddress, deliveryFee, setDeliveryFee, note, setNote, waiterId, setWaiterId, discount, setDiscount,
    add, dec, remove, setLineNote, clear, count, totals,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}