#!/usr/bin/env node
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAmapClient, parseLocation } from '../server/probe.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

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

const mask = (k) => (k && k.length >= 8 ? `${k.slice(0, 4)}****${k.slice(-4)}` : '(missing)');
const webKey = (process.env.AMAP_WEB_KEY || '').trim();
const jsKey = (process.env.AMAP_JS_KEY || '').trim();
const qianyuKey = (process.env.QIANYU_API_KEY || '').trim();

console.log('AMAP_WEB_KEY   :', mask(webKey));
console.log('AMAP_JS_KEY    :', mask(jsKey));
console.log('QIANYU_API_KEY :', mask(qianyuKey));

if (!webKey) {
  console.error('[FAIL] 缺少环境变量 AMAP_WEB_KEY，请在 .env 或终端环境中配置后重试。');
  process.exit(1);
}

const client = createAmapClient(webKey);

try {
  // 1. 地理编码 geocode/geo
  const geo = await client.request(
    'geocode/geo',
    { address: '常州市钟楼区南大街', city: '常州' },
    'test:geocode'
  );
  const geoItem = geo.geocodes?.[0];
  const destLoc = geoItem?.location;
  if (!parseLocation(destLoc)) {
    throw new Error('geocode 未返回合法坐标');
  }
  console.log(`[1/6 PASS] geocode: ${geoItem.formatted_address} -> ${destLoc}`);

  // 2. 周边锚点 place/around（600m + children=1）
  const around = await client.request(
    'place/around',
    {
      location: destLoc,
      radius: 600,
      types: '150500|150501|150700|150900|060100',
      sortrule: 'distance',
      offset: 15,
      page: 1,
      children: 1,
      extensions: 'all'
    },
    'test:poiAround'
  );
  const pois = around.pois || [];
  const anchor = pois.find((p) => parseLocation(p.location) && Number(p.distance || 0) >= 80) || pois[0];
  if (!anchor || !parseLocation(anchor.location)) {
    throw new Error('poiAround 600m 未返回可用锚点');
  }
  const childCount = pois.reduce((sum, p) => sum + (Array.isArray(p.children) ? p.children.length : 0), 0);
  console.log(`[2/6 PASS] poiAround(600m, children=1): count=${pois.length}, subwayChildren=${childCount}, sample=${anchor.name}`);

  // 3. 步行路径 direction/walking
  const walk = await client.request(
    'direction/walking',
    { origin: anchor.location, destination: destLoc },
    'test:walking'
  );
  const wp = walk.route?.paths?.[0];
  if (!wp || !Array.isArray(wp.steps) || wp.steps.length === 0) {
    throw new Error('walking 未返回有效路径步骤');
  }
  console.log(`[3/6 PASS] walking: distance=${wp.distance}m, duration=${wp.duration}s, steps=${wp.steps.length}`);

  // 4. 驾车路径 direction/driving（含 extensions=all 与 tmcs 实时路况）
  const drv = await client.request(
    'direction/driving',
    { origin: anchor.location, destination: destLoc, extensions: 'all', strategy: 0 },
    'test:driving_tmcs'
  );
  const dp = drv.route?.paths?.[0];
  if (!dp || !Array.isArray(dp.steps) || dp.steps.length === 0) {
    throw new Error('driving 未返回有效路径步骤');
  }
  const tmcsStats = { 畅通: 0, 缓行: 0, 拥堵: 0, 严重拥堵: 0, 未知: 0 };
  let tmcsSegCount = 0;
  for (const step of dp.steps) {
    for (const seg of step.tmcs || []) {
      tmcsSegCount++;
      const st = seg.status in tmcsStats ? seg.status : '未知';
      tmcsStats[st] += Number(seg.distance || 0);
    }
  }
  if (tmcsSegCount === 0) {
    throw new Error('driving 未返回任何 tmcs 路况分段');
  }
  console.log(`[4/6 PASS] driving(tmcs): distance=${dp.distance}m, duration=${dp.duration}s, tmcsSegments=${tmcsSegCount}, breakdown=${JSON.stringify(tmcsStats)}`);
  console.log('API Log:', JSON.stringify(client.getLog()));
  const text = await client.request('place/text', { keywords: '银丝面馆', city: '常州', offset: 5, page: 1 }, 'test:placeText');
  if (!Array.isArray(text.pois) || !text.pois.length) throw new Error('place/text 未返回 POI');
  console.log(`[5/6 PASS] place/text: count=${text.pois.length}, sample=${text.pois[0].name}`);
  const dist = await client.request('distance', { origins: anchor.location, destination: destLoc, type: 1 }, 'test:distance');
  if (!Array.isArray(dist.results) || !dist.results.length) throw new Error('distance 未返回结果');
  console.log(`[6/6 PASS] distance: ${JSON.stringify(dist.results[0]).slice(0, 160)}`);
  console.log('ALL_AMAP_REAL_APIS_OK');
} catch (err) {
  console.error(`[FAIL] 高德真实接口自测失败：${err?.message || err}`);
  process.exit(1);
}