import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { decide, validateDecision, buildDualNavigationUris } from '../src/core.js';
import { fetchCornerLandmarks } from '../server/probe.mjs';
import {
  getClientIp,
  isTrustProxyEnabled,
  matchesConfiguredToken,
  isStaticPathAllowed,
  parseRequestUrl,
  createDailyBudget
} from '../server/security.mjs';
import { decideBaselineB } from '../eval/baseline.mjs';

function makeEntry(overrides = {}) {
  return {
    id: 'entry-a',
    name: '南大街地铁站 B口',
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
        inPoint: [119.974, 31.781],
        cornerPoint: [119.974, 31.78],
        outPoint: [119.975, 31.78],
        location: '119.974,31.78',
        turn: '左转',
        distToShopM: 110
      }
    ],
    landmarks: [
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

function uriFromTo(uri) {
  const u = new URL(uri);
  const from = u.searchParams.get('from').split(',').slice(0, 2).join(',');
  const to = u.searchParams.get('to').split(',').slice(0, 2).join(',');
  return { from, to };
}

// tmcs 双重计费
test('directDoorMin 不再叠加 tmcsDelayMin（仅 driveMin + 吸附步行）', () => {
  const e = makeEntry({ driveMin: 5.0, tmcsCongestedM: 600, tmcsSevereM: 400, tmcsSlowM: 200, tmcsUnknownM: 300 });
  const d = decide([e], 'rain');
  assert.equal(d.best.directDoorMin, 5.0);
  assert.ok(d.best.tmcsDelayMin > 0); // 证据保留
});

// 每入口查地标
test('fetchCornerLandmarks 给每个候选入口都查地标并如实计数、相同拐角去重', async () => {
  const corner = (lng) => ({
    inPoint: [lng, 31.781],
    cornerPoint: [lng, 31.78],
    outPoint: [lng + 0.001, 31.78],
    location: `${lng},31.78`,
    turn: '左转',
    distToShopM: 100
  });
  const entries = [
    { id: 'e1', name: '入口1', walkMin: 2.0, corners: [corner(119.974)], landmarks: [] },
    { id: 'e2', name: '入口2', walkMin: 4.0, corners: [corner(119.976)], landmarks: [] },
    // e3 与 e1 同拐角：应复用缓存，不重复发请求，但仍要拿到地标
    { id: 'e3', name: '入口3', walkMin: 5.0, corners: [corner(119.974)], landmarks: [] }
  ];
  let calls = 0;
  const client = {
    async request(endpoint, params) {
      calls++;
      assert.equal(endpoint, 'place/around');
      const [lng] = params.location.split(',').map(Number);
      return {
        pois: [
          {
            id: `lm-${lng}`,
            name: '罗森24小时便利店',
            type: '购物服务;便民商店/便利店',
            typecode: '060201',
            location: `${lng + 0.0001},31.7801`
          }
        ]
      };
    }
  };
  const res = await fetchCornerLandmarks(client, entries);
  assert.equal(res.entryCount, 3);
  assert.equal(calls, 2); // 3 入口、2 个不同拐角
  assert.equal(res.landmarkApiCalls, calls);
  for (const e of entries) assert.equal(e.landmarks.length, 1, `${e.id} 应有地标`);
});

// 双 URI 原地导航 + 二维码尺寸
test('best===唯一驾车入口时双 URI 均非 from===to', () => {
  const best = makeEntry();
  const other = makeEntry({ id: 'entry-b', name: '西入口', location: '119.9700,31.7790', driveTested: false });
  const shopLocation = '119.9745,31.7790';
  for (const entries of [[best, other], [best]]) {
    const uris = buildDualNavigationUris({
      shopLocation,
      shopName: '深巷老面馆',
      entries,
      best,
      strategy: 'taxi_dropoff'
    });
    for (const uri of [uris.toDoor, uris.toDropoff]) {
      const { from, to } = uriFromTo(uri);
      assert.notEqual(from, to, uri);
    }
  }
});

test('index.html 二维码为 240px 且不再自拼双 URI', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8') + fs.readFileSync(new URL('../src/app.js', import.meta.url), 'utf8') + fs.readFileSync(new URL('../src/app.css', import.meta.url), 'utf8') + fs.readFileSync(new URL('../src/app2.css', import.meta.url), 'utf8');
  assert.match(html, /width: 240px/);
  assert.match(html, /id="qrDoor" width="240" height="240"/);
  assert.match(html, /id="qrDrop" width="240" height="240"/);
  assert.doesNotMatch(html, /148px|width="148"/);
  assert.match(html, /buildDualNavigationUris/);
});

