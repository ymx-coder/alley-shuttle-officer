import {
  VALID_SCENES,
  SCENE_PROFILES,
  normalizeScene,
  crossTurn,
  isDayVisibleLandmark
} from '../src/core.js';

const CHAIN_BRAND_WHITELIST_RE =
  /罗森|全家|7-?11|便利蜂|美宜佳|喜士多|麦当劳|肯德基|星巴克|瑞幸|蜜雪冰城|霸王茶姬|海底捞|大药房|益丰|老百姓|一心堂|中国银行|工商银行|建设银行|农业银行|招商银行|全季|亚朵|如家|汉庭|沃尔玛|永辉|盒马/;

const BASELINE_EXCLUDED_TYPECODE_PREFIXES = ['1702', '2003', '1903', '1202', '1203'];
const BASELINE_NIGHT_DARK_TYPECODE_PREFIXES = ['1601', '1412', '130'];
const BASELINE_EXCLUDED_NAME_RE = /公厕|公共厕所|丰巢|菜鸟驿站|物业|居委会|管理处|工作室|有限公司|[0-9]+室/;

function numOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function pickBaselineLandmark(entry, sceneKey) {
  const list = Array.isArray(entry?.landmarks) ? entry.landmarks : [];
  if (list.length === 0) return null;

  const isNight = sceneKey === 'night';
  const filtered = list.filter((lm) => {
    if (!lm || !lm.name) return false;
    const tc = String(lm.typecode || '');
    if (BASELINE_EXCLUDED_TYPECODE_PREFIXES.some((p) => tc.startsWith(p))) return false;
    if (BASELINE_EXCLUDED_NAME_RE.test(lm.name)) return false;
    const dist = numOrNull(lm.distToCornerM);
    if (dist !== null && dist > 45) return false;
    if (isNight && BASELINE_NIGHT_DARK_TYPECODE_PREFIXES.some((p) => tc.startsWith(p))) {
      return false;
    }
    return isDayVisibleLandmark(lm) || CHAIN_BRAND_WHITELIST_RE.test(lm.name);
  });

  // 强规则基线 B+ 特点：按 typecode 与连锁白名单优先排序；
  // 若夜间严格过滤为空但仍有任意近距 POI，基线按最近距离硬兜底（不做暗巷主动拒答），便于客观对比暗巷误导率
  const pool = filtered.length > 0 ? filtered : list.filter((lm) => (numOrNull(lm.distToCornerM) ?? 99) <= 45);
  if (pool.length === 0) return null;

  const ranked = [...pool].sort((a, b) => {
    const aChain = CHAIN_BRAND_WHITELIST_RE.test(a.name) ? 0 : 1;
    const bChain = CHAIN_BRAND_WHITELIST_RE.test(b.name) ? 0 : 1;
    if (aChain !== bChain) return aChain - bChain;
    const aDist = numOrNull(a.distToCornerM) ?? 99;
    const bDist = numOrNull(b.distToCornerM) ?? 99;
    return aDist - bDist;
  });

  return ranked[0];
}

