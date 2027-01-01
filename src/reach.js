// Polygon = [exterior, ...holes], region = Polygon[]. Coordinates remain in
// the provider's common lon/lat system. All lengths below are local estimates.
const cross = (a,b,c,d) => a*d - b*c;
const RAD = Math.PI / 180;

export const WALK_LIMIT_MIN = 50;
export const WALK_LIMIT_MAX = 2000;

export function normalizeWalkLimit(raw, fallback = 350) {
  const fb = Number.isFinite(Number(fallback)) ? Math.round(Number(fallback)) : 350;
  if (raw === null || raw === undefined || raw === '') return fb;
  const cleaned = typeof raw === 'string' ? raw.replace(/[米mM\s,，]/g, '').trim() : raw;
  if (cleaned === '') return fb;
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n <= 0) return fb;
  return Math.max(WALK_LIMIT_MIN, Math.min(WALK_LIMIT_MAX, Math.round(n)));
}

export const TRAVELER_PROFILES = Object.freeze({
  standard: { key: 'standard', label: '普通步行', speedFactor: 1.0, turnPenaltyMin: 0.4, maxComfortM: 450 },
  elderly:  { key: 'elderly',  label: '携老带幼', speedFactor: 1.42, turnPenaltyMin: 0.75, maxComfortM: 300 },
  luggage:  { key: 'luggage',  label: '大件行李', speedFactor: 1.32, turnPenaltyMin: 0.90, maxComfortM: 280 }
});

export function normalizeTravelerProfile(key) {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(TRAVELER_PROFILES, key)
    ? key : 'standard';
}

function parsePt(p) {
  if (Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90) return p;
  if (typeof p === 'string') {
    const parts = p.split(',');
    if (parts.length === 2) {
      const lng = Number(parts[0]), lat = Number(parts[1]);
      if (Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lng) <= 180 && Math.abs(lat) <= 90) return [lng, lat];
    }
  }
  return null;
}

function segLenM(a, b) {
  return Math.hypot((b[0] - a[0]) * 111320 * Math.cos((a[1] + b[1]) * Math.PI / 360), (b[1] - a[1]) * 110570);
}

function pointToSegDistM(pt, a, b) {
  const cosLat = Math.cos(pt[1] * RAD);
  const mx = 111320 * cosLat, my = 110570;
  const px = (pt[0] - a[0]) * mx, py = (pt[1] - a[1]) * my;
  const vx = (b[0] - a[0]) * mx, vy = (b[1] - a[1]) * my;
  const l2 = vx * vx + vy * vy;
  if (l2 < 1e-9) return Math.hypot(px, py);
  const t = Math.max(0, Math.min(1, (px * vx + py * vy) / l2));
  return Math.hypot(px - t * vx, py - t * vy);
}

export function reachRegions(spatial) {
  const iso = spatial?.isochrone;
  if (!iso || (iso.status && iso.status !== 'ok')) return [];
  const summary = iso.summary;
  if (Array.isArray(summary?.regions)) return summary.regions;
  const ring = summary?.polygon;
  return Array.isArray(ring) && ring.length >= 3 ? [[ring]] : [];
}

function insideRing([x,y],ring) {
  let inside = false;
  for (let i=0,j=ring.length-1; i<ring.length; j=i++) {
    const [u,v]=ring[j], [r,s]=ring[i];
    if (x>=Math.min(u,r)-1e-10 && x<=Math.max(u,r)+1e-10 &&
        y>=Math.min(v,s)-1e-10 && y<=Math.max(v,s)+1e-10 &&
        Math.abs(cross(r-u,s-v,x-u,y-v))<=1e-10*(Math.abs(r-u)+Math.abs(s-v))) return true;
    if ((v>y)!==(s>y) && x < (r-u)*(y-v)/(s-v)+u) inside=!inside;
  }
  return inside;
}
export function withinRegion(point, regions) {
  if (!point || !regions.length) return null;
  return regions.some(([outer,...holes]) => insideRing(point,outer) && !holes.some(r=>insideRing(point,r)));
}

