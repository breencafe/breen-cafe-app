import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api, type NewOrder } from '@/lib/api';
import { OutboxItem, discardItem, makeItem, mergeAfterSync, parseStored, retryItem, syncAll } from '@/lib/outbox';
import { useAuth } from './Auth';
import { useNetwork } from './Network';

export type OutboxSyncState = 'idle' | 'syncing' | 'backoff' | 'error';

interface OutboxCtx {
  items: OutboxItem[];
  pending: number;
  failed: number;
  syncing: boolean;
  syncState: OutboxSyncState;
  lastError: string | null;
  lastSent: { count: number; at: number } | null;
  /** Save an order on this phone. `ref` is the same reference used for the first (failed) attempt, if there was one. */
  enqueue: (order: NewOrder, total: number, summary: string, ref?: string) => OutboxItem;
  syncNow: (force?: boolean) => Promise<void>;
  retry: (id: string) => void;
  discard: (id: string) => void;
}
const Ctx = createContext<OutboxCtx>({
  items: [], pending: 0, failed: 0, syncing: false, syncState: 'idle', lastError: null, lastSent: null,
  enqueue: () => { throw new Error('Outbox is not ready'); }, syncNow: async () => {}, retry: () => {}, discard: () => {},
});
export const useOutbox = () => useContext(Ctx);

const KEY = (userId: string) => `outbox:v1:${userId}`;

async function withCrossTabLock(lockName: string, fn: () => Promise<void>): Promise<void> {
  if (Platform.OS === 'web' && typeof navigator !== 'undefined' && 'locks' in navigator) {
    const locks = (navigator as unknown as { locks: { request: (name: string, opts: { ifAvailable: boolean }, cb: (lock: unknown) => Promise<void>) => Promise<void> } }).locks;
    await locks.request(lockName, { ifAvailable: true }, async (lock) => {
      if (!lock) return;
      await fn();
    });
    return;
  }
  await fn();
}

/**
 * Orders taken while the internet is down are kept on the phone (they survive closing the app) and sent automatically,
 * oldest first, as soon as the connection is back. Each carries a unique reference, so a repeated send never doubles an order.
 */
export function OutboxProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const { online } = useNetwork();
  const uid = user?.id ?? null;
  const [items, setItems] = useState<OutboxItem[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);
  const [lastSent, setLastSent] = useState<{ count: number; at: number } | null>(null);
  const ref = useRef<OutboxItem[]>([]);
  const busy = useRef(false);
  const owner = useRef<string | null>(null);

  const commit = useCallback(async (next: OutboxItem[]) => {
    ref.current = next; setItems(next);
    const id = owner.current;
    if (!id) return;
    try {
      if (next.length) await AsyncStorage.setItem(KEY(id), JSON.stringify(next));
      else await AsyncStorage.removeItem(KEY(id));
    } catch { /* ignore storage quota error */ }
  }, []);

  // load this person's saved orders when they sign in
  useEffect(() => {
    owner.current = uid; ref.current = []; setItems([]); setLastError(null);
    if (!uid) return;
    let alive = true;
    AsyncStorage.getItem(KEY(uid)).then((raw) => {
      if (alive && owner.current === uid) {
        const loaded = parseStored(raw, uid);
        ref.current = loaded;
        setItems(loaded);
      }
    }).catch(() => {});
    return () => { alive = false; };
  }, [uid]);

  const syncNow = useCallback(async (force = false) => {
    if (busy.current || !owner.current) return;
    const snapshot = ref.current;
    if (!snapshot.some((i) => i.status === 'pending')) return;
    busy.current = true; setSyncing(true);
    try {
      await withCrossTabLock(`breen:outbox:${owner.current}`, async () => {
        const currentSnapshot = ref.current;
        if (!currentSnapshot.some((i) => i.status === 'pending')) return;
        const res = await syncAll(currentSnapshot, (order, r) => api.sendOrder(order, r), Date.now(), force);
        await commit(mergeAfterSync(currentSnapshot, res.items, ref.current));
        if (res.sent > 0) {
          setLastSent({ count: res.sent, at: Date.now() });
          setLastError(null);
        } else if (res.lastError) {
          setLastError(res.lastError);
        }
      });
    } finally { busy.current = false; setSyncing(false); }
  }, [commit]);

  const pending = items.filter((i) => i.status === 'pending').length;
  const failed = items.length - pending;
  const inBackoff = items.some((i) => i.status === 'pending' && !!i.nextRetryAt && i.nextRetryAt > Date.now());
  const syncState: OutboxSyncState = syncing ? 'syncing' : failed > 0 ? 'error' : inBackoff ? 'backoff' : 'idle';

  // send as soon as we are online, then poll with backoff awareness
  useEffect(() => {
    if (!online || pending === 0 || !uid) return;
    void syncNow(false);
    const id = setInterval(() => { void syncNow(false); }, 10_000);
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') void syncNow(true); });
    return () => { clearInterval(id); sub.remove(); };
  }, [online, pending, uid, syncNow]);

  const enqueue = useCallback((order: NewOrder, total: number, summary: string, r?: string) => {
    if (!owner.current) throw new Error('Please sign in again');
    const it = makeItem(owner.current, order, total, summary, Date.now(), r);
    commit([...ref.current, it]);
    return it;
  }, [commit]);

  const value = useMemo<OutboxCtx>(() => ({
    items, pending, failed, syncing, syncState, lastError, lastSent, enqueue, syncNow,
    retry: (id) => { commit(retryItem(ref.current, id)); void syncNow(true); },
    discard: (id) => commit(discardItem(ref.current, id)),
  }), [items, pending, failed, syncing, syncState, lastError, lastSent, enqueue, syncNow, commit]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
