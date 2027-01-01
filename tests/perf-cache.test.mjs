import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAmapClient, clearProbeCache, probeTransitEntries } from '../server/probe.mjs';

// 并行+缓存回归：POI 缓存命中不计真实调用；驾车 tmcs 永不缓存；步行并行且顺序确定。
test('place/* 缓存命中不计 apiCalls，direction/driving 永不缓存', async () => {
  clearProbeCache();
  let fetches = 0;
  const orig = globalThis.fetch;
  globalThis.fetch = async () => {
    fetches++;
    return { ok: true, json: async () => ({ status: '1', infocode: '10000', pois: [] }) };
  };
  try {
    const client = createAmapClient('test-key');
    await client.request('place/around', { location: '119.95,31.77', radius: 600 }, '锚点');
    await client.request('place/around', { radius: 600, location: '119.95,31.77' }, '锚点(缓存)');
    assert.equal(fetches, 1);
    assert.equal(client.getCallCount(), 1);
    assert.equal(client.getCacheHits(), 1);
    await client.request('direction/driving', { origin: 'a', destination: 'b', extensions: 'all' }, '驾车tmcs');
    await client.request('direction/driving', { origin: 'a', destination: 'b', extensions: 'all' }, '驾车tmcs2');
    assert.equal(fetches, 3, 'tmcs 实时路况两次都必须真请求');
    assert.equal(client.getCallCount(), 3);
  } finally {
    globalThis.fetch = orig;
    clearProbeCache();
  }
});

test('步行路径并行执行且 entries 顺序与锚点一致', async () => {
  clearProbeCache();
  const shop = { name: '测试店', location: '119.955988,31.777375', lng: 119.955988, lat: 31.777375 };
  let inFlight = 0;
  let maxInFlight = 0;
  const client = {
    async request(endpoint, params) {
      if (endpoint === 'place/around') {
        return { status: '1', pois: [
          { id: 'a1', name: '北地铁口', typecode: '150501', type: '地铁站出入口', location: '119.955988,31.781000' },
          { id: 'a2', name: '南公交站', typecode: '150700', type: '公交车站', location: '119.955988,31.773800' },
          { id: 'a3', name: '东停车场', typecode: '150900', type: '停车场', location: '119.960500,31.777375' }
        ] };
      }
      inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 60));
      inFlight--;
      return { status: '1', route: { paths: [{ distance: '400', duration: '300', steps: [
        { instruction: '向南步行', road: '测试路', distance: '400', duration: '300', polyline: `${params.origin};${shop.location}` }
      ] }] } };
    }
  };
  const t0 = Date.now();
  const { entries, walkingRoutes } = await probeTransitEntries(client, shop);
  const elapsed = Date.now() - t0;
  assert.equal(entries.length, 3);
  assert.ok(entries.every((e) => e && e.walkMin === 5));
  assert.equal(walkingRoutes.length, 3);
  assert.ok(maxInFlight >= 2, `步行应并行，maxInFlight=${maxInFlight}`);
  assert.ok(elapsed < 170, `3 条 60ms 步行并行应远低于串行 180ms，实际 ${elapsed}ms`);
});

import { TokenBucketPacer } from '../server/probe.mjs';

test('令牌桶突发 3 同发、第 4 个等回填', async () => {
  const pacer = new TokenBucketPacer(120, 3);
  const t0 = Date.now();
  await Promise.all([pacer.acquire(), pacer.acquire(), pacer.acquire()]);
  assert.ok(Date.now() - t0 < 60, '前 3 个应同发');
  await pacer.acquire();
  assert.ok(Date.now() - t0 >= 100, '第 4 个应等约一个回填间隔');
});

test('步行路径 5 分钟缓存，驾车 tmcs 永不缓存', async () => {
  clearProbeCache();
  let fetches = 0;
  const orig = globalThis.fetch;
  globalThis.fetch = async () => {
    fetches++;
    return { ok: true, json: async () => ({ status: '1', infocode: '10000', route: { paths: [] } }) };
  };
  try {
    const client = createAmapClient('test-key');
    await client.request('direction/walking', { origin: 'a', destination: 'b' }, '步行');
    await client.request('direction/walking', { origin: 'a', destination: 'b' }, '步行(缓存)');
    assert.equal(fetches, 1);
    assert.equal(client.getCacheHits(), 1);
  } finally {
    globalThis.fetch = orig;
    clearProbeCache();
  }
});

test('排队等令牌时取消不占令牌，后面的人不用多等一轮', async () => {
  const pacer = new TokenBucketPacer(180, 1);
  await pacer.acquire();
  const controller = new AbortController();
  const t0 = Date.now();
  const cancelled = pacer.acquire(controller.signal);
  setTimeout(() => controller.abort(), 30);
  await assert.rejects(cancelled, (err) => err.name === 'AbortError');
  await pacer.acquire();
  const elapsed = Date.now() - t0;
  assert.ok(elapsed >= 150 && elapsed < 320, `取消的那份不该占令牌，实际等了 ${elapsed}ms`);
});

test('探店中途取消后不再重试高德请求', async () => {
  clearProbeCache();
  let fetches = 0;
  const orig = globalThis.fetch;
  const controller = new AbortController();
  globalThis.fetch = (url, opts) => {
    fetches++;
    setTimeout(() => controller.abort(), 10);
    return new Promise((resolve, reject) => {
      opts.signal.addEventListener('abort', () => reject(opts.signal.reason), { once: true });
    });
  };
  try {
    const client = createAmapClient('test-key', { signal: controller.signal });
    await assert.rejects(
      client.request('direction/driving', { origin: 'a', destination: 'b' }, '驾车tmcs'),
      (err) => err.name === 'AbortError'
    );
    assert.equal(fetches, 1, '取消后重试只会继续占限流额度');
  } finally {
    globalThis.fetch = orig;
    clearProbeCache();
  }
});

test('无丑预览真实场景首帧、四场景预构建全缓存、深链不 TDZ、飞船星星十倍', async () => {
  const stage = await readFile(new URL('../src/stage3d.js', import.meta.url), 'utf8');
  const index = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(!stage.includes('previewWorld') && !stage.includes('skeletonOnly'));
  assert.ok(!index.includes('stagePreview') && !index.includes('polarPreview'));
  assert.match(stage, /\['landscape', 'tower', 'spaceship', 'aurora'\]/);
  assert.match(stage, /background \? 14 : canvas\.style \? 48/);
  assert.ok(!stage.includes('wuxia.js'));
  assert.match(stage, /38000/);
  assert.ok(index.indexOf('let stageIdleHandle') < index.indexOf('choose(world, false)'));
});
