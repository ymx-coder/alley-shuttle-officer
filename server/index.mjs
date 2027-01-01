import { summarizeIsochrone } from './contours.mjs';
import http from 'node:http';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { probeShop, ProbeError, createAmapClient } from './probe.mjs';
import { envInt } from './env.mjs';
import { runQianyuDecision } from './qianyu.mjs';
import { decide, validateDecision, buildDualNavigationUris, VALID_SCENES, VALID_WORLDS, normalizeWorld, counterfactualMatrix } from '../src/core.js';
import { getQianyuTask } from './qianyu-spatial.mjs';
import {
  STATIC_DENY_PATTERNS,
  isStaticPathAllowed,
  isTrustProxyEnabled,
  getClientIp as getClientIpWithTrust,
  parseRequestUrl,
  createDailyBudget
} from './security.mjs';

const __filePath = fileURLToPath(import.meta.url);
const __dirPath = path.dirname(__filePath);
const ROOT_DIR = path.resolve(__dirPath, '..');

function loadDotEnv(filePath) {
  if (!fsSync.existsSync(filePath)) return;
  const raw = fsSync.readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = val;
  }
}

loadDotEnv(path.join(ROOT_DIR, '.env'));

const PORT = envInt('PORT', 8765, {min:1,max:65535});
const HOST = process.env.HOST || '0.0.0.0';
const DAILY_API_LIMIT = envInt('DAILY_API_LIMIT', 2000, {min:50});
const RATE_WINDOW_MS = 60_000;
const PROBE_RPM_LIMIT = envInt('PROBE_RPM_LIMIT', 12, {min:3});
const DECIDE_RPM_LIMIT = envInt('DECIDE_RPM_LIMIT', 30, {min:10});
const DECIDE_DAILY_LIMIT = envInt('DECIDE_DAILY_LIMIT', 500, {min:10});
const TRUST_PROXY = isTrustProxyEnabled(process.env);
const MAX_BODY_BYTES = 256 * 1024;
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '';
const DEMO_WHITELIST_TOKEN = process.env.DEMO_WHITELIST_TOKEN || '';


// 静态文件内存缓存：原文 + 预压缩 gzip 各一份，按 mtime+size 失效。
// Spark/Three 合计约 7MB，未压缩且 no-cache 时每次打开都要全量重下，是初始化最慢的一环。
const staticCache = new Map();
const gzipAsync = promisify(zlib.gzip);
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.md', '.txt', '.glb']);
function acceptsGzip(req) {
  return /\bgzip\b/.test(req.headers['accept-encoding'] || '');
}
async function loadStaticFile(fullPath, stat) {
  const hit = staticCache.get(fullPath);
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit;
  const data = await fs.readFile(fullPath);
  const ext = path.extname(fullPath).toLowerCase();
  const gz = COMPRESSIBLE.has(ext) && data.length > 1024 ? await gzipAsync(data, { level: 6 }) : null;
  const entry = { mtimeMs: stat.mtimeMs, size: stat.size, data, gz };
  if (staticCache.size > 64) staticCache.clear();
  staticCache.set(fullPath, entry);
  return entry;
}
// 启动后预热热文件（读盘+压缩进缓存），首个访客不用等 Spark 压缩。
export function prewarmStatic() {
  const hot = ['index.html', 'src/app.bundle.css', 'src/app.js', 'src/core.js', 'src/stage3d.js', 'src/three-runtime.js',
    'src/vendor/three.module.min.js', 'src/vendor/three.core.min.js'];
  return Promise.all(hot.map(async (rel) => {
    try {
      const full = path.join(ROOT_DIR, rel);
      await loadStaticFile(full, await fs.stat(full));
    } catch { /* 预热失败时由首次请求按需读取 */ }
  }));
}
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.spz': 'application/octet-stream',
  '.mp3': 'audio/mpeg',
  '.webm': 'audio/webm'
};

// 静态白名单/黑名单见 ./security.mjs（/docs/ 申报材料不公开）

const ipBuckets = new Map();
const inFlightProbes = new Map();

