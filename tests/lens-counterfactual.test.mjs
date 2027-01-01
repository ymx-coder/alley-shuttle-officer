import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { decide, counterfactualMatrix, validateDecision, VALID_WORLDS, normalizeWorld } from '../src/core.js';
import { summarizeIsochrone, summarizeProfile, fetchQianyuSpatial, _resetSpatialCacheForTests } from '../server/qianyu-spatial.mjs';

function entry(id, over = {}) {
  return {
    id, name: id, category: '地铁站', location: '119.95,31.77', lng: 119.95, lat: 31.77,
    azimuth: 0, directionLabel: '东', walkMin: 5, walkM: 400, driveTested: true,
    driveMin: 9, driveM: 1500, detourM: 600, tmcsCongestedM: 300, tmcsUnknownM: 0,
    pedestrianSnapped: false, snapDistM: 0, snapWalkMin: 0, corners: [],
    landmarks: [{ id: id + '-lm', name: '罗森便利店', type: '便利店', typecode: '060200', distToCornerM: 10, side: '左侧', cornerIndex: 0, turn: '左转' }],
    ...over
  };
}

test('世界透镜：极光在2分钟护栏内选更确定入口，飞船选最快', () => {
  const fastRisky = entry('fast', { walkMin: 4, tmcsUnknownM: 600, landmarks: [] });
  const slowSure = entry('sure', { walkMin: 5.5, tmcsUnknownM: 0 });
  const ship = decide([fastRisky, slowSure], 'day', null, { world: 'spaceship' });
  const aurora = decide([fastRisky, slowSure], 'day', null, { world: 'aurora' });
  assert.equal(ship.bestEntryId, 'fast');
  assert.equal(aurora.bestEntryId, 'sure');
  assert.match(aurora.lensRationale, /护栏/);
  assert.equal(validateDecision(aurora, [fastRisky, slowSure]).ok, true);
});

test('极光透镜不越护栏：慢超过2分钟不换口', () => {
  const fast = entry('fast', { walkMin: 3, tmcsUnknownM: 600, landmarks: [] });
  const slow = entry('slow', { walkMin: 9 });
  const aurora = decide([fast, slow], 'day', null, { world: 'aurora' });
  assert.equal(aurora.bestEntryId, 'fast');
});

test('jazz 与 wuxia 深链回退默认圣诞飞船驾驶舱透镜，不报错', () => {
  const fastNoClue = entry('fast', { walkMin: 4, landmarks: [] });
  const clue = entry('clue', { walkMin: 5.4 });
  for (const legacy of ['jazz', 'wuxia']) {
    assert.equal(normalizeWorld(legacy), 'spaceship');
    const d = decide([fastNoClue, clue], 'day', null, { world: legacy });
    assert.equal(d.world, 'spaceship');
    assert.equal(d.lens, 'time');
    assert.equal(d.bestEntryId, 'fast');
    assert.equal(validateDecision(d, [fastNoClue, clue]).ok, true);
  }
});

test('四世界透镜护栏不越界：慢超过2分钟不换口', () => {
  const fast = entry('fast', { walkMin: 3, tmcsUnknownM: 600, detourM: 900, corners: [{ turn: '左转' }, { turn: '右转' }], landmarks: [] });
  const slow = entry('slow', { walkMin: 8, tmcsUnknownM: 0, tmcsCongestedM: 0, detourM: 0, corners: [] });
  for (const world of VALID_WORLDS) {
    assert.equal(decide([fast, slow], 'day', null, { world }).bestEntryId, 'fast');
  }
});

test('反事实矩阵逐行重裁决并标记翻转', () => {
  const e = entry('a', { walkMin: 6, driveMin: 7, detourM: 900, tmcsCongestedM: 400 });
  const rows = counterfactualMatrix([e], 'day', null, 'spaceship');
  assert.ok(rows.length >= 6);
  assert.ok(rows.some((r) => r.id === 'other_world' && /山水透镜/.test(r.label)));
  assert.ok(rows.some((r) => r.id === 'congestion_cleared'));
  for (const r of rows) assert.equal(typeof r.changed, 'boolean');
  const d = decide([e], 'day');
  assert.ok(Array.isArray(d.evidenceChain) && d.evidenceChain.length >= 5);
});

test('等时圈摘要：polygon 字符串提取面积与降采样', () => {
  const s = summarizeIsochrone({ polygon: '119.94,31.76;119.97,31.76;119.97,31.79;119.94,31.79;119.94,31.76' });
  assert.equal(s.pointCount, 5);
  assert.ok(s.areaKm2 > 5 && s.areaKm2 < 15);
  assert.equal(s.polygon.length, 5);
});

