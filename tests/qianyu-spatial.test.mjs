import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { decide, validateDecision, pointInPolygon } from '../src/core.js';
import { decideBaselineB } from '../eval/baseline.mjs';
import { crossCheckQianyu } from '../server/qianyu-rest.mjs';
import { fetchQianyuSpatial, getQianyuTask, _resetSpatialCacheForTests, _spatialCacheStatsForTests, SPATIAL_CACHE_TTL } from '../server/qianyu-spatial.mjs';
import { createAppServer } from '../server/index.mjs';

const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const entry = (over = {}) => ({
  id: 'e1', name: '北口', location: '119.95,31.77', walkMin: 5, walkM: 360,
  driveTested: true, driveMin: 4, driveM: 600, detourM: 240,
  tmcsCongestedM: 0, tmcsUnknownM: 0, landmarks: [], corners: [], ...over
});

test('S03 空步行：驾车已实测时卡面不自相矛盾', () => {
  const e = entry({ walkMin: null, walkM: null, driveMin: 1.4, tmcsUnknownM: 169 });
  const d = decide([e], 'day');
  assert.equal(d.strategy, 'taxi_to_door');
  assert.match(d.card, /步行路径未测得/);
  assert.doesNotMatch(d.card, /仅测步行|未发驾车|-- 分钟/);
  assert.equal(validateDecision(d, [e]).ok, true);
  const b = decideBaselineB([e], 'day');
  assert.equal(b.strategy, 'taxi_to_door');
  assert.doesNotMatch(b.card, /--/);
});

test('双空入口 NO_VALID_ENTRY，不包装推荐', () => {
  const e = entry({ walkMin: null, walkM: null, driveTested: false, driveMin: null });
  const d = decide([e], 'night');
  assert.equal(d.strategy, 'NO_VALID_ENTRY');
  assert.equal(d.best, null);
});