// 有符号边界安全余量（米）：点在千舆可达面内返回正值（距最近边界/内洞的纵深米数），
// 在圈外或内洞内返回负值（距最近可达边界的越界米数）。
export function boundaryMarginM(point, regions) {
  const pt = parsePt(point);
  if (!pt || !Array.isArray(regions) || !regions.length) return null;
  const inside = withinRegion(pt, regions);
  if (inside === null) return null;
  let minD = Infinity;
  for (const part of regions) {
    for (const ring of part) {
      if (!Array.isArray(ring) || ring.length < 3) continue;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const d = pointToSegDistM(pt, ring[j], ring[i]);
        if (d < minD) minD = d;
      }
    }
  }
  if (!Number.isFinite(minD)) return null;
  const rounded = Math.round(minD);
  return { inside, marginM: inside ? rounded : -rounded };
}

function ringAreaKm2(ring) {
  if (!Array.isArray(ring) || ring.length < 3) return 0;
  let sumLat = 0;
  for (const p of ring) sumLat += p[1];
  const avgLat = sumLat / ring.length;
  const scale = 111.32 * 110.57 * Math.cos(avgLat * RAD);
  const [x0, y0] = ring[0];
  let area = 0;
  for (let i = 1; i < ring.length - 1; i++) {
    const [a, b] = ring[i], [c, d] = ring[i + 1];
    area += (a - x0) * (d - y0) - (b - y0) * (c - x0);
  }
  return Math.abs(area * 0.5) * scale;
}

function ringPerimeterKm(ring) {
  if (!Array.isArray(ring) || ring.length < 3) return 0;
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += segLenM(ring[j], ring[i]);
  }
  return sum / 1000;
}

// 千舆等时圈空间拓扑诊断：基于真实多边形几何反推街区路网连通效率、紧凑度与阻隔等级，绝不编造数据。
export function analyzeIsochroneTopology(spatial, shopLocation = null) {
  const regions = reachRegions(spatial);
  if (!regions.length) return null;
  const summary = spatial?.isochrone?.summary || {};
  const travelMin = Number.isFinite(summary.travelTimeMinutes) && summary.travelTimeMinutes > 0
    ? summary.travelTimeMinutes : 10;
  let computedArea = 0;
  let perimeterKm = 0;
  let holeCount = 0;
  for (const [outer, ...holes] of regions) {
    computedArea += ringAreaKm2(outer);
    perimeterKm += ringPerimeterKm(outer);
    holeCount += holes.length;
    for (const h of holes) {
      computedArea -= ringAreaKm2(h);
      perimeterKm += ringPerimeterKm(h);
    }
  }
  const geomArea = Math.max(0, computedArea);
  const areaKm2 = Number.isFinite(summary.areaKm2) && summary.areaKm2 > 0
    ? +summary.areaKm2.toFixed(3) : +geomArea.toFixed(3);
  perimeterKm = +perimeterKm.toFixed(3);
  // 常规平地步行 4.5 km/h (= 0.075 km/min) 对应的理论无阻隔自由圆面积
  const radiusKm = travelMin * 0.075;
  const theoreticalCircleKm2 = +(Math.PI * radiusKm * radiusKm).toFixed(3);
  const networkEfficiency = theoreticalCircleKm2 > 0
    ? +Math.min(1.5, areaKm2 / theoreticalCircleKm2).toFixed(3) : null;
  const compactness = perimeterKm > 1e-4 && geomArea > 0
    ? +Math.min(1, (4 * Math.PI * geomArea) / (perimeterKm * perimeterKm)).toFixed(3) : null;
  const regionCount = regions.length;
  const shopMargin = shopLocation ? boundaryMarginM(shopLocation, regions) : null;

  let barrierLevel = 'low';
  if ((networkEfficiency !== null && networkEfficiency < 0.35) || holeCount > 0 || regionCount > 1 || (compactness !== null && compactness < 0.28)) {
    barrierLevel = 'high';
  } else if ((networkEfficiency !== null && networkEfficiency < 0.58) || (compactness !== null && compactness < 0.48)) {
    barrierLevel = 'moderate';
  }
  const barrierLabel = barrierLevel === 'high' ? '高阻隔街巷' : barrierLevel === 'moderate' ? '中度绕行街区' : '路网较通畅';
  const effPct = networkEfficiency !== null ? Math.round(networkEfficiency * 100) : null;
  const extras = [];
  if (regionCount > 1) extras.push(`${regionCount} 块分离可达面`);
  if (holeCount > 0) extras.push(`${holeCount} 处封闭/水体内洞`);
  const diagnosis = `千舆 ${travelMin} 分钟步行面 ${areaKm2} km²（路网连通率 ${effPct ?? '--'}%，紧凑度 ${compactness ?? '--'}${extras.length ? '，含 ' + extras.join('、') : ''}）→ ${barrierLabel}`;

  return {
    travelTimeMinutes: travelMin,
    areaKm2,
    perimeterKm,
    theoreticalCircleKm2,
    networkEfficiency,
    compactness,
    regionCount,
    holeCount,
    shopMarginM: shopMargin?.marginM ?? null,
    barrierLevel,
    barrierLabel,
    diagnosis
  };
}

