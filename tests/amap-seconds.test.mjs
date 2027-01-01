import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAmapClient, clearProbeCache, fetchMergedLandmarks, TokenBucketPacer } from '../server/probe.mjs';

test('地标合并一次检索分配到各拐角，冷探店少调用', async () => {
  const shop = { location: '119.975,31.78', lng: 119.975, lat: 31.78 };
  const corner = (lng) => ({
    inPoint: [lng, 31.781], cornerPoint: [lng, 31.78], outPoint: [lng + 0.001, 31.78],
    location: `${lng},31.78`, turn: '左转', distToShopM: 100
  });
  const entries = [
    { id: 'e1', corners: [corner(119.974), corner(119.976)], landmarks: [] },
    { id: 'e2', corners: [corner(119.973)], landmarks: [] }
  ];
  let calls = 0;
  const client = {
    async request(endpoint, params) {
      calls++;
      assert.equal(endpoint, 'place/around');
      assert.equal(params.location, shop.location);
      assert.ok(params.radius >= 150 && params.radius <= 900);
      return { pois: [
        { id: 'a', name: '便利店A', type: '购物', typecode: '060201', location: '119.9741,31.7801' },
        { id: 'b', name: '药房B', type: '医疗', typecode: '090601', location: '119.9761,31.7801' },
        { id: 'c', name: '银行C', type: '金融', typecode: '160101', location: '119.9731,31.7801' },
        { id: 'far', name: '远处店', type: '餐饮', typecode: '050000', location: '119.99,31.79' }
      ] };
    }
  };
  const res = await fetchMergedLandmarks(client, shop, entries);
  assert.equal(calls, 1);
  assert.equal(res.landmarkApiCalls, 1);
  assert.equal(entries[0].landmarks.length, 2);
  assert.equal(entries[1].landmarks.length, 1);
  assert.ok(entries.every((e) => e.landmarks.every((l) => l.id !== 'far')));
});

test('CUQPS 限流自适应降速并退避重试，不直接失败', async () => {
  clearProbeCache();
  let fetches = 0;
  const orig = globalThis.fetch;
  globalThis.fetch = async () => {
    fetches++;
    if (fetches === 1) {
      return { ok: true, json: async () => ({ status: '0', info: 'CUQPS_HAS_EXCEEDED_THE_LIMIT', infocode: '10021' }) };
    }
    return { ok: true, json: async () => ({ status: '1', infocode: '10000', pois: [] }) };
  };
  try {
    const client = createAmapClient('test-key');
    const json = await client.request('direction/driving', { origin: 'a', destination: 'b' }, '驾车');
    assert.equal(json.status, '1');
    assert.equal(fetches, 2);
  } finally {
    globalThis.fetch = orig;
    clearProbeCache();
  }
});

test('令牌桶 slowDown 升间隔', () => {
  const pacer = new TokenBucketPacer(180, 4);
  pacer.slowDown(340);
  assert.equal(pacer.minIntervalMs, 340);
  pacer.slowDown(200);
  assert.equal(pacer.minIntervalMs, 340, '只升不降');
});

test('函数迁 hkg1、预连接高德、SW v9', async () => {
  const vercel = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.deepEqual(vercel.regions, ['hkg1']);
  const index = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(index, /rel="preconnect" href="https:\/\/webapi\.amap\.com"/);
  assert.match(index, /rel="preconnect" href="https:\/\/restapi\.amap\.com"/);
  assert.match(index, /webrd01\.is\.autonavi\.com/);
  const sw = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  assert.match(sw, /alley-v49/);
});