const PROBE_RESULT_TTL_MS = envInt('PROBE_RESULT_CACHE_MS', 180_000, { min: 0 });
export function createProbeResultCache(ttlMs = PROBE_RESULT_TTL_MS, maxEntries = 40) {
  const store = new Map();
  return {
    get(key, now = Date.now()) {
      const hit = store.get(key);
      if (!hit) return null;
      const ageMs = now - hit.at;
      if (ttlMs <= 0 || ageMs > ttlMs) {
        store.delete(key);
        return null;
      }
      store.delete(key);
      store.set(key, hit);
      return { payload: hit.payload, at: hit.at, ageMs };
    },
    set(key, payload, at = Date.now()) {
      store.delete(key);
      if (store.size >= maxEntries) store.delete(store.keys().next().value);
      store.set(key, { payload, at });
    },
    clear() { store.clear(); }
  };
}
const probeResultCache = createProbeResultCache();
const staticMapCache = new Map();

let budgetState = {
  date: todayStr(),
  calls: 0
};

function todayStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getDailyBudget() {
  const today = todayStr();
  if (budgetState.date !== today) {
    budgetState = { date: today, calls: 0 };
  }
  return budgetState;
}

function consumeDailyBudget(count = 1) {
  const b = getDailyBudget();
  if (b.calls + count > DAILY_API_LIMIT) {
    throw new ProbeError(
      'DAILY_BUDGET_EXCEEDED',
      `今日高德 API 调用配额已触及安全熔断上限（${DAILY_API_LIMIT} 次），明日自动恢复`,
      429,
      { date: b.date, used: b.calls, limit: DAILY_API_LIMIT }
    );
  }
  b.calls += count;
  return b.calls;
}

function getClientIp(req) {
  // 默认不信任可伪造的 X-Forwarded-For；仅 TRUST_PROXY=1（可信反代后）才采信
  return getClientIpWithTrust(req, { trustProxy: TRUST_PROXY });
}

const decideDailyBudget = createDailyBudget(DECIDE_DAILY_LIMIT);

function isWhitelisted(req) {
  if (!DEMO_WHITELIST_TOKEN) return false;
  const token = req.headers['x-demo-token'];
  return typeof token === 'string' && token === DEMO_WHITELIST_TOKEN;
}

function checkRateLimit(req, bucketName, maxPerMin) {
  if (isWhitelisted(req)) return { allowed: true, remaining: maxPerMin, resetSec: 60 };
  const ip = getClientIp(req);
  const key = `${bucketName}:${ip}`;
  const now = Date.now();
  let list = ipBuckets.get(key) || [];
  list = list.filter((ts) => now - ts < RATE_WINDOW_MS);
  if (list.length >= maxPerMin) {
    ipBuckets.set(key, list);
    const resetSec = Math.max(1, Math.ceil((RATE_WINDOW_MS - (now - list[0])) / 1000));
    return { allowed: false, remaining: 0, resetSec };
  }
  list.push(now);
  ipBuckets.set(key, list);
  return { allowed: true, remaining: maxPerMin - list.length, resetSec: 60 };
}

setInterval(() => {
  const now = Date.now();
  for (const [k, list] of ipBuckets.entries()) {
    const alive = list.filter((ts) => now - ts < RATE_WINDOW_MS);
    if (alive.length === 0) ipBuckets.delete(k);
    else ipBuckets.set(k, alive);
  }
}, 120_000).unref();

function getEnvConfig() {
  const amapWebKey = (process.env.AMAP_WEB_KEY || '').trim();
  const amapJsKey = (process.env.AMAP_JS_KEY || '').trim();
  const amapSecurityJsCode = (process.env.AMAP_SECURITY_JS_CODE || '').trim();
  const qianyuApiKey = (process.env.QIANYU_API_KEY || '').trim();
  const qianyuApiUrl = (process.env.QIANYU_API_URL || '').trim();
  const qianyuModel = (process.env.QIANYU_MODEL || 'qianyu-spatial').trim();
  return {
    amapWebKey,
    amapJsKey,
    amapSecurityJsCode,
    qianyu: {
      apiKey: qianyuApiKey,
      apiUrl: qianyuApiUrl,
      model: qianyuModel
    }
  };
}

