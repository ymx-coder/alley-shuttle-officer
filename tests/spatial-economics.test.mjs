import test from 'node:test';
import assert from 'node:assert/strict';
import { spatialEconomics, decide } from '../src/core.js';

const ev = (id, over = {}) => ({
  id, name: id, driveTested: true, detourM: 500, tmcsDelayMin: 1,
  walkEffectiveMin: 3, pedestrianSnapped: false, snapWalkMin: 0,
  isochroneCovered: true, ...over
});

test('广义成本分解求和', () => {
  const r = spatialEconomics([ev('a')]);
  assert.equal(r.rows[0].cost.detourMin, 1);
  assert.equal(r.rows[0].cost.generalizedCostMin, 5);
});

test('千舆缺失收益不编造', () => {
  const r = spatialEconomics([ev('a', { isochroneCovered: null })]);
  assert.equal(r.rows[0].benefit.benefitProxy, null);
  assert.match(r.rows[0].dataNote, /不编造/);
});

test('净效用排序单调', () => {
  const r = spatialEconomics([ev('far', { detourM: 2500 }), ev('near')]);
  assert.equal(r.bestByUtilityId, 'near');
  assert.deepEqual(r.rankedIds, ['near', 'far']);
});

test('decide 挂 economics', () => {
  const entries = [{
    id: 'e1', name: '东口', location: '116.397,39.916', lng: 116.397, lat: 39.916,
    walkMin: 3, walkM: 240, driveTested: true, driveMin: 5, driveM: 900,
    detourM: 400, tmcsCongestedM: 0, tmcsUnknownM: 0, corners: [], landmarks: []
  }];
  const d = decide(entries, 'day', null, {});
  assert.ok(d.economics);
  assert.equal(d.economics.model, 'runtime_dropoff_cost_benefit');
});

import { constraintAudit, degradationChain, fallbackLadder } from '../src/core.js';

test('净效用分解与货币化建议阈值', () => {
  const r = spatialEconomics([ev('a')]);
  const d = r.rows[0].decomposition;
  assert.equal(d.benefitTermMin, 2);
  assert.equal(d.costTermMin, 5);
  assert.equal(d.netUtilityMin, -3);
  assert.equal(d.netUtilityYuan, -1.5);
  assert.match(r.valueOfTimeNote, /建议/);
  const miss = spatialEconomics([ev('a', { isochroneCovered: null })]);
  assert.equal(miss.rows[0].decomposition.benefitMissing, true);
  assert.equal(miss.rows[0].decomposition.benefitTermYuan, null);
});

test('硬约束剔除明示且不可抵消', () => {
  const all = [{ id: 'x', name: '死口' }, { id: 'y', name: '禁车口', pedestrianSnapped: true, abstain: false }];
  const c = constraintAudit(all, [all[1]], { nightMode: false });
  assert.equal(c.excluded[0].id, 'x');
  assert.match(c.excluded[0].reasons[0], /硬约束/);
  assert.match(c.hard[0].effect, /禁止直达/);
});

test('千舆三级降级链', () => {
  assert.equal(degradationChain({ checked: true }, { isochrone: { status: 'ok', summary: { polygon: [[0,0],[1,0],[1,1]], areaKm2: 0.1 } }, profile: { status: 'ok', summary: { numericFields: [{key:'a',value:1}] } } }).level, 1);
  assert.equal(degradationChain({ checked: true }, { isochrone: { status: 'ok', summary: { polygon: [], areaKm2: null, reason: 'bad_boundary' } }, profile: { status: 'ok', summary: { numericFields: [] } } }).level, 2);
  assert.equal(degradationChain({ checked: true }, null).level, 2);
  const l3 = degradationChain(null, null);
  assert.equal(l3.level, 3);
  assert.match(l3.lost, /等时圈/);
  assert.equal(l3.decided, false);
});

test('无解兜底阶梯', () => {
  const f = fallbackLadder('NO_VALID_ENTRY');
  assert.equal(f.active, true);
  assert.equal(f.steps.length, 4);
  assert.match(f.steps[0].action, /建议/);
  assert.match(f.steps[3].action, /拒答/);
  assert.equal(fallbackLadder('taxi_dropoff').active, false);
});

test('decide 无解与正常均挂约束降级兜底', () => {
  const empty = decide([], 'day', null, {});
  assert.equal(empty.fallback.active, true);
  assert.equal(empty.degradation.level, 3);
  const entries = [{
    id: 'e1', name: '东口', location: '116.397,39.916', lng: 116.397, lat: 39.916,
    walkMin: 3, walkM: 240, driveTested: true, driveMin: 5, driveM: 900,
    detourM: 400, tmcsCongestedM: 0, tmcsUnknownM: 0, corners: [], landmarks: []
  }, {
    id: 'e2', name: '死口', location: '116.398,39.916', lng: 116.398, lat: 39.916,
    walkMin: null, driveTested: false, corners: [], landmarks: []
  }];
  const d = decide(entries, 'day', null, {});
  assert.equal(d.constraints.excluded[0].id, 'e2');
  assert.ok(d.economics.rows[0].decomposition);
});

import fs from 'node:fs';
test('决策引擎玩法可见且不与选址回测撞车', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const app = fs.readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/app2.css', import.meta.url), 'utf8');
  for (const token of ['engineHud','engineCapsule','engineRank','econRank','运行时实时接驳决策']) assert.ok(html.includes(token), token);
  for (const token of ['renderEngineHud','renderRankBars','客群500m','已剔除·无实测路径','千舆','未参与裁决']) assert.ok(app.includes(token), token);
  assert.ok(css.includes('.engine-hud') && css.includes('.rank-fill'));
  for (const banned of ['韦伯','勒施','选址','回测']) {
    assert.ok(!html.includes(banned) && !app.includes(banned), `页面避开竞品口径: ${banned}`);
  }
});