export function decideBaselineB(entries, scene = 'day') {
  const safeScene = normalizeScene(scene);
  const profile = SCENE_PROFILES[safeScene];

  if (!Array.isArray(entries) || entries.length === 0) {
    return {
      engine: 'strong_rule_baseline_B',
      scene: safeScene,
      sceneLabel: profile.label,
      bestEntryId: null,
      best: null,
      strategy: 'NO_VALID_ENTRY',
      confidence: 'LOW_ABSTAIN',
      flipMin: null,
      selectedLandmark: null,
      lockedTurn: null,
      card: '周边无有效入口，无法裁决。',
      entrances: []
    };
  }

  const walkWeight = profile.walkFactor; // 与系统同一情境步行权重，消融只差裁决/地标规则

  const evaluated = entries.map((e) => {
    const walkMin = numOrNull(e.walkMin);
    const walkM = numOrNull(e.walkM);
    const driveTested = Boolean(e.driveTested) && numOrNull(e.driveMin) !== null;
    const driveMin = driveTested ? numOrNull(e.driveMin) : null;
    const detourM = driveTested ? numOrNull(e.detourM) : null;
    const tmcsCongestedM = driveTested ? numOrNull(e.tmcsCongestedM) : null;
    const tmcsUnknownM = driveTested ? numOrNull(e.tmcsUnknownM) : null;
    const pedestrianSnapped = Boolean(e.pedestrianSnapped);
    const snapWalkMin = pedestrianSnapped ? (numOrNull(e.snapWalkMin) ?? 0) : 0;

    const walkEff = walkMin !== null ? +(walkMin * walkWeight).toFixed(1) : null;
    // 公平口径：驾车 duration 已含实时路况，tmcs 只作拥堵证据/阈值，基线与系统都不再叠加 tmcs 罚分，避免双重计费。
    const directDoorMin =
      driveTested && driveMin !== null
        ? +(driveMin + (pedestrianSnapped ? snapWalkMin * walkWeight : 0)).toFixed(1)
        : null;
    const flipMin =
      directDoorMin !== null && walkEff !== null ? +(directDoorMin - walkEff).toFixed(1) : null;

    let recommendedMode = 'walk_entrance';
    if (driveTested && directDoorMin !== null) {
      if (pedestrianSnapped) {
        recommendedMode = 'taxi_dropoff';
      } else if ((tmcsCongestedM ?? 0) >= 300 || (detourM ?? 0) >= 500) {
        recommendedMode = flipMin !== null && flipMin >= 0 ? 'taxi_dropoff' : 'walk_entrance';
      } else if (flipMin !== null && flipMin <= -1.0) {
        recommendedMode = 'taxi_to_door';
      } else if (walkMin === null) {
        recommendedMode = 'taxi_to_door'; // 步行未测得、驾车已实测：不得包装成步行推荐
      }
    }

    const selectedLandmark = pickBaselineLandmark(e, safeScene);
    const corners = Array.isArray(e.corners) ? e.corners : [];
    const landmarkCorner = selectedLandmark
      ? corners[selectedLandmark.cornerIndex ?? 0] || corners[0] || null
      : corners[0] || null;
    const lockedTurn = selectedLandmark?.turn || (landmarkCorner
      ? landmarkCorner.inPoint && landmarkCorner.cornerPoint && landmarkCorner.outPoint
        ? crossTurn(landmarkCorner.inPoint, landmarkCorner.cornerPoint, landmarkCorner.outPoint)
        : landmarkCorner.turn || '直行'
      : null);

    const costMin =
      recommendedMode === 'taxi_to_door' && directDoorMin !== null
        ? directDoorMin
        : walkEff ?? directDoorMin ?? 999;

    return {
      id: e.id,
      name: e.name,
      walkMin,
      walkM,
      driveTested,
      driveMin,
      directDoorMin,
      detourM,
      tmcsCongestedM,
      tmcsUnknownM,
      pedestrianSnapped,
      snapDistM: e.snapDistM ?? 0,
      snapWalkMin,
      flipMin,
      recommendedMode,
      costMin,
      selectedLandmark,
      abstain: false,
      lockedTurn
    };
  });

  evaluated.sort((a, b) => a.costMin - b.costMin || (a.detourM ?? 0) - (b.detourM ?? 0));
  const best = evaluated[0];
  const lmPart = best.selectedLandmark ? `，拐角参考「${best.selectedLandmark.name}」` : '';
  const turnPart = best.lockedTurn && best.lockedTurn !== '直行' ? best.lockedTurn : '';
  const card =
    best.recommendedMode === 'taxi_dropoff'
      ? `打车建议定「${best.name}」巷口落客：直达店门需绕行 ${best.detourM ?? 0}m，末段实时拥堵 ${best.tmcsCongestedM ?? 0}m${lmPart}${turnPart}。`
      : best.recommendedMode === 'taxi_to_door'
        ? `建议直接打车至店门：直达店门约 ${best.directDoorMin} 分钟${lmPart}${turnPart}。`
        : best.walkMin !== null ? `建议从「${best.name}」步行进入：实测步行 ${best.walkMin} 分钟${lmPart}${turnPart}。` : `「${best.name}」步行路径未测得，按几何步距前行${lmPart}${turnPart}。`;

  return {
    engine: 'strong_rule_baseline_B',
    scene: safeScene,
    sceneLabel: profile.label,
    bestEntryId: best.id,
    best,
    strategy: best.recommendedMode,
    confidence: best.selectedLandmark ? 'HIGH' : 'MEDIUM',
    flipMin: best.flipMin,
    selectedLandmark: best.selectedLandmark,
    lockedTurn: best.lockedTurn,
    card,
    rationale: '由入口步行与驾车耗时、实时路况及拐角地标规则生成。',
    decisionSource: 'strong_rule_baseline_B',
    qianyuUsed: false,
    entrances: evaluated
  };
}

