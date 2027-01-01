import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VALID_SCENES,
  crossTurn,
  decide,
  validateDecision,
  buildNavigationUri,
  isNightVisibleLandmark
} from '../src/core.js';
import { runQianyuDecision } from '../server/qianyu.mjs';

function makeBaseEntry(overrides = {}) {
  return {
    id: 'entry-north',
    name: '南大街地铁站 B口',
    category: '地铁出入口',
    location: '119.9740,31.7810',
    lng: 119.974,
    lat: 31.781,
    azimuth: 0,
    directionLabel: '北',
    walkMin: 3.5,
    walkM: 260,
    driveTested: true,
    driveMin: 6.5,
    driveM: 1180,
    detourM: 920,
    tmcsCongestedM: 420,
    tmcsSevereM: 240,
    tmcsSlowM: 180,
    tmcsUnknownM: 80,
    pedestrianSnapped: false,
    snapDistM: 12,
    snapWalkMin: 0,
    dropoffLocation: null,
    corners: [
      {
        stepIndex: 1,
        inPoint: [119.974, 31.781],
        cornerPoint: [119.974, 31.78],
        outPoint: [119.975, 31.78],
        location: '119.974,31.78',
        turn: '左转',
        turnAngle: 90,
        distToShopM: 110
      }
    ],
    landmarks: [
      {
        id: 'lm-bank',
        name: '中国银行钟楼支行',
        type: '金融保险服务;银行;中国银行',
        typecode: '160105',
        distToCornerM: 14,
        side: '左侧',
        cornerIndex: 0,
        turn: '左转'
      },
      {
        id: 'lm-lawson',
        name: '罗森24小时便利店',
        type: '购物服务;便民商店/便利店;罗森',
        typecode: '060201',
        distToCornerM: 18,
        side: '左侧',
        cornerIndex: 0,
        turn: '左转'
      }
    ],
    ...overrides
  };
}

test('空入口数组不崩溃且返回 NO_VALID_ENTRY 兜底', () => {
  const d = decide([], 'day');
  assert.equal(d.strategy, 'NO_VALID_ENTRY');
  assert.equal(d.bestEntryId, null);
  assert.equal(d.confidence, 'LOW_ABSTAIN');
  const v = validateDecision(d, []);
  assert.equal(v.ok, true);
});

test('非法 scene 参数自动降级到 day 且不抛异常', () => {
  assert.deepEqual(VALID_SCENES, ['day', 'cloudy', 'night', 'rain', 'snow']);
  const d1 = decide([makeBaseEntry()], 'typhoon');
  const d2 = decide([makeBaseEntry()], null);
  assert.equal(d1.scene, 'day');
  assert.equal(d2.scene, 'day');
});

test('crossTurn 正确识别北向南左转、右转与直行', () => {
  // 从北向南进入，向东折转 -> 左转
  assert.equal(crossTurn([119.974, 31.781], [119.974, 31.78], [119.975, 31.78]), '左转');
  // 从北向南进入，向西折转 -> 右转
  assert.equal(crossTurn([119.974, 31.781], [119.974, 31.78], [119.973, 31.78]), '右转');
  // 直行
  assert.equal(crossTurn([119.974, 31.781], [119.974, 31.78], [119.974, 31.779]), '直行');
  // 非法坐标不崩
  assert.equal(crossTurn(null, [119.974, 31.78], [119.975, 31.78]), '直行');
});

test('步行耗时物理合理性（无分钟/秒重复除以60单位Bug）', () => {
  const entry = makeBaseEntry({ walkMin: 4.2, walkM: 320 });
  const d = decide([entry], 'day');
  assert.equal(d.best.walkMin, 4.2);
  assert.ok(d.best.walkMin > 1 && d.best.walkMin < 30);
});

