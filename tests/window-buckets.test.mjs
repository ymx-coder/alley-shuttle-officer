import test from 'node:test';
import assert from 'node:assert/strict';
import { createWindowBuckets } from '../server/window-buckets.mjs';

test('rolling counters reserve bounded entries and reclaim expired ones', () => {
  assert.throws(() => createWindowBuckets({maxBuckets: 0}), RangeError);
  const store = createWindowBuckets({windowMs: 1000, maxBuckets: 2});
  assert.equal(store.take('desk-a', 2, 0).remaining, 1);
  assert.equal(store.take('desk-b', 2, 100).remaining, 1);
  assert.equal(store.take('desk-a', 2, 200).remaining, 0);
  assert.equal(store.size, 2);
  assert.equal(store.take('desk-c', 2, 300).allowed, false);
  assert.equal(store.size, 2);
  assert.equal(store.take('desk-a', 2, 400).allowed, false);
  assert.equal(store.take('desk-c', 2, 1100).remaining, 1);
  assert.equal(store.size, 2);
  assert.equal(store.take('desk-a', 2, 1150).remaining, 0);
  store.prune(2100);
  assert.equal(store.size, 1);
  store.prune(2150);
  assert.equal(store.size, 0);
});