function buildSecurityHeaders(req, isApi = false) {
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'geolocation=(), microphone=(), camera=()',
    'Cache-Control': isApi ? 'no-store' : 'no-cache'
  };
  if (!isApi) {
    headers['Content-Security-Policy'] = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' https://webapi.amap.com https://restapi.amap.com https://vdata.amap.com https://*.amap.com https://*.autonavi.com blob:",
      "style-src 'self' 'unsafe-inline' https://*.amap.com",
      "img-src 'self' data: blob: https://*.amap.com https://*.autonavi.com https://*.is.autonavi.com",
      "connect-src 'self' data: blob: https://*.amap.com https://*.autonavi.com https://*.is.autonavi.com",
      "worker-src 'self' blob:",
      "font-src 'self' data: https://*.amap.com"
    ].join('; ');
  }
  const origin = req.headers.origin;
  if (ALLOWED_ORIGIN && origin === ALLOWED_ORIGIN) {
    headers['Access-Control-Allow-Origin'] = ALLOWED_ORIGIN;
    headers['Vary'] = 'Origin';
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type, X-Demo-Token';
  }
  return headers;
}

function sendJson(req, res, statusCode, payload, extraHeaders = {}) {
  if (res.destroyed || res.writableEnded) return;
  const body = JSON.stringify(payload);
  // 探店响应约 30KB JSON，gzip 后约三分之一，弱网下省一段传输时间。
  if (acceptsGzip(req) && body.length > 1024) {
    const gz = zlib.gzipSync(body, { level: 6 });
    res.writeHead(statusCode, {
      ...buildSecurityHeaders(req, true),
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Encoding': 'gzip',
      'Content-Length': gz.length,
      Vary: 'Accept-Encoding',
      ...extraHeaders
    });
    res.end(gz);
    return;
  }
  res.writeHead(statusCode, {
    ...buildSecurityHeaders(req, true),
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new ProbeError('PAYLOAD_TOO_LARGE', '请求体超过 256KB 限制', 413));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new ProbeError('INVALID_JSON', '请求体必须为 JSON 对象', 400));
          return;
        }
        resolve(parsed);
      } catch {
        reject(new ProbeError('INVALID_JSON', '请求体 JSON 格式非法', 400));
      }
    });
    req.on('error', () => {
      reject(new ProbeError('STREAM_ERROR', '读取请求流失败', 400));
    });
  });
}

function buildDualUris(shop, entries, decision) {
  const best = entries.find((e) => e.id === decision.bestEntryId) || entries[0] || null;
  return buildDualNavigationUris({
    shopLocation: shop.location,
    shopName: shop.name || '目的地',
    entries,
    best,
    strategy: decision.strategy
  });
}