test('tmcs 不双重计费：driveMin 已含实时路况，tmcs 仅作拥堵证据/阈值', () => {
  const smooth = makeBaseEntry({ id: 'e-smooth', driveMin: 4.0, detourM: 120, tmcsCongestedM: 0, tmcsSevereM: 0, tmcsSlowM: 0, tmcsUnknownM: 0 });
  const jammed = makeBaseEntry({ id: 'e-jammed', driveMin: 4.0, detourM: 120, tmcsCongestedM: 520, tmcsSevereM: 360, tmcsSlowM: 160, tmcsUnknownM: 0 });
  const dSmooth = decide([smooth], 'day');
  const dJammed = decide([jammed], 'day');
  // 相同 driveMin 下不得因 tmcs 再叠加耗时（旧实现双重计费）
  assert.equal(dJammed.best.directDoorMin, dSmooth.best.directDoorMin);
  assert.equal(dJammed.flipMin, dSmooth.flipMin);
  // tmcs 证据仍保留可查
  assert.ok(dJammed.best.tmcsDelayMin > dSmooth.best.tmcsDelayMin);
  assert.equal(dJammed.best.tmcsCongestedM, 520);
  // 高德 duration 本身变大（拥堵已反映在 driveMin）时倒挂才拉大
  const jammedSlower = decide([{ ...jammed, driveMin: 6.5 }], 'day');
  assert.ok(jammedSlower.flipMin > dSmooth.flipMin);
});

test('tmcsUnknownM 独立保留不与拥堵混算、作证据展示且不叠加耗时', () => {
  const known = makeBaseEntry({ tmcsCongestedM: 0, tmcsSevereM: 0, tmcsSlowM: 0, tmcsUnknownM: 0 });
  const unknown = makeBaseEntry({ tmcsCongestedM: 0, tmcsSevereM: 0, tmcsSlowM: 0, tmcsUnknownM: 400 });
  const dKnown = decide([known], 'day');
  const dUnknown = decide([unknown], 'day');
  assert.equal(dUnknown.best.tmcsCongestedM, 0);
  assert.equal(dUnknown.best.tmcsUnknownM, 400);
  assert.equal(dUnknown.best.directDoorMin, dKnown.best.directDoorMin);
  assert.ok(dUnknown.best.tmcsDelayMin > dKnown.best.tmcsDelayMin);
});

test('有符号翻转临界 flipMin 保留正负方向（不抹去符号）', () => {
  const inverted = makeBaseEntry({ walkMin: 3.0, driveMin: 7.0, tmcsCongestedM: 300, tmcsSevereM: 200, tmcsSlowM: 100 });
  const fastCar = makeBaseEntry({ walkMin: 8.0, driveMin: 2.5, detourM: 50, tmcsCongestedM: 0, tmcsSevereM: 0, tmcsSlowM: 0, tmcsUnknownM: 0 });
  const dPos = decide([inverted], 'day');
  const dNeg = decide([fastCar], 'day');
  assert.ok(dPos.flipMin > 0);
  assert.ok(dNeg.flipMin < 0);
  assert.match(dNeg.flipSummary, /-\d/);
});

test('纯步行街/禁车窄巷吸附检测强制阻止直达店门并补足末端步行', () => {
  const ped = makeBaseEntry({
    walkMin: 6.0,
    driveMin: 2.0,
    detourM: 100,
    tmcsCongestedM: 0,
    tmcsSevereM: 0,
    tmcsSlowM: 0,
    tmcsUnknownM: 0,
    pedestrianSnapped: true,
    snapDistM: 165,
    snapWalkMin: 2.3,
    dropoffLocation: '119.9735,31.7802'
  });
  const d = decide([ped], 'rain');
  assert.equal(d.strategy, 'taxi_dropoff');
  assert.ok(d.best.directDoorMin > ped.driveMin + 2.0);
  assert.equal(validateDecision(d, [ped]).ok, true);
});

