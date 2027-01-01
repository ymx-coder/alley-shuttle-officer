import {reachRegions,withinRegion} from './reach.js';
export const VALID_SCENES = Object.freeze(['day', 'cloudy', 'night', 'rain', 'snow']);

export const WORLD_PROFILES = Object.freeze({
  aurora: {
    label: '极光松林 · 观测站透镜', lens: 'certainty',
    objective: '优先选择未知路况少、地标可信的入口',
    narrative: '极光观测站读数'
  },
  spaceship: {
    label: '圣诞飞船 · 驾驶舱透镜', lens: 'time',
    objective: '比较有效到达耗时，优先选最快的入口',
    narrative: '飞船驾驶舱调度'
  },
  landscape: {
    label: '千里江山图 · 山水透镜', lens: 'walk',
    objective: '优先少走路、少转弯，按天气折算步行时间，每个关键转弯另计 0.5 分钟',
    narrative: '山水行记'
  },
  tower: {
    label: '复联大厦 · 城市透镜', lens: 'traffic',
    objective: '少堵少绕，比较路况延误、绕行折时和禁车区落客后的步行耗时',
    narrative: '城市接驳调度'
  }
});
export const VALID_WORLDS = Object.freeze(Object.keys(WORLD_PROFILES));
export const DEFAULT_WORLD = 'spaceship';
export const WORLD_ALIASES = Object.freeze({
  ship: 'spaceship',
  qianli: 'landscape',
  shanshui: 'landscape',
  avengers: 'tower'
});
export function normalizeWorld(world) {
  if (typeof world !== 'string') return DEFAULT_WORLD;
  const key = world.trim().toLowerCase();
  const mapped = WORLD_ALIASES[key] || key;
  return VALID_WORLDS.includes(mapped) ? mapped : DEFAULT_WORLD;
}

// 无等时圈数据时返回 null，不要臆测覆盖状态。
export function pointInPolygon(point, polygon) {
  if(!Array.isArray(polygon)||polygon.length<3) return null;
  const ring=polygon.map(parseCoordPair);
  return ring.every(Boolean)?withinRegion(parseCoordPair(point),[[ring]]):null;
}
export function isochroneCoverage(entry, spatial) {
  const pt=parseCoordPair(entry?.location) || parseCoordPair([entry?.lng,entry?.lat]);
  return withinRegion(pt,reachRegions(spatial));
}

// 五种出行情境的公开口径（系数都是步行/拥堵的等效放大，不是实测天气数据）：
// 雪天按湿滑+能见度低处理，步行与拥堵惩罚在雨天基础上再加重一档，
export const SCENE_PROFILES = Object.freeze({
  day: {
    key: 'day',
    label: '晴天白天',
    walkFactor: 1.0,
    trafficFactor: 1.0,
    nightMode: false,
    rainMode: false,
    wetMode: false,
    dimMode: false
  },
  cloudy: {
    key: 'cloudy',
    label: '阴天多云',
    walkFactor: 1.08,
    trafficFactor: 1.05,
    nightMode: false,
    rainMode: false,
    wetMode: false,
    dimMode: true
  },
  night: {
    key: 'night',
    label: '深夜夜宵',
    walkFactor: 1.25,
    trafficFactor: 0.9,
    nightMode: true,
    rainMode: false,
    wetMode: false,
    dimMode: false
  },
  rain: {
    key: 'rain',
    label: '雨天赶时间',
    walkFactor: 1.65,
    trafficFactor: 1.25,
    nightMode: false,
    rainMode: true,
    wetMode: true,
    dimMode: false
  },
  snow: {
    key: 'snow',
    label: '雪天慢行',
    walkFactor: 1.9,
    trafficFactor: 1.45,
    nightMode: false,
    rainMode: false,
    wetMode: true,
    dimMode: true
  }
});

// 预设只定输入不预置结论，结论仍由当下高德实测+千舆算子裁决。
export const REAL_SCENARIO_PRESETS = Object.freeze([
  { id:'night-alley', label:'深夜夜宵·故宫', scene:'night', world:'aurora', kw:'故宫博物院', city:'北京', focus:'深夜无亮灯地标拒答与几何锚定' },
  { id:'rain-rush', label:'雨天赶时间·外滩', scene:'rain', world:'tower', kw:'外滩', city:'上海', focus:'雨天步行代价高，落客与直达翻转' },
  { id:'snow-slow', label:'雪天慢行·西湖', scene:'snow', world:'landscape', kw:'西湖', city:'杭州', focus:'雪天湿滑少走路少转弯' },
  { id:'day-garden', label:'晴天白天·拙政园', scene:'day', world:'landscape', kw:'拙政园', city:'苏州', focus:'晴天步行透镜与拐角地标' },
  { id:'cloudy-tomb', label:'阴天多云·中山陵', scene:'cloudy', world:'aurora', kw:'中山陵', city:'南京', focus:'阴天亮灯招牌优先、置信封顶' },
  { id:'night-river', label:'深夜夜宵·黄鹤楼', scene:'night', world:'tower', kw:'黄鹤楼', city:'武汉', focus:'深夜城市透镜少堵少绕' },
  { id:'rain-tower', label:'雨天赶时间·广州塔', scene:'rain', world:'spaceship', kw:'广州塔', city:'广州', focus:'雨天驾驶舱透镜抢时间' },
  { id:'day-window', label:'晴天白天·世界之窗', scene:'day', world:'spaceship', kw:'世界之窗', city:'深圳', focus:'晴天有效到达耗时最优' }
]);

const INVISIBLE_UPPER_OR_INTERIOR_RE = /公司|工作室|办事处|物业|管理处|居委会|委员会|卫生站|公共厕所|公厕|自助快递|丰巢|菜鸟驿站|地下车库|停车场入口|写字楼|大厦\d*层|[0-9]+楼|[0-9]+室/;
const NIGHT_DARK_RE = /银行|支行|储蓄所|学校|小学|中学|幼儿园|政务|法院|税务|图书馆|邮局|营业厅|机关/;
const NIGHT_LIT_TYPECODE_PREFIXES = ['0602', '0501', '0502', '0503', '0504', '0505', '0506', '0507', '0508', '0509', '0906', '1001'];
const NIGHT_LIT_NAME_RE = /24小时|罗森|全家|7-?11|便利蜂|美宜佳|喜士多|便利店|药房|药店|大药房|麦当劳|肯德基|海底捞|烧烤|夜宵|酒吧|酒馆|酒店|宾馆|连锁|超市/;
const DAY_VISIBLE_TYPECODE_PREFIXES = ['0601', '0602', '0604', '050', '0906', '1601', '1001'];

