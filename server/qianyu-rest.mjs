// 千舆 REST 真实客户端：https://aicloud.amap.com/rest/api/qianyu
// 鉴权请求头 key: <QIANYU_API_KEY>（非 Bearer）。无 Key 时如实降级标注。
export const QIANYU_BASE = 'https://aicloud.amap.com/rest/api/qianyu';
export const QIANYU_ENDPOINTS = Object.freeze({
  geo: '/lbs/geo', regeo: '/lbs/regeo', textSearch: '/lbs/text-search',
  direction: '/lbs/direction', ipLocation: '/lbs/ip-location', personalMap: '/lbs/personal-map',
  isochrone: '/task/submit/isochrone', trafficProfile: '/task/submit/traffic-profile',
  crowdAggregate: '/task/submit/crowd-aggregate-profile'
});
export function qianyuConfigured(env = process.env) { return Boolean((env.QIANYU_API_KEY || '').trim()); }
// 脏数据清洗：千舆返回里非有限数、超长字符串、异常嵌套一律剔除/截断，不让脏字段进决策。
export function sanitizeQianyuData(v, depth = 0) {
  if (depth > 8) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') return v.length > 2000 ? v.slice(0, 2000) : v;
  if (Array.isArray(v)) return v.slice(0, 500).map((x) => sanitizeQianyuData(x, depth + 1));
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, x] of Object.entries(v).slice(0, 200)) out[String(k).slice(0, 80)] = sanitizeQianyuData(x, depth + 1);
    return out;
  }
  return v ?? null;
}
export function createQianyuRestClient({ apiKey = process.env.QIANYU_API_KEY, base = QIANYU_BASE, timeoutMs = 20000, retries = 2, fetchImpl = fetch, breakerThreshold = 3, breakerCooldownMs = 60000, now = Date.now } = {}) {
  const key = (apiKey || '').trim();
  const inFlight = new Map(); // 去重防竞态：同路径同请求体并发只发一次，后到者共享同一结果
  let consecutiveFailures = 0, breakerOpenUntil = 0, deduped = 0, breakerTrips = 0;
  async function callRaw(path, body, method = 'POST') {
    if (!key) return { ok: false, source: 'deterministic_fallback', status: 'unconfigured', error: 'QIANYU_API_KEY missing' };
    // 千舆 REST 请求体必须包裹为 { request: {...} }，扁平字段返回 code=1001 参数校验失败（2026-12-20 实测）。
    let last = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
      try {
        const res = await fetchImpl(base + path, { method, headers: { 'Content-Type': 'application/json', key }, body: method === 'POST' ? JSON.stringify({ request: body || {} }) : undefined, signal: ctl.signal });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json || json.code !== 0) {
          last = { ok: false, source: 'qianyu_live', status: `http_${res.status}`, code: json?.code ?? null, message: json?.message || '', traceId: json?.traceId || null, attempts: attempt + 1 };
          if (res.status < 500) return last;
        } else { consecutiveFailures = 0; return { ok: true, source: 'qianyu_live', status: 'ok', data: sanitizeQianyuData(json.data), traceId: json.traceId || null, attempts: attempt + 1 }; }
      } catch (e) { last = { ok: false, source: 'qianyu_live', status: e?.name === 'AbortError' ? 'timeout' : 'network_error', error: e?.message || String(e), attempts: attempt + 1 }; }
      finally { clearTimeout(t); }
      if (attempt < retries) await new Promise(r => setTimeout(r, 800 * (attempt + 1)));
    }
    consecutiveFailures++;
    if (consecutiveFailures >= breakerThreshold) { breakerOpenUntil = now() + breakerCooldownMs; breakerTrips++; }
    return last;
  }
  async function call(path, body, method = 'POST') {
    if (!key) return callRaw(path, body, method);
    // 熔断：连续失败达阈值后冷却期内直接降级不发请求，冷却后半开试探一次
    if (now() < breakerOpenUntil) return { ok: false, source: 'qianyu_live', status: 'circuit_open', message: '千舆连续失败熔断中，已降级确定性规则，冷却后自动重试', attempts: 0 };
    const dedupeKey = method + ' ' + path + ' ' + JSON.stringify(body || {});
    if (inFlight.has(dedupeKey)) { deduped++; return inFlight.get(dedupeKey); }
    const promise = callRaw(path, body, method).finally(() => inFlight.delete(dedupeKey));
    inFlight.set(dedupeKey, promise);
    return promise;
  }
  return {
    _guardStats: () => ({ consecutiveFailures, breakerOpen: now() < breakerOpenUntil, breakerTrips, deduped, inFlight: inFlight.size }),
    configured: Boolean(key),
    textSearch: (keywords, city) => call(QIANYU_ENDPOINTS.textSearch, { keywords, city }),
    direction: (origin, destination, mode = 'walking') => call(QIANYU_ENDPOINTS.direction, { origin, destination, mode }),
    geo: (address, city) => call(QIANYU_ENDPOINTS.geo, { address, city }),
    regeo: (location) => call(QIANYU_ENDPOINTS.regeo, { location }),
    ipLocation: () => call(QIANYU_ENDPOINTS.ipLocation, {}),
    personalMap: (payload) => call(QIANYU_ENDPOINTS.personalMap, payload),
    submitIsochrone: (payload) => call(QIANYU_ENDPOINTS.isochrone, payload),
    submitTrafficProfile: (payload) => call(QIANYU_ENDPOINTS.trafficProfile, payload),
    taskStatus: (taskId, taskType) => call(`/task/status?taskId=${encodeURIComponent(taskId)}&taskType=${encodeURIComponent(taskType)}`, null, 'GET'),
    taskResult: (taskId, taskType) => call(`/task/result?taskId=${encodeURIComponent(taskId)}&taskType=${encodeURIComponent(taskType)}`, null, 'GET'),
    async pollTask(taskId, taskType, { tries = 20, intervalMs = 2000 } = {}) {
      for (let i = 0; i < tries; i++) { const s = await this.taskStatus(taskId, taskType); if (!s.ok) return s; const st = s.data?.status; if (st === 2) return this.taskResult(taskId, taskType); if (st === 3) return { ok: false, source: 'qianyu_live', status: 'task_failed', data: s.data }; await new Promise(r => setTimeout(r, intervalMs)); }
      return { ok: false, source: 'qianyu_live', status: 'poll_timeout' };
    }
  };
}
// 决策增强：千舆返回数据实际使用——text-search 结果与门店坐标/名称交叉核验，
// direction 结果与高德步行实测交叉核验；traceId 全程留存。失败/无 Key 如实标注，数据不要丢弃装样子。
function collectObjects(v, out = [], depth = 0) {
  if (!v || depth > 7 || out.length > 400) return out;
  if (Array.isArray(v)) { for (const i of v) collectObjects(i, out, depth + 1); return out; }
  if (typeof v === 'object') { out.push(v); for (const i of Object.values(v)) collectObjects(i, out, depth + 1); }
  return out;
}
function parseLoc(loc) {
  if (typeof loc !== 'string') return null;
  const [a, b] = loc.split(',').map(Number);
  return Number.isFinite(a) && Number.isFinite(b) ? [a, b] : null;
}
function haversineM(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad, dLng = (b[0] - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h)));
}
export function crossCheckQianyu({ shop, entries, textSearchData, directionData } = {}) {
  const shopPt = parseLoc(shop?.location);
  let shopMatched = null, shopDistanceM = null, matchedName = null;
  if (textSearchData && shopPt) {
    let bestDist = Infinity;
    for (const o of collectObjects(textSearchData)) {
      const pt = parseLoc(o.location || o.lnglat || o.coordinate);
      if (!pt) continue;
      const d = haversineM(shopPt, pt);
      if (d < bestDist) { bestDist = d; matchedName = typeof o.name === 'string' ? o.name : null; }
    }
    if (bestDist !== Infinity) { shopDistanceM = bestDist; shopMatched = bestDist <= 300; }
  }
  const best = (entries || []).find((e) => e.walkMin != null) || (entries || [])[0];
  let directionWalkMin = null, directionWalkM = null, deltaMin = null, directionConsistent = null;
  if (directionData) {
    for (const o of collectObjects(directionData)) {
      const dur = Number(o.duration ?? o.durationSec ?? o.time);
      const dist = Number(o.distance ?? o.distanceM);
      if (Number.isFinite(dur) && dur > 0 && directionWalkMin === null) {
        // duration 单位未在千舆文档明示：用距离反推步速（正常步行 50–100 m/min）判定秒/分钟，判定依据随结果留痕
        const dist0 = Number(o.distance ?? o.distanceM);
        if (Number.isFinite(dist0) && dist0 > 0) {
          const speedIfSec = dist0 / (dur / 60), speedIfMin = dist0 / dur;
          directionWalkMin = +(Math.abs(speedIfSec - 75) <= Math.abs(speedIfMin - 75) ? dur / 60 : dur).toFixed(1);
        } else directionWalkMin = +(dur >= 60 ? dur / 60 : dur).toFixed(1);
      }
      if (Number.isFinite(dist) && dist > 0 && directionWalkM === null) directionWalkM = Math.round(dist);
      if (directionWalkMin !== null && directionWalkM !== null) break;
    }
    if (directionWalkMin !== null && best?.walkMin != null) {
      deltaMin = +(directionWalkMin - best.walkMin).toFixed(1);
      directionConsistent = Math.abs(deltaMin) <= Math.max(1.5, best.walkMin * 0.5);
    }
  }
  const parts = [];
  if (shopMatched !== null) parts.push(`千舆检索最近 POI「${matchedName || '未命名'}」距门店 ${shopDistanceM}m（${shopMatched ? '同店互证' : '偏差超 300m'}）`);
  if (directionWalkMin !== null) parts.push(`千舆步行方向 ${directionWalkMin} 分钟 vs 高德实测 ${best?.walkMin ?? '--'} 分钟（Δ${deltaMin ?? '--'}）`);
  const consistent = (shopMatched === false || directionConsistent === false) ? false
    : (shopMatched === true || directionConsistent === true) ? true : null;
  return { shopMatched, shopDistanceM, matchedName, directionWalkMin, directionWalkM, deltaMin, directionConsistent, consistent, note: parts.join('；') };
}
export async function enrichWithQianyuRest({ shop, entries, textSearchPromise = null, directionPromise = null } = {}, client = createQianyuRestClient()) {
  if (!client.configured) return { source: 'deterministic_fallback', used: false, status: 'unconfigured_deterministic_fallback', evidence: [], traceIds: [], crossCheck: null };
  const best = (entries || []).find((e) => e.walkMin != null) || (entries || [])[0];
  // 调用方可在高德采集期间提前发出两条千舆请求（textSearch 只需门店、direction 只需步行后的入口），
  // 这里只收结果不再串行等待；未预发时两条也并行发出。证据顺序保持 text_search 在前。
  const [ts, dir] = await Promise.all([
    textSearchPromise || client.textSearch(shop?.name || '', shop?.city || ''),
    directionPromise || (best?.location && shop?.location ? client.direction(best.location, shop.location, 'walking') : Promise.resolve(null))
  ]);
  const evidence = [{ tool: 'text_search', ok: ts.ok, status: ts.status, traceId: ts.traceId || null }];
  if (dir) evidence.push({ tool: 'direction', ok: dir.ok, status: dir.status, traceId: dir.traceId || null });
  const used = evidence.some(e => e.ok);
  const crossCheck = used ? crossCheckQianyu({ shop, entries, textSearchData: ts.ok ? ts.data : null, directionData: dir?.ok ? dir.data : null }) : null;
  const traceIds = evidence.map((e) => e.traceId).filter(Boolean);
  return { source: used ? 'qianyu_live' : 'deterministic_fallback', used, status: used ? 'ok' : 'qianyu_call_failed_fallback', evidence, traceIds, crossCheck };
}