test('决策卡禁止出现不可解释综合分', () => {
  const entry = makeBaseEntry();
  const d = decide([entry], 'day');
  assert.equal('score' in d.best, false);
  assert.equal(/\d+\s*分(?!钟)/.test(d.card), false);
  const dirty = { ...d, card: '推荐入口综合92分，建议步行进入。' };
  const v = validateDecision(dirty, [entry]);
  assert.equal(v.ok, false);
  assert.ok(v.errors.includes('forbidden_composite_score_in_card'));
});

test('昼夜情境反转：白天可选银行，深夜自动切换为亮灯便利店', () => {
  const entry = makeBaseEntry();
  const dDay = decide([entry], 'day');
  const dNight = decide([entry], 'night');
  assert.equal(dDay.selectedLandmark.id, 'lm-bank');
  assert.equal(dNight.selectedLandmark.id, 'lm-lawson');
  assert.equal(isNightVisibleLandmark(entry.landmarks[0]), false);
  assert.equal(isNightVisibleLandmark(entry.landmarks[1]), true);
});

test('雨天情境反转：无大绕行时步行惩罚上升触发直达店门反转', () => {
  const entry = makeBaseEntry({
    walkMin: 5.0,
    driveMin: 4.5,
    detourM: 180,
    tmcsCongestedM: 0,
    tmcsSevereM: 0,
    tmcsSlowM: 0,
    tmcsUnknownM: 0
  });
  const dDay = decide([entry], 'day');
  const dRain = decide([entry], 'rain');
  assert.equal(dDay.strategy, 'walk_entrance');
  assert.equal(dRain.strategy, 'taxi_to_door');
});

test('深夜暗巷无亮灯地标强制触发 ABSTAIN_GEOMETRY_ANCHOR 主动拒答', () => {
  const darkEntry = makeBaseEntry({
    landmarks: [
      {
        id: 'lm-bank-only',
        name: '建设银行支行',
        type: '金融保险服务;银行',
        typecode: '160105',
        distToCornerM: 12,
        side: '左侧',
        cornerIndex: 0,
        turn: '左转'
      }
    ]
  });
  const d = decide([darkEntry], 'night');
  assert.equal(d.strategy, 'ABSTAIN_GEOMETRY_ANCHOR');
  assert.equal(d.confidence, 'LOW_ABSTAIN');
  assert.equal(d.selectedLandmark, null);
  assert.equal(validateDecision(d, [darkEntry]).ok, true);
});

test('未测驾车的第3入口不要伪造 driveMin 或 detourM', () => {
  const walkOnly = makeBaseEntry({
    id: 'entry-west',
    driveTested: false,
    driveMin: null,
    driveM: null,
    detourM: null,
    tmcsCongestedM: null,
    tmcsSevereM: null,
    tmcsSlowM: null,
    tmcsUnknownM: null
  });
  const d = decide([walkOnly], 'day');
  assert.equal(d.best.driveMin, null);
  assert.equal(d.best.detourM, null);
  assert.equal(d.flipMin, null);
  assert.equal(validateDecision(d, [walkOnly]).ok, true);
});

test('validateDecision 拦截左右转几何反转脏输出', () => {
  const entry = makeBaseEntry();
  const d = decide([entry], 'day');
  const dirty = { ...d, lockedTurn: '右转', card: '打车定南大街地铁站B口，下车右转进巷。' };
  const v = validateDecision(dirty, [entry]);
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => e.startsWith('turn_direction_mismatch')));
  assert.ok(v.errors.some((e) => e.startsWith('card_turn_reversed')));
});

test('validateDecision 拦截伪造地标与错侧地标脏输出', () => {
  const entry = makeBaseEntry();
  const d = decide([entry], 'day');
  const fakeLm = { ...d, selectedLandmark: { id: 'fake-999', name: '不存在的大招牌', side: '左侧' } };
  const v1 = validateDecision(fakeLm, [entry]);
  assert.equal(v1.ok, false);
  assert.ok(v1.errors.includes('landmark_not_in_whitelist'));

  const wrongSide = { ...d, selectedLandmark: { ...entry.landmarks[0], side: '右侧' } };
  const v2 = validateDecision(wrongSide, [entry]);
  assert.equal(v2.ok, false);
  assert.ok(v2.errors.some((e) => e.startsWith('landmark_side_mismatch')));
});