test('/api/decide 空步行不 400', async () => {
  const server = createAppServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/api/decide`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scene: 'day', world: 'aurora',
        shop: { name: '青果巷', location: '119.955,31.775' },
        entries: [entry({ walkMin: null, walkM: null, driveMin: 1.4 })]
      })
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.decision.strategy, 'taxi_to_door');
    assert.doesNotMatch(body.decision.card, /未发驾车/);
  } finally { server.close(); }
});

test('千舆交叉核验实际使用返回数据 + traceId 结构', () => {
  const cc = crossCheckQianyu({
    shop: { location: '119.95,31.77' },
    entries: [{ walkMin: 7.5 }],
    textSearchData: { pois: [{ name: '银丝面馆', location: '119.9501,31.7701' }] },
    directionData: { paths: [{ duration: 420, distance: 500 }] }
  });
  assert.equal(cc.shopMatched, true);
  assert.equal(cc.directionWalkMin, 7);
  assert.equal(cc.consistent, true);
  assert.match(cc.note, /同店互证/);
});

test('等时圈入极光透镜不确定性', () => {
  const poly = [[119.94, 31.76], [119.96, 31.76], [119.96, 31.78], [119.94, 31.78]];
  assert.equal(pointInPolygon('119.95,31.77', poly), true);
  assert.equal(pointInPolygon('120.05,31.77', poly), false);
  const spatial = { isochrone: { status: 'ok', taskId: 'at1-x', summary: { polygon: poly, areaKm2: 3.2, travelTimeMinutes: 10 } } };
  const inside = entry({ id: 'in', location: '119.95,31.77' });
  const outside = entry({ id: 'out', name: '远口', location: '120.05,31.77', walkMin: 5.2 });
  const d = decide([inside, outside], 'day', null, { world: 'aurora', spatial });
  const byId = Object.fromEntries(d.entrances.map((e) => [e.id, e]));
  assert.equal(byId.in.isochroneCovered, true);
  assert.equal(byId.out.isochroneCovered, false);
  assert.ok(byId.in.uncertaintyMin < byId.out.uncertaintyMin);
  assert.match(d.lensRationale, /等时圈/);
  assert.ok(d.evidenceChain.some((x) => x.step === 'spatial'));
});

test('pending 短缓存 + 续查回写升级 6 小时', async () => {
  _resetSpatialCacheForTests();
  let finished = false;
  const client = {
    configured: true,
    submitIsochrone: async () => ({ ok: true, data: { taskId: 'at1-iso', taskType: 'ISOCHRONE' }, traceId: 'tr-iso' }),
    submitTrafficProfile: async () => ({ ok: true, data: { taskId: 'at1-prof', taskType: 'TRAFFIC_PROFILE' }, traceId: 'tr-prof' }),
    taskStatus: async () => ({ ok: true, data: { status: finished ? 2 : 1, percent: finished ? 100 : 40 } }),
    taskResult: async (taskId) => ({
      ok: true, traceId: `tr-${taskId}`,
      data: taskId === 'at1-iso'
        ? { polygon: '119.94,31.76;119.96,31.76;119.96,31.78;119.94,31.78' }
        : { 总览: { 总设备数: 12345 } }
    })
  };
  const shop = { location: '119.95,31.77' };
  const v1 = await fetchQianyuSpatial({ shop, client, deadlineMs: 10, intervalMs: 1 });
  assert.equal(v1.status, 'pending');
  let stats = _spatialCacheStatsForTests();
  assert.equal(stats.entries[0].ttlMs, SPATIAL_CACHE_TTL.pending);
  finished = true;
  const r1 = await getQianyuTask({ taskId: 'at1-iso', taskType: 'ISOCHRONE', client });
  assert.equal(r1.status, 'ok');
  assert.equal(r1.cacheUpdated, true);
  const r2 = await getQianyuTask({ taskId: 'at1-prof', taskType: 'TRAFFIC_PROFILE', client });
  assert.equal(r2.cacheUpdated, true);
  stats = _spatialCacheStatsForTests();
  assert.equal(stats.entries[0].ttlMs, SPATIAL_CACHE_TTL.ok);
  const v2 = await fetchQianyuSpatial({ shop, client, deadlineMs: 10, intervalMs: 1 });
  assert.equal(v2.cached, true);
  assert.equal(v2.status, 'ok');
  assert.ok(v2.isochrone.summary.polygon.length >= 3);
  _resetSpatialCacheForTests();
});

test('前端与包完整性静态检查', async () => {
  const html = read('index.html') + read('src/app.js') + read('src/app.css') + read('src/app2.css');
  // 高斯泼溅是真 .spz 资产（Blender 采样+程序化），与实景扫描分开标注
  assert.match(read('src/stage3d.js') + read('README.md'), /真 \.spz|真 \.SPZ/);
  assert.match(read('README.md'), /非实景扫描|非扫描/);
  assert.doesNotMatch(html, /Spark 高斯扫描/);
  assert.match(read('src/stage-host.js'), /stage3d\.js/);
  assert.match(html, /orbitPad/);
  const stage = read('src/stage3d.js');
  assert.match(stage, /UnrealBloomPass/);
  assert.match(stage, /buildAurora/);
  assert.match(stage, /buildSpaceship/);
  assert.ok(!stage.includes('wuxia.js'));
  assert.match(stage, /buildLandscape/);
  assert.match(stage, /buildTower/);
  assert.match(stage, /SparkRenderer/);
  assert.match(stage, /SplatMesh/);
  // 门楼为程序化精细建模，不再叠门楼泼溅糊轮廓
  const archway = read('src/archway.js');
  assert.match(archway, /function buildArchway/);
  assert.match(archway, /斗拱/);
  assert.doesNotMatch(stage + archway, /archway\.(glb|spz)/);
  // .spz 资产真实存在且是合法 SPZ v2（gzip 内 NGSP 头）
  const zlib = await import('node:zlib');
  for (const name of ['aurora', 'spaceship']) {
    const raw = zlib.gunzipSync(fs.readFileSync(new URL(`../src/assets/${name}.spz`, import.meta.url)));
    assert.equal(raw.toString('ascii', 0, 4), 'NGSP');
    assert.equal(raw.readUInt32LE(4), 2);
    assert.ok(raw.readUInt32LE(8) > 30000);
    assert.equal(raw.length, 16 + raw.readUInt32LE(8) * 19);
  }
  // 四场景口径：无武侠/jazz 场景卡，保留极光/飞船/千里江山图/复联大厦
  assert.doesNotMatch(html, /data-world-choice="jazz"/);
  assert.doesNotMatch(html, /武侠大漠/);
  for (const w of ['aurora', 'spaceship', 'landscape', 'tower']) {
    assert.ok(html.includes(`data-world-choice="${w}"`), w);
  }
  const landscapeFn = read('src/landscape.js');
  const towerFn = read('src/tower.js');
  assert.match(landscapeFn, /pulse\?\.kind === 'river'/);
  assert.match(landscapeFn, /hitTargets/);
  assert.match(towerFn, /pulse\?\.kind === 'tower'/);
  assert.match(towerFn, /hitTargets/);
  assert.match(stage, /function poke\(clientX, clientY\)/);
  assert.match(stage, /auto: false/);
  assert.match(html, /点江面或渔船/);
  assert.match(html, /点大厦或飞行器/);
  assert.match(read('src/map-loader.js'), /loadAmapWithRetry/);
  assert.match(html, /state\.probeData!==owner/);
  assert.match(html, /toggleIsochrone/);
  assert.match(html, /<body data-world="spaceship">/);
  const shots = read('scripts/screenshots.mjs');
  assert.ok((shots.match(/world=spaceship/g) || []).length >= 6);
  assert.equal(fs.existsSync(new URL('../eval/blind-sheet.json', import.meta.url)), false);
  assert.doesNotMatch(read('eval/cli.mjs'), /writeFile\(BLIND_SHEET_FILE/);
  const mcp = read('mcp/server.mjs');
  assert.match(mcp, /rawArgs\.spatial === true/);
  assert.match(mcp, /默认 false/);
  assert.match(mcp, /polygonTrimmedFrom/);
});
