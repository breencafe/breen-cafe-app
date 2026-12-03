import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeLines, discardItem, isRetryable, makeItem, mergeAfterSync, newRef, parseStored, retryItem, syncAll, type OutboxItem, type SendFn } from '../outbox';
import type { NewOrder } from '../api';

const order = (n: number): NewOrder => ({ order_type: 'takeaway', items: [{ menu_item_id: n, quantity: 1 }] });
const item = (n: number): OutboxItem => makeItem('u1', order(n), 8000 * n, `1× Item ${n}`, 1000 + n, `ref-${n}`);
const netErr = () => Object.assign(new Error('Cannot reach the server'), { status: 0 });
const rejected = (msg: string) => Object.assign(new Error(msg), { status: 400 });

test('references look like v4 ids and do not repeat', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 2000; i++) {
    const r = newRef();
    assert.match(r, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    seen.add(r);
  }
  assert.equal(seen.size, 2000);
});

test('what counts as "try again later"', () => {
  assert.equal(isRetryable(netErr()), true);
  assert.equal(isRetryable(Object.assign(new Error('x'), { status: 503 })), true);
  assert.equal(isRetryable(Object.assign(new Error('x'), { status: 429 })), true);
  assert.equal(isRetryable(new Error('Network request failed')), true);
  assert.equal(isRetryable(new Error('Request timed out')), true);
  assert.equal(isRetryable(rejected('Soda is sold out')), false);
  assert.equal(isRetryable(Object.assign(new Error('Not allowed'), { status: 403 })), false);
});

test('everything is sent in order and the queue empties', async () => {
  const sentRefs: string[] = [];
  const r = await syncAll([item(1), item(2), item(3)], async (_o, ref) => { sentRefs.push(ref); return 100; });
  assert.deepEqual(sentRefs, ['ref-1', 'ref-2', 'ref-3']);
  assert.equal(r.sent, 3); assert.equal(r.items.length, 0); assert.equal(r.offline, false);
});

test('no signal: nothing is lost, the first order stops the run, attempts are counted', async () => {
  let calls = 0;
  const r = await syncAll([item(1), item(2)], async () => { calls += 1; throw netErr(); });
  assert.equal(calls, 1, 'does not hammer the network once it is down');
  assert.equal(r.sent, 0); assert.equal(r.offline, true);
  assert.deepEqual(r.items.map((i) => [i.id, i.status, i.attempts]), [['ref-1', 'pending', 1], ['ref-2', 'pending', 0]]);
});

test('a rejected order is marked failed with the reason, the others still go through', async () => {
  const r = await syncAll([item(1), item(2), item(3)], async (_o, ref) => { if (ref === 'ref-2') throw rejected('Soda is sold out'); return 1; });
  assert.equal(r.sent, 2); assert.equal(r.failed, 1);
  assert.equal(r.items.length, 1);
  assert.deepEqual([r.items[0].id, r.items[0].status, r.items[0].error], ['ref-2', 'failed', 'Soda is sold out']);
});

test('failed orders are not resent until someone retries them', async () => {
  const failed = { ...item(1), status: 'failed' as const, error: 'Soda is sold out' };
  let calls = 0;
  const first = await syncAll([failed, item(2)], async () => { calls += 1; return 1; });
  assert.equal(calls, 1, 'only the second order was sent');
  assert.deepEqual(first.items.map((i) => i.id), ['ref-1']);
  const again = retryItem(first.items, 'ref-1');
  assert.equal(again[0].status, 'pending'); assert.equal(again[0].error, undefined);
  const second = await syncAll(again, async () => { calls += 1; return 1; });
  assert.equal(calls, 2); assert.equal(second.items.length, 0);
});