async function handleApi(req, res, pathname) {
  const cfg = getEnvConfig();

  if (req.method === 'OPTIONS') {
    res.writeHead(204, buildSecurityHeaders(req, true));
    res.end();
    return;
  }

  if (req.method === 'GET' && pathname === '/api/health') {
    const b = getDailyBudget();
    sendJson(req, res, 200, {
      ok: true,
      service: 'xiang-kou-jie-bo',
      version: '2.1.0',
      time: new Date().toISOString(),
      capabilities: {
        amapWeb: Boolean(cfg.amapWebKey),
        amapJs: Boolean(cfg.amapJsKey && cfg.amapSecurityJsCode),
        qianyu: Boolean(cfg.qianyu.apiKey),
        qianyuSpatial: Boolean(cfg.qianyu.apiKey) && process.env.QIANYU_SPATIAL !== '0',
        worlds: VALID_WORLDS
      },
      budget: {
        date: b.date,
        used: b.calls,
        limit: DAILY_API_LIMIT,
        remaining: Math.max(0, DAILY_API_LIMIT - b.calls)
      }
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/config') {
    sendJson(req, res, 200, {
      amapJsKey: cfg.amapJsKey,
      securityJsCode: cfg.amapSecurityJsCode,
      hasAmapWeb: Boolean(cfg.amapWebKey),
      qianyuConfigured: Boolean(cfg.qianyu.apiKey)
    }, { 'Cache-Control': 'public, max-age=300' });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/static-map') {
    // JS 底图脚本被网络挡住时的真实静态底图兜底：服务端用 Web Key
    // 拉高德静态地图同源回传，浏览器不接触 Web Key。坐标严格校验。
    const q = new URL(req.url, 'http://localhost').searchParams;
    const lng = Number(q.get('lng')), lat = Number(q.get('lat'));
    const zoom = Math.max(3, Math.min(18, Math.round(Number(q.get('zoom')) || 15)));
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || lng < 73 || lng > 136 || lat < 3 || lat > 54) {
      sendJson(req, res, 400, { error: { code: 'INVALID_COORD', message: '坐标超出范围' } });
      return;
    }
    if (!cfg.amapWebKey) {
      sendJson(req, res, 503, { error: { code: 'AMAP_WEB_KEY_MISSING', message: '地图服务暂未就绪' } });
      return;
    }
    const cacheKey = `${lng.toFixed(5)},${lat.toFixed(5)},${zoom}`;
    let hit = staticMapCache.get(cacheKey);
    if (!hit || Date.now() - hit.at > 10 * 60 * 1000) {
      const rl = checkRateLimit(req, 'static-map', 30);
      if (!rl.allowed) { sendJson(req, res, 429, { error: { code: 'RATE_LIMITED', message: '请求过于频繁' } }); return; }
      const url = `https://restapi.amap.com/v3/staticmap?location=${lng},${lat}&zoom=${zoom}&size=768*480&markers=mid,0x22c55e,A:${lng},${lat}&key=${encodeURIComponent(cfg.amapWebKey)}`;
      try {
        const upstream = await fetch(url, { signal: AbortSignal.timeout(4000) });
        const buf = Buffer.from(await upstream.arrayBuffer());
        if (!upstream.ok || buf.length < 1000) throw new Error(`staticmap ${upstream.status}`);
        hit = { buf, type: upstream.headers.get('content-type') || 'image/png', at: Date.now() };
        if (staticMapCache.size > 40) staticMapCache.clear();
        staticMapCache.set(cacheKey, hit);
      } catch (err) {
        sendJson(req, res, 502, { error: { code: 'STATIC_MAP_FAILED', message: '静态底图拉取失败' } });
        return;
      }
    }
    res.writeHead(200, {
      ...buildSecurityHeaders(req, true),
      'Content-Type': hit.type,
      'Content-Length': hit.buf.length,
      'Cache-Control': 'public, max-age=600, s-maxage=600, stale-while-revalidate=86400'
    });
    res.end(hit.buf);
    return;
  }

  if (req.method === 'GET' && pathname === '/api/suggest') {
    // 搜索联想：高德输入提示经服务端代理，浏览器不接触 Web Key；失败只回空表不直出厂商错误。
    const q = new URL(req.url, 'http://localhost').searchParams;
    const keyword = (q.get('q') || '').trim().slice(0, 60);
    const city = (q.get('city') || '').trim().slice(0, 30);
    if (!keyword || !cfg.amapWebKey) { sendJson(req, res, 200, { tips: [] }); return; }
    const rl = checkRateLimit(req, 'suggest', 60);
    if (!rl.allowed) { sendJson(req, res, 200, { tips: [] }); return; }
    try {
      const client = createAmapClient(cfg.amapWebKey, { timeoutMs: 3000 });
      const data = await client.request('assistant/inputtips',
        { keywords: keyword, city, citylimit: city ? 'true' : 'false', datatype: 'poi' }, '搜索联想');
      const tips = (Array.isArray(data.tips) ? data.tips : [])
        .filter((t) => t && typeof t.name === 'string' && t.name)
        .slice(0, 8)
        .map((t) => ({
          name: t.name,
          district: typeof t.district === 'string' ? t.district : '',
          address: typeof t.address === 'string' ? t.address : '',
          city: typeof t.district === 'string' ? (t.district.match(/^(.+?市)/)?.[1] || '') : ''
        }));
      sendJson(req, res, 200, { tips }, { 'Cache-Control': 'private, max-age=60' });
    } catch {
      sendJson(req, res, 200, { tips: [] });
    }
    return;
  }

  if (req.method === 'POST' && pathname === '/api/probe') {
    const body = await readJsonBody(req);
    const keyword = typeof body.keyword === 'string' ? body.keyword.trim() : '';
    const city = typeof body.city === 'string' ? body.city.trim() : '';
    const scene = typeof body.scene === 'string' && VALID_SCENES.includes(body.scene) ? body.scene : 'day';
    const world = normalizeWorld(body.world);

    if (!keyword || keyword.length > 60) {
      sendJson(req, res, 400, { error: { code: 'INVALID_KEYWORD', message: '请输入 1–60 字的门店名称' } });
      return;
    }
    if (city.length > 30) {
      sendJson(req, res, 400, { error: { code: 'INVALID_CITY', message: '城市名称过长' } });
      return;
    }
    if (!cfg.amapWebKey) {
      sendJson(req, res, 503, {
        error: { code: 'AMAP_WEB_KEY_MISSING', message: '服务端未配置 AMAP_WEB_KEY 环境变量，请先在服务端 .env 中配置' }
      });
      return;
    }

    const singleflightKey = `${city.toLowerCase()}|${keyword.toLowerCase()}|${scene}|${world}`;
    // 结果缓存命中：直接回 3 分钟内探好的结果并标注年龄，不烧高德配额；
    // 带 refresh 的请求（点击后的后台刷新）绕过缓存，真查一遍实时 tmcs。
    if (body.refresh !== true) {
      const hit = probeResultCache.get(singleflightKey);
      if (hit) {
        const payload = structuredClone(hit.payload);
        payload.evidence = {
          ...payload.evidence,
          cachedResult: true,
          probedAt: new Date(hit.at).toISOString(),
          cacheAgeMs: hit.ageMs
        };
        sendJson(req, res, 200, payload, { 'X-Probe-Cache': 'hit' });
        return;
      }
    }

    const rl = checkRateLimit(req, 'probe', PROBE_RPM_LIMIT);
    if (!rl.allowed) {
      sendJson(
        req,
        res,
        429,
        { error: { code: 'RATE_LIMITED', message: `请求过于频繁，请 ${rl.resetSec} 秒后重试` } },
        { 'Retry-After': String(rl.resetSec) }
      );
      return;
    }

    const b = getDailyBudget();
    if (b.calls + 13 > DAILY_API_LIMIT) { // 单店上限：1定位+1锚点+3步行+2驾车+至多6拐角地标（去重后更少）
      sendJson(req, res, 429, {
        error: { code: 'DAILY_BUDGET_EXCEEDED', message: `今日高德 API 配额余量不足（剩余 ${Math.max(0, DAILY_API_LIMIT - b.calls)} 次）` }
      });
      return;
    }

    // 同一查询只探一份，多个人等同一份。等的人都切走了就把这份停掉，
    // 不让没人要的旧城市继续占高德限流额度；还有人在等则照常探完。
    let entry = inFlightProbes.get(singleflightKey);
    if (!entry || entry.controller.signal.aborted) {
      const controller = new AbortController();
      const promise = probeShop({
        keyword,
        city: city || '常州',
        scene,
        world,
        spatial: process.env.QIANYU_SPATIAL !== '0' && body.spatial !== false,
        webKey: cfg.amapWebKey,
        qianyuConfig: cfg.qianyu,
        onApiCall: () => consumeDailyBudget(1),
        signal: controller.signal
      }).finally(() => {
        if (inFlightProbes.get(singleflightKey) === entry) inFlightProbes.delete(singleflightKey);
      });
      entry = { promise, controller, waiters: 0 };
      inFlightProbes.set(singleflightKey, entry);
    }
    entry.waiters++;
    res.on('close', () => {
      entry.waiters--;
      if (entry.waiters <= 0 && !res.writableEnded) entry.controller.abort();
    });

    const result = await entry.promise;
    const probedAtMs = Date.now();
    result.evidence = { ...result.evidence, cachedResult: false, probedAt: new Date(probedAtMs).toISOString(), cacheAgeMs: 0 };
    probeResultCache.set(singleflightKey, structuredClone(result), probedAtMs);
    sendJson(req, res, 200, result, { 'X-RateLimit-Remaining': String(rl.remaining), 'X-Probe-Cache': 'miss' });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/decide') {
    const rl = checkRateLimit(req, 'decide', DECIDE_RPM_LIMIT);
    if (!rl.allowed) {
      sendJson(
        req,
        res,
        429,
        { error: { code: 'RATE_LIMITED', message: `切换过于频繁，请 ${rl.resetSec} 秒后重试` } },
        { 'Retry-After': String(rl.resetSec) }
      );
      return;
    }
    const body = await readJsonBody(req);
    const locRe = /^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/;
    const finite = (v) => typeof v === 'number' && Number.isFinite(v);
    // walkMin/walkM 可为 null（步行路径未测得的真实入口，S02/S03）：空步行不许 400 崩溃，
    // decide() 对双空入口做 NO_VALID_ENTRY 兜底；非空时仍强校验数值范围。
    const validEntry = (e) => e && typeof e === 'object' && typeof e.id === 'string' && e.id.length <= 64
      && typeof e.name === 'string' && e.name.length <= 120
      && typeof e.location === 'string' && locRe.test(e.location)
      && (e.walkMin == null || (finite(e.walkMin) && e.walkMin >= 0 && e.walkMin <= 180))
      && (e.walkM == null || (finite(e.walkM) && e.walkM >= 0 && e.walkM <= 20000))
      && (e.driveMin == null || (finite(e.driveMin) && e.driveMin >= 0 && e.driveMin <= 600))
      && (e.detourM == null || (finite(e.detourM) && Math.abs(e.detourM) <= 100000))
      && (e.tmcsCongestedM == null || (finite(e.tmcsCongestedM) && e.tmcsCongestedM >= 0))
      && Array.isArray(e.landmarks || []) && (e.landmarks || []).length <= 20
      && Array.isArray(e.corners || []) && (e.corners || []).length <= 10;
    const scene = body.scene;
    const shop = body.shop;
    const entries = Array.isArray(body.entries) ? body.entries : null;
    if (!VALID_SCENES.includes(scene) || !shop || typeof shop !== 'object'
      || typeof shop.name !== 'string' || !shop.name.trim() || shop.name.length > 120
      || typeof shop.location !== 'string' || !locRe.test(shop.location)
      || !entries || entries.length === 0 || entries.length > 10 || !entries.every(validEntry)
      || new Set(entries.map((e) => e.id)).size !== entries.length) {
      sendJson(req, res, 400, { error: { code: 'INVALID_REDECIDE_PAYLOAD', message: 'scene/shop/entries 校验失败：坐标格式、数值有限性、入口唯一性或字段长度不合法' } });
      return;
    }
    const decideBudget = decideDailyBudget.tryConsume(1);
    if (!decideBudget.allowed) {
      sendJson(req, res, 429, {
        error: { code: 'DAILY_BUDGET_EXCEEDED', message: `今日情境重裁决配额已达上限（${DECIDE_DAILY_LIMIT} 次），明日自动恢复` }
      });
      return;
    }

    const t0 = Date.now();
    const world = normalizeWorld(body.world);
    // 前端回传的等时圈摘要（重裁决 0 次新调用）：polygon 强校验后入透镜，非法则忽略不崩溃
    const supplied=body.spatial?.isochrone;
    const summary=supplied?.summary;
    const checked=(!supplied?.status || supplied.status==='ok') && summary ?
      summarizeIsochrone(summary.regions
        ? {type:'MultiPolygon',coordinates:summary.regions}
        : {polygon:summary.polygon}) : null;
    const spatial=checked?.bbox ? {replayed:true, isochrone:{
      status:'ok',taskId:typeof supplied.taskId==='string'?supplied.taskId.slice(0,80):null,
      summary:{...checked,travelTimeMinutes:10}
    }}:null;
    const qianyu = await runQianyuDecision({ shop, entries, scene, config: cfg.qianyu });
    const decision = { ...decide(entries, scene, qianyu, { world, spatial }), counterfactuals: counterfactualMatrix(entries, scene, qianyu, world, spatial) };
    const validation = validateDecision(decision, entries);
    const uris = buildDualUris(shop, entries, decision);

    sendJson(req, res, 200, {
      scene,
      decision: { ...decision, validation, uris },
      apiCalls: 0,
      evidence: {
        amapCallsInRedecide: 0,
        qianyuUsed: qianyu.used,
        qianyuChecked: Boolean(qianyu.checked),
        qianyuDecided: Boolean(qianyu.decided),
        qianyuStatus: qianyu.status,
        qianyuTraceIds: qianyu.traceIds || [],
        qianyuCrossCheck: qianyu.crossCheck || null,
        qianyuLatencyMs: qianyu.latencyMs,
        totalLatencyMs: Date.now() - t0,
        validation,
        uris
      }
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/qianyu-task') {
    const rl = checkRateLimit(req, 'decide', DECIDE_RPM_LIMIT);
    if (!rl.allowed) { sendJson(req, res, 429, { error: { code: 'RATE_LIMITED', message: `续查过于频繁，请 ${rl.resetSec} 秒后重试` } }, { 'Retry-After': String(rl.resetSec) }); return; }
    const url = new URL(req.url, 'http://localhost');
    const taskId = url.searchParams.get('taskId') || '';
    const taskType = url.searchParams.get('taskType') || '';
    if (!/^at1-[a-f0-9]{20,80}$/.test(taskId) || !/^[A-Z_]{3,40}$/.test(taskType)) {
      sendJson(req, res, 400, { error: { code: 'INVALID_TASK', message: 'taskId/taskType 格式非法' } }); return;
    }
    const result = await getQianyuTask({ taskId, taskType });
    sendJson(req, res, 200, result);
    return;
  }

  sendJson(req, res, 404, { error: { code: 'NOT_FOUND', message: `接口 ${pathname} 不存在` } });
}

async function handleStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(req, res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: '仅允许 GET/HEAD' } });
    return;
  }

  let safePath = pathname === '/' ? '/index.html' : pathname;
  try {
    safePath = decodeURIComponent(safePath);
  } catch {
    sendJson(req, res, 400, { error: { code: 'BAD_PATH', message: '非法路径编码' } });
    return;
  }

  if (safePath.includes('\0') || safePath.includes('..')) {
    sendJson(req, res, 403, { error: { code: 'FORBIDDEN', message: '拒绝访问' } });
    return;
  }
  if (STATIC_DENY_PATTERNS.some((re) => re.test(safePath))) {
    sendJson(req, res, 403, { error: { code: 'FORBIDDEN', message: '受保护路径禁止公开访问' } });
    return;
  }
  if (!isStaticPathAllowed(safePath)) {
    sendJson(req, res, 404, { error: { code: 'NOT_FOUND', message: '资源不存在' } });
    return;
  }

  const fullPath = path.resolve(ROOT_DIR, `.${safePath}`);
  if (!fullPath.startsWith(ROOT_DIR)) {
    sendJson(req, res, 403, { error: { code: 'FORBIDDEN', message: '非法路径' } });
    return;
  }

  try {
    let stat;
    try { stat = await fs.stat(fullPath); } catch {
      // 部署包单文件上限：vendor min 以 .part 分片上传，线上拼回完整文件
      const parts = [];
      for (let i = 0; ; i++) {
        try { parts.push(await fs.readFile(`${fullPath}.part${i}`)); } catch { break; }
      }
      if (!parts.length) throw new Error('not found');
      const data = Buffer.concat(parts);
      // 分片拼回的只有 vendor 与 stage3d：stage3d 是业务代码，必须 no-cache 校验，
      // 否则部署/回滚后浏览器拿旧 stage3d 配新 index，选景页骨架卡住不出 3D。
      const longLived = safePath.startsWith('/src/vendor/') || safePath.startsWith('/src/assets/');
      const etag = `W/"part-${data.length}-${crypto.createHash('sha1').update(data).digest('hex').slice(0, 12)}"`;
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, { ...buildSecurityHeaders(req, false), ETag: etag,
          'Cache-Control': longLived ? 'public, max-age=86400' : 'no-cache' });
        res.end();
        return;
      }
      const gz = acceptsGzip(req) ? zlib.gzipSync(data, { level: 6 }) : null;
      // 分片拼回按真实扩展名给类型：css 若给 javascript 且带 nosniff，浏览器会拒用样式。
      const partType = MIME_TYPES[path.extname(safePath).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, { ...buildSecurityHeaders(req, false), 'Content-Type': partType,
        'Content-Length': (gz || data).length, ETag: etag,
        'Cache-Control': longLived ? 'public, max-age=86400' : 'no-cache',
        ...(gz ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {}) });
      res.end(req.method === 'HEAD' ? undefined : (gz || data));
      return;
    }
    if (!stat.isFile()) {
      sendJson(req, res, 404, { error: { code: 'NOT_FOUND', message: '资源不存在' } });
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const entry = await loadStaticFile(fullPath, stat);
    const useGzip = Boolean(entry.gz) && acceptsGzip(req);
    const body = useGzip ? entry.gz : entry.data;
    const etag = `W/"${stat.size}-${Math.round(stat.mtimeMs)}${useGzip ? '-gz' : ''}"`;
    // vendor 与模型资产一天缓存；其余 no-cache + ETag，重访只回 304 不重下正文。
    const cacheControl = safePath.startsWith('/src/vendor/') || safePath.startsWith('/src/assets/')
      ? 'public, max-age=86400' : 'no-cache';
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ...buildSecurityHeaders(req, false), ETag: etag, 'Cache-Control': cacheControl });
      res.end();
      return;
    }
    // Media clients may probe the first two bytes before accepting playback.
    if (ext === '.mp3' || ext === '.webm') {
      res.setHeader('Accept-Ranges','bytes');
      const range = /^bytes=(\d*)-(\d*)$/i.exec(req.headers.range || '');
      if (range && (range[1] || range[2]) && req.method === 'GET' && !req.headers['if-range']) {
        const size = entry.data.length;
        const first = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
        const last = range[1] && range[2] ? Math.min(Number(range[2]),size-1) : size-1;
        if (first > last || first >= size) {
          res.writeHead(416, { ...buildSecurityHeaders(req,false), 'Content-Range': 'bytes */'+size });
          res.end();
          return;
        }
        res.writeHead(206, {
          ...buildSecurityHeaders(req,false), 'Content-Type': contentType,
          'Content-Length': last-first+1, ETag: etag, 'Cache-Control': cacheControl,
          'Content-Range': 'bytes '+first+'-'+last+'/'+size
        });
        res.end(entry.data.subarray(first,last+1));
        return;
      }
    }
    res.writeHead(200, {
      ...buildSecurityHeaders(req, false),
      'Content-Type': contentType,
      'Content-Length': body.length,
      ETag: etag,
      'Cache-Control': cacheControl,
      ...(useGzip ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {})
    });
    if (req.method === 'HEAD') res.end();
    else res.end(body);
  } catch {
    sendJson(req, res, 404, { error: { code: 'NOT_FOUND', message: '文件不存在' } });
  }
}

