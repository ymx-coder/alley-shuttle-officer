// A bounded collection of rolling-window counters for ordinary request accounting.
// Existing counters keep their history at capacity; expired counters make room
// for new entries. The caller chooses the window and maximum number of entries.
export function createWindowBuckets({ windowMs = 60_000, maxBuckets = 4096 } = {}) {
  if (!Number.isFinite(windowMs) || windowMs <= 0 || !Number.isInteger(maxBuckets) || maxBuckets < 1) {
    throw new RangeError('windowMs and maxBuckets must be positive');
  }
  const buckets = new Map();
  const secondsLeft = (age) => Math.max(1, Math.ceil((windowMs - age) / 1000));
  return {
    get size() { return buckets.size; },
    prune(now = performance.now()) {
      for (const [key, times] of buckets) {
        const alive = times.filter(ts => now - ts < windowMs);
        if (alive.length === 0) buckets.delete(key);
        else buckets.set(key, alive);
      }
    },
    take(key, limit, now = performance.now()) {
      let times = buckets.get(key);
      if (!times && buckets.size >= maxBuckets) {
        // Accepted counters are ordered by most recent observation; drop an
        // expired oldest counter only when a new entry actually needs space.
        const [oldestKey, oldestTimes] = buckets.entries().next().value;
        const age = now - oldestTimes[oldestTimes.length - 1];
        if (age < windowMs) {
          return { allowed: false, remaining: 0, resetSec: secondsLeft(age) };
        }
        buckets.delete(oldestKey);
      }
      times = (times || []).filter(ts => now - ts < windowMs);
      if (times.length >= limit) {
        buckets.set(key, times);
        return { allowed: false, remaining: 0, resetSec: secondsLeft(now - times[0]) };
      }
      times.push(now);
      buckets.delete(key);
      buckets.set(key, times);
      return { allowed: true, remaining: limit - times.length, resetSec: Math.ceil(windowMs / 1000) };
    }
  };
}