test('客群画像摘要只留语义数值字段', () => {
  const s = summarizeProfile({ taskId: 'x', status: 2, age: { avg: 34.5 }, has_car: { ratio: 0.42 } });
  assert.ok(s.numericFields.some((f) => f.key === 'age.avg'));
  assert.ok(!s.numericFields.some((f) => /task|status/.test(f.key)));
});

test('千舆空间算子：提交-轮询-摘要全链路（注入假客户端）+ 缓存不重复提交', async () => {
  _resetSpatialCacheForTests();
  let submits = 0;
  const client = {
    configured: true,
    submitIsochrone: async () => { submits++; return { ok: true, data: { taskId: 'at1-' + 'a'.repeat(32), taskType: 'ISOCHRONE_TASK' } }; },
    submitTrafficProfile: async () => { submits++; return { ok: true, data: { taskId: 'at1-' + 'b'.repeat(32), taskType: 'PROFILE_SQL_TASK' } }; },
    taskStatus: async () => ({ ok: true, data: { status: 2, percent: 100 } }),
    taskResult: async (id, type) => ({ ok: true, data: type.includes('ISO')
      ? { polygon: '119.94,31.76;119.97,31.76;119.97,31.79;119.94,31.79' }
      : { age: { avg: 33 } } })
  };
  const shop = { name: '银丝面馆', location: '119.955988,31.777375' };
  const r1 = await fetchQianyuSpatial({ shop, client, deadlineMs: 5000, intervalMs: 10 });
  assert.equal(r1.status, 'ok');
  assert.ok(r1.isochrone.summary.areaKm2 > 0);
  assert.equal(r1.profile.summary.numericFields[0].value, 33);
  const r2 = await fetchQianyuSpatial({ shop, client, deadlineMs: 5000, intervalMs: 10 });
  assert.equal(r2.cached, true);
  assert.equal(submits, 2);
});

test('千舆空间算子无 Key 降级', async () => {
  const r = await fetchQianyuSpatial({ shop: { location: '119.95,31.77' }, client: { configured: false } });
  assert.equal(r.status, 'unconfigured');
  assert.equal(r.isochrone, null);
});

test('四种透镜轮换时使用同一批入口，jazz 与 wuxia 深链回退默认场景', () => {
  const entries = [entry('a'), entry('b', { walkMin: 4, corners: [{turn: '左转'}] })];
  assert.deepEqual(VALID_WORLDS, ['aurora', 'spaceship', 'landscape', 'tower']);
  const before = structuredClone(entries);
  const decisions = VALID_WORLDS.map(world => decide(entries, 'day', null, { world }));
  assert.equal(new Set(decisions.map(d => d.lens)).size, 4);
  for (const [index, world] of VALID_WORLDS.entries()) {
    const next = decisions[(index + 1) % VALID_WORLDS.length];
    const row = counterfactualMatrix(entries, 'day', null, world).find(r => r.id === 'other_world');
    assert.ok(row.label.includes(next.worldLabel));
    assert.equal(row.bestEntryId, next.bestEntryId);
    assert.equal(row.strategy, next.strategy);
  }
  assert.deepEqual(entries, before);
  assert.equal(normalizeWorld('wuxia'), 'spaceship');
  assert.equal(normalizeWorld('jazz'), 'spaceship');
  assert.equal(normalizeWorld('unknown'), 'spaceship');
  assert.equal(normalizeWorld('ship'), 'spaceship');
  assert.equal(normalizeWorld('qianli'), 'landscape');
  assert.equal(normalizeWorld('shanshui'), 'landscape');
  assert.equal(normalizeWorld('avengers'), 'tower');
  assert.equal(normalizeWorld(' Aurora '), 'aurora');
  assert.equal(normalizeWorld('TOWER'), 'tower');
});

test('山水看步行与关键转弯，城市看堵车、绕行与落客后的步行，同一组数据可选出三个不同入口', () => {
  const entries = [
    entry('fast', { walkMin: 4, corners: [{ turn:'左转' }, { turn:'右转' }] }),
    entry('easy', { walkMin: 4.4, corners: [{ turn:'直行' }] }),
    entry('clear', { walkMin: 5.5, tmcsCongestedM: 22, detourM: 100, pedestrianSnapped: true, snapWalkMin: 0.3 })
  ];
  const walk = decide(entries, 'day', null, { world:'landscape' });
  const traffic = decide(entries, 'day', null, { world:'tower' });
  assert.equal(decide(entries).bestEntryId, 'fast');
  assert.equal(walk.bestEntryId, 'easy');
  assert.equal(walk.best.walkBurdenMin, 4.4);
  assert.equal(walk.entrances[0].walkBurdenMin, 5);
  assert.equal(traffic.bestEntryId, 'clear');
  assert.equal(traffic.best.trafficBurdenMin, 0.6);
  assert.equal(traffic.best.directDoorMin, 9.3);
  assert.equal(traffic.strategy, 'taxi_dropoff');
  assert.equal(validateDecision(traffic, entries).ok, true);
  assert.match(walk.lensRationale, /多用 0.4 分钟/);
  assert.match(traffic.lensRationale, /绕行 100 米/);
});

