// 一点就出的本地缓存与预探队列（纯逻辑，不碰 DOM，方便单测）。
//
// 新鲜度口径：驾车 tmcs 是实时路况，分钟级就会变，所以 3 分钟内算新鲜、30 分钟内可先行展示并标注年龄，
// 而且点击命中缓存时界面必须标出数据是几分钟前探的、同时后台真刷新一次，
// 刷新回来裁决变了就更新。缓存是用来省等待的，旧路况标注年龄，实时结果回来就更新。
export const PROBE_CACHE_TTL_MS = 180_000;
export const PROBE_CACHE_STALE_MS = 30 * 60_000;

export function probeCacheKey({ keyword, city, scene, world }) {
  return JSON.stringify([String(city || '').trim().toLowerCase(), String(keyword || '').trim().toLowerCase(), scene, world]);
}

export function createProbeCache({ ttlMs = PROBE_CACHE_TTL_MS, staleMs = PROBE_CACHE_STALE_MS, now = () => Date.now(), maxEntries = 24 } = {}) {
  const store = new Map();
  return {
    set(key, payload, at = now()) {
      store.delete(key);
      if (store.size >= maxEntries) store.delete(store.keys().next().value);
      store.set(key, { payload, at });
    },
    // 旧结果只供明确标注年龄的先行展示，超过保留期后清掉。
    get(key) {
      const hit = store.get(key);
      if (!hit) return null;
      const ageMs = now() - hit.at;
      if (ageMs > staleMs) {
        store.delete(key);
        return null;
      }
      store.delete(key);
      store.set(key, hit);
      return { payload: hit.payload, at: hit.at, ageMs, fresh: ageMs <= ttlMs };
    },
    has(key) {
      return this.get(key)?.fresh === true;
    },
    clear() {
      store.clear();
    }
  };
}

// 数据年龄的人话说法，界面标注用
export function ageLabel(ageMs) {
  if (!Number.isFinite(ageMs) || ageMs < 20_000) return '刚刚';
  if (ageMs < 90_000) return '约 1 分钟前';
  return `约 ${Math.round(ageMs / 60_000)} 分钟前`;
}

// 裁决指纹：后台刷新回来只比关键结论，变了才值得提醒用户更新了
export function decisionFingerprint(payload) {
  const d = payload?.decision || {};
  const best = d.best || {};
  return [d.strategy, d.bestEntryId, d.flipMin, best.directDoorMin, best.walkEffectiveMin,
    best.tmcsCongestedM, d.selectedLandmark?.id || ''].join('|');
}

// 预探串行队列：同一时刻只发一个预探，免得和高德 3 QPS 令牌桶抢；
// 同 key 的重复预探直接合并到正在跑的那次，不重复烧配额。
export function createSerialQueue() {
  const pending = new Map();
  let chain = Promise.resolve();
  return {
    enqueue(key, task) {
      if (pending.has(key)) return pending.get(key);
      const run = chain.then(task, task);
      chain = run.catch(() => {});
      const tracked = run.finally(() => pending.delete(key));
      pending.set(key, tracked);
      return tracked;
    },
    has(key) {
      return pending.has(key);
    }
  };
}