test('validateDecision 拦截超过 15% 的路况/掉头/步行数值幻觉及 NaN', () => {
  const entry = makeBaseEntry({ detourM: 600, tmcsCongestedM: 300, walkMin: 4.0 });
  const d = decide([entry], 'day');

  const dirtyDrift = { ...d, card: '直达店门需绕行1200米，末段实时拥堵800米，步行10分钟。' };
  const vDrift = validateDecision(dirtyDrift, [entry]);
  assert.equal(vDrift.ok, false);
  assert.ok(vDrift.errors.some((e) => e.startsWith('detour_numeric_drift_over_15pct')));
  assert.ok(vDrift.errors.some((e) => e.startsWith('tmcs_numeric_drift_over_15pct')));
  assert.ok(vDrift.errors.some((e) => e.startsWith('walk_numeric_drift_over_15pct')));

  const dirtyNaN = { ...d, best: { ...d.best, detourM: Number.NaN } };
  const vNaN = validateDecision(dirtyNaN, [entry]);
  assert.equal(vNaN.ok, false);
  assert.ok(vNaN.errors.includes('nan_metric:detourM'));
});

test('decide 自动拦截千舆脏地标与步行街违规策略并触发保护回退', () => {
  const pedEntry = makeBaseEntry({ pedestrianSnapped: true, snapDistM: 120, snapWalkMin: 1.8 });
  const dirtyQianyu = {
    used: true,
    status: 'ok',
    bestEntryId: pedEntry.id,
    strategy: 'taxi_to_door',
    confidence: 'HIGH',
    rationale: '测试脏千舆拦截',
    landmarkByEntry: {
      [pedEntry.id]: {
        landmarkId: 'hallucinated-id',
        landmarkName: '虚构饭店',
        side: '右侧',
        cornerIndex: 0,
        confidence: 'HIGH',
        abstain: false,
        reason: '幻觉'
      }
    }
  };
  const d = decide([pedEntry], 'night', dirtyQianyu);
  assert.equal(d.strategy, 'taxi_dropoff');
  assert.equal(d.selectedLandmark.id, 'lm-lawson');
  assert.ok(d.guardNotes.length >= 2);
  assert.equal(validateDecision(d, [pedEntry]).ok, true);
});

test('buildNavigationUri 正确生成高德 /navigation 双对比参数并校验非法坐标', () => {
  const url = buildNavigationUri({
    from: '119.974,31.781',
    to: [119.9745, 31.779],
    mode: 'car',
    name: '深巷老面馆（直达店门）'
  });
  assert.ok(url.startsWith('https://uri.amap.com/navigation?'));
  assert.ok(url.includes('from=119.974,31.781,'));
  assert.ok(url.includes('to=119.9745,31.779,'));
  assert.ok(url.includes('mode=car'));
  assert.ok(url.includes('coordinate=gaode'));
  assert.ok(url.includes('callnative=1'));
  assert.ok(url.includes(encodeURIComponent('深巷老面馆（直达店门）')));
  assert.throws(() => buildNavigationUri({ from: 'bad', to: '119.97,31.78' }));
});

test('runQianyuDecision 无密钥时返回 deterministic_fallback 如实标注千舆未参与', async () => {
  const res = await runQianyuDecision({
    shop: { id: 's1', name: '测试小店', location: '119.974,31.779' },
    entries: [makeBaseEntry()],
    scene: 'night',
    config: { apiKey: '', apiUrl: '' }
  });
  assert.equal(res.source, 'deterministic_fallback');
  assert.equal(res.used, false);
  assert.equal(res.status, 'unconfigured_deterministic_fallback');
  assert.deepEqual(res.landmarkByEntry, {});
});