test('新透镜只在两分钟内重排，缺测不能被当作零成本', () => {
  const entries = [
    entry('fast', { walkMin: 4, corners: [{ turn:'左转' }, { turn:'右转' }] }),
    entry('late', { walkMin: 6.1, tmcsCongestedM:0, detourM:0 }),
    entry('untested', { walkMin: 4.2, driveTested:false, corners: undefined })
  ];
  for (const world of ['landscape','tower']) {
    const d = decide(entries, 'day', null, {world});
    assert.equal(d.bestEntryId, 'fast');
    const fallback = decide(entries.slice(2), 'day', null, {world});
    assert.match(fallback.lensRationale, /缺少完整/);
    assert.equal(fallback.bestEntryId, 'untested');
    assert.equal(decide([], 'day', null, {world}).strategy, 'NO_VALID_ENTRY');
  }
  entries[1].walkMin = 6;
  assert.equal(decide(entries, 'day', null, {world:'tower'}).bestEntryId, 'late');
});

test('城市透镜单独折算路况，不再把延误追加到实时到达耗时', () => {
  const e = entry('a', {
    tmcsCongestedM: 160, tmcsSevereM:160, tmcsSlowM:0,
    detourM: 250, pedestrianSnapped:true, snapWalkMin:1
  });
  const city = decide([e], 'snow', null, { world:'tower' });
  assert.equal(city.best.trafficBurdenMin, 3.9);
  assert.equal(city.best.directDoorMin, 10.9);
  const walk = decide([e], 'snow', null, { world:'landscape' });
  assert.equal(walk.best.walkBurdenMin, 9.5);
});

test('两种新透镜都保留深夜地标保护，换口后不继承旧入口的千舆策略', () => {
  const lit = entry('lit', { walkMin: 4, corners: [{ turn:'左转' }] });
  const dark = entry('dark', { walkMin: 3, tmcsCongestedM:0, detourM:0, landmarks:[] });
  const suggestion = { used:true, bestEntryId: 'dark', strategy:'taxi_to_door' };
  for (const world of ['landscape','tower']) {
    const result = decide([dark, lit], 'night', suggestion, {world});
    assert.equal(result.bestEntryId, 'lit');
    assert.equal(result.strategy, 'taxi_dropoff');
    assert.equal(decide([dark], 'night', null, {world}).strategy, 'ABSTAIN_GEOMETRY_ANCHOR');
  }
});

test('四个选择按钮、页面文案与 MCP plan_alley_arrival 枚举一致', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const choices = [...html.matchAll(/data-world-choice="([^"]+)"([^]*?)<\/button>/g)];
  assert.deepEqual(choices.map(choice => choice[1]), VALID_WORLDS);
  assert.equal(choices.length, 4);
  for (const [, world, card] of choices) {
    const { worldLabel } = decide([], 'day', null, {world});
    for (const label of worldLabel.split(' · ')) assert.ok(card.includes(label));
  }
  const server = fileURLToPath(new URL('../mcp/server.mjs', import.meta.url));
  const output = execFileSync(process.execPath, [server], {
    encoding:'utf8', input:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})+'\n',
    timeout:10000
  });
  const plan = JSON.parse(output).result.tools.find(t => t.name === 'plan_alley_arrival');
  assert.deepEqual(plan.inputSchema.properties.world.enum, VALID_WORLDS);
});

test('四场景与旧深链切换沿用同一批数据，HTTP 重算与页面一致', async () => {
  process.env.QIANYU_API_KEY = '';
  const { createAppServer } = await import('../server/index.mjs');
  const server = createAppServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0,'127.0.0.1',resolve));
  const entries = [
    entry('fast', { walkMin:4, corners:[{turn:'左转'},{turn:'右转'}] }),
    entry('easy', { walkMin:4.5 }),
    entry('clear', { tmcsCongestedM:0, detourM:0 })
  ];
  try {
    for (const world of ['aurora', 'spaceship', 'landscape', 'tower', 'ship', 'qianli', 'shanshui', 'avengers', 'jazz', 'wuxia']) {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/api/decide`, {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({shop:{name:'测试门店',location:'119.951,31.771'}, entries, world, scene:'day'})
      });
      assert.equal(res.status, 200);
      const { decision, apiCalls } = await res.json();
      const expected = decide(entries, 'day', null, { world });
      assert.equal(apiCalls, 0);
      assert.equal(decision.world, normalizeWorld(world));
      assert.equal(decision.bestEntryId, expected.bestEntryId);
      assert.equal(decision.lens, expected.lens);
      assert.ok(decision.validation.ok);
    }
  } finally {
    server.close();
  }
});