export function createAppServer() {
  return http.createServer(async (req, res) => {
    const reqUrl = parseRequestUrl(req);
    if (!reqUrl) {
      sendJson(req, res, 400, { error: { code: 'BAD_HOST', message: '请求 Host 头非法' } });
      return;
    }
    const pathname = reqUrl.pathname;
    try {
      if (pathname.startsWith('/api/')) {
        await handleApi(req, res, pathname);
      } else {
        await handleStatic(req, res, pathname);
      }
    } catch (err) {
      if (err instanceof ProbeError) {
        sendJson(req, res, err.status || 500, {
          error: { code: err.code, message: err.message, detail: err.detail || null }
        });
        return;
      }
      sendJson(req, res, 500, {
        error: { code: 'INTERNAL_ERROR', message: err?.message || '服务端内部错误' }
      });
    }
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filePath;
if (isMain) {
  const server = createAppServer();
  server.listen(PORT, HOST, () => {
    setImmediate(() => { prewarmStatic().catch(() => {}); });
    const cfg = getEnvConfig();
    console.log(`[巷口接驳官] Server running at http://localhost:${PORT}`);
    console.log(
      `[巷口接驳官] AMAP_WEB_KEY=${cfg.amapWebKey ? 'configured' : 'MISSING'} | AMAP_JS_KEY=${cfg.amapJsKey ? 'configured' : 'MISSING'} | QIANYU=${cfg.qianyu.apiKey ? 'configured' : 'fallback_deterministic'} | DAILY_LIMIT=${DAILY_API_LIMIT}`
    );
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}