function toFiniteNumber(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function parseCoordPair(coord) {
  if (Array.isArray(coord) && coord.length === 2) {
    const lng = Number(coord[0]);
    const lat = Number(coord[1]);
    if (Number.isFinite(lng) && Number.isFinite(lat) && lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90) {
      return [lng, lat];
    }
    return null;
  }
  if (typeof coord === 'string') {
    const parts = coord.split(',');
    if (parts.length !== 2) return null;
    return parseCoordPair([parts[0], parts[1]]);
  }
  return null;
}

export function normalizeScene(scene) {
  return typeof scene === 'string' && VALID_SCENES.includes(scene) ? scene : 'day';
}

export function crossTurn(a, b, c) {
  const pa = parseCoordPair(a);
  const pb = parseCoordPair(b);
  const pc = parseCoordPair(c);
  if (!pa || !pb || !pc) return '直行';

  const cosLat = Math.cos((pb[1] * Math.PI) / 180);
  const v1x = (pb[0] - pa[0]) * cosLat;
  const v1y = pb[1] - pa[1];
  const v2x = (pc[0] - pb[0]) * cosLat;
  const v2y = pc[1] - pb[1];

  const mag1 = Math.hypot(v1x, v1y);
  const mag2 = Math.hypot(v2x, v2y);
  if (mag1 < 1e-10 || mag2 < 1e-10) return '直行';

  const cross = v1x * v2y - v1y * v2x;
  const sinVal = cross / (mag1 * mag2);
  const dot = v1x * v2x + v1y * v2y;
  if (Math.abs(sinVal) <= 0.18 && dot < 0) return '折返';
  if (sinVal > 0.18) return '左转';
  if (sinVal < -0.18) return '右转';
  return '直行';
}

export function isNightVisibleLandmark(lm) {
  if (!lm || typeof lm.name !== 'string' || !lm.name.trim()) return false;
  const name = lm.name.trim();
  const type = String(lm.type || '');
  const tc = String(lm.typecode || '');
  if (INVISIBLE_UPPER_OR_INTERIOR_RE.test(name)) return false;
  if (NIGHT_DARK_RE.test(name) || tc.startsWith('1601') || tc.startsWith('1412') || tc.startsWith('130')) return false;
  if (NIGHT_LIT_NAME_RE.test(name)) return true;
  if (NIGHT_LIT_TYPECODE_PREFIXES.some((prefix) => tc.startsWith(prefix))) return true;
  if (/便利店|快餐|烧烤|火锅|酒馆|宾馆|酒店|药房/.test(type)) return true;
  return false;
}

export function isDayVisibleLandmark(lm) {
  if (!lm || typeof lm.name !== 'string' || !lm.name.trim()) return false;
  const name = lm.name.trim();
  const tc = String(lm.typecode || '');
  if (INVISIBLE_UPPER_OR_INTERIOR_RE.test(name)) return false;
  if (DAY_VISIBLE_TYPECODE_PREFIXES.some((prefix) => tc.startsWith(prefix))) return true;
  if (NIGHT_LIT_NAME_RE.test(name) || /银行|商场|广场|超市|药房|书店|咖啡|茶饮/.test(name)) return true;
  return Number.isFinite(Number(lm.distToCornerM)) ? Number(lm.distToCornerM) <= 30 : true;
}

function getExpectedSideForTurn(turn) {
  if (turn === '左转') return '左侧';
  if (turn === '右转') return '右侧';
  return null;
}

export function selectDeterministicLandmark(entry, sceneKey) {
  const scene = SCENE_PROFILES[normalizeScene(sceneKey)];
  const rawList = Array.isArray(entry?.landmarks) ? entry.landmarks : [];
  if (rawList.length === 0) {
    return {
      landmark: null,
      abstain: scene.nightMode,
      confidence: scene.nightMode ? 'LOW_ABSTAIN' : 'MEDIUM',
      reason: scene.nightMode ? '拐角30m内无高德POI记录，深夜主动拒答地标指路' : '拐角30m内无显著商业地标，按道路步距指引'
    };
  }

  const eligible = rawList.filter((lm) => {
    const dist = toFiniteNumber(lm.distToCornerM);
    if (dist !== null && dist > 45) return false;
    return scene.nightMode ? isNightVisibleLandmark(lm) : isDayVisibleLandmark(lm);
  });

  if (eligible.length === 0) {
    return {
      landmark: null,
      abstain: scene.nightMode,
      confidence: scene.nightMode ? 'LOW_ABSTAIN' : 'MEDIUM',
      reason: scene.nightMode
        ? '拐角30m内无夜间亮灯显眼商铺（仅余熄灯银行/办公或无招牌点），主动拒答'
        : scene.key === 'snow'
          ? '雪天能见度低，拐角30m内无可靠临街地标，改用几何步距锚定并放慢步行'
          : '拐角30m内无可靠临街可见地标，改用几何步距锚定'
    };
  }

  const ranked = [...eligible].sort((a, b) => {
    if (scene.dimMode) {
      const aLit = isNightVisibleLandmark(a) ? 0 : 1;
      const bLit = isNightVisibleLandmark(b) ? 0 : 1;
      if (aLit !== bLit) return aLit - bLit;
    }
    const aSameSide = getExpectedSideForTurn(a.turn) === a.side ? 0 : 1;
    const bSameSide = getExpectedSideForTurn(b.turn) === b.side ? 0 : 1;
    if (aSameSide !== bSameSide) return aSameSide - bSameSide;
    const aCorner = toFiniteNumber(a.cornerIndex) ?? 0;
    const bCorner = toFiniteNumber(b.cornerIndex) ?? 0;
    if (aCorner !== bCorner) return aCorner - bCorner;
    const aDist = toFiniteNumber(a.distToCornerM) ?? 99;
    const bDist = toFiniteNumber(b.distToCornerM) ?? 99;
    return aDist - bDist;
  });

  const chosen = ranked[0];
  return {
    landmark: chosen,
    abstain: false,
    // 阴/雪天认地标没晴天那么稳，置信封顶 MEDIUM，不标 HIGH
    confidence: scene.dimMode ? 'MEDIUM' : 'HIGH',
    reason: scene.nightMode
      ? '夜间亮灯显眼商铺优先匹配'
      : scene.key === 'snow'
        ? '雪天能见度低，亮灯招牌优先匹配'
        : scene.key === 'cloudy'
          ? '阴天光照弱，亮灯/临街显眼地标优先匹配'
          : '临街显眼地标优先匹配'
  };
}

function computeTmcsDelayMin(entry, scene) {
  const congestedM = toFiniteNumber(entry.tmcsCongestedM) ?? 0;
  const severeM = toFiniteNumber(entry.tmcsSevereM);
  const slowM = toFiniteNumber(entry.tmcsSlowM);
  const unknownM = toFiniteNumber(entry.tmcsUnknownM) ?? 0;

  let delay = 0;
  if (severeM !== null || slowM !== null) {
    delay += ((severeM ?? 0) / 160) + ((slowM ?? 0) / 360);
  } else {
    delay += congestedM / 220;
  }
  if (unknownM >= 150) {
    delay += Math.min(1.5, unknownM / 400);
  }
  return Math.round(delay * scene.trafficFactor * 10) / 10;
}

function evaluateEntry(entry, scene, qianyu, spatial = null) {
  const walkMin = toFiniteNumber(entry.walkMin);
  const walkM = toFiniteNumber(entry.walkM);
  const driveTested = Boolean(entry.driveTested) && toFiniteNumber(entry.driveMin) !== null;
  const driveMin = driveTested ? toFiniteNumber(entry.driveMin) : null;
  const driveM = driveTested ? toFiniteNumber(entry.driveM) : null;
  const rawDetourM = driveTested ? toFiniteNumber(entry.detourM) : null;
  // 伪绕行守卫：绕行不可能超过驾车全程；driveM-walkM 在长驾车短步行时会造出数千米假绕行。
  const detourM = rawDetourM !== null && driveM !== null && (rawDetourM > driveM || rawDetourM < 0) ? null : rawDetourM;
  const tmcsCongestedM = driveTested ? toFiniteNumber(entry.tmcsCongestedM) : null;
  const tmcsUnknownM = driveTested ? toFiniteNumber(entry.tmcsUnknownM) : null;
  const pedestrianSnapped = Boolean(entry.pedestrianSnapped);
  const snapDistM = pedestrianSnapped ? (toFiniteNumber(entry.snapDistM) ?? 0) : 0;
  const snapWalkMin = pedestrianSnapped ? (toFiniteNumber(entry.snapWalkMin) ?? 0) : 0;

  const walkEffectiveMin = walkMin !== null ? +(walkMin * scene.walkFactor).toFixed(1) : null;
  const tmcsDelayMin = driveTested ? computeTmcsDelayMin(entry, scene) : null;

  // 真实物理对比：
  //    不再叠加 tmcsDelayMin 以免双重计费；仅补步行街禁车吸附的末端步行耗时）
  // 2) dropoffPlusWalkMin：在巷口/入口落客后真实步行进店（若为步行街吸附，即落客点到店门的真实步行；否则由入口步行耗时与落客耗时明确分离，不要把整段 driveMin 重复叠加）
  let directDoorMin = null;
  let dropoffWalkMin = null;
  let flipMin = null;
  let recommendedMode = 'walk_entrance';

  if (driveTested && driveMin !== null) {
    directDoorMin = +(driveMin + (pedestrianSnapped ? snapWalkMin * scene.walkFactor : 0)).toFixed(1);
    dropoffWalkMin = pedestrianSnapped ? +(snapWalkMin * scene.walkFactor).toFixed(1) : walkEffectiveMin;

    if (walkEffectiveMin !== null) {
      // 有符号翻转临界 Δt_flip = directDoorMin - walkEffectiveMin
      // 正值（+）：直达店门已比巷口步行慢 Δt_flip 分钟（已倒挂，应巷口落客/步行）
      // 负值（-）：直达店门当前快 |Δt_flip| 分钟，末段再缓行 |Δt_flip| 分钟即发生翻转
      flipMin = +(directDoorMin - walkEffectiveMin).toFixed(1);

      const severeAlleyPenalty =
        pedestrianSnapped ||
        (detourM !== null && detourM >= 450) ||
        (tmcsCongestedM !== null && tmcsCongestedM >= 250);

      if (pedestrianSnapped) {
        recommendedMode = 'taxi_dropoff';
      } else if (flipMin > 0 && severeAlleyPenalty) {
        recommendedMode = 'taxi_dropoff';
      } else if (flipMin > 0) {
        recommendedMode = 'walk_entrance';
      } else if (scene.wetMode && flipMin <= -0.5) { // 雨/雪天步行代价高，直达店门门槛放宽
        recommendedMode = 'taxi_to_door';
      } else if (flipMin <= -1.5 && (detourM === null || detourM < 450)) {
        recommendedMode = 'taxi_to_door';
      } else {
        recommendedMode = 'walk_entrance';
      }
    } else {
      recommendedMode = pedestrianSnapped ? 'taxi_dropoff' : 'taxi_to_door';
    }
  }

  // 合并千舆与确定性地标（并做严格白名单和侧向核验）
  const detLandmark = selectDeterministicLandmark(entry, scene.key);
  let selectedLandmark = detLandmark.landmark;
  let abstain = detLandmark.abstain;
  let confidence = detLandmark.confidence;
  let landmarkSource = 'deterministic';
  const guardNotes = [];

  const qEntry = qianyu?.used ? qianyu.landmarkByEntry?.[entry.id] : null;
  if (qEntry) {
    if (qEntry.abstain) {
      selectedLandmark = null;
      abstain = true;
      confidence = 'LOW_ABSTAIN';
      landmarkSource = 'qianyu_abstain';
    } else if (qEntry.landmarkId) {
      const matched = (entry.landmarks || []).find((lm) => lm.id === qEntry.landmarkId);
      const validVisibility = matched && (scene.nightMode ? isNightVisibleLandmark(matched) : isDayVisibleLandmark(matched));
      const validDist = matched && (toFiniteNumber(matched.distToCornerM) ?? 0) <= 45;
      const validSide = matched && (!qEntry.side || qEntry.side === matched.side);
      if (matched && validVisibility && validDist && validSide) {
        selectedLandmark = matched;
        abstain = false;
        confidence = qEntry.confidence || 'HIGH';
        landmarkSource = 'qianyu';
      } else {
        guardNotes.push(`千舆地标 ${qEntry.landmarkId} 未通过白名单/可见性/同侧校验，已回退确定性结果`);
      }
    }
  }

  if (!abstain && flipMin !== null && Math.abs(flipMin) <= 1.2 && confidence === 'HIGH') {
    confidence = 'MEDIUM';
  }

  // 同段可比：统一为「入口到店门」末段负担。直达用驾车末段，落客/步行用步行末段，
  // 不再把整段车程与纯步行混排；arrivalBasis 明示口径。
  const arrivalBasis = recommendedMode === 'taxi_to_door' && directDoorMin !== null ? 'drive_last_segment' : 'walk_last_segment';
  const effectiveArrivalMin =
    arrivalBasis === 'drive_last_segment' ? directDoorMin
      : walkEffectiveMin ?? directDoorMin ?? 999;

  const corners = Array.isArray(entry.corners) ? entry.corners : [];
  // 地标可能在第 2 个拐角：转向必须跟随所选地标所在拐角，不能恒用第 1 拐角，否则卡面左右转与地标错位。
  const landmarkCorner = selectedLandmark ? corners[selectedLandmark.cornerIndex ?? 0] || corners[0] || null : corners[0] || null;
  const primaryCorner = landmarkCorner;
  const lockedTurn = selectedLandmark?.turn || (primaryCorner
    ? primaryCorner.inPoint && primaryCorner.cornerPoint && primaryCorner.outPoint
      ? crossTurn(primaryCorner.inPoint, primaryCorner.cornerPoint, primaryCorner.outPoint)
      : primaryCorner.turn || '直行'
    : null);

  const isoCovered = isochroneCoverage(entry, spatial);
  const uncertaintyMin = +Math.max(0, (
    Math.min(1.5, (tmcsUnknownM ?? 0) / 400) +
    (abstain ? 1.2 : 0) +
    (confidence === 'MEDIUM' ? 0.4 : confidence === 'LOW_ABSTAIN' ? 0.8 : 0) +
    (driveTested ? 0 : 0.5) +
    (walkMin === null ? 0.8 : 0) +
    (isoCovered === true ? -0.3 : isoCovered === false ? 0.6 : 0)
  )).toFixed(1);
  // 线索缺口（分钟等效，公开公式）：拒答 1.4 / 无地标 1.0；
  // 有地标时按距拐角远近计 0~0.6，置信惩罚与未知路况再叠加。
  const cluePenaltyMin = +Math.max(0, (
    (abstain ? 1.4 : selectedLandmark ? Math.min(0.6, (toFiniteNumber(selectedLandmark.distToCornerM) ?? 45) / 75) : 1.0) +
    (confidence === 'MEDIUM' ? 0.35 : confidence === 'LOW_ABSTAIN' ? 0.7 : 0) +
    Math.min(0.6, (tmcsUnknownM ?? 0) / 800) +
    (lockedTurn ? 0 : 0.25)
  )).toFixed(2);
  // 数真实转弯和折返，排除步行路径缺少拐角时提取的直行参考点。
  const turns = corners.filter(c => ['左转', '右转', '折返'].includes(c?.turn)).length;
  const walkBurdenMin = walkEffectiveMin !== null && Array.isArray(entry.corners)
    ? +(walkEffectiveMin + 0.5 * turns).toFixed(2) : null;

  // 绕行按 30 km/h 折时。该指标只做排序，实时车程里已经包含了拥堵。
  const trafficBurdenMin = driveTested && detourM !== null && detourM >= 0 &&
    tmcsCongestedM !== null && tmcsUnknownM !== null &&
    (!pedestrianSnapped || toFiniteNumber(entry.snapWalkMin) !== null)
    ? +(tmcsDelayMin + detourM / 500 + snapWalkMin * scene.walkFactor).toFixed(2) : null;
  return {
    turns, walkBurdenMin, trafficBurdenMin,
    uncertaintyMin,
    cluePenaltyMin,
    isochroneCovered: isoCovered,
    id: entry.id,
    name: entry.name,
    category: entry.category || '',
    location: entry.location,
    lng: entry.lng,
    lat: entry.lat,
    azimuth: entry.azimuth,
    directionLabel: entry.directionLabel || '',
    walkMin,
    walkM,
    walkEffectiveMin,
    driveTested,
    driveMin,
    driveM,
    directDoorMin,
    dropoffWalkMin,
    detourM,
    tmcsCongestedM,
    tmcsUnknownM,
    tmcsDelayMin,
    pedestrianSnapped,
    snapDistM,
    snapWalkMin,
    dropoffLocation: entry.dropoffLocation || null,
    flipMin,
    recommendedMode,
    effectiveArrivalMin, arrivalBasis,
    selectedLandmark,
    abstain,
    confidence,
    landmarkSource,
    lockedTurn,
    primaryCorner,
    guardNotes
  };
}

// 运行时实时接驳决策模型：探店当下直调高德实测算广义到达成本，千舆等时圈/客群作可达收益代理。
// 这是落客接驳决策（在哪下车、走哪口），当下实时裁决。
// 成本全部来自高德实测字段；收益只用千舆等时圈覆盖与客群字段，缺失即 null 不编造。
// 货币化只用建议时间价值阈值换算（默认 0.5 元/等效分钟，建议值非实测），便于横向比较。
export const SUGGESTED_VALUE_OF_TIME_YUAN_PER_MIN = 0.5;
export function spatialEconomics(evaluated, spatial = null, options = {}) {
  if (!Array.isArray(evaluated) || evaluated.length === 0) return null;
  const vot = Number.isFinite(options?.valueOfTimeYuanPerMin) && options.valueOfTimeYuanPerMin > 0
    ? options.valueOfTimeYuanPerMin : SUGGESTED_VALUE_OF_TIME_YUAN_PER_MIN;
  const profileFields = spatial?.profile?.summary?.numericFields;
  const crowdSignal = Array.isArray(profileFields) && profileFields.length > 0
    ? profileFields.length : null;
  const minArrival = Math.min(...evaluated.map((e) => e.effectiveArrivalMin ?? 999));
  const rows = evaluated.map((e) => {
    const detourMin = e.driveTested && e.detourM !== null ? +(e.detourM / 500).toFixed(2) : null;
    const congestionMin = e.driveTested ? e.tmcsDelayMin : null;
    const walkMinEq = e.walkEffectiveMin;
    const snapMinEq = e.pedestrianSnapped ? +(e.snapWalkMin || 0).toFixed(2) : 0;
    const guardrailPenaltyMin = +(Math.max(0, (e.effectiveArrivalMin ?? 999) - (minArrival + 2)) * 10).toFixed(2);
    const lensPenaltyMin = +(((options?.lens === 'certainty' ? (e.uncertaintyMin ?? 0) * 3
      : options?.lens === 'walk' ? (e.walkBurdenMin ?? (e.walkEffectiveMin ?? 0) + 3) * 1.5 + (e.turns ?? 0) * 0.5
      : options?.lens === 'traffic' ? (e.trafficBurdenMin ?? 0) * 0.5
      : options?.lens === 'time' ? (e.effectiveArrivalMin ?? 0) * 2 : 0)
      + (e.driveTested ? 0 : 4) + (e.walkEffectiveMin == null ? 2 : 0))).toFixed(2);
    const parts = [detourMin, congestionMin, walkMinEq, snapMinEq, guardrailPenaltyMin, lensPenaltyMin].filter((v) => v !== null);
    const generalizedCostMin = parts.length ? +parts.reduce((a, b) => a + b, 0).toFixed(2) : null;
    const coverage = e.isochroneCovered === true ? 1 : e.isochroneCovered === false ? 0 : null;
    // Numeric field count describes the response schema, not local foot traffic.
    // This store-wide profile is context only. Per-entrance evidence is spatial.
    const benefitProxy = coverage;
    const benefitTermMin = benefitProxy === null ? null : +(benefitProxy * 2).toFixed(2);
    const netUtility = generalizedCostMin === null ? null
      : +(((benefitTermMin ?? 0)) - generalizedCostMin).toFixed(2);
    const yuan = (min) => min === null ? null : +(min * vot).toFixed(2);
    // 谷歌Agent五件套权重：收益0.42 成本0.22 时间0.24 风险0.12（建议权重，明示非实测拟合）
    const weights = { benefit: 0.42, cost: 0.22, time: 0.24, risk: 0.12 };
    const weightedScore = generalizedCostMin === null ? null : +(
      weights.benefit * (benefitTermMin ?? 0)
      - weights.cost * generalizedCostMin
      - weights.time * (e.effectiveArrivalMin ?? generalizedCostMin)
      - weights.risk * (e.uncertaintyMin ?? 0)
    ).toFixed(2);
    // 不确定性区间：净效用 ± 不确定性等效分钟（未知路况/缺测/收益缺失/等时圈外逐项加宽，公开口径）
    const uncReasons = [];
    let unc = Number.isFinite(e.uncertaintyMin) ? e.uncertaintyMin : 0.5;
    if (!e.driveTested) { unc += 0.4; uncReasons.push('驾车未实测'); }
    if (benefitProxy === null) { unc += 0.6; uncReasons.push('千舆收益缺失'); }
    if ((e.tmcsUnknownM ?? 0) >= 150) uncReasons.push(`未知路况${e.tmcsUnknownM}m`);
    if (e.isochroneCovered === false) uncReasons.push('等时圈外');
    if (e.abstain) uncReasons.push('深夜拒答地标');
    unc = +Math.min(3, Math.max(0.2, unc)).toFixed(2);
    const interval = netUtility === null ? null : {
      low: +(netUtility - unc).toFixed(2), high: +(netUtility + unc).toFixed(2), halfWidthMin: unc,
      confidence: unc <= 0.6 ? 'HIGH' : unc <= 1.4 ? 'MEDIUM' : 'LOW',
      reasons: uncReasons.length ? uncReasons : ['实测齐备、等时圈互证']
    };
    return {
      id: e.id, name: e.name, uncertainty: interval,
      cost: { detourMin, congestionMin, walkMinEq, snapMinEq, guardrailPenaltyMin, lensPenaltyMin, generalizedCostMin },
      benefit: { isochroneCovered: e.isochroneCovered, crowdFieldCount: crowdSignal, benefitProxy },
      decomposition: {
        benefitTermMin, costTermMin: generalizedCostMin, netUtilityMin: netUtility,
        benefitTermYuan: yuan(benefitTermMin), costTermYuan: yuan(generalizedCostMin),
        netUtilityYuan: yuan(netUtility),
        benefitMissing: benefitProxy === null,
        weights, weightedScore,
        formula: '净效用 = 收益代理×2等效分钟 − 广义成本等效分钟；货币化 = 等效分钟 × 建议时间价值'
      },
      netUtility,
      dataNote: coverage === null ? '千舆等时圈未覆盖判定，收益项缺失不编造（净效用按收益0计并明示缺失）' : '按入口的步行圈覆盖计算比较分，客群画像仅作街区背景'
    };
  });
  const ranked = [...rows].filter((r) => r.netUtility !== null)
    .sort((a, b) => b.netUtility - a.netUtility);
  // 帕累托星标：成本低、收益高、不确定性低三维不被任何入口全面压过者标星（非支配集）
  for (const r of rows) {
    const c = r.cost.generalizedCostMin, b = r.decomposition.benefitTermMin ?? 0, u = r.uncertainty?.halfWidthMin ?? 3;
    r.pareto = c !== null && !rows.some((o) => o !== r && o.cost.generalizedCostMin !== null
      && o.cost.generalizedCostMin <= c && (o.decomposition.benefitTermMin ?? 0) >= b
      && (o.uncertainty?.halfWidthMin ?? 3) <= u
      && (o.cost.generalizedCostMin < c || (o.decomposition.benefitTermMin ?? 0) > b || (o.uncertainty?.halfWidthMin ?? 3) < u));
  }
  // 翻转临界点：榜首与次席净效用差=次席需改善（或榜首需恶化）的等效分钟，区间重叠则明示不稳
  const flipCritical = ranked.length >= 2 ? {
    leaderId: ranked[0].id, leaderName: ranked[0].name,
    challengerId: ranked[1].id, challengerName: ranked[1].name,
    marginMin: +(ranked[0].netUtility - ranked[1].netUtility).toFixed(2),
    intervalsOverlap: ranked[0].uncertainty && ranked[1].uncertainty
      ? ranked[0].uncertainty.low <= ranked[1].uncertainty.high : null,
    note: ''
  } : null;
  if (flipCritical) flipCritical.note = `「${flipCritical.challengerName}」需改善 ${flipCritical.marginMin} 等效分钟（或「${flipCritical.leaderName}」拥堵/绕行恶化同等幅度）才翻转榜首${flipCritical.intervalsOverlap ? '；两者不确定性区间重叠，榜首不稳，临界附近慎选' : '；区间不重叠，榜首稳固'}`;
  return {
    paretoIds: rows.filter((r) => r.pareto).map((r) => r.id),
    flipCritical,
    model: 'runtime_dropoff_cost_benefit',
    rows, rankedIds: ranked.map((r) => r.id),
    bestByUtilityId: ranked[0]?.id || null,
    crowdSignalPresent: crowdSignal !== null,
    weights: { benefit: 0.42, cost: 0.22, time: 0.24, risk: 0.12 },
    weightsNote: '建议权重 收益0.42/成本0.22/时间0.24/风险0.12，权重分与净效用并列明示，不冒充实测拟合',
    valueOfTimeYuanPerMin: vot,
    valueOfTimeNote: `建议时间价值 ${vot} 元/等效分钟（建议阈值，非实测、非收费）`,
    note: '运行时实时决策：广义到达成本=当下绕行+拥堵+步行+禁车吸附等效分钟（高德实时实测）；圈内入口的比较分折算为 2 分钟，圈外为 0。客群画像不计分，比较分不预测营收；货币化用建议时间价值换算'
  };
}

// 硬软约束隔离：硬约束直接剔除或锁定策略，不参与加权抵消；软约束只进排序与不确定性。
export function constraintAudit(evaluatedAll, evaluated, profile) {
  const keptIds = new Set((evaluated || []).map((e) => e.id));
  const excluded = (evaluatedAll || []).filter((e) => !keptIds.has(e.id)).map((e) => ({
    id: e.id, name: e.name,
    reasons: ['步行与驾车均未测得（硬约束：无实测路径不参与排序）']
  }));
  const hard = []; const reminders = [];
  for (const e of evaluated || []) {
    if (e.pedestrianSnapped) hard.push({ id: e.id, name: e.name, rule: '禁车步行区吸附', effect: '禁止直达店门，锁定巷口落客' });
    if (profile?.nightMode && e.abstain) hard.push({ id: e.id, name: e.name, rule: '深夜无亮灯地标', effect: '拒答地标指路，改几何步距锚定' });
    if (e.walkM !== null && e.walkM !== undefined && e.walkM > 450) reminders.push({ id: e.id, name: e.name, rule: `步行${e.walkM}m超450m提醒线`, effect: `该入口步行 ${e.walkM} 米，超过 450 米提醒线，请确认可接受再选` });
    const detourRatio = e.driveTested && e.detourM !== null && e.walkM ? +(1 + e.detourM / Math.max(1, e.walkM)).toFixed(2) : null;
    if (detourRatio !== null && detourRatio > 1.85) reminders.push({ id: e.id, name: e.name, rule: `绕行比${detourRatio}超1.85提醒线`, effect: '驾车可能绕行，请对比巷口步行' });
  }
  return {
    excluded, hard, reminders,
    thresholds: { walkMaxM: 450, detourRatioMax: 1.85 },
    soft: ['有效到达耗时', '绕行米数', '拥堵米数', '不确定性等效分钟', '透镜目标（2分钟护栏内）'],
    note: '硬约束先剔除/锁定、不可被收益抵消；软约束只在可行集内排序'
  };
}

// 千舆三级降级链明示：L1空间算子齐、L2仅复核或部分空间、L3确定性规则。每级写清丢了什么。
export function degradationChain(qianyu, spatial) {
  const isoSummary = spatial?.isochrone?.summary;
  const isoOk = spatial?.isochrone?.status === 'ok' && !isoSummary?.reason
    && ((Array.isArray(isoSummary?.polygon) && isoSummary.polygon.length >= 3)
      || (Array.isArray(isoSummary?.regions) && isoSummary.regions.length > 0))
    && Number.isFinite(isoSummary?.areaKm2) && isoSummary.areaKm2 > 0;
  const profOk = spatial?.profile?.status === 'ok'
    && Array.isArray(spatial?.profile?.summary?.numericFields)
    && spatial.profile.summary.numericFields.length > 0;
  const checked = Boolean(qianyu?.checked);
  const attempted = Boolean(spatial?.isochrone || spatial?.profile || qianyu?.status);
  let level, label, lost;
  if (isoOk && profOk) { level = 1; label = 'L1 千舆空间算子齐（等时圈+客群）'; lost = '无'; }
  else if (isoOk || profOk || checked) {
    level = 2; label = 'L2 千舆部分可用（仅复核或单算子）';
    lost = [!isoOk && '等时圈覆盖判定', !profOk && '客群信号', !checked && '千舆交叉复核'].filter(Boolean).join('、') || '无';
  } else { level = 3; label = attempted ? 'L3 确定性规则（千舆本次未返回可用算子）' : 'L3 确定性规则（未接千舆）'; lost = '等时圈覆盖判定、客群信号、千舆交叉复核'; }
  return {
    level, label, lost, isoOk, profOk,
    chain: ['L1 等时圈+客群入决策', 'L2 仅复核/单算子，缺失项明示不编造', 'L3 高德实测+确定性规则裁决'],
    decided: Boolean(qianyu?.decided),
    note: '千舆未参与裁决（decided=false）；降级不改变硬约束，缺失项不编造'
  };
}

// 无解兜底阶梯：逐级放宽建议阈值，最后拒答不虚构。半径等数字均为建议。
export function fallbackLadder(strategy) {
  const active = strategy === 'NO_VALID_ENTRY' || strategy === 'ABSTAIN_GEOMETRY_ANCHOR';
  return {
    active,
    steps: [
      { step: 1, action: '扩大核查半径重试（建议 600m→900m，建议阈值）', status: strategy === 'NO_VALID_ENTRY' ? '建议执行' : '未触发' },
      { step: 2, action: '换情境/稍后重试实时路况与步行路径', status: active ? '建议执行' : '未触发' },
      { step: 3, action: '退到直达店门导航或几何步距锚定，不给地标指路', status: strategy === 'ABSTAIN_GEOMETRY_ANCHOR' ? '已执行' : '未触发' },
      { step: 4, action: '仍无解则主动拒答，明示无可用入口，不虚构结论', status: strategy === 'NO_VALID_ENTRY' ? '已执行' : '未触发' }
    ],
    note: '兜底阶梯逐级放宽，硬约束（禁车、深夜拒答）不放宽'
  };
}

function buildFlipSummary(best) {
  if (!best.driveTested) {
    return best.walkMin !== null
      ? '该入口仅测步行路径，未发驾车实况对比。'
      : '该入口步行与驾车均未测得，无车步对比数据。';
  }
  if (best.flipMin === null) {
    // S02/S03 自相矛盾修复：驾车已实测但步行未测得时，不要能说“仅测步行/未发驾车”。
    return '该入口步行路径未测得，无法计算车步翻转临界；直达耗时为驾车实测。';
  }
  if (best.pedestrianSnapped) {
    return `末段属禁车/步行区（距店 ${best.snapDistM}m 自动吸附落客），无法开车直抵店门。`;
  }
  if (best.flipMin > 0) {
    return `已倒挂 +${best.flipMin} 分钟（直达店门比入口步行更慢，巷口落客更稳）。`;
  }
  if (best.flipMin < 0) {
    return `临界安全边际 ${best.flipMin} 分钟（负号表示直达仍更快，末段再慢 ${Math.abs(best.flipMin)} 分钟即翻转为巷口落客）。`;
  }
  return '临界平衡 0.0 分钟（步行与直达店门耗时持平，轻微缓行即倒挂）。';
}

function buildDecisionCard(best, scene, strategy) {
  const lmText = best.selectedLandmark
    ? `${best.selectedLandmark.side}「${best.selectedLandmark.name}」（距拐角 ${best.selectedLandmark.distToCornerM}m）`
    : null;
  const turnText = best.lockedTurn && best.lockedTurn !== '直行' ? best.lockedTurn : '顺路前行';
  const congestionNote =
    best.driveTested && best.tmcsCongestedM !== null && best.tmcsCongestedM > 0
      ? `，末段实时拥堵 ${best.tmcsCongestedM}m`
      : '';
  const unknownNote =
    best.driveTested && best.tmcsUnknownM !== null && best.tmcsUnknownM >= 150
      ? `（含 ${best.tmcsUnknownM}m 未知路况支路）`
      : '';

  if (strategy === 'ABSTAIN_GEOMETRY_ANCHOR') {
    const walkPart = best.walkMin !== null ? `步行约 ${best.walkMin} 分钟（${best.walkM ?? 0}m）` : '按高德语音步距前行';
    const turnPart = best.primaryCorner ? `，距店约 ${best.primaryCorner.distToShopM}m 处${turnText}` : '';
    return `深夜暗巷无可靠亮灯地标，已主动拒答地标指路；建议从「${best.name}」进入，${walkPart}${turnPart}。`;
  }

  if (strategy === 'taxi_dropoff') {
    const reasonPart = best.pedestrianSnapped
      ? `前方为禁车步行区（距店 ${best.snapDistM}m 落客，需步行 ${best.snapWalkMin} 分钟）`
      : best.detourM !== null && best.detourM > 0
        ? `直达店门需绕行 ${best.detourM}m${congestionNote}${unknownNote}`
        : `末段车步倒挂${congestionNote}${unknownNote}`;
    const guidePart = lmText ? `下车后认准${lmText}${turnText}进巷` : `下车后沿通道步行约 ${best.pedestrianSnapped ? best.snapWalkMin : (best.walkMin ?? best.snapWalkMin)} 分钟`;
    return best.pedestrianSnapped
      ? `打车建议定「${best.name}」巷口落客：${reasonPart}；${guidePart}。`
      : `打车建议定「${best.name}」巷口落客：${reasonPart}；${guidePart}。${buildFlipSummary(best)}`;
  }

  if (strategy === 'taxi_to_door') {
    const doorPart = `当前「${scene.label}」下直达店门约 ${best.directDoorMin} 分钟${congestionNote}${unknownNote}`;
    const guidePart = lmText ? `，临近拐角可留意${lmText}${turnText}` : '';
    return `建议直接打车至店门：${doorPart}${guidePart}。${buildFlipSummary(best)}`;
  }

  const walkPart = best.walkMin !== null ? `实测步行 ${best.walkMin} 分钟（${best.walkM ?? 0}m）` : '步行路径未测得，按几何步距前行';
  const detourPart = best.driveTested && best.detourM !== null && best.detourM > 0 ? `，打车进巷需多绕 ${best.detourM}m` : '';
  const guidePart = lmText ? `；拐角认准${lmText}${turnText}` : '';
  return `建议从「${best.name}」步行进入：${walkPart}${detourPart}${congestionNote}${guidePart}。`;
}

const NO_MEASURED_ROUTE_CARD = '当前门店各入口步行与驾车路径均未测得，请更换门店或稍后重试，系统不虚构到达结论。';

export function decide(entries, scene = 'day', qianyu = null, options = {}) {
  const safeScene = normalizeScene(scene);
  const world = normalizeWorld(options?.world);
  const worldProfile = WORLD_PROFILES[world];
  const profile = SCENE_PROFILES[safeScene];

  if (!Array.isArray(entries) || entries.length === 0) {
    return {
      scene: safeScene,
      sceneLabel: profile.label,
      bestEntryId: null,
      best: null,
      strategy: 'NO_VALID_ENTRY',
      confidence: 'LOW_ABSTAIN',
      flipMin: null,
      flipSummary: '无可用入口数据，无法计算临界翻转。',
      selectedLandmark: null,
      lockedTurn: null,
      card: '当前门店周边 600 米内暂无有效实测入口路径，请更换门店或扩大核查范围。',
      rationale: '空入口安全兜底，未做任何虚构推演。',
      decisionSource: 'deterministic_empty_fallback',
      qianyuUsed: Boolean(qianyu?.used),
    qianyuChecked: Boolean(qianyu?.checked),
    qianyuDecided: Boolean(qianyu?.decided),
      qianyuStatus: qianyu?.status || 'not_invoked',
      guardNotes: [],
      entrances: [],
      world, worldLabel: worldProfile.label, lens: worldProfile.lens,
      lensObjective: worldProfile.objective, lensRationale: '无入口数据，透镜未参与排序。',
      narrative: `${worldProfile.narrative}：无可用入口，拒绝虚构结论。`,
      constraints: constraintAudit([], [], profile), degradation: degradationChain(qianyu, options?.spatial || null), fallback: fallbackLadder('NO_VALID_ENTRY'),
      evidenceChain: [{ step:'physical', source:'amap_live', claim:'600m 内无有效入口路径', value:null }]
    };
  }

  const spatial = options?.spatial || null;
  const evaluatedAll = entries.map((e) => evaluateEntry(e, profile, qianyu, spatial));
  // 步行与驾车双双未测得的入口不可用：不参与排序（避免 999 分钟入口被包装成推荐）
  const evaluated = evaluatedAll.filter((e) => e.walkMin !== null || e.driveTested);
  if (evaluated.length === 0) {
    return {
      scene: safeScene, sceneLabel: profile.label, bestEntryId: null, best: null,
      strategy: 'NO_VALID_ENTRY', confidence: 'LOW_ABSTAIN', flipMin: null,
      flipSummary: '全部入口步行与驾车均未测得，无法计算临界翻转。',
      selectedLandmark: null, lockedTurn: null,
      card: NO_MEASURED_ROUTE_CARD,
      rationale: '入口数据全空安全兜底，未做任何虚构推演。',
      decisionSource: 'deterministic_empty_fallback',
      qianyuUsed: Boolean(qianyu?.used), qianyuChecked: Boolean(qianyu?.checked),
      qianyuDecided: Boolean(qianyu?.decided), qianyuStatus: qianyu?.status || 'not_invoked',
      qianyuTraceIds: qianyu?.traceIds || [], qianyuCrossCheck: qianyu?.crossCheck || null,
      guardNotes: ['全部入口无可用实测数据，触发 NO_VALID_ENTRY 兜底'],
      entrances: evaluatedAll,
      world, worldLabel: worldProfile.label, lens: worldProfile.lens,
      lensObjective: worldProfile.objective, lensRationale: '无可用入口数据，透镜未参与排序。',
      narrative: `${worldProfile.narrative}：无可用入口，拒绝虚构结论。`,
      constraints: constraintAudit(evaluatedAll, [], profile), degradation: degradationChain(qianyu, spatial), fallback: fallbackLadder('NO_VALID_ENTRY'),
      evidenceChain: [{ step:'physical', source:'amap_live', claim:'全部入口步行/驾车均未测得', value:null }]
    };
  }

  evaluated.sort((a, b) => {
    if (profile.nightMode && a.abstain !== b.abstain) {
      return a.abstain ? 1 : -1;
    }
    if (a.effectiveArrivalMin !== b.effectiveArrivalMin) {
      return a.effectiveArrivalMin - b.effectiveArrivalMin;
    }
    const aDetour = a.detourM ?? 0;
    const bDetour = b.detourM ?? 0;
    if (aDetour !== bDetour) return aDetour - bDetour;
    const aCong = a.tmcsCongestedM ?? 0;
    const bCong = b.tmcsCongestedM ?? 0;
    return aCong - bCong;
  });

  let best = evaluated[0];
  const guardNotes = [...(best.guardNotes || [])];

  if (qianyu?.used && qianyu.bestEntryId) {
    const qPick = evaluated.find((e) => e.id === qianyu.bestEntryId);
    if (qPick && qPick.effectiveArrivalMin <= best.effectiveArrivalMin + 2.0) {
      best = qPick;
    } else if (qPick) {
      guardNotes.push('千舆所选入口耗时明显劣于物理最优入口（>2分钟），保持物理最优入口');
    }
  }

  // 世界透镜重排（护栏：物理最优 +2 分钟内）
  const physicalBest = evaluated[0];
  const pool = evaluated.filter(e =>
    e.effectiveArrivalMin <= physicalBest.effectiveArrivalMin + 2 &&
    !(profile.nightMode && e.abstain && !physicalBest.abstain));
  let lensRationale = `${worldProfile.objective}。`;
  if (worldProfile.lens === 'certainty') {
    const certPick = [...pool].sort((a,b)=> (a.uncertaintyMin-b.uncertaintyMin) || (a.effectiveArrivalMin-b.effectiveArrivalMin))[0];
    if (certPick && certPick.id !== best.id) {
      lensRationale += ` 物理最优「${physicalBest.name}」不确定性 ${physicalBest.uncertaintyMin} 分钟等效，改选 2 分钟护栏内更确定的「${certPick.name}」（${certPick.uncertaintyMin}，多走 ${+(certPick.effectiveArrivalMin-physicalBest.effectiveArrivalMin).toFixed(1)} 分钟）。`;
      guardNotes.push('观测站透镜在 2 分钟护栏内以确定性换时间，差值已明示');
      best = certPick;
    } else {
      lensRationale += ` 物理最优入口同时也是护栏内最确定入口（不确定性 ${best.uncertaintyMin} 分钟等效），不换口。`;
    }
  } else if (worldProfile.lens === 'walk' || worldProfile.lens === 'traffic') {
    const walk = worldProfile.lens === 'walk';
    const metric = walk ? 'walkBurdenMin' : 'trafficBurdenMin';
    // pool 继承物理排序，指标相同时保留更快的入口，缺测不按零成本计算。
    const measured = pool.filter(e => e[metric] !== null);
    best = measured.sort((a, b) => a[metric] - b[metric])[0] ?? physicalBest;
    if (measured.length) {
      const detail = walk
        ? `步行折合 ${best.walkEffectiveMin} 分钟，关键转弯 ${best.turns} 处`
        : `路况折合 ${best.tmcsDelayMin} 分钟，绕行 ${best.detourM} 米（按 30 km/h），落客后步行折合 ${+(best.snapWalkMin * profile.walkFactor).toFixed(2)} 分钟`;
      const diff = +(best.effectiveArrivalMin - physicalBest.effectiveArrivalMin).toFixed(1);
      lensRationale += ` 2 分钟护栏内有 ${measured.length} 个入口数据完整。「${best.name}」${detail}，合计 ${best[metric]} 等效分钟。`;
      if (best.id !== physicalBest.id) {
        lensRationale += ` 相比「${physicalBest.name}」多用 ${diff} 分钟。`;
      }
    } else {
      lensRationale += ` 2 分钟护栏内缺少完整的${walk ? '步行与转弯' : '驾车与路况'}数据，保留「${best.name}」。`;
    }
  } else {
    lensRationale += ` 按有效到达耗时调度，最优「${best.name}」${best.effectiveArrivalMin} 分钟。`;
  }
  if (reachRegions(spatial).length) {
    const covered = evaluated.filter((e) => e.isochroneCovered === true).length;
    lensRationale += ` 千舆等时圈（${spatial.isochrone.summary.travelTimeMinutes ?? 10} 分钟步行面 ${spatial.isochrone.summary.areaKm2 ?? '--'} km²）已入${worldProfile.lens === 'certainty' ? '观测站透镜不确定性' : '证据链'}：${covered}/${evaluated.length} 个入口在可达面内，推荐入口${best.isochroneCovered === true ? '在面内（不确定性 -0.3）' : best.isochroneCovered === false ? '在面外（不确定性 +0.6）' : '覆盖状态未知'}。`;
  }

  const econAlign = spatialEconomics(evaluated, spatial, { ...options, lens: worldProfile.lens });
  const utilityBest = evaluated.find((e) => e.id === econAlign?.bestByUtilityId);
  if (utilityBest && pool.some((e) => e.id === utilityBest.id)
      && !(profile.nightMode && utilityBest.abstain && !physicalBest.abstain)
      && utilityBest.id !== best.id) {
    lensRationale += ` 净效用榜首「${utilityBest.name}」在 2 分钟护栏内，推荐与净效用排行对齐。`;
    best = utilityBest;
  }
  let strategy = best.abstain ? 'ABSTAIN_GEOMETRY_ANCHOR' : best.recommendedMode;
  if (qianyu?.used && qianyu.strategy && (!qianyu.bestEntryId || qianyu.bestEntryId === best.id)) {
    if (best.abstain && qianyu.strategy !== 'ABSTAIN_GEOMETRY_ANCHOR') {
      guardNotes.push('深夜无亮灯地标强制触发拒答保护锁，覆盖千舆非拒答策略');
      strategy = 'ABSTAIN_GEOMETRY_ANCHOR';
    } else if (qianyu.strategy === 'taxi_to_door' && best.pedestrianSnapped) {
      guardNotes.push('检测到禁车步行街吸附，禁止直达店门，锁定巷口落客');
      strategy = 'taxi_dropoff';
    } else if (!best.abstain && ['taxi_dropoff', 'walk_entrance', 'taxi_to_door'].includes(qianyu.strategy)) {
      strategy = qianyu.strategy;
    }
  }

  if (qianyu?.crossCheck && qianyu.crossCheck.consistent === false) {
    guardNotes.push(`千舆交叉核验不一致：${qianyu.crossCheck.note || '与高德实测偏差超阈值'}，已保留高德实测口径`);
  }
  const card = buildDecisionCard(best, profile, strategy);
  const rationale =
    qianyu?.used && qianyu.rationale
      ? qianyu.rationale
      : qianyu?.rationale || '由确定性物理耗时、实时tmcs路况与几何硬校验引擎生成。';

  return {
    scene: safeScene,
    sceneLabel: profile.label,
    bestEntryId: best.id,
    best,
    strategy,
    confidence: strategy === 'ABSTAIN_GEOMETRY_ANCHOR' ? 'LOW_ABSTAIN' : best.confidence,
    flipMin: best.flipMin,
    flipSummary: buildFlipSummary(best),
    selectedLandmark: strategy === 'ABSTAIN_GEOMETRY_ANCHOR' ? null : best.selectedLandmark,
    lockedTurn: best.lockedTurn,
    card,
    rationale,
    decisionSource: qianyu?.decided ? 'qianyu_decided_guarded' : qianyu?.checked ? 'qianyu_checked_guarded' : 'deterministic_fallback',
    qianyuUsed: Boolean(qianyu?.used),
    qianyuChecked: Boolean(qianyu?.checked),
    qianyuDecided: Boolean(qianyu?.decided),
    qianyuStatus: qianyu?.status || 'deterministic_fallback',
    qianyuTraceIds: qianyu?.traceIds || [],
    qianyuCrossCheck: qianyu?.crossCheck || null,
    guardNotes,
    entrances: evaluated,
    economics: spatialEconomics(evaluated, spatial, { ...options, lens: worldProfile.lens }),
    constraints: constraintAudit(evaluatedAll, evaluated, profile),
    degradation: degradationChain(qianyu, spatial),
    fallback: fallbackLadder(strategy),
    world, worldLabel: worldProfile.label, lens: worldProfile.lens,
    lensObjective: worldProfile.objective, lensRationale,
    narrative: `${worldProfile.narrative}：${card}`,
    evidenceChain: [
      { step:'physical', source:'amap_live', claim:`${evaluated.length} 个独立方向入口真实步行/驾车实测`, value: evaluated.map(e=>e.id) },
      { step:'flip', source:'deterministic', claim: buildFlipSummary(best), value: best.flipMin },
      { step:'landmark', source: best.landmarkSource, claim: best.selectedLandmark ? `${best.selectedLandmark.side}「${best.selectedLandmark.name}」距拐角 ${best.selectedLandmark.distToCornerM}m` : '无可靠地标，几何步距锚定/拒答', value: best.selectedLandmark?.id || null },
      { step:'qianyu', source: qianyu?.source || 'deterministic_fallback', claim: qianyu?.checked ? `千舆 REST 已交叉核验（checked，模型未参与裁决）${qianyu.crossCheck?.note ? '：' + qianyu.crossCheck.note : ''}` : '千舆未复核，确定性规则裁决', value: { status: qianyu?.status || 'deterministic_fallback', traceIds: qianyu?.traceIds || [], crossCheck: qianyu?.crossCheck || null } },
      ...(reachRegions(spatial).length ? [{ step:'spatial', source:spatial.replayed?'spatial_replay':'qianyu_live', claim:`千舆等时圈 ${spatial.isochrone.summary.areaKm2 ?? '--'} km² 入透镜不确定性，推荐入口覆盖=${best.isochroneCovered}`, value: spatial.isochrone.taskId || null }] : []),
      { step:'lens', source:'user_world_choice', claim: lensRationale, value: world }
    ]
  };
}

// 反事实矩阵：同一批真实入口，逐个改一个条件并用同一 decide() 重算。
// 每行都是完整重裁决结果，changed 标记结论是否翻转。
export function counterfactualMatrix(entries, scene = 'day', qianyu = null, world = 'spaceship', spatial = null) {
  if (!Array.isArray(entries) || entries.length === 0) return [];
  const safeScene = normalizeScene(scene);
  const safeWorld = normalizeWorld(world);
  const base = decide(entries, safeScene, qianyu, { world: safeWorld, spatial });
  const clone = (fn) => entries.map((e) => fn({ ...e }));
  const nextWorld = VALID_WORLDS[(VALID_WORLDS.indexOf(safeWorld) + 1) % VALID_WORLDS.length];
  const scenarios = [
    { id: 'other_world', label: `换${WORLD_PROFILES[nextWorld].label}`,
      run: () => decide(entries, safeScene, qianyu, { world: nextWorld, spatial }), note: '只换目标函数，数据不变' },
    ...VALID_SCENES.filter((s)=>s!==safeScene).map((s)=>({ id:`scene_${s}`, label:`若是${SCENE_PROFILES[s].label}`,
      run: () => decide(entries, s, qianyu, { world: safeWorld, spatial }), note:'步行惩罚与地标口径随情境重算，0 次新 API' })),
    { id:'congestion_cleared', label:'若末段拥堵清零',
      run: () => decide(clone((e)=> e.driveTested && e.driveMin!=null ? { ...e, driveMin: Math.max(0.5, +(e.driveMin - Math.min(e.driveMin*0.5, (e.tmcsCongestedM||0)/220)).toFixed(1)), tmcsCongestedM:0, tmcsSevereM:0, tmcsSlowM:0 } : e), safeScene, qianyu, { world: safeWorld, spatial }),
      note:'驾车耗时按拥堵米数/220 估算回落（估算，已标注）' },
    { id:'detour_removed', label:'若不用掉头绕行',
      run: () => decide(clone((e)=> e.driveTested && e.driveMin!=null ? { ...e, driveMin: Math.max(0.5, +(e.driveMin - (e.detourM||0)/500).toFixed(1)), detourM:0 } : e), safeScene, qianyu, { world: safeWorld, spatial }),
      note:'绕行米数按 30km/h 折算回落（估算，已标注）' },
    { id:'walk_slower_30', label:'若步行慢 30%（老人/行李）',
      run: () => decide(clone((e)=> e.walkMin!=null ? { ...e, walkMin: +(e.walkMin*1.3).toFixed(1) } : e), safeScene, qianyu, { world: safeWorld, spatial }),
      note:'步行耗时整体放大后重裁决' }
  ];
  return scenarios.map(({id,label,run,note})=>{
    const d = run();
    return { id, label, note, strategy:d.strategy, bestEntryId:d.bestEntryId,
      bestName: d.best?.name || null, flipMin:d.flipMin, confidence:d.confidence,
      changed: d.strategy!==base.strategy || d.bestEntryId!==base.bestEntryId, card:d.card };
  });
}

function checkNumericDrift(claimed, truth, absTol, relTol = 0.15) {
  if (!Number.isFinite(claimed) || !Number.isFinite(truth)) return false;
  const diff = Math.abs(claimed - truth);
  if (diff <= absTol) return true;
  if (truth === 0) return diff <= absTol;
  return diff / Math.abs(truth) <= relTol;
}

export function validateDecision(decision, entries) {
  const errors = [];
  if (!decision || typeof decision !== 'object') {
    return { ok: false, errors: ['decision_missing'] };
  }

  const list = Array.isArray(entries) ? entries : [];
  if (list.length === 0) {
    if (decision.strategy !== 'NO_VALID_ENTRY') {
      errors.push('empty_entries_must_return_no_valid_entry');
    }
    return { ok: errors.length === 0, errors };
  }

  // The no-route result is valid only when every source entry lacks a measured route
  // and the decision contains no selection or inferred route.
  if (decision.strategy === 'NO_VALID_ENTRY' &&
      list.every(e => toFiniteNumber(e.walkMin) === null &&
        (!e.driveTested || toFiniteNumber(e.driveMin) === null)) &&
      decision.bestEntryId === null && decision.best === null &&
      decision.selectedLandmark === null && decision.lockedTurn === null &&
      decision.flipMin === null && decision.confidence === 'LOW_ABSTAIN' &&
      decision.card === NO_MEASURED_ROUTE_CARD) {
    return { ok: true, errors };
  }
  const bestRaw = list.find((e) => e.id === decision.bestEntryId);
  if (!bestRaw || !decision.best) {
    errors.push('best_entry_not_found');
    return { ok: false, errors };
  }

  // 1. NaN / 非法负数锁
  const nonNegativeFields = [
    ['walkMin', decision.best.walkMin],
    ['walkM', decision.best.walkM],
    ['driveMin', decision.best.driveMin],
    ['driveM', decision.best.driveM],
    ['detourM', decision.best.detourM],
    ['tmcsCongestedM', decision.best.tmcsCongestedM],
    ['tmcsUnknownM', decision.best.tmcsUnknownM]
  ];
  for (const [name, val] of nonNegativeFields) {
    if (val === null || val === undefined) continue;
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      errors.push(`nan_metric:${name}`);
    } else if (val < 0) {
      errors.push(`negative_metric:${name}`);
    }
  }
  if (decision.flipMin !== null && decision.flipMin !== undefined) {
    if (typeof decision.flipMin !== 'number' || !Number.isFinite(decision.flipMin) || Math.abs(decision.flipMin) > 120) {
      errors.push('invalid_flip_margin');
    }
  }

  // 2. 禁止输出不可解释综合分（仅拦截综合/推荐类评分表述；
  //    “5分30秒”“第3分店”“门店评分4.8分”等正常表述不误报）
  if (
    typeof decision.card === 'string' &&
    /(?:综合|总|推荐|适宜|便利|到达)(?:评分|得分)?\s*[:：]?\s*\d+(?:\.\d+)?\s*分(?![钟秒店])|(?:综合评分|综合得分|推荐度)\s*[:：]?\s*\d/.test(decision.card)
  ) {
    errors.push('forbidden_composite_score_in_card');
  }

  // 3. 几何左右转校验（使用 crossTurn 实算核验）
  const cornerList = Array.isArray(bestRaw.corners) ? bestRaw.corners : [];
  const corner = decision.selectedLandmark ? cornerList[decision.selectedLandmark.cornerIndex ?? 0] || cornerList[0] || null : cornerList[0] || null;
  if (corner && corner.inPoint && corner.cornerPoint && corner.outPoint) {
    const trueTurn = crossTurn(corner.inPoint, corner.cornerPoint, corner.outPoint);
    if (decision.lockedTurn && decision.lockedTurn !== trueTurn) {
      errors.push(`turn_direction_mismatch:expected_${trueTurn}_got_${decision.lockedTurn}`);
    }
    if (typeof decision.card === 'string' && trueTurn !== '直行') {
      const opposite = trueTurn === '左转' ? '右转' : '左转';
      if (decision.card.includes(opposite) && !decision.card.includes(trueTurn)) {
        errors.push(`card_turn_reversed:expected_${trueTurn}`);
      }
    }
  }

  // 4. 地标白名单 + 同侧校验 + 45m 距离锁 + 夜间可见性锁
  const lm = decision.selectedLandmark;
  if (decision.strategy !== 'ABSTAIN_GEOMETRY_ANCHOR') {
    if (lm) {
      const rawMatch = lm.id
        ? (bestRaw.landmarks || []).find((x) => x.id === lm.id)
        : (bestRaw.landmarks || []).find((x) => x.name === lm.name);
      if (!rawMatch) {
        errors.push('landmark_not_in_whitelist');
      } else {
        if (lm.side && rawMatch.side && lm.side !== rawMatch.side) {
          errors.push(`landmark_side_mismatch:expected_${rawMatch.side}_got_${lm.side}`);
        }
        const dist = toFiniteNumber(rawMatch.distToCornerM);
        if (dist !== null && dist > 45) {
          errors.push('landmark_too_far_from_corner');
        }
        if (decision.scene === 'night' && !isNightVisibleLandmark(rawMatch)) {
          errors.push('night_landmark_not_visible');
        }
      }
    }
  } else if (lm !== null && lm !== undefined) {
    errors.push('abstain_strategy_must_not_emit_landmark');
  }

  // 5. 文本与声称数值误差 ≤15% 锁（防大模型虚报掉头/拥堵/步行时间）
  //    只查面向用户的决策卡：rationale 可能合法引用其它入口数值做对比，纳入会误报。
  const textToCheck = `${decision.card || ''}`;
  if (bestRaw.driveTested && toFiniteNumber(bestRaw.detourM) !== null) {
    const mDetour = textToCheck.match(/(?:绕行|掉头|多绕)\s*(\d+(?:\.\d+)?)\s*(?:m|米)/);
    if (mDetour) {
      const claimed = Number(mDetour[1]);
      if (!checkNumericDrift(claimed, Number(bestRaw.detourM), 30, 0.15)) {
        errors.push(`detour_numeric_drift_over_15pct:claimed_${claimed}_truth_${bestRaw.detourM}`);
      }
    }
  }
  if (bestRaw.driveTested && toFiniteNumber(bestRaw.tmcsCongestedM) !== null) {
    const mCong = textToCheck.match(/拥堵\s*(\d+(?:\.\d+)?)\s*(?:m|米)/);
    if (mCong) {
      const claimed = Number(mCong[1]);
      if (!checkNumericDrift(claimed, Number(bestRaw.tmcsCongestedM), 30, 0.15)) {
        errors.push(`tmcs_numeric_drift_over_15pct:claimed_${claimed}_truth_${bestRaw.tmcsCongestedM}`);
      }
    }
  }
  if (toFiniteNumber(bestRaw.walkMin) !== null) {
    // 卡内可能同时出现入口步行（walkMin）与吸附落客步行（snapWalkMin）两种合法口径，
    // 每个声称值只要与任一口径吻合即通过，避免自生成卡被误报。
    const expectedWalks = [Number(bestRaw.walkMin)];
    if (bestRaw.pedestrianSnapped && toFiniteNumber(bestRaw.snapWalkMin) !== null) {
      expectedWalks.push(Number(bestRaw.snapWalkMin));
    }
    for (const mWalk of textToCheck.matchAll(/步行(?:耗时)?(?:约)?\s*(\d+(?:\.\d+)?)\s*分钟/g)) {
      const claimed = Number(mWalk[1]);
      if (!expectedWalks.some((expected) => checkNumericDrift(claimed, expected, 0.6, 0.15))) {
        errors.push(`walk_numeric_drift_over_15pct:claimed_${claimed}_truth_${expectedWalks.join('/')}`);
      }
    }
  }

  // 5b. 决策卡自相矛盾校验（S02/S03）：策略与实测字段、卡面文案必须一致
  if (decision.strategy === 'taxi_to_door' && (!decision.best.driveTested || decision.best.directDoorMin === null)) {
    errors.push('taxi_to_door_without_drive_measurement');
  }
  if (decision.best.driveTested && typeof decision.card === 'string' && /仅测步行|未发驾车/.test(decision.card)) {
    errors.push('card_claims_no_drive_but_drive_tested');
  }
  if (decision.strategy === 'walk_entrance' && decision.best.walkMin === null && decision.best.driveTested) {
    errors.push('walk_strategy_without_walk_measurement');
  }
  if (typeof decision.card === 'string' && /--\s*分钟|undefined|NaN/.test(decision.card)) {
    errors.push('card_contains_placeholder_number');
  }

  // 6. 步行街吸附禁直达保护锁
  if (bestRaw.pedestrianSnapped && decision.strategy === 'taxi_to_door') {
    errors.push('pedestrian_zone_forbids_taxi_to_door');
  }

  return { ok: errors.length === 0, errors };
}