test('a repeated send always carries the same reference, so the server can recognise it', async () => {
  const refs: string[] = [];
  let attempt = 0;
  const send = async (_o: NewOrder, ref: string) => { refs.push(ref); attempt += 1; if (attempt === 1) throw netErr(); return 7; };
  const a = await syncAll([item(1)], send);
  assert.equal(a.items.length, 1);
  assert.ok(a.items[0].nextRetryAt, 'a backoff time was recorded');
  const b = await syncAll(a.items, send, Date.now(), true);   // "sync now" ignores the backoff wait
  assert.equal(b.sent, 1); assert.equal(b.items.length, 0);
  assert.deepEqual(refs, ['ref-1', 'ref-1']);
});

test('discard removes exactly one order', () => {
  assert.deepEqual(discardItem([item(1), item(2)], 'ref-1').map((i) => i.id), ['ref-2']);
});

test('queue descriptions', () => {
  assert.equal(describeLines([{ name: 'Soda', qty: 2 }]), '2× Soda');
  assert.equal(describeLines([{ name: 'A', qty: 1 }, { name: 'B', qty: 1 }, { name: 'C', qty: 1 }, { name: 'D', qty: 4 }]), '1× A, 1× B, 1× C +1 more');
});

test('stored queues: only this login\'s valid orders are loaded, junk is ignored', () => {
  const mine = item(1); const theirs = { ...item(2), userId: 'u2' };
  assert.deepEqual(parseStored(JSON.stringify([mine, theirs, { nope: true }, null]), 'u1').map((i) => i.id), ['ref-1']);
  assert.deepEqual(parseStored('not json', 'u1'), []);
  assert.deepEqual(parseStored(null, 'u1'), []);
  assert.deepEqual(parseStored('{"a":1}', 'u1'), []);
});

/* ---------- v4.2: lost replies and actions taken while a send is running ---------- */

test('a reply lost after the server saved the order: the retry creates no second order', async () => {
  const created = new Map<string, number>();                 // reference -> order id (a server that recognises references)
  let nextId = 100; let dropReply = true;
  const send: SendFn = async (_order, ref) => {
    if (!created.has(ref)) created.set(ref, nextId++);       // the server saves it...
    if (dropReply) { dropReply = false; throw new Error('Network request failed'); }   // ...but the phone never hears back
    return created.get(ref)!;
  };
  const item = makeItem('u1', order(1), 5000, '1× Tea');
  const first = await syncAll([item], send, 1_000, true);
  assert.equal(first.items.length, 1, 'still queued: the phone cannot know it was saved');
  assert.equal(first.offline, true);
  const second = await syncAll(first.items, send, 10_000_000, true);
  assert.equal(second.items.length, 0, 'second try succeeds and empties the queue');
  assert.equal(created.size, 1, 'exactly one order exists on the server');
});

test('an order discarded while a send was running does not come back', () => {
  const a = makeItem('u1', order(1), 1000, 'a'); const b = makeItem('u1', order(1), 2000, 'b');
  const before = [a, b];
  const result = [{ ...a, status: 'failed' as const, error: 'sold out' }, b];      // run finished: a failed, b still waiting
  const current = [b];                                                            // the cashier discarded a meanwhile
  assert.deepEqual(mergeAfterSync(before, result, current).map((i) => i.id), [b.id]);
});

test('"Try again" pressed while a send was running is not undone by the run\'s result', () => {
  const a = { ...makeItem('u1', order(1), 1000, 'a'), status: 'failed' as const, error: 'x' };
  const before = [a];
  const result = [{ ...a, attempts: 2 }];                                         // stale view: still failed
  const current = retryItem(before, a.id);                                        // cashier pressed Try again
  const merged = mergeAfterSync(before, result, current);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].status, 'pending');
});

test('an order taken while a send was running is kept, and sent orders stay gone', () => {
  const a = makeItem('u1', order(1), 1000, 'a'); const fresh = makeItem('u1', order(1), 3000, 'new');
  const merged = mergeAfterSync([a], [], [a, fresh]);                              // a was sent (absent from result), fresh enqueued
  assert.deepEqual(merged.map((i) => i.id), [fresh.id]);
});