const valid = p => Array.isArray(p) && p.length===2 && p.every(Number.isFinite) &&
  Math.abs(p[0])<=180 && Math.abs(p[1])<=90;
function cuts(a,b,rings) {
  const dx=b[0]-a[0], dy=b[1]-a[1], ts=[0,1];
  for (const ring of rings) {
    for(let i=0,j=ring.length-1;i<ring.length;j=i++){
      const c=ring[j], d=ring[i], ex=d[0]-c[0], ey=d[1]-c[1];
      const det=cross(dx,dy,ex,ey), x=c[0]-a[0], y=c[1]-a[1];
      if(Math.abs(det)<1e-17) continue;
      const t=cross(x,y,ex,ey)/det, u=cross(x,y,dx,dy)/det;
      if(t>0 && t<1 && u>=-1e-9 && u<=1+1e-9) ts.push(t);
    }
  }
  return ts.sort((u,v)=>u-v);
}

// A line may leave and re-enter a concave contour even if both ends are in it.
// Split at every boundary before classifying intervals. Never connect missing steps.
export function clipWalk(path, regions) {
  if (!regions.length || !Array.isArray(path) || path.length<2 ||
      path.length>3000 || !path.every(valid)) return null;
  const rings=regions.flat(), size=rings.reduce((n,r)=>n+r.length,0);
  if (!size || size*path.length>1800000) return null;
  let total=0, outside=0, run=null, runLen=0, maxGap=0, crossings=0, prevIn=null, operations=0;
  const gaps=[];
  for(let i=1;i<path.length;i++) {
    const a=path[i-1], b=path[i], dx=b[0]-a[0], dy=b[1]-a[1];
    const len=segLenM(a,b);
    if(len<.001) continue;
    const at=t=>[a[0]+t*dx,a[1]+t*dy];
    const ts=cuts(a,b,rings);
    operations+=ts.length*size;
    if(operations>4500000) return null;
    total+=len;
    for(let j=1;j<ts.length;j++){
      const from=ts[j-1], to=ts[j];
      if(to-from<1e-9) continue;
      const inside=Boolean(withinRegion(at((from+to)/2),regions));
      if(prevIn!==null && prevIn!==inside) crossings++;
      prevIn=inside;
      if(inside) {
        if(runLen>maxGap) maxGap=runLen;
        run=null; runLen=0;
        continue;
      }
      const segM=len*(to-from);
      outside+=segM;
      runLen+=segM;
      if(!run){run=[at(from)];gaps.push(run);}
      run.push(at(to));
    }
  }
  if(runLen>maxGap) maxGap=runLen;
  if(total<1) return null;
  const straightM=Math.round(segLenM(path[0], path[path.length-1]));
  const tortuosity=straightM>=10 ? +(total/straightM).toFixed(2) : 1.0;
  const startMargin=boundaryMarginM(path[0], regions);
  const endMargin=boundaryMarginM(path[path.length-1], regions);
  const pathM=Math.round(total), outsideM=Math.round(outside);
  return {
    pathM,
    insideM: Math.max(0, pathM - outsideM),
    outsideM,
    maxGapM: Math.round(maxGap),
    crossings,
    straightM,
    tortuosity,
    startMarginM: startMargin?.marginM ?? null,
    endMarginM: endMargin?.marginM ?? null,
    coveragePct: Math.round(100*(1-outside/total)),
    gaps
  };
}

