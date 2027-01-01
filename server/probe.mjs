import { walkSummary } from '../src/reach.js';
import { crossTurn, decide, validateDecision, buildDualNavigationUris, VALID_SCENES, counterfactualMatrix, normalizeWorld } from '../src/core.js';
import { runQianyuDecision } from './qianyu.mjs';
import { fetchQianyuSpatial } from './qianyu-spatial.mjs';
import { createQianyuRestClient } from './qianyu-rest.mjs';

const AMAP_BASE = 'https://restapi.amap.com/v3';
const DEFAULT_TIMEOUT_MS = 4500;
// 起步 180ms 间隔 + 突发 4（函数迁 hkg1 后单次往返大幅缩短，旧 340ms 排队成主瓶颈）；
// 一旦高德回 CUQPS 限流，自适应升回 >=340ms 并退避重试，不拿限流硬闯。
const MIN_REQUEST_INTERVAL_MS = 180;
const ANCHOR_RADIUS_M = 600;
const CORNER_LANDMARK_RADIUS_M = 30;
const PEDESTRIAN_SNAP_THRESHOLD_M = 80;

const ANCHOR_TYPES = [
  '150500', // 地铁站 (配合 children=1 展开出入口)
  '150501', // 地铁站出入口
  '150700', // 公交车站
  '150900', // 停车场
  '060100', // 商场/购物中心
  '141200', // 学校
  '090100'  // 综合医院
].join('|');

const CORNER_LANDMARK_TYPES = [
  '060200', // 便利店
  '060100', // 商场
  '060400', // 超市
  '050000', // 餐饮服务
  '090600', // 药房/医药保健
  '160100', // 银行
  '100100', // 宾馆酒店
  '070000'  // 生活服务
].join('|');

export class ProbeError extends Error {
  constructor(code, message, status = 500, detail = null) {
    super(message);
    this.name = 'ProbeError';
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

// 令牌桶：突发 4 同发，之后每 minIntervalMs 回填 1 个。
// 遇 CUQPS 时 slowDown() 把间隔升回 340ms（长期均速 <=~2.9 QPS），后续请求自动受益。
export class TokenBucketPacer {
  constructor(minIntervalMs = MIN_REQUEST_INTERVAL_MS, burst = 4) {
    this.minIntervalMs = minIntervalMs;
    this.burst = burst;
    this.tokens = burst;
    this.lastRefillAt = Date.now();
    this.queue = Promise.resolve();
  }
  slowDown(ms = 340) {
    if (ms > this.minIntervalMs) this.minIntervalMs = ms;
    this.tokens = Math.min(this.tokens, 0);
    this.lastRefillAt = Date.now();
  }
  async acquire(signal) {
    // 串行化取令牌，保证 FIFO 且并发 acquire 不会超发。
    // 调用方取消时直接放弃排队且不占令牌，后面的人不用等一个已经没人要的请求。
    if (signal?.aborted) throw signal.reason;
    let release;
    const prev = this.queue;
    this.queue = new Promise((r) => { release = r; });
    await prev;
    try {
      if (signal?.aborted) throw signal.reason;
      const now = Date.now();
      this.tokens = Math.min(this.burst, this.tokens + (now - this.lastRefillAt) / this.minIntervalMs);
      this.lastRefillAt = now;
      if (this.tokens >= 1) { this.tokens -= 1; return; }
      const waitMs = Math.ceil((1 - this.tokens) * this.minIntervalMs);
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, waitMs);
        signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(signal.reason);
        }, { once: true });
      });
      this.tokens = 0;
      this.lastRefillAt = Date.now();
    } finally { release(); }
  }
}

const globalPacer = new TokenBucketPacer(MIN_REQUEST_INTERVAL_MS);