export function buildNavigationUri({ from, to, mode = 'car', name = '目的地' } = {}) {
  const fromPt = parseCoordPair(from);
  const toPt = parseCoordPair(to);
  if (!fromPt || !toPt) {
    throw new Error('buildNavigationUri requires valid GCJ-02 coordinates for both from and to');
  }
  const safeMode = ['car', 'walk', 'ride', 'bus'].includes(mode) ? mode : 'car';
  const safeName = String(name || '目的地').trim().slice(0, 40);
  const fromStr = `${fromPt[0]},${fromPt[1]},${encodeURIComponent('起点锚点')}`;
  const toStr = `${toPt[0]},${toPt[1]},${encodeURIComponent(safeName)}`;
  return `https://uri.amap.com/navigation?from=${fromStr}&to=${toStr}&mode=${safeMode}&policy=1&src=xiang-kou-jie-bo&coordinate=gaode&callnative=1`;
}
function sameCoord(a, b) {
  const pa = parseCoordPair(a);
  const pb = parseCoordPair(b);
  if (!pa || !pb) return false;
  return Math.abs(pa[0] - pb[0]) < 1e-6 && Math.abs(pa[1] - pb[1]) < 1e-6;
}

// 双 URI 对比：起点锚点必须与落客目标、店门都不同，
// 否则 best===driveOrigin 时会生成 from===to 的 0 米原地导航。
// 优先选另一个已测驾车的入口作锚点；只有一个入口时，
// 直达用 best->店门，落客步行段用 店门->落客点（反向展示同一段步行），均非 0 米。
export function buildDualNavigationUris({ shopLocation, shopName = '目的地', entries = [], best = null, strategy = '' } = {}) {
  let dropTarget = best?.pedestrianSnapped && best.dropoffLocation ? best.dropoffLocation : (best?.location || shopLocation);
  if (sameCoord(dropTarget, shopLocation)) {
    const alt = (Array.isArray(entries) ? entries : []).find((e) => e?.location && !sameCoord(e.location, shopLocation));
    if (alt) dropTarget = alt.location;
  }
  // 双 URI 公平对比：同一锚点、同一驾车模式，只换目的地（直达店门 vs 推荐落客入口）；
  // taxi_to_door 时也不能把落客段降为步行或与直达同目的地，否则对比失真。
  const mode = 'car';
  const candidates = (Array.isArray(entries) ? entries : []).filter(
    (e) => e?.location && !sameCoord(e.location, dropTarget) && !sameCoord(e.location, shopLocation)
  );
  const originEntry = candidates.find((e) => e.driveTested) || candidates[0] || null;

  let toDoor;
  let toDropoff;
  let originUsed;
  if (originEntry) {
    originUsed = originEntry.location;
    toDoor = buildNavigationUri({ from: originUsed, to: shopLocation, mode: 'car', name: `${shopName}（直达店门）` });
    toDropoff = buildNavigationUri({
      from: originUsed,
      to: dropTarget,
      mode,
      name: best ? `${best.name}（推荐接驳）` : shopName
    });
  } else if (best?.location && !sameCoord(best.location, shopLocation) && !sameCoord(dropTarget, shopLocation)) {
    originUsed = best.location;
    toDoor = buildNavigationUri({ from: best.location, to: shopLocation, mode: 'car', name: `${shopName}（直达店门）` });
    toDropoff = buildNavigationUri({
      from: shopLocation,
      to: dropTarget,
      mode: 'car',
      name: best ? `${best.name}（推荐接驳）` : shopName
    });
  } else {
    // 退化情形（入口与店门同坐标）：无可用非零锚点，仍生成可打开的 URI 并如实标注 originUsed
    originUsed = best?.location || shopLocation;
    toDoor = buildNavigationUri({ from: originUsed, to: shopLocation, mode: 'car', name: `${shopName}（直达店门）` });
    toDropoff = buildNavigationUri({
      from: shopLocation,
      to: dropTarget,
      mode: 'car',
      name: best ? `${best.name}（推荐接驳）` : shopName
    });
  }
  return { toDoor, toDropoff, mode, originUsed, dropTarget, comparable: Boolean(originEntry) && !sameCoord(dropTarget, shopLocation) };
}