function buildCandidates(decision, walking, profileKey) {
  const regions = reachRegions(decision?.spatial);
  const prof = TRAVELER_PROFILES[normalizeTravelerProfile(profileKey)];
  const entries = decision?.entrances || [];
  const excludeAbstained = decision.scene === 'night' && entries.some(x => !x.abstain);
  const allowed = e => !(excludeAbstained && e.abstain);
  const fastest = Math.min(...entries.filter(allowed).map(e => e.effectiveArrivalMin).filter(Number.isFinite));
  const timed = entries.filter(e => Number.isFinite(e.walkEffectiveMin) && e.walkEffectiveMin >= 0 &&
    Number.isFinite(e.walkM) && e.walkM >= 0);
  const guard = timed.filter(e => allowed(e) && e.walkEffectiveMin <= fastest + 2);
  const items = guard.map(e => {
    const path = walking?.find(w => w?.entryId === e.id)?.polyline;
    const evidence = clipWalk(path, regions);
    // Distances need not agree perfectly with rounded routing output. Reject
    // severe inconsistencies (truncated paths, offsets or different endpoints).
    const usable = evidence && Math.abs(evidence.pathM - e.walkM) <= Math.max(35, e.walkM * .28);
    const check = usable ? evidence : null;
    const turns = Number.isFinite(e.turns) ? e.turns : 0;
    const extraTurnPenalty = turns * Math.max(0, prof.turnPenaltyMin - 0.4);
    const comfortPenaltyMin = prof.key === 'standard' ? 0
      : +(Math.max(0, e.walkM - prof.maxComfortM) / 100 * 0.3).toFixed(2);
    const adjustedMin = +(e.walkEffectiveMin * prof.speedFactor + extraTurnPenalty + comfortPenaltyMin).toFixed(1);
    const entryPt = parsePt(e.location) || (Number.isFinite(e.lng) && Number.isFinite(e.lat) ? [e.lng, e.lat] : null) || (path?.[0] ?? null);
    const margin = entryPt && regions.length ? boundaryMarginM(entryPt, regions) : null;
    return {
      id: e.id,
      name: e.name,
      walkM: e.walkM,
      minutes: e.walkEffectiveMin,
      adjustedMin,
      turns,
      extraMin: +(e.walkEffectiveMin - fastest).toFixed(1),
      comfortExceeded: e.walkM > prof.maxComfortM,
      marginM: check?.startMarginM ?? margin?.marginM ?? null,
      tortuosity: check?.tortuosity ?? null,
      path,
      check,
      mismatch: Boolean(evidence && !usable)
    };
  });
  return { regions, prof, fastest, timed, guard, items };
}

function rankChoices(choices, prof) {
  const compare = choices.length > 1 && choices.every(e => e.check);
  const byEffort = (a, b) => a.adjustedMin - b.adjustedMin || a.turns - b.turns || a.walkM - b.walkM;
  const sortedByEffort = [...choices].sort(byEffort);
  const shortest = sortedByEffort[0] || null;
  const ranked = [...sortedByEffort];
  if (compare) ranked.sort((a, b) => a.check.outsideM - b.check.outsideM || byEffort(a, b));
  return { compare, shortest, choice: ranked[0] || null, ranked };
}

// Gate-to-door walking only. Never substitute a car duration, a straight line
// or the snapped driver's drop-off for a measured walking route.
export function walkingChoice(decision, walking, limitM = 350, options = {}) {
  const safeLimit = normalizeWalkLimit(limitM, 350);
  const profileKey = normalizeTravelerProfile(options?.profile);
  const { prof, fastest, timed, guard, items } = buildCandidates(decision, walking, profileKey);
  const eligible = items.filter(e => e.walkM <= safeLimit);
  const { compare, shortest, choice } = rankChoices(eligible, prof);
  const topology = analyzeIsochroneTopology(decision?.spatial, options?.shopLocation || decision?.shop?.location || null);
  return {
    limitM: safeLimit,
    profile: prof,
    measured: timed.length,
    withinTime: guard.length,
    eligible: eligible.length,
    nearestM: guard.length ? Math.min(...guard.map(e => e.walkM)) : null,
    fastest: Number.isFinite(fastest) ? fastest : null,
    compared: compare,
    shortest,
    choice,
    topology
  };
}