test('五件套权重与硬阈值', () => {
  const r = spatialEconomics([ev('a', { effectiveArrivalMin: 6, uncertaintyMin: 1 })]);
  assert.deepEqual(r.weights, { benefit: 0.42, cost: 0.22, time: 0.24, risk: 0.12 });
  assert.equal(typeof r.rows[0].decomposition.weightedScore, 'number');
  const c = constraintAudit(
    [{ id: 'y', name: '远口', walkM: 600, driveTested: true, detourM: 900, pedestrianSnapped: false, abstain: false }],
    [{ id: 'y', name: '远口', walkM: 600, driveTested: true, detourM: 900, pedestrianSnapped: false, abstain: false }],
    { nightMode: false });
  assert.deepEqual(c.thresholds, { walkMaxM: 450, detourRatioMax: 1.85 });
  assert.ok(c.reminders.some((x) => /450m/.test(x.rule)));
  assert.ok(c.reminders.some((x) => /1.85/.test(x.rule)));
  assert.ok(!c.hard.some((x) => /450m|1.85/.test(x.rule)));
});

import { REAL_SCENARIO_PRESETS, VALID_SCENES, VALID_WORLDS } from '../src/core.js';
import { createQianyuRestClient, sanitizeQianyuData } from '../server/qianyu-rest.mjs';
import { summarizeIsochrone, summarizeProfile } from '../server/qianyu-spatial.mjs';

test('v3.5 不确定性区间与置信度', () => {
  const r = spatialEconomics([ev('a', { uncertaintyMin: 0.2 }), ev('b', { isochroneCovered: null, uncertaintyMin: 1, detourM: 2500 })]);
  assert.deepEqual([r.rows[0].uncertainty.low, r.rows[0].uncertainty.high], [-3.2, -2.8]);
  assert.equal(r.rows[0].uncertainty.confidence, 'HIGH');
  assert.equal(r.rows[1].uncertainty.confidence, 'LOW');
  assert.match(r.rows[1].uncertainty.reasons.join(), /收益缺失/);
});

test('v3.5 帕累托星标与翻转临界点', () => {
  const r = spatialEconomics([ev('a', { uncertaintyMin: 0.2 }), ev('b', { detourM: 2500, uncertaintyMin: 1 })]);
  assert.deepEqual(r.paretoIds, ['a']);
  assert.equal(r.flipCritical.leaderId, 'a');
  assert.ok(r.flipCritical.marginMin > 0);
  assert.match(r.flipCritical.note, /翻转榜首/);
});

test('v3.5 八真实场景预设一键齐备', () => {
  assert.equal(REAL_SCENARIO_PRESETS.length, 8);
  for (const p of REAL_SCENARIO_PRESETS) {
    assert.ok(VALID_SCENES.includes(p.scene), p.id);
    assert.ok(VALID_WORLDS.includes(p.world), p.id);
    assert.ok(p.kw && p.city && p.focus, p.id);
  }
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.equal((html.match(/scenario-btn/g) || []).length, 8);
  assert.ok(html.includes('engineFlip'));
  const app = fs.readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  for (const t of ['帕累托', '翻转临界点', '置信', 'data-world-choice']) assert.ok(app.includes(t), t);
});

test('v3.5 千舆去重防竞态与脏数据清洗', async () => {
  let n = 0;
  const c = createQianyuRestClient({ apiKey: 'k', retries: 0, fetchImpl: async () => {
    n++; await new Promise((r) => setTimeout(r, 15));
    return { ok: true, status: 200, json: async () => ({ code: 0, data: { v: Infinity, s: 'x'.repeat(3000) }, traceId: 't' }) };
  } });
  const [a] = await Promise.all([c.textSearch('故宫', '北京'), c.textSearch('故宫', '北京')]);
  assert.equal(n, 1);
  assert.equal(c._guardStats().deduped, 1);
  assert.equal(a.data.v, null);
  assert.equal(a.data.s.length, 2000);
  assert.equal(sanitizeQianyuData({ n: NaN }).n, null);
});

test('v3.5 千舆熔断冷却后降级不发请求', async () => {
  let n = 0, now = 1000;
  const c = createQianyuRestClient({ apiKey: 'k', retries: 0, breakerThreshold: 2, breakerCooldownMs: 60000, now: () => now,
    fetchImpl: async () => { n++; return { ok: false, status: 503, json: async () => ({ code: 1 }) }; } });
  await c.textSearch('a', '北京'); await c.textSearch('b', '北京');
  const blocked = await c.textSearch('c', '北京');
  assert.equal(blocked.status, 'circuit_open');
  assert.equal(n, 2);
  now += 61000;
  await c.textSearch('d', '北京');
  assert.equal(n, 3);
});

test('v3.5 空间算子脏数据去重', () => {
  const iso = summarizeIsochrone('116.39,39.91;116.39,39.91;116.40,39.91;116.40,39.92;116.39,39.92');
  assert.ok(iso.dedupedPointCount < iso.pointCount);
  const prof = summarizeProfile({ 年龄: { a: 10 }, dup: 5, bad: 1e20 });
  assert.ok(!prof.numericFields.some((f) => Math.abs(Number(f.value)) > 1e12));
});