export function computeCohenKappa(raterA, raterB) {
  if (!Array.isArray(raterA) || !Array.isArray(raterB) || raterA.length === 0 || raterA.length !== raterB.length) {
    throw new Error('computeCohenKappa requires two non-empty arrays of equal length');
  }
  const n = raterA.length;
  const labels = [...new Set([...raterA, ...raterB])];
  let agree = 0;
  const countA = new Map();
  const countB = new Map();

  for (let i = 0; i < n; i++) {
    const a = raterA[i];
    const b = raterB[i];
    if (a === b) agree++;
    countA.set(a, (countA.get(a) || 0) + 1);
    countB.set(b, (countB.get(b) || 0) + 1);
  }

  const po = agree / n;
  let pe = 0;
  for (const label of labels) {
    pe += ((countA.get(label) || 0) / n) * ((countB.get(label) || 0) / n);
  }
  if (Math.abs(1 - pe) < 1e-12) {
    return { kappa: po === 1 ? 1 : 0, observedAgreement: +po.toFixed(4), chanceAgreement: +pe.toFixed(4), n };
  }
  const kappa = (po - pe) / (1 - pe);
  return {
    kappa: +kappa.toFixed(4),
    observedAgreement: +po.toFixed(4),
    chanceAgreement: +pe.toFixed(4),
    n
  };
}

export function summarizeBlindAb(records) {
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error('summarizeBlindAb requires a non-empty records array');
  }
  const rater1Choices = [];
  const rater2Choices = [];
  let systemWins = 0;
  let baselineWins = 0;
  let ties = 0;
  let totalVotes = 0;

  for (const rec of records) {
    const mapChoice = (raw) => {
      if (raw === 'TIE') return 'TIE';
      if (raw === 'A') return rec.optionA === 'system' ? 'SYSTEM' : 'BASELINE';
      if (raw === 'B') return rec.optionB === 'system' ? 'SYSTEM' : 'BASELINE';
      if (raw === 'SYSTEM' || raw === 'BASELINE') return raw;
      throw new Error(`Invalid blind choice value: ${raw}`);
    };
    const c1 = mapChoice(rec.rater1);
    const c2 = mapChoice(rec.rater2);
    rater1Choices.push(c1);
    rater2Choices.push(c2);
    for (const c of [c1, c2]) {
      totalVotes++;
      if (c === 'SYSTEM') systemWins++;
      else if (c === 'BASELINE') baselineWins++;
      else ties++;
    }
  }

  const kappaStat = computeCohenKappa(rater1Choices, rater2Choices);
  const nonTieVotes = systemWins + baselineWins;
  return {
    caseCount: records.length,
    totalVotes,
    systemWins,
    baselineWins,
    ties,
    systemWinRateAll: +(systemWins / totalVotes).toFixed(4),
    systemWinRateNonTie: nonTieVotes > 0 ? +(systemWins / nonTieVotes).toFixed(4) : 0,
    ...kappaStat
  };
}

export { VALID_SCENES };