// 步行上限连续翻转临界前沿：自动扫描候选入口步距阈值，定位每一次放宽步距带来的策略/入口切换点。
export function walkingFrontier(decision, walking, options = {}) {
  const profileKey = normalizeTravelerProfile(options?.profile);
  const { prof, items } = buildCandidates(decision, walking, profileKey);
  if (!items.length) return { profile: prof.key, minViableM: null, fullCoverageAtM: null, transitions: [], note: '无满足时间与地标护栏的候选步行入口。' };
  const selectable = items.filter(e => e.walkM <= WALK_LIMIT_MAX);
  if (!selectable.length) return { profile: prof.key, minViableM: null, fullCoverageAtM: null, transitions: [], note: '可行路线超过 ' + WALK_LIMIT_MAX + 'm 的最大可选步距。' };
  const thresholds = [...new Set(selectable.map(e => Math.max(WALK_LIMIT_MIN, Math.ceil(e.walkM))))].sort((a, b) => a - b);
  const transitions = [];
  let prevId = null;
  let fullCoverageAtM = null;
  for (const lim of thresholds) {
    const sub = items.filter(e => e.walkM <= lim);
    const { choice, compare } = rankChoices(sub, prof);
    if (!choice) continue;
    if (fullCoverageAtM === null && choice.check && choice.check.outsideM === 0) fullCoverageAtM = lim;
    if (choice.id !== prevId) {
      const prev = transitions.at(-1) || null;
      let reason = prev ? `放宽步距至 ${lim}m 后有更合适的路线` : `达到最短可选步距 ${lim}m`;
      if (prev && compare && choice.check && prev.outsideM !== null && choice.check.outsideM < prev.outsideM) {
        reason = `千舆圈外路段减少 ${prev.outsideM - choice.check.outsideM}m（${prev.outsideM}m→${choice.check.outsideM}m）`;
      } else if (prev && choice.adjustedMin < prev.adjustedMin) {
        reason = `${prof.label}等效耗时更省（${prev.adjustedMin}→${choice.adjustedMin}分）`;
      }
      transitions.push({
        atLimitM: lim,
        entryId: choice.id,
        name: choice.name,
        walkM: choice.walkM,
        adjustedMin: choice.adjustedMin,
        outsideM: choice.check?.outsideM ?? null,
        coveragePct: choice.check?.coveragePct ?? null,
        extraMin: choice.extraMin,
        reason
      });
      prevId = choice.id;
    }
  }
  const minViableM = thresholds[0];
  let note;
  if (transitions.length <= 1) {
    const only = transitions[0];
    note = only
      ? `≥${minViableM}m 锁定「${only.name}」${only.outsideM === 0 ? '（全程在千舆步行圈内）' : only.outsideM != null ? `（圈外约 ${only.outsideM}m）` : ''}，放宽上限不换口。`
      : '无可用步行入口。';
  } else {
    note = transitions.map((tr, idx) =>
      idx === 0
        ? `≥${tr.atLimitM}m 启用「${tr.name}」`
        : `≥${tr.atLimitM}m 切至「${tr.name}」（${tr.reason}）`
    ).join('；') + '。';
  }
  return { profile: prof.key, minViableM, fullCoverageAtM, transitions, note };
}

export function walkSummary(decision, walking, options = {}) {
  const limitM = normalizeWalkLimit(options?.limitM, 350);
  const { choice, shortest, profile, topology, ...info } = walkingChoice(decision, walking, limitM, options);
  const frontier = walkingFrontier(decision, walking, options);
  if (!choice) return { ...info, profile: profile.key, topology, frontier, choice: null };
  const { path, check, ...entry } = choice;
  return {
    ...info,
    profile: profile.key,
    shortestId: shortest.id,
    topology,
    frontier,
    choice: {
      ...entry,
      coveragePct: check?.coveragePct ?? null,
      outsideM: check?.outsideM ?? null,
      maxGapM: check?.maxGapM ?? null,
      crossings: check?.crossings ?? null
    }
  };
}
