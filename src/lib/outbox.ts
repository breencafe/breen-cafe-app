/**
 * Offline order queue, pure logic (no React, no storage) so it can be unit tested.
 * An order is saved with a unique reference. Sending it again with the same reference can never create a second order.
 */
import type { NewOrder } from './api';

export type OutboxStatus = 'pending' | 'failed';

export interface OutboxItem {
  id: string;                 // the unique reference sent to the server
  userId: string;             // only this person's phone login can send it
  savedAt: number;            // phone clock, for display only
  order: NewOrder;
  total: number;
  summary: string;            // e.g. "2× All Foods + Beef, 1× Soda"
  status: OutboxStatus;
  attempts: number;
  nextRetryAt?: number;       // epoch ms for exponential backoff
  lastAttemptAt?: number;
  conflict?: boolean;
  error?: string;
}

export type SendFn = (order: NewOrder, ref: string) => Promise<number>;

/** A random v4-style id. Collisions are not a practical concern; the server also scopes it to the signed-in user. */
export function newRef(rand: () => number = Math.random): string {
  const hex = (n: number) => Array.from({ length: n }, () => Math.floor(rand() * 16).toString(16)).join('');
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${(8 + Math.floor(rand() * 4)).toString(16)}${hex(3)}-${hex(12)}`;
}

/** Exponential backoff in ms: 5s, 10s, 20s, 40s, 80s, capped at 5 minutes. */
export function nextBackoffMs(attempts: number): number {
  const exp = Math.max(0, Math.min(attempts - 1, 6));
  return Math.min(300_000, 5_000 * Math.pow(2, exp));
}

/** Detects conflict errors (duplicate key, stock shortage, price mismatch). */
export function isConflictError(e: unknown): boolean {
  const status = (e as { status?: number } | null)?.status;
  if (status === 409) return true;
  const msg = e instanceof Error ? e.message : String(e ?? '');
  return /23505|duplicate|already exists|insufficient stock|sold out|conflict/i.test(msg);
}

/** Problems that go away when the connection or server recovers (retry later), as opposed to a real rejection (fix the order). */
export function isRetryable(e: unknown): boolean {
  const status = (e as { status?: number } | null)?.status;
  if (status === 0 || status === 408 || status === 429 || (typeof status === 'number' && status >= 500)) return true;
  const msg = e instanceof Error ? e.message : String(e ?? '');
  return /network|failed to fetch|fetch failed|timeout|timed out|offline|connection/i.test(msg);
}

export function isDueForSync(item: OutboxItem, now = Date.now(), force = false): boolean {
  if (item.status !== 'pending') return false;
  if (force || !item.nextRetryAt) return true;
  return now >= item.nextRetryAt;
}

export function makeItem(userId: string, order: NewOrder, total: number, summary: string, now = Date.now(), ref = newRef()): OutboxItem {
  return { id: ref, userId, savedAt: now, order, total, summary, status: 'pending', attempts: 0 };
}

export interface SyncResult { items: OutboxItem[]; sent: number; failed: number; offline: boolean; lastError?: string }

/**
 * Sends pending orders one at a time, oldest first.
 *  - sent: removed from the queue
 *  - retryable problem (no signal, server busy): stop here, record exponential backoff, try again later
 *  - real rejection (for example an item sold out): that order is marked failed with the reason, the rest carry on
 * Orders already marked failed are left alone until the person retries or discards them.
 */
export async function syncAll(items: OutboxItem[], send: SendFn, now = Date.now(), force = false): Promise<SyncResult> {
  const out: OutboxItem[] = [];
  let sent = 0; let failed = 0; let offline = false; let lastError: string | undefined;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (offline || it.status === 'failed' || !isDueForSync(it, now, force)) {
      out.push(it);
      continue;
    }
    try {
      await send(it.order, it.id);
      sent += 1;                                    // done: not kept
    } catch (e) {
      const attempts = it.attempts + 1;
      const errMsg = e instanceof Error ? e.message : 'The order was rejected';
      lastError = errMsg;
      if (isRetryable(e)) {
        offline = true;
        out.push({
          ...it,
          attempts,
          lastAttemptAt: now,
          nextRetryAt: now + nextBackoffMs(attempts),
          error: errMsg,
        });
      } else {
        failed += 1;
        out.push({
          ...it,
          attempts,
          lastAttemptAt: now,
          nextRetryAt: undefined,
          conflict: isConflictError(e),
          status: 'failed',
          error: errMsg,
        });
      }
    }
  }
  return { items: out, sent, failed, offline, lastError };
}

/**
 * Combines the outcome of a send run with what the person did while it was running.
 * A run can take a while on a bad connection, and during it the cashier may discard an order, press "Try again" on
 * another, or take a new order. Writing the run's result back unchanged would undo those actions: a discarded order
 * that failed again would reappear, and a "Try again" would be flipped back to "failed".
 *   before  - the queue the run started with
 *   result  - what syncAll returned for it (sent orders are absent)
 *   current - the queue right now
 */
export function mergeAfterSync(before: OutboxItem[], result: OutboxItem[], current: OutboxItem[]): OutboxItem[] {
  const beforeById = new Map(before.map((i) => [i.id, i]));
  const currentById = new Map(current.map((i) => [i.id, i]));
  const out: OutboxItem[] = [];
  for (const r of result) {
    const now = currentById.get(r.id);
    if (!now) continue;                                          // discarded while sending: stays discarded
    const was = beforeById.get(r.id);
    out.push(was && now !== was ? now : r);                      // changed by the person while sending (e.g. Try again): their change wins
  }
  const seen = new Set(result.map((i) => i.id));
  for (const c of current) if (!beforeById.has(c.id) && !seen.has(c.id)) out.push(c);   // taken while sending
  return out;
}

/** Put a failed order back in the queue to be sent again immediately. */
export const retryItem = (items: OutboxItem[], id: string): OutboxItem[] =>
  items.map((i) => (i.id === id ? { ...i, status: 'pending' as const, nextRetryAt: undefined, conflict: false, error: undefined } : i));

export const discardItem = (items: OutboxItem[], id: string): OutboxItem[] => items.filter((i) => i.id !== id);

/** Short description of an order's lines for the queue list. */
export const describeLines = (lines: { name: string; qty: number }[], max = 3): string => {
  const shown = lines.slice(0, max).map((l) => `${l.qty}× ${l.name}`).join(', ');
  return lines.length > max ? `${shown} +${lines.length - max} more` : shown;
};

export const parseStored = (raw: string | null, userId: string): OutboxItem[] => {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    if (!Array.isArray(v)) return [];
    return v.filter((i): i is OutboxItem => !!i && typeof i === 'object' && typeof (i as OutboxItem).id === 'string'
      && (i as OutboxItem).userId === userId && Array.isArray((i as OutboxItem).order?.items));
  } catch { return []; }
};

/** JSON with object keys sorted at every depth (an array replacer would silently drop nested keys). */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map((x) => canonicalJson(x === undefined ? null : x)).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

/** Deterministic FNV-1a payload fingerprint for client-side idempotency conflict detection. */
export function payloadHash(order: NewOrder): string {
  const canonical = canonicalJson(order);
  let h = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i++) {
    h ^= canonical.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