// 安全四项
test('默认不信任 X-Forwarded-For，显式可信代理才采信', () => {
  const req = { headers: { 'x-forwarded-for': '1.2.3.4, 5.6.7.8' }, socket: { remoteAddress: '10.0.0.9' } };
  assert.equal(getClientIp(req), '10.0.0.9');
  assert.equal(getClientIp(req, { trustProxy: false }), '10.0.0.9');
  assert.equal(getClientIp(req, { trustProxy: true }), '1.2.3.4');
  assert.equal(isTrustProxyEnabled({}), false);
  assert.equal(isTrustProxyEnabled({ TRUST_PROXY: '1' }), true);
  assert.equal(isTrustProxyEnabled({ TRUST_PROXY: 'true' }), true);
});

test('/docs/ 不再公开静态放行', () => {
  assert.equal(isStaticPathAllowed('/docs/submission-draft.md'), false);
  assert.equal(isStaticPathAllowed('/docs/screenshots/01.png'), false);
  assert.equal(isStaticPathAllowed('/index.html'), true);
  assert.equal(isStaticPathAllowed('/src/core.js'), true);
  assert.equal(isStaticPathAllowed('/server/index.mjs'), false);
  assert.equal(isStaticPathAllowed('/.env'), false);
});

test('畸形 Host 头 parseRequestUrl 返回 null 不抛错', () => {
  assert.equal(parseRequestUrl({ url: '/', headers: { host: 'bad host with spaces' } }), null);
  assert.equal(parseRequestUrl({ url: '/api/health', headers: { host: 'localhost:8765' } }).pathname, '/api/health');
});

test('每日预算计数器超限拒绝并按日滚动', () => {
  let now = new Date(2026, 11, 20, 23, 59);
  const budget = createDailyBudget(2, () => now);
  assert.equal(budget.tryConsume().allowed, true);
  assert.equal(budget.tryConsume().allowed, true);
  assert.equal(budget.tryConsume().allowed, false);
  now = new Date(2026, 11, 21, 0, 1);
  assert.equal(budget.tryConsume().allowed, true);
  assert.equal(budget.peek().used, 1);
});

// 基线双盲泄密
test('基线 card/rationale 不含可识别来源的前缀或措辞', () => {
  const d = decideBaselineB([makeEntry()], 'night');
  assert.doesNotMatch(d.card, /基线|B\+/);
  assert.doesNotMatch(d.rationale, /基线|B\+|千舆|拒答/);
  const empty = decideBaselineB([], 'day');
  assert.doesNotMatch(empty.card, /基线|B\+/);
});

// validateDecision 正则误报
test('综合分正则不误报分秒/分店/门店评分，但仍拦综合分', () => {
  const e = makeEntry();
  const d = decide([e], 'day');
  for (const card of [
    '建议步行进入，全程约3分30秒。',
    '建议从第3分店旁入口步行进入。',
    '门店评分4.8分，建议步行进入。'
  ]) {
    const v = validateDecision({ ...d, card }, [e]);
    assert.ok(!v.errors.includes('forbidden_composite_score_in_card'), card);
  }
  const dirty = validateDecision({ ...d, card: '推荐入口综合92分，建议步行进入。' }, [e]);
  assert.ok(dirty.errors.includes('forbidden_composite_score_in_card'));
});

test('rationale 引用其它入口数值不触发数值漂移误报，card 虚报仍拦', () => {
  const e = makeEntry({ detourM: 600, tmcsCongestedM: 300, walkMin: 4.0 });
  const d = decide([e], 'day');
  const ok = validateDecision(
    { ...d, rationale: '另一入口需绕行1200米、拥堵800米、步行10分钟，故不选。' },
    [e]
  );
  assert.ok(!ok.errors.some((x) => x.includes('numeric_drift')), ok.errors.join(','));
  const dirty = validateDecision({ ...d, card: '直达店门需绕行1200米。' }, [e]);
  assert.ok(dirty.errors.some((x) => x.startsWith('detour_numeric_drift')));
});

test('地标同 id 名称措辞差异不误报，伪造 id 仍拦', () => {
  const e = makeEntry();
  const d = decide([e], 'night');
  const renamed = { ...d, selectedLandmark: { ...e.landmarks[0], name: '罗森便利店（24小时）' } };
  assert.ok(!validateDecision(renamed, [e]).errors.includes('landmark_not_in_whitelist'));
  const fake = { ...d, selectedLandmark: { id: 'fake-1', name: e.landmarks[0].name, side: '左侧' } };
  assert.ok(validateDecision(fake, [e]).errors.includes('landmark_not_in_whitelist'));
});

test('步行街吸附无地标时自生成卡步行分钟与校验口径一致', () => {
  const e = makeEntry({
    landmarks: [],
    pedestrianSnapped: true,
    snapDistM: 165,
    snapWalkMin: 2.3,
    dropoffLocation: '119.9735,31.7802',
    walkMin: 6.0
  });
  const d = decide([e], 'night');
  // 深夜无地标走拒答卡；白天走落客卡，两者都应自洽通过硬校验
  assert.equal(validateDecision(d, [e]).ok, true, validateDecision(d, [e]).errors.join(','));
  const dDay = decide([e], 'day');
  assert.match(dDay.card, /步行约 2\.3 分钟/);
  assert.equal(validateDecision(dDay, [e]).ok, true, validateDecision(dDay, [e]).errors.join(','));
});

// baseline tmcs fairness / landmark turn / dual URI taxi_to_door / duplicate shop / vercel include
test('baseline 与系统同口径：tmcs 不双重计费、步行权重一致', () => {
  const e = makeEntry({ driveMin: 5.0, walkMin: 4.0, tmcsCongestedM: 1000 });
  const sys = decide([e], 'rain');
  const base = decideBaselineB([e], 'rain');
  assert.equal(base.best.directDoorMin, sys.best.directDoorMin);
  assert.equal(base.best.directDoorMin, 5.0);
});
test('地标在第2拐角时 lockedTurn 跟随地标拐角', () => {
  const e = makeEntry({
    corners: [
      { inPoint:[0,0], cornerPoint:[0,1], outPoint:[-1,1], turn:'左转', distToShopM:200 },
      { inPoint:[0,1], cornerPoint:[0,2], outPoint:[1,2], turn:'右转', distToShopM:80 }
    ],
    landmarks: [{ id:'lm2', name:'罗森24小时便利店', typecode:'060201', distToCornerM:10, side:'右侧', cornerIndex:1, turn:'右转' }]
  });
  const d = decide([e], 'night');
  assert.equal(d.lockedTurn, '右转');
  assert.equal(validateDecision(d,[e]).ok, true, validateDecision(d,[e]).errors.join(','));
  const b = decideBaselineB([e], 'night');
  assert.equal(b.lockedTurn, '右转');
});
test('dual URI taxi_to_door 同锚点同驾车模式且目的地不同', () => {
  const best = makeEntry();
  const other = makeEntry({ id:'entry-b', name:'西入口', location:'119.9700,31.7790' });
  const uris = buildDualNavigationUris({ shopLocation:'119.9745,31.7790', shopName:'面馆', entries:[best,other], best, strategy:'taxi_to_door' });
  const a=new URL(uris.toDoor), b=new URL(uris.toDropoff);
  assert.equal(a.searchParams.get('mode'),'car'); assert.equal(b.searchParams.get('mode'),'car');
  assert.equal(a.searchParams.get('from'), b.searchParams.get('from'));
  assert.notEqual(a.searchParams.get('to'), b.searchParams.get('to'));
  assert.equal(uris.mode,'car');
});
test('shops 无重复、vercel include mcp.json、README/SKILL 代码块闭合', () => {
  const shops = JSON.parse(fs.readFileSync(new URL('../eval/shops.json', import.meta.url),'utf8'));
  assert.equal(shops.length,30);
  assert.equal(new Set(shops.map(s=>s.city+'|'+s.keyword)).size,30);
  const vercel = JSON.parse(fs.readFileSync(new URL('../vercel.json', import.meta.url),'utf8'));
  assert.match(vercel.functions['api/index.mjs'].includeFiles, /mcp\.json/);
  for (const f of ['../README.md','../SKILL.md']) {
    const txt = fs.readFileSync(new URL(f, import.meta.url),'utf8');
    assert.equal((txt.match(/^```/gm)||[]).length % 2, 0, f);
  }
});

test('configured demo token matches only the same non-empty string', () => {
  assert.equal(matchesConfiguredToken('demo-token', 'demo-token'), true);
  assert.equal(matchesConfiguredToken('demo-other', 'demo-token'), false);
  assert.equal(matchesConfiguredToken('demo', 'demo-token'), false);
  assert.equal(matchesConfiguredToken('demo-token', ''), false);
  assert.equal(matchesConfiguredToken(undefined, 'demo-token'), false);
  assert.equal(matchesConfiguredToken('café', 'café'), true);
});
