import { summarizeIsochrone } from './contours.mjs';
export { summarizeIsochrone };
// 千舆空间算子接入：等时圈（250 积分/次）+ 单地点客群画像（500 积分/次），异步任务。
// 等时圈回答「10 分钟步行真正能覆盖哪片街区」（vs 600m 直线圆），
// 客群画像回答「这片街区是谁在活动」，两者作为决策证据链的空间层，与入口级物理实测互证。
// 成本护栏：同门店坐标 6 小时缓存 + 单飞 + 每日提交预算；失败/超时如实标注，不要编造边界或画像。
import { createQianyuRestClient } from './qianyu-rest.mjs';

export const SPATIAL_CREDITS = Object.freeze({ isochrone: 250, trafficProfile: 500 });
const cache = new Map(); // key -> {at, expiresAt, value}；pending 只短缓存，不缓存 6 小时
const taskIndex = new Map(); // taskId -> {key, field, value}，续查完成回写缓存
export const SPATIAL_CACHE_TTL = Object.freeze({ ok: 6 * 3600_000, pending: 120_000, failed: 60_000 });
function ttlForValue(v) {
  const sts = [v?.isochrone?.status, v?.profile?.status];
  if (sts.every((x) => x === 'ok')) return SPATIAL_CACHE_TTL.ok;
  if (sts.some((x) => x === 'pending' || x === 'result_unavailable')) return SPATIAL_CACHE_TTL.pending;
  return SPATIAL_CACHE_TTL.failed;
}
function registerTasks(key, value) {
  for (const field of ['isochrone', 'profile']) {
    const t = value?.[field];
    if (t?.taskId) taskIndex.set(t.taskId, { key, field, value });
  }
}
function storeCache(key, value, now) {
  cache.set(key, { at: now, expiresAt: now + ttlForValue(value), value });
  registerTasks(key, value);
}
const inFlight = new Map();
let budgetDay = '';
let budgetUsed = 0;

const taskResultCache = new Map();
export function _resetSpatialCacheForTests() { cache.clear(); inFlight.clear(); taskIndex.clear(); taskResultCache.clear(); budgetUsed = 0; budgetDay = ''; }
export function _spatialCacheStatsForTests() { return { size: cache.size, tasks: taskIndex.size, entries: [...cache.values()].map((e) => ({ ttlMs: e.expiresAt - e.at, status: e.value.status })) }; }

function fmtDate(d) { return d.toISOString().slice(0, 10).replace(/-/g, ''); }

// 从任意嵌套结果里提取坐标点：polygon 字符串 "lng,lat;..." / GeoJSON coordinates / {lng,lat} 数组
export function extractPolygonPoints(data, cap = 4000) {
  const summary=summarizeIsochrone(data);
  return (summary.regions?.flat(2) ?? summary.polygon).slice(0,cap);
}

export function summarizeProfile(data) {
  const root = data?.result && typeof data.result === 'object' ? data.result : data;
  const leaves = [];
  const walk = (v, path, depth = 0) => {
    if (v==null || depth > 6 || leaves.length >= 200) return;
    if (typeof v === 'number' && Number.isFinite(v)) { leaves.push({ key: path, value: v }); return; }
    if (typeof v === 'string') {
      const m = v.trim().match(/^-?\d+(\.\d+)?%?$/);
      if (m) leaves.push({ key: path, value: v.trim() });
      return;
    }
    if (Array.isArray(v)) { v.slice(0, 20).forEach((item, i) => walk(item, `${path}[${i}]`, depth + 1)); return; }
    if (typeof v === 'object') for (const [k, item] of Object.entries(v)) walk(item, path ? `${path}.${k}` : k, depth + 1);
  };
  walk(root, '');
  const seenKeys = new Set();
  const meaningful = leaves.filter((l) => {
    if (/task|status|percent|code|id$/i.test(l.key)) return false;
    const n = Number(String(l.value).replace('%', ''));
    if (!Number.isFinite(n) || Math.abs(n) > 1e12) return false; // 脏数据：非数/天文数字剔除
    if (seenKeys.has(l.key)) return false; // 同字段去重，防重复字段撑大客群信号
    seenKeys.add(l.key); return true;
  });
  const rank = (k) => /总览|总设备/.test(k) ? 0 : /出行|交通/.test(k) ? 1 : /年龄/.test(k) ? 2 : /性别/.test(k) ? 3 : /时段|活跃/.test(k) ? 4 : /学历/.test(k) ? 5 : 6;
  meaningful.sort((a, b) => rank(a.key) - rank(b.key));
  // 结构化语义解析：仅从真实返回字段提取主导分布标签作街区背景参考（不把字段数当人数，缺失留空不编造）
  const dimSpecs = [
    { dim: '出行方式', re: /出行|交通|方式|transit|mode/i },
    { dim: '年龄结构', re: /年龄|岁|age/i },
    { dim: '活跃时段', re: /时段|高峰|夜间|白天|hour|time/i },
    { dim: '常驻访客', re: /常驻|访客|居住|工作|tourist|resident/i }
  ];
  const insights = [];
  for (const { dim, re } of dimSpecs) {
    const items = meaningful
      .filter((f) => re.test(f.key))
      .map((f) => ({ key: f.key, raw: f.value, num: Number(String(f.value).replace('%', '')) }))
      .filter((f) => Number.isFinite(f.num) && f.num > 0)
      .sort((a, b) => b.num - a.num);
    if (items.length) {
      const top = items[0];
      const shortLabel = top.key.split('.').slice(-1)[0];
      insights.push({ dimension: dim, topLabel: shortLabel, value: top.raw, sampleCount: items.length });
    }
  }
  let accessHint = null;
  const modeInsight = insights.find((x) => x.dimension === '出行方式');
  if (modeInsight) {
    if (/步行|地铁|公交|骑行|walk|subway|bus/i.test(modeInsight.topLabel)) {
      accessHint = `街区客群以「${modeInsight.topLabel}」（${modeInsight.value}）为主，与地铁/公交入口步行接驳高度契合（背景参考，不改变物理耗时排序）`;
    } else if (/驾车|打车|网约|car|taxi/i.test(modeInsight.topLabel)) {
      accessHint = `街区客群以「${modeInsight.topLabel}」（${modeInsight.value}）为主，临街落客与绕行拥堵风险需重点关注（背景参考，不改变物理耗时排序）`;
    }
  }
  return { numericFields: meaningful.slice(0, 12), fieldCount: meaningful.length,
    categories: root && typeof root === 'object' ? Object.keys(root).slice(0, 20) : [],
    insights, accessHint };
}