// --- 缓存：place/* POI 30 分钟、direction/walking 步行路径 5 分钟；direction/driving(tmcs 实时路况) 永不缓存。
// TTL 可由 PROBE_CACHE_TTL_MS 调整（默认 30 分钟，0=关闭）。缓存命中不计真实 API 调用，
// 在 apiLog 中以 cached:true 如实标注，evidence.cacheHits 单独报告。
const CACHE_TTL_MS = (()=>{const n=Number(process.env.PROBE_CACHE_TTL_MS);return Number.isFinite(n)&&n>=0?n:1800000;})();
const CACHE_MAX_ENTRIES = 300;
const poiCache = new Map(); // key -> {expiresAt, json}
export function clearProbeCache() { poiCache.clear(); }
export function probeCacheStats() { return { size: poiCache.size, ttlMs: CACHE_TTL_MS }; }
const WALK_CACHE_TTL_MS = 300000; // 步行路径 5 分钟短缓存（路网分钟级不变）；驾车 tmcs 实时路况永不缓存
function cacheableEndpoint(endpoint) { return CACHE_TTL_MS > 0 && (endpoint.startsWith('place/') || endpoint === 'direction/walking'); }
function cacheTtlFor(endpoint) { return endpoint === 'direction/walking' ? Math.min(WALK_CACHE_TTL_MS, CACHE_TTL_MS) : CACHE_TTL_MS; }
function cacheKeyFor(endpoint, params) {
  const parts = Object.entries(params || {}).filter(([, v]) => v !== undefined && v !== null && v !== '')
    .sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`);
  return `${endpoint}?${parts.join('&')}`;
}
function cacheGet(key) {
  const hit = poiCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) { poiCache.delete(key); return null; }
  poiCache.delete(key);
  poiCache.set(key, hit);
  return structuredClone(hit.json);
}
function cacheSet(key, json, ttlMs = CACHE_TTL_MS) {
  poiCache.delete(key);
  if (poiCache.size >= CACHE_MAX_ENTRIES) poiCache.delete(poiCache.keys().next().value);
  poiCache.set(key, { expiresAt: Date.now() + ttlMs, json: structuredClone(json) });
}

export function parseLocation(loc) {
  if (typeof loc !== 'string') return null;
  const parts = loc.split(',');
  if (parts.length !== 2) return null;
  const lng = Number(parts[0]);
  const lat = Number(parts[1]);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return null;
  return [lng, lat];
}

export function haversineM(a, b) {
  const R = 6371000;
  const rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad;
  const dLng = (b[0] - a[0]) * rad;
  const lat1 = a[1] * rad;
  const lat2 = b[1] * rad;
  const s =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

export function computeAzimuth(fromLngLat, toLngLat) {
  const rad = Math.PI / 180;
  const midLatRad = ((fromLngLat[1] + toLngLat[1]) / 2) * rad;
  const dx = (toLngLat[0] - fromLngLat[0]) * Math.cos(midLatRad);
  const dy = toLngLat[1] - fromLngLat[1];
  const deg = (Math.atan2(dx, dy) * 180) / Math.PI;
  return +((deg + 360) % 360).toFixed(1);
}

export function angularDiff(a, b) {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

export function azimuthToLabel(az) {
  const dirs = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];
  return dirs[Math.round(az / 45) % 8];
}

export function parsePolyline(str) {
  if (typeof str !== 'string' || !str) return [];
  const pts = [];
  for (const pair of str.split(';')) {
    const p = parseLocation(pair);
    if (p) pts.push(p);
  }
  return pts;
}

function mergeStepPolylines(steps) {
  const out = [];
  for (const step of steps || []) {
    const pts = parsePolyline(step.polyline);
    for (const pt of pts) {
      const prev = out[out.length - 1];
      if (!prev || prev[0] !== pt[0] || prev[1] !== pt[1]) {
        out.push(pt);
      }
    }
  }
  return out;
}

function pointSideRelativeToSegment(a, b, p) {
  const turn = crossTurn(a, b, p);
  if (turn === '左转') return '左侧';
  if (turn === '右转') return '右侧';
  return '正前方';
}

function turnAngleDeg(a, b, c) {
  const rad = Math.PI / 180;
  const cosLat = Math.cos(b[1] * rad);
  const v1x = (b[0] - a[0]) * cosLat;
  const v1y = b[1] - a[1];
  const v2x = (c[0] - b[0]) * cosLat;
  const v2y = c[1] - b[1];
  const m1 = Math.hypot(v1x, v1y);
  const m2 = Math.hypot(v2x, v2y);
  if (m1 < 1e-9 || m2 < 1e-9) return 0;
  const cosVal = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (m1 * m2)));
  return (Math.acos(cosVal) * 180) / Math.PI;
}

function classifyAnchor(poi, isSubwayChild = false) {
  const tc = String(poi.typecode || '');
  const type = String(poi.type || '');
  const name = String(poi.name || '');
  if (isSubwayChild || tc.startsWith('150501') || (tc.startsWith('1505') && /[A-Za-z0-9一二三四五六七八九十]+口/.test(name))) {
    return { priority: 1, category: '地铁出入口' };
  }
  if (tc.startsWith('1505') || type.includes('地铁站')) {
    return { priority: 2, category: '地铁站' };
  }
  if (tc.startsWith('1507') || type.includes('公交')) {
    return { priority: 2, category: '公交站' };
  }
  if (tc.startsWith('1509') || type.includes('停车场')) {
    return { priority: 3, category: '停车场' };
  }
  if (tc.startsWith('0601') || type.includes('商场') || type.includes('购物中心')) {
    return { priority: 4, category: '商场' };
  }
  if (tc.startsWith('1412') || type.includes('学校')) {
    return { priority: 5, category: '学校' };
  }
  if (tc.startsWith('0901') || type.includes('医院')) {
    return { priority: 5, category: '医院' };
  }
  return { priority: 6, category: '周边节点' };
}

function expandAndRankAnchors(pois, shopLngLat) {
  const rawList = [];
  const seenLoc = new Set();

  const pushCandidate = (item, isSubwayChild = false) => {
    const coord = parseLocation(item.location);
    if (!coord) return;
    const locKey = `${coord[0].toFixed(5)},${coord[1].toFixed(5)}`;
    if (seenLoc.has(locKey)) return;
    const distM = Math.round(haversineM(shopLngLat, coord));
    if (distM < 60 || distM > ANCHOR_RADIUS_M) return;
    seenLoc.add(locKey);
    const { priority, category } = classifyAnchor(item, isSubwayChild);
    const azimuth = computeAzimuth(shopLngLat, coord);
    rawList.push({
      id: String(item.id || `anchor-${locKey}`),
      name: String(item.name || '').trim(),
      category,
      priority,
      typecode: String(item.typecode || ''),
      address: typeof item.address === 'string' ? item.address : '',
      location: `${coord[0]},${coord[1]}`,
      lng: coord[0],
      lat: coord[1],
      directDistM: distM,
      azimuth,
      directionLabel: azimuthToLabel(azimuth)
    });
  };

  for (const poi of pois || []) {
    const isSubway = String(poi.typecode || '').startsWith('1505') || String(poi.type || '').includes('地铁');
    const children = Array.isArray(poi.children) ? poi.children : [];
    if (isSubway && children.length > 0) {
      for (const ch of children) {
        const exitName = ch.sname ? `${poi.name} ${ch.sname}` : (ch.name || poi.name);
        pushCandidate(
          {
            id: ch.id || `${poi.id}-${ch.sname || ch.name}`,
            name: exitName,
            location: ch.location,
            typecode: '150501',
            type: '交通设施服务;地铁站;地铁站出入口',
            address: ch.address || poi.address || ''
          },
          true
        );
      }
    }
    pushCandidate(poi, false);
  }

  rawList.sort((a, b) => a.priority - b.priority || a.directDistM - b.directDistM);

  const picked = [];
  const tryPick = (minAngleDeg) => {
    for (const c of rawList) {
      if (picked.length >= 3) break;
      if (picked.some((p) => p.id === c.id)) continue;
      if (picked.every((p) => angularDiff(p.azimuth, c.azimuth) >= minAngleDeg)) {
        picked.push(c);
      }
    }
  };

  tryPick(75);
  if (picked.length < 2) tryPick(50);
  if (picked.length === 0 && rawList.length > 0) picked.push(rawList[0]);

  return picked;
}

function selectTwoOppositeIndices(entries) {
  if (entries.length <= 2) return entries.map((_, idx) => idx);
  let bestPair = [0, 1];
  let maxAngle = -1;
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const diff = angularDiff(entries[i].azimuth, entries[j].azimuth);
      if (diff > maxAngle) {
        maxAngle = diff;
        bestPair = [i, j];
      }
    }
  }
  return bestPair;
}

function extractCriticalCorners(walkSteps, shopLngLat) {
  const candidates = [];
  for (let i = 0; i < walkSteps.length - 1; i++) {
    const s1 = walkSteps[i];
    const s2 = walkSteps[i + 1];
    if (!s1.polyline || s1.polyline.length < 2 || !s2.polyline || s2.polyline.length < 2) continue;
    const b = s1.polyline[s1.polyline.length - 1];
    const a = s1.polyline[Math.max(0, s1.polyline.length - 2)];
    const c = s2.polyline[Math.min(1, s2.polyline.length - 1)];
    const turn = crossTurn(a, b, c);
    const angle = turnAngleDeg(a, b, c);
    const distToShopM = Math.round(haversineM(b, shopLngLat));
    if (distToShopM < 20) continue;
    const isRealTurn = turn !== '直行' && angle >= 42;
    const score = (isRealTurn ? 100 : 10) + Math.min(angle, 120) + (distToShopM <= 260 ? 60 : 0) - distToShopM * 0.1;
    candidates.push({
      stepIndex: i,
      inPoint: a,
      cornerPoint: b,
      outPoint: c,
      location: `${b[0]},${b[1]}`,
      lng: b[0],
      lat: b[1],
      turn,
      turnAngle: Math.round(angle),
      roadBefore: s1.road || '',
      roadAfter: s2.road || '',
      instruction: s1.instruction || '',
      distToShopM,
      score
    });
  }

  candidates.sort((x, y) => y.score - x.score);
  const picked = [];
  for (const c of candidates) {
    if (picked.length >= 2) break;
    if (picked.every((p) => haversineM(p.cornerPoint, c.cornerPoint) >= 35)) {
      picked.push(c);
    }
  }

  if (picked.length === 0 && walkSteps.length > 0) {
    const allPts = walkSteps.flatMap((s) => s.polyline || []);
    if (allPts.length >= 3) {
      const midIdx = Math.floor(allPts.length * 0.65);
      const a = allPts[Math.max(0, midIdx - 1)];
      const b = allPts[midIdx];
      const c = allPts[Math.min(allPts.length - 1, midIdx + 1)];
      picked.push({
        stepIndex: 0,
        inPoint: a,
        cornerPoint: b,
        outPoint: c,
        location: `${b[0]},${b[1]}`,
        lng: b[0],
        lat: b[1],
        turn: crossTurn(a, b, c),
        turnAngle: Math.round(turnAngleDeg(a, b, c)),
        roadBefore: walkSteps[0].road || '',
        roadAfter: walkSteps[walkSteps.length - 1].road || '',
        instruction: walkSteps[0].instruction || '',
        distToShopM: Math.round(haversineM(b, shopLngLat)),
        score: 0
      });
    }
  }

  return picked;
}

function parseTmcsDetail(steps) {
  let tmcsCongestedM = 0;
  let tmcsSevereM = 0;
  let tmcsSlowM = 0;
  let tmcsSmoothM = 0;
  let tmcsUnknownM = 0;
  const tmcsSegments = [];

  for (const step of steps || []) {
    const tmcsList = Array.isArray(step.tmcs) ? step.tmcs : [];
    for (const seg of tmcsList) {
      const dist = Number(seg.distance || 0);
      const status = String(seg.status || '未知');
      const polyline = parsePolyline(seg.polyline);
      if (status === '严重拥堵' || status === '拥堵') {
        tmcsSevereM += dist;
        tmcsCongestedM += dist;
      } else if (status === '缓行') {
        tmcsSlowM += dist;
        tmcsCongestedM += dist;
      } else if (status === '畅通') {
        tmcsSmoothM += dist;
      } else {
        tmcsUnknownM += dist;
      }
      if (polyline.length >= 2) {
        tmcsSegments.push({ status, distanceM: Math.round(dist), polyline });
      }
    }
  }

  return {
    tmcsCongestedM: Math.round(tmcsCongestedM),
    tmcsSevereM: Math.round(tmcsSevereM),
    tmcsSlowM: Math.round(tmcsSlowM),
    tmcsSmoothM: Math.round(tmcsSmoothM),
    tmcsUnknownM: Math.round(tmcsUnknownM),
    tmcsSegments
  };
}

export function createAmapClient(webKey, { onApiCall = () => {}, timeoutMs = DEFAULT_TIMEOUT_MS, signal } = {}) {
  const apiLog = [];

  async function request(endpoint, params, label) {
    if (signal?.aborted) throw signal.reason;
    const cKey = cacheableEndpoint(endpoint) ? cacheKeyFor(endpoint, params) : null;
    if (cKey) {
      const cached = cacheGet(cKey);
      if (cached) {
        apiLog.push({ step: apiLog.length + 1, label, endpoint, status: cached.status, infocode: cached.infocode || '', latencyMs: 0, cached: true });
        return cached;
      }
    }
    if (!webKey) {
      throw new ProbeError('AMAP_WEB_KEY_MISSING', '地图服务暂未就绪，请稍后再试', 503);
    }

    const url = new URL(`${AMAP_BASE}/${endpoint}`);
    url.searchParams.set('key', webKey);
    for (const [k, v] of Object.entries(params || {})) {
      if (v !== undefined && v !== null && v !== '') {
        url.searchParams.set(k, String(v));
      }
    }

    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      await globalPacer.acquire(signal);
      if (signal?.aborted) throw signal.reason;
      onApiCall(endpoint);
      const t0 = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const onAbort = () => controller.abort(signal.reason);
      signal?.addEventListener('abort', onAbort, { once: true });

      try {
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(timer);
        if (!res.ok) {
          throw new ProbeError('AMAP_HTTP_ERROR', '地图服务暂时不可用，请稍后再试', 502, { endpoint, status: res.status });
        }
        const json = await res.json();
        const latencyMs = Date.now() - t0;
        apiLog.push({
          step: apiLog.length + 1,
          label,
          endpoint,
          status: json.status,
          infocode: json.infocode || '',
          latencyMs
        });
        if (json.status !== '1') {
          const info = json.info || 'UNKNOWN_ERROR';
          const code = info.includes('CUQPS') ? 'AMAP_QPS_LIMITED' : 'AMAP_API_ERROR';
          const httpStatus = code === 'AMAP_QPS_LIMITED' ? 429 : 502;
          throw new ProbeError(code, code === 'AMAP_QPS_LIMITED' ? '查询太频繁，请稍等几秒再试' : '地图服务暂时不可用，请稍后再试', httpStatus, {
            endpoint,
            info,
            infocode: json.infocode
          });
        }
        if (cKey) cacheSet(cKey, json, cacheTtlFor(endpoint));
        signal?.removeEventListener('abort', onAbort);
        return json;
      } catch (err) {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        // 用户已经切走就不重试了，重试只会继续占限流额度拖慢新城市
        if (signal?.aborted) throw signal.reason;
        if (err instanceof ProbeError) {
          // QPS 限流不是失败：全局降速 + 退避后重试同一请求（至多 2 次）
          if (err.code === 'AMAP_QPS_LIMITED' && attempt < 2) {
            globalPacer.slowDown(340);
            await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
            if (signal?.aborted) throw signal.reason;
            continue;
          }
          throw err;
        }
        const isTimeout = err?.name === 'AbortError';
        lastErr = new ProbeError(
          isTimeout ? 'AMAP_TIMEOUT' : 'AMAP_NETWORK_ERROR',
          isTimeout ? '地图服务响应超时，请稍后再试' : '网络连接不稳定，请稍后再试',
          504,
          { endpoint }
        );
        if (attempt >= 1) { // 超时也重试一次（并行 eval 下偶发 place/text 超时不应整店失败）
          apiLog.push({
            step: apiLog.length + 1,
            label,
            endpoint,
            status: '0',
            infocode: lastErr.code,
            latencyMs: Date.now() - t0
          });
          throw lastErr;
        }
      }
    }
    throw lastErr;
  }

  return {
    request,
    getLog: () => [...apiLog],
    // 真实调用数（不含缓存命中）；缓存命中单独计数，账本可核
    getCallCount: () => apiLog.filter((x) => !x.cached).length,
    getCacheHits: () => apiLog.filter((x) => x.cached).length
  };
}

export async function searchShopPoi(client, keyword, city) {
  const res = await client.request(
    'place/text',
    { keywords: keyword, city, citylimit: city ? 'true' : 'false', offset: 5, page: 1, extensions: 'base' },
    '门店POI定位'
  );
  const pois = Array.isArray(res.pois) ? res.pois : [];
  if (pois.length === 0) {
    throw new ProbeError('SHOP_NOT_FOUND', `在「${city || '全国'}」未找到「${keyword}」，请核对店名或切换城市`, 404);
  }
  const primary = pois[0];
  const coord = parseLocation(primary.location);
  if (!coord) {
    throw new ProbeError('INVALID_SHOP_COORD', '门店 POI 缺少合法坐标', 502);
  }
  return {
    id: String(primary.id || ''),
    name: String(primary.name || keyword),
    address: typeof primary.address === 'string' ? primary.address : '',
    city: String(primary.cityname || city || ''),
    adname: String(primary.adname || ''),
    type: String(primary.type || ''),
    typecode: String(primary.typecode || ''),
    location: `${coord[0]},${coord[1]}`,
    lng: coord[0],
    lat: coord[1],
    candidates: pois.slice(0, 5).map((p) => ({
      id: String(p.id || ''),
      name: String(p.name || ''),
      address: typeof p.address === 'string' ? p.address : '',
      location: String(p.location || '')
    }))
  };
}

export async function probeTransitEntries(client, shop, hooks = {}) {
  const around = await client.request(
    'place/around',
    {
      location: shop.location,
      radius: ANCHOR_RADIUS_M,
      types: ANCHOR_TYPES,
      sortrule: 'distance',
      offset: 25,
      page: 1,
      children: 1,
      extensions: 'all'
    },
    '周边600m锚点(children=1)'
  );

  const anchors = expandAndRankAnchors(around.pois || [], [shop.lng, shop.lat]);
  if (anchors.length === 0) {
    throw new ProbeError('NO_ANCHORS_FOUND', `门店周边 ${ANCHOR_RADIUS_M} 米内未检索到可用交通或公共锚点`, 404);
  }

  // 入口骨架先建好：驾车 tmcs 只依赖锚点坐标，可在步行完成前就流水线发出，
  // 步行结果用 Object.assign 回填同一对象，不覆盖已回填的驾车字段。
  const entries = anchors.map((a) => ({
    ...a,
    walkMin: null, walkM: null, walkFailed: false, walkSteps: [],
    driveTested: false, driveMin: null, driveM: null, detourM: null,
    tmcsCongestedM: null, tmcsSlowM: null, tmcsSevereM: null,
    tmcsSmoothM: null, tmcsUnknownM: null,
    pedestrianSnapped: false, snapDistM: null, snapWalkMin: null,
    dropoffLocation: null, corners: [], landmarks: []
  }));
  const walkingRoutes = new Array(anchors.length).fill(null);
  if (hooks.onAnchors) hooks.onAnchors(entries);

  // 步行路径并行：各入口互相独立；令牌桶突发 3 + 340ms 回填限 QPS，
  // 并行只重叠网络往返延迟，不突破 QPS。结果按原锚点顺序回填，输出确定性不变。
  await Promise.all(anchors.map(async (a, i) => {
    try {
      const walkRes = await client.request(
        'direction/walking',
        { origin: a.location, destination: shop.location },
        `步行路径 ${i + 1}/${anchors.length}`
      );
      const pathObj = walkRes.route?.paths?.[0];
      if (!pathObj) {
        Object.assign(entries[i], { walkMin: null, walkM: null, walkFailed: true, walkSteps: [], corners: [] });
        if (hooks.onEntryWalked) hooks.onEntryWalked(entries[i], i);
        return;
      }

      const rawSteps = Array.isArray(pathObj.steps) ? pathObj.steps : [];
      const walkSteps = rawSteps.map((s) => ({
        instruction: String(s.instruction || ''),
        road: typeof s.road === 'string' ? s.road : '',
        distanceM: Math.round(Number(s.distance || 0)),
        durationSec: Math.round(Number(s.duration || 0)),
        orientation: String(s.orientation || ''),
        action: typeof s.action === 'string' ? s.action : '',
        polyline: parsePolyline(s.polyline)
      }));
      const fullPolyline = mergeStepPolylines(rawSteps);
      const walkM = Math.round(Number(pathObj.distance || 0));
      const walkSec = Number(pathObj.duration || 0);
      const walkMin = Number.isFinite(walkSec) && walkSec > 0 ? +Math.max(0.5, walkSec / 60).toFixed(1) : null;
      const corners = extractCriticalCorners(walkSteps, [shop.lng, shop.lat]);

      walkingRoutes[i] = {
        entryId: a.id,
        entryName: a.name,
        polyline: fullPolyline,
        steps: walkSteps.map(({ polyline: _pl, ...rest }) => rest)
      };

      Object.assign(entries[i], {
        walkMin,
        walkM,
        walkFailed: false,
        walkSteps: walkSteps.map(({ polyline: _pl, ...rest }) => rest),
        corners
      });
      // 该入口拐角一确定就流水线发地标搜索，不等其余入口步行全部完成
      if (hooks.onEntryWalked) hooks.onEntryWalked(entries[i], i);
    } catch (err) {
      entries[i] = {
        ...a,
        walkMin: null,
        walkM: null,
        walkFailed: true,
        walkError: err?.message || 'walking_failed',
        walkSteps: [],
        driveTested: false,
        driveMin: null,
        driveM: null,
        detourM: null,
        tmcsCongestedM: null,
        tmcsSlowM: null,
        tmcsSevereM: null,
        tmcsSmoothM: null,
        tmcsUnknownM: null,
        pedestrianSnapped: false,
        snapDistM: null,
        snapWalkMin: null,
        dropoffLocation: null,
        corners: [],
        landmarks: []
      };
    }
  }));

  return { entries, walkingRoutes: walkingRoutes.filter(Boolean) };
}

export async function probeTaxiDropoffLive(client, shop, entries) {
  const targetIndices = selectTwoOppositeIndices(entries);
  const drivingRoutes = new Array(targetIndices.length).fill(null);

  // 两条驾车 tmcs 并行（令牌桶限 QPS）；tmcs 为实时路况，永不缓存。
  await Promise.all(targetIndices.map(async (idx, k) => {
    const entry = entries[idx];
    try {
      const drvRes = await client.request(
        'direction/driving',
        { origin: entry.location, destination: shop.location, extensions: 'all', strategy: 0 },
        `驾车实况tmcs ${k + 1}/${targetIndices.length}`
      );
      const dp = drvRes.route?.paths?.[0];
      if (!dp) return;

      const driveM = Math.round(Number(dp.distance || 0));
      const driveSec = Number(dp.duration || 0);
      const driveMin = Number.isFinite(driveSec) && driveSec > 0 ? +Math.max(0.5, driveSec / 60).toFixed(1) : null;
      const steps = Array.isArray(dp.steps) ? dp.steps : [];
      const fullPolyline = mergeStepPolylines(steps);
      const tmcs = parseTmcsDetail(steps);

      let pedestrianSnapped = false;
      let snapDistM = 0;
      let snapWalkMin = 0;
      let dropoffLocation = null;

      if (fullPolyline.length > 0) {
        const lastPt = fullPolyline[fullPolyline.length - 1];
        snapDistM = Math.round(haversineM(lastPt, [shop.lng, shop.lat]));
        if (snapDistM > PEDESTRIAN_SNAP_THRESHOLD_M) {
          pedestrianSnapped = true;
          snapWalkMin = +Math.max(1, snapDistM / 72).toFixed(1);
          dropoffLocation = `${lastPt[0]},${lastPt[1]}`;
        }
      }

      const detourM = entry.walkM !== null && driveM - entry.walkM <= driveM * 0.8 ? Math.max(0, Math.round(driveM - entry.walkM)) : null; // 长驾车短步行时差值非绕行，置空不伪造

      entry.driveTested = true;
      entry.driveMin = driveMin;
      entry.driveM = driveM;
      entry.detourM = detourM;
      entry.tmcsCongestedM = tmcs.tmcsCongestedM;
      entry.tmcsSlowM = tmcs.tmcsSlowM;
      entry.tmcsSevereM = tmcs.tmcsSevereM;
      entry.tmcsSmoothM = tmcs.tmcsSmoothM;
      entry.tmcsUnknownM = tmcs.tmcsUnknownM;
      entry.pedestrianSnapped = pedestrianSnapped;
      entry.snapDistM = snapDistM;
      entry.snapWalkMin = snapWalkMin;
      entry.dropoffLocation = dropoffLocation;

      drivingRoutes[k] = {
        entryId: entry.id,
        entryName: entry.name,
        polyline: fullPolyline,
        tmcsSegments: tmcs.tmcsSegments,
        pedestrianSnapped,
        snapDistM,
        dropoffLocation
      };
    } catch (err) {
      entry.driveTested = false;
      entry.driveError = err?.message || 'driving_failed';
    }
  }));

  // 流水线下驾车可能先于步行完成，detour 在收尾按最终 walkM 重算
  for (const idx of targetIndices) {
    const e = entries[idx];
    if (e.driveTested && e.driveM != null) {
      e.detourM = e.walkM != null && e.driveM - e.walkM <= e.driveM * 0.8 ? Math.max(0, Math.round(e.driveM - e.walkM)) : null;
    }
  }
  return { drivingRoutes: drivingRoutes.filter(Boolean) };
}

// 拐角地标流水线抓取器：相同拐角坐标跨入口去重为一次真实请求（Promise 级去重，
// 后到的入口直接等同一请求）；每个入口步行一完成即可单独触发，不等全部入口。
export function createLandmarkFetcher(client) {
  const poisPromiseByKey = new Map();
  let landmarkApiCalls = 0;
  function poisFor(entry, ei, total, corner, i) {
    const cacheKey = corner.cornerPoint
      ? `${corner.cornerPoint[0].toFixed(5)},${corner.cornerPoint[1].toFixed(5)}`
      : corner.location;
    if (!poisPromiseByKey.has(cacheKey)) {
      landmarkApiCalls++;
      poisPromiseByKey.set(cacheKey, client.request(
        'place/around',
        {
          location: corner.location,
          radius: CORNER_LANDMARK_RADIUS_M,
          types: CORNER_LANDMARK_TYPES,
          sortrule: 'distance',
          offset: 10,
          page: 1,
          extensions: 'base'
        },
        `拐角30m真地标 入口${ei + 1}/${total} 拐角${i + 1}/${entry.corners.slice(0, 2).length}`
      ).then((r) => (Array.isArray(r.pois) ? r.pois : []))
       .catch((err) => { entry.landmarkError = err?.message || 'landmark_failed'; return null; }));
    }
    return poisPromiseByKey.get(cacheKey);
  }
  async function fetchEntry(entry, ei = 0, total = 1) {
    const corners = (entry.corners || []).slice(0, 2);
    const poisList = await Promise.all(corners.map((corner, i) => poisFor(entry, ei, total, corner, i)));
    corners.forEach((corner, i) => {
      const pois = poisList[i];
      if (!pois) return;
      for (const p of pois) {
        const pt = parseLocation(p.location);
        if (!pt) continue;
        const distToCornerM = Math.round(haversineM(corner.cornerPoint, pt));
        if (distToCornerM > CORNER_LANDMARK_RADIUS_M + 10) continue;
        const side = pointSideRelativeToSegment(corner.inPoint, corner.cornerPoint, pt);
        const lmId = String(p.id || '');
        if (entry.landmarks.some((x) => x.id === lmId && x.cornerIndex === i)) continue;
        entry.landmarks.push({
          id: lmId,
          name: String(p.name || ''),
          type: String(p.type || ''),
          typecode: String(p.typecode || ''),
          address: typeof p.address === 'string' ? p.address : '',
          location: `${pt[0]},${pt[1]}`,
          lng: pt[0],
          lat: pt[1],
          distToCornerM,
          side,
          cornerIndex: i,
          cornerLocation: corner.location,
          turn: corner.turn,
          distToShopM: corner.distToShopM
        });
      }
    });
    // 地标顺序确定性：按拐角、距离排序，不受请求完成先后影响
    entry.landmarks.sort((a, b) => a.cornerIndex - b.cornerIndex || a.distToCornerM - b.distToCornerM);
  }
  return { fetchEntry, getCalls: () => landmarkApiCalls };
}

export async function fetchCornerLandmarks(client, entries) {
  const validEntries = entries.filter((e) => Array.isArray(e.corners) && e.corners.length > 0);
  if (validEntries.length === 0) return { entryCount: 0, cornerCount: 0, landmarkApiCalls: 0 };
  const fetcher = createLandmarkFetcher(client);
  await Promise.all(validEntries.map((entry, ei) => fetcher.fetchEntry(entry, ei, validEntries.length)));
  const primary = [...validEntries].sort((a, b) => (a.walkMin ?? 999) - (b.walkMin ?? 999))[0];
  return {
    primaryEntryId: primary.id,
    entryCount: validEntries.length,
    cornerCount: validEntries.reduce((n, e) => n + Math.min(2, e.corners.length), 0),
    landmarkApiCalls: fetcher.getCalls()
  };
}

// 合并地标：以门店为圆心一次 place/around 覆盖全部拐角，本地按拐角 40m 内分配，
// 冷探店少至多 5 次调用（旧版每拐角一次、至多 6 次，令牌桶排队就是秒级拖尾）。
// 仅当合并结果被 offset=25 截断且某拐角零地标时，才对该入口逐拐角补查（至多 2 个入口）。
export async function fetchMergedLandmarks(client, shop, entries) {
  const valid = entries.filter((e) => Array.isArray(e.corners) && e.corners.length > 0);
  if (!valid.length) return { landmarkApiCalls: 0, merged: true };
  const cornersAll = valid.flatMap((e) => e.corners.slice(0, 2));
  const maxDist = Math.max(...cornersAll.map((c) => haversineM([shop.lng, shop.lat], c.cornerPoint)));
  const radius = Math.max(150, Math.min(900, Math.ceil(maxDist + 60)));
  let pois = [];
  let calls = 0;
  try {
    calls++;
    const res = await client.request('place/around', {
      location: shop.location, radius, types: CORNER_LANDMARK_TYPES,
      sortrule: 'distance', offset: 25, page: 1, extensions: 'base'
    }, `拐角地标合并检索 半径${radius}m`);
    pois = Array.isArray(res.pois) ? res.pois : [];
  } catch (err) {
    for (const e of valid) e.landmarkError = err?.message || 'landmark_failed';
    return { landmarkApiCalls: calls, merged: true };
  }
  for (const entry of valid) {
    entry.corners.slice(0, 2).forEach((corner, i) => {
      for (const p of pois) {
        const pt = parseLocation(p.location);
        if (!pt) continue;
        const distToCornerM = Math.round(haversineM(corner.cornerPoint, pt));
        if (distToCornerM > CORNER_LANDMARK_RADIUS_M + 10) continue;
        const lmId = String(p.id || '');
        if (entry.landmarks.some((x) => x.id === lmId && x.cornerIndex === i)) continue;
        entry.landmarks.push({
          id: lmId, name: String(p.name || ''), type: String(p.type || ''),
          typecode: String(p.typecode || ''),
          address: typeof p.address === 'string' ? p.address : '',
          location: `${pt[0]},${pt[1]}`, lng: pt[0], lat: pt[1],
          distToCornerM,
          side: pointSideRelativeToSegment(corner.inPoint, corner.cornerPoint, pt),
          cornerIndex: i, cornerLocation: corner.location,
          turn: corner.turn, distToShopM: corner.distToShopM
        });
      }
    });
    entry.landmarks.sort((a, b) => a.cornerIndex - b.cornerIndex || a.distToCornerM - b.distToCornerM);
  }
  if (pois.length >= 25 || valid.every((e) => e.landmarks.length === 0)) {
    // 截断漏检补查至多 2 个入口；合并全零时只补步行最优入口，保质量不拖尾
    const starved = (pois.length >= 25
      ? valid.filter((e) => e.landmarks.length === 0)
      : [...valid].sort((a, b) => (a.walkMin ?? 999) - (b.walkMin ?? 999))
    ).slice(0, pois.length >= 25 ? 2 : 1);
    if (starved.length) {
      const fetcher = createLandmarkFetcher(client);
      await Promise.all(starved.map((e, i) => fetcher.fetchEntry(e, i, starved.length)));
      calls += fetcher.getCalls();
    }
  }
  return { landmarkApiCalls: calls, merged: true, radius };
}

export async function probeShop({ keyword, city = '常州', scene = 'day', world = 'spaceship', spatial = false, walkLimitM = 350, travelerProfile = 'standard', webKey, qianyuConfig = {}, onApiCall = () => {}, signal }) {
  const safeWorld = normalizeWorld(world);
  const safeScene = VALID_SCENES.includes(scene) ? scene : 'day';
  const tStart = Date.now();
  const client = createAmapClient(webKey, { onApiCall, signal });

  const shop = await searchShopPoi(client, keyword, city);
  // 千舆空间算子与高德入口采集并行：异步任务在后台计算，不串行拖慢首屏决策
  // 首屏只等空间算子 4.5 秒：未完成带 taskId 返回 pending，前端续查到齐后重裁决，
  // 不让异步算子把探店首屏拖满 6 秒（等时圈入透镜走续查回写+重裁决同一路径）。
  const spatialPromise = spatial
    ? fetchQianyuSpatial({ shop, client: createQianyuRestClient({ apiKey: qianyuConfig.apiKey, timeoutMs: 6000, retries: 0 }), deadlineMs: 4500, intervalMs: 500 }).catch((e) => ({ source:'qianyu_live', status:'spatial_error', message:e?.message||String(e), isochrone:null, profile:null }))
    : Promise.resolve(null);
  // 千舆 REST 复核也提前并行发出：textSearch 只需门店信息，门店一确定就发，
  // 与锚点/步行/驾车采集重叠，不再等高德全部采完才串行多等约 2.5 秒。
  // 仅官方 REST 路径预发；配了模型 apiUrl 时走模型裁决，不额外扣千舆积分。
  const qianyuClient = !qianyuConfig.apiUrl && qianyuConfig.apiKey
    ? createQianyuRestClient({ apiKey: qianyuConfig.apiKey, timeoutMs: 3500, retries: 0 }) : null;
  const qianyuStartedAt = Date.now();
  const textSearchPromise = qianyuClient ? qianyuClient.textSearch(shop.name || '', shop.city || '') : null;
  // 全流水线：锚点一出就发驾车 tmcs（只依赖锚点坐标），每个入口步行一完成
  // 就发它的拐角地标 + 首个成功入口触发千舆 direction。消除波次屏障的排队空转，
  // 全部请求仍经同一令牌桶限 QPS。
  let drivePromise = null;
  let directionPromise = null;
  const { entries, walkingRoutes } = await probeTransitEntries(client, shop, {
    onAnchors: (skeleton) => { drivePromise = probeTaxiDropoffLive(client, shop, skeleton); },
    onEntryWalked: (entry) => {
      if (!directionPromise && qianyuClient && entry.walkMin != null && entry.location && shop.location) {
        directionPromise = qianyuClient.direction(entry.location, shop.location, 'walking');
      }
    }
  });
  if (!directionPromise && qianyuClient && entries[0]?.location && shop.location) {
    directionPromise = qianyuClient.direction(entries[0].location, shop.location, 'walking');
  }
  // 地标合并一次检索，与驾车 tmcs 并行收尾（旧版至多 6 次逐拐角调用是冷探店拖尾主因）
  const [{ drivingRoutes }] = await Promise.all([drivePromise, fetchMergedLandmarks(client, shop, entries)]);
  // 驾车可能先于步行完成，detour 按最终 walkM 重算
  for (const e of entries) {
    if (e.driveTested && e.driveM != null) {
      e.detourM = e.walkM != null && e.driveM - e.walkM <= e.driveM * 0.8 ? Math.max(0, Math.round(e.driveM - e.walkM)) : null;
    }
  }

  const amapLatencyMs = Date.now() - tStart;
  if (signal?.aborted) throw signal.reason;

  const qianyu = await runQianyuDecision({
    shop,
    entries,
    scene: safeScene,
    config: qianyuConfig,
    prefetched: qianyuClient ? { client: qianyuClient, textSearchPromise, directionPromise } : null,
    deadlineMs: 700
  });

  if (signal?.aborted) throw signal.reason;
  // 空间算子在裁决前收齐（与高德采集并行启动、首屏 2.6 秒轮询上限，pending 前端续查），
  // 不再是 decide() 之后才 await 的装饰证据。
  const spatialEvidence = await spatialPromise;
  const decisionCore = decide(entries, safeScene, qianyu, { world: safeWorld, spatial: spatialEvidence });
  const counterfactuals = counterfactualMatrix(entries, safeScene, qianyu, safeWorld, spatialEvidence);
  const validation = validateDecision(decisionCore, entries);

  const best = entries.find((e) => e.id === decisionCore.bestEntryId) || entries[0];
  const uris = buildDualNavigationUris({
    shopLocation: shop.location,
    shopName: shop.name,
    entries,
    best,
    strategy: decisionCore.strategy
  });

  const decision = {
    ...decisionCore,
    walkingBudget:walkSummary({...decisionCore,spatial:spatialEvidence,shop},walkingRoutes,{limitM:walkLimitM,profile:travelerProfile,shopLocation:shop.location}),
    validation,
    uris,
    counterfactuals,
    spatial: spatialEvidence
  };

  const totalLatencyMs = Date.now() - tStart;

  return {
    shop,
    entries,
    routes: {
      walking: walkingRoutes,
      driving: drivingRoutes
    },
    decision,
    apiCalls: client.getCallCount(),
    evidence: {
      dataSource: 'amap_live',
      scene: safeScene,
      apiCalls: client.getCallCount(),
      cacheHits: client.getCacheHits(),
      apiLog: client.getLog(),
      amapLatencyMs,
      // 千舆总耗时（含与高德采集重叠的并行段）；qianyuWaitMs 是采集后还等了多久
      qianyuLatencyMs: qianyuClient ? Date.now() - qianyuStartedAt : qianyu.latencyMs,
      qianyuWaitMs: qianyu.latencyMs,
      totalLatencyMs,
      qianyuUsed: qianyu.used,
      qianyuChecked: Boolean(qianyu.checked),
      qianyuDecided: Boolean(qianyu.decided),
      qianyuStatus: qianyu.status,
      qianyuTraceIds: qianyu.traceIds || [],
      qianyuCrossCheck: qianyu.crossCheck || null,
      qianyuRestCalls: (qianyu.evidence || []).length,
      spatialCreditsNote: spatialEvidence?.creditsNote || null,
      validation,
      uris,
      world: safeWorld,
      spatialStatus: spatialEvidence?.status || 'not_requested'
    }
  };
}