async function runTask(client, submitFn, { deadlineMs, intervalMs }) {
  const sub = await submitFn();
  if (!sub.ok) return { status: 'submit_failed', code: sub.code ?? null, message: sub.message || sub.status, traceId: sub.traceId || null };
  const taskId = sub.data?.taskId, taskType = sub.data?.taskType;
  if (!taskId) return { status: 'submit_failed', message: '受理响应缺 taskId', traceId: sub.traceId || null };
  const t0 = Date.now();
  let percent = null;
  while (Date.now() - t0 < deadlineMs) {
    const s = await client.taskStatus(taskId, taskType);
    if (s.ok) {
      percent = s.data?.percent ?? percent;
      const st = s.data?.status;
      if (st === 2) {
        // 完成大结果偶发断连：重试 2 次，仍失败如实标注 result_unavailable（任务本身已完成有据）
        for (let i = 0; i < 5; i++) {
          const r = await client.taskResult(taskId, taskType);
          if (r.ok) return { status: 'ok', taskId, taskType, percent: 100, data: r.data, traceId: r.traceId || sub.traceId || null };
          if (i < 4) await new Promise((res) => setTimeout(res, 1200 * (i + 1)));
        }
        return { status: 'result_unavailable', taskId, taskType, percent: 100, message: '千舆任务已完成，但结果拉取断连（可凭 taskId 续查）' };
      }
      if (st === 3 || st === 4) return { status: 'task_failed', taskId, taskType, percent, message: s.data?.statusName || '任务失败' };
    }
    await new Promise((res) => setTimeout(res, intervalMs));
  }
  return { status: 'pending', taskId, taskType, percent, message: '千舆异步计算中，可凭 taskId 续查' };
}

// 首屏只等 6 秒、1 秒一查（状态查询不扣积分）：未完成就带 taskId 返回 pending，
// 前端自动续查并在等时圈到齐后重裁决，不让异步算子把探店拖到 9 秒。
export function normalizeSpatialPart(part, field, extra = {}) {
  if (!part || part.status !== 'ok') return { ...part, data: undefined, summary: null };
  const summary = field === 'isochrone'
    ? { ...extra, ...summarizeIsochrone(part.data) }
    : { ...extra, ...summarizeProfile(part.data) };
  const valid = field === 'isochrone'
    ? !summary.reason && ((summary.polygon?.length >= 3) || (summary.regions?.length > 0)) && summary.areaKm2 > 0
    : Array.isArray(summary.numericFields) && summary.numericFields.length > 0;
  // 空多边形/空画像不是 ok：降级 invalid_result，不缓存6h、不判L1、不重复当成功。
  return valid ? { ...part, data: undefined, summary }
    : { ...part, data: undefined, status: 'invalid_result', summary, message: '千舆任务完成但结果无可用边界/字段，已降级不入决策' };
}
export async function fetchQianyuSpatial({ shop, client, deadlineMs = 6000, intervalMs = 1000, dailyLimit = 24, now = Date.now() } = {}) {
  const c = client || createQianyuRestClient();
  if (!c.configured) return { source: 'deterministic_fallback', status: 'unconfigured', isochrone: null, profile: null, creditsNote: '千舆未配置，空间算子未调用' };
  const loc = shop?.location;
  if (!loc || !/^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(loc)) return { source: 'qianyu_live', status: 'invalid_location', isochrone: null, profile: null };
  const [lng, lat] = loc.split(',').map(Number);
  const key = `${lng.toFixed(4)},${lat.toFixed(4)}`;
  const hit = cache.get(key);
  if (hit && now < hit.expiresAt) return { ...hit.value, cached: true, cacheTtlMs: hit.expiresAt - hit.at };
  if (hit) cache.delete(key);
  if (inFlight.has(key)) return inFlight.get(key);

  const today = new Date(now).toISOString().slice(0, 10);
  if (budgetDay !== today) { budgetDay = today; budgetUsed = 0; }
  if (budgetUsed + 2 > dailyLimit) {
    return { source: 'qianyu_live', status: 'spatial_daily_budget_exceeded', isochrone: null, profile: null, creditsNote: `今日空间算子提交已达护栏 ${dailyLimit} 次` };
  }
  budgetUsed += 2;

  const end = new Date(now - 3 * 864e5), start = new Date(now - 10 * 864e5);
  const promise = (async () => {
    const [iso, prof] = await Promise.all([
      runTask(c, () => c.submitIsochrone({ location: loc, travelTimeMinutes: 10, transportModeCode: 2, calculateMethod: 2, smooth: true, excludeWater: true }), { deadlineMs, intervalMs }),
      runTask(c, () => c.submitTrafficProfile({ area: { location: loc, radius: 500 }, startTime: fmtDate(start), endTime: fmtDate(end), exact: true, lowConf: false }), { deadlineMs, intervalMs })
    ]);
    const value = {
      source: 'qianyu_live',
      status: iso.status === 'ok' || prof.status === 'ok' ? 'ok' : (iso.status === 'pending' || prof.status === 'pending' ? 'pending' : 'partial_failed'),
      cached: false,
      creditsNote: '千舆空间算子已接入，结果完成才缓存 6 小时',
      isochrone: normalizeSpatialPart(iso, 'isochrone', { travelTimeMinutes: 10, transportMode: '步行导航' }),
      profile: normalizeSpatialPart(prof, 'profile', { radiusM: 500, window: `${fmtDate(start)}-${fmtDate(end)}` })
    };
    value.status = value.isochrone?.status === 'ok' || value.profile?.status === 'ok' ? 'ok'
      : (value.isochrone?.status === 'pending' || value.profile?.status === 'pending' ? 'pending' : 'partial_failed');
    storeCache(key, value, now);
    return value;
  })().finally(() => inFlight.delete(key));
  inFlight.set(key, promise);
  return promise;
}

// 前端续查 pending 任务（不重新提交、不再扣积分）
export async function getQianyuTask({ taskId, taskType, client } = {}) {
  const c = client || createQianyuRestClient();
  if (!c.configured) return { ok: false, status: 'unconfigured' };
  const cachedTask = taskResultCache.get(taskId);
  if (cachedTask) return { ...cachedTask, cacheUpdated: true, cached: true };
  const s = await c.taskStatus(taskId, taskType);
  if (!s.ok) return { ok: false, status: s.status, message: s.message || '' };
  const st = s.data?.status;
  if (st !== 2) return { ok: true, status: st === 3 || st === 4 ? 'task_failed' : 'pending', percent: s.data?.percent ?? null, taskId, taskType };
  for (let i = 0; i < 5; i++) {
    const r = await c.taskResult(taskId, taskType);
    if (r.ok) {
      const isIso = String(taskType || '').includes('ISOCHRONE');
      const normalized = normalizeSpatialPart({ status: 'ok', taskId, taskType, data: r.data },
        isIso ? 'isochrone' : 'profile',
        isIso ? { travelTimeMinutes: 10, transportMode: '步行导航' } : { radiusM: 500 });
      const summary = normalized.summary;
      if (normalized.status !== 'ok') {
        const out = { ok: false, status: 'invalid_result', percent: 100, taskId, taskType, cacheUpdated: false, summary, message: normalized.message };
        taskResultCache.set(taskId, out); return out;
      }
      // 续查回写：更新缓存中对应分量，双任务齐备后升级为 6 小时缓存，后续探店不再重复提交扣分
      const rec = taskIndex.get(taskId);
      let cacheUpdated = false;
      if (rec) {
        const field = rec.field;
        rec.value[field] = { ...rec.value[field], status: 'ok', percent: 100, summary, traceId: r.traceId || rec.value[field]?.traceId || null };
        const sts = [rec.value.isochrone?.status, rec.value.profile?.status];
        rec.value.status = sts.every((x) => x === 'ok') ? 'ok' : sts.some((x) => x === 'pending') ? 'pending' : 'partial_failed';
        storeCache(rec.key, rec.value, Date.now());
        cacheUpdated = true;
      }
      const out = { ok: true, status: 'ok', percent: 100, taskId, taskType, traceId: r.traceId || null, cacheUpdated: true, summary };
      taskResultCache.set(taskId, out);
      return out;
    }
    if (i < 4) await new Promise((res) => setTimeout(res, 1200 * (i + 1)));
  }
  return { ok: false, status: 'result_unavailable', percent: 100, taskId, taskType, message: '任务已完成，结果拉取断连，可稍后续查' };
}
