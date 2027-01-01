import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { VALID_SCENES, SCENE_PROFILES, decide, counterfactualMatrix, validateDecision } from '../src/core.js';
import {
  PROBE_CACHE_TTL_MS, createProbeCache, createSerialQueue,
  probeCacheKey, ageLabel, decisionFingerprint
} from '../src/instant.js';

// 本文件不真调千舆：置空 Key 后再加载服务端模块（.env 不会覆盖已存在的变量）
process.env.QIANYU_API_KEY = '';
const { createAppServer, createProbeResultCache } = await import('../server/index.mjs');

const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

function makeEntry(overrides = {}) {
  return {
    id: 'entry-north', name: '南大街地铁站 B口', category: '地铁出入口',
    location: '119.9740,31.7810', lng: 119.974, lat: 31.781,
    azimuth: 0, directionLabel: '北',
    walkMin: 5.0, walkM: 380, driveTested: true, driveMin: 4.5, driveM: 760,
    detourM: 180, tmcsCongestedM: 0, tmcsSevereM: 0, tmcsSlowM: 0, tmcsUnknownM: 0,
    pedestrianSnapped: false, snapDistM: 12, snapWalkMin: 0, dropoffLocation: null,
    corners: [{
      stepIndex: 1, inPoint: [119.974, 31.781], cornerPoint: [119.974, 31.78],
      outPoint: [119.975, 31.78], location: '119.974,31.78', turn: '左转',
      turnAngle: 90, distToShopM: 110
    }],
    landmarks: [
      { id: 'lm-bank', name: '中国银行钟楼支行', type: '金融保险服务;银行;中国银行', typecode: '160105', distToCornerM: 14, side: '左侧', cornerIndex: 0, turn: '左转' },
      { id: 'lm-lawson', name: '罗森24小时便利店', type: '购物服务;便民商店/便利店;罗森', typecode: '060201', distToCornerM: 18, side: '左侧', cornerIndex: 0, turn: '左转' }
    ],
    ...overrides
  };
}

test('五场景齐全：雪天惩罚重于雨天，阴天只比晴天略保守', () => {
  assert.deepEqual(VALID_SCENES, ['day', 'cloudy', 'night', 'rain', 'snow']);
  assert.ok(SCENE_PROFILES.snow.walkFactor > SCENE_PROFILES.rain.walkFactor);
  assert.ok(SCENE_PROFILES.snow.trafficFactor > SCENE_PROFILES.rain.trafficFactor);
  assert.ok(SCENE_PROFILES.cloudy.walkFactor > SCENE_PROFILES.day.walkFactor);
  assert.ok(SCENE_PROFILES.cloudy.walkFactor < SCENE_PROFILES.night.walkFactor);
  assert.equal(SCENE_PROFILES.snow.wetMode, true);
  assert.equal(SCENE_PROFILES.cloudy.wetMode, false);
  assert.equal(SCENE_PROFILES.snow.label, '雪天慢行');
  assert.equal(SCENE_PROFILES.cloudy.label, '阴天多云');
});

test('雪天步行代价最高并触发直达店门，阴天仍走入口步行', () => {
  const e = makeEntry();
  const dDay = decide([e], 'day');
  const dCloudy = decide([e], 'cloudy');
  const dRain = decide([e], 'rain');
  const dSnow = decide([e], 'snow');
  assert.equal(dDay.strategy, 'walk_entrance');
  assert.equal(dCloudy.strategy, 'walk_entrance');
  assert.equal(dRain.strategy, 'taxi_to_door');
  assert.equal(dSnow.strategy, 'taxi_to_door');
  assert.ok(dSnow.best.walkEffectiveMin > dRain.best.walkEffectiveMin);
  assert.ok(dCloudy.best.walkEffectiveMin > dDay.best.walkEffectiveMin);
  assert.equal(validateDecision(dSnow, [e]).ok, true);
  assert.equal(validateDecision(dCloudy, [e]).ok, true);
});

test('阴/雪天亮灯地标优先且置信封顶 MEDIUM，无地标不拒答', () => {
  const e = makeEntry();
  assert.equal(decide([e], 'day').selectedLandmark.id, 'lm-bank');
  for (const scene of ['cloudy', 'snow']) {
    const d = decide([e], scene);
    assert.equal(d.selectedLandmark.id, 'lm-lawson', scene);
    assert.equal(d.confidence, 'MEDIUM', scene);
    assert.notEqual(d.strategy, 'ABSTAIN_GEOMETRY_ANCHOR', scene);
  }
  const bare = makeEntry({ landmarks: [] });
  assert.notEqual(decide([bare], 'snow').strategy, 'ABSTAIN_GEOMETRY_ANCHOR');
  assert.notEqual(decide([bare], 'cloudy').strategy, 'ABSTAIN_GEOMETRY_ANCHOR');
});

test('反事实矩阵包含阴天与雪天行', () => {
  const rows = counterfactualMatrix([makeEntry()], 'day');
  const ids = rows.map((r) => r.id);
  assert.ok(ids.includes('scene_cloudy') && ids.includes('scene_snow'));
  assert.ok(rows.find((r) => r.id === 'scene_snow').label.includes('雪天'));
});

test('预探缓存：过期结果可带年龄展示，但不能当作新鲜预探', () => {
  let now = 1_000_000;
  const cache = createProbeCache({ now: () => now });
  const key = probeCacheKey({ keyword: ' 银丝面馆 ', city: '常州', scene: 'snow', world: 'spaceship' });
  assert.equal(key, probeCacheKey({ keyword: '银丝面馆', city: '常州', scene: 'snow', world: 'spaceship' }));
  assert.equal(cache.get(key), null);
  cache.set(key, { shop: { name: '银丝面馆' } });
  now += 60_000;
  const hit = cache.get(key);
  assert.equal(hit.fresh, true);
  assert.equal(hit.ageMs, 60_000);
  now += PROBE_CACHE_TTL_MS;
  const stale = cache.get(key);
  assert.equal(stale.fresh, false);
  assert.equal(stale.ageMs, 240_000);
  assert.equal(stale.payload.shop.name, '银丝面馆');
  assert.equal(cache.has(key), false, '过期结果不能阻止后台真刷新');
  now += 30 * 60_000;
  assert.equal(cache.get(key), null, '超出保留期后清理旧结果');
  assert.equal(ageLabel(5_000), '刚刚');
  assert.equal(ageLabel(70_000), '约 1 分钟前');
  assert.equal(ageLabel(170_000), '约 3 分钟前');
});

test('预探队列串行执行且同店同情境合并，不重复烧配额', async () => {
  const queue = createSerialQueue();
  let running = 0;
  let maxRunning = 0;
  let calls = 0;
  const task = (name) => async () => {
    calls++;
    running++;
    maxRunning = Math.max(maxRunning, running);
    await new Promise((r) => setTimeout(r, 25));
    running--;
    return name;
  };
  const a1 = queue.enqueue('k1', task('a'));
  const a2 = queue.enqueue('k1', task('a-dup'));
  const b = queue.enqueue('k2', task('b'));
  assert.equal(await a1, 'a');
  assert.equal(await a2, 'a', '同 key 应接上正在跑的那次预探');
  assert.equal(await b, 'b');
  assert.equal(calls, 2);
  assert.equal(maxRunning, 1, '预探必须串行，别和高德限流抢');
});

test('后台刷新指纹：裁决变了才算更新', () => {
  const base = { decision: { strategy: 'walk_entrance', bestEntryId: 'e1', flipMin: 1.2, best: { directDoorMin: 6, walkEffectiveMin: 5, tmcsCongestedM: 0 }, selectedLandmark: { id: 'lm1' } } };
  const same = structuredClone(base);
  const flipped = structuredClone(base);
  flipped.decision.strategy = 'taxi_dropoff';
  flipped.decision.flipMin = -0.8;
  assert.equal(decisionFingerprint(base), decisionFingerprint(same));
  assert.notEqual(decisionFingerprint(base), decisionFingerprint(flipped));
});

test('服务端结果缓存带年龄、过期失效', () => {
  const cache = createProbeResultCache(180_000);
  cache.set('k', { shop: { name: 'x' } }, 1_000);
  const hit = cache.get('k', 61_000);
  assert.equal(hit.ageMs, 60_000);
  assert.equal(cache.get('k', 1_000 + 180_001), null);
});

test('/api/decide 雪天与阴天不 400，标签正确', async () => {
  const server = createAppServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const { port } = server.address();
    for (const [scene, label] of [['snow', '雪天慢行'], ['cloudy', '阴天多云']]) {
      const res = await fetch(`http://127.0.0.1:${port}/api/decide`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scene, world: 'spaceship',
          shop: { name: '银丝面馆', location: '119.9745,31.7790' },
          entries: [makeEntry()]
        })
      });
      assert.equal(res.status, 200, scene);
      const body = await res.json();
      assert.equal(body.decision.scene, scene);
      assert.equal(body.decision.sceneLabel, label);
    }
  } finally { server.close(); }
});

test('前端接线：五按钮、预探、缓存标注、后台刷新、天气与雨声', () => {
  const html = read('index.html');
  const app = read('src/app.js');
  const css = read('src/app.css') + read('src/app2.css');
  const weather = read('src/weather.js');
  for (const scene of VALID_SCENES) assert.ok(html.includes(`data-scene="${scene}"`), scene);
  assert.ok(html.includes('id="soundBtn"'));
  assert.ok(app.includes('scheduleDefaultPreprobe') && app.includes("preprobe('故宫博物院', '北京')"));
  // 快捷实测为北上广深著名地标，状态文案用中性说法
  for (const kw of ['故宫博物院', '外滩', '广州塔', '世界之窗', '西湖', '拙政园', '中山陵', '黄鹤楼']) assert.ok(html.includes(`data-kw="${kw}"`), kw);
  assert.ok(!app.includes('冒充') && !html.includes('冒充'));
  assert.ok(app.includes('正在等待高德实时返回，稍候即可'));
  assert.ok(app.includes('refreshInBackground') && app.includes('refresh: true'));
  assert.ok(app.includes('cachedResult') && app.includes('正在刷新实时路况'));
  assert.ok(app.includes('weatherFx.setScene') && app.includes('weatherSound.toggle'));
  assert.ok(app.includes('weatherSound.play(nextScene)'));
  assert.ok(weather.includes('weatherBackCanvas') && weather.includes('deviceorientation'));
  assert.ok(weather.includes('count(3800') && weather.includes('count(5200') && weather.includes('count(2500') && weather.includes('count(2000'));
  // 深夜流星和下雨一样密集：全屏持续细流星 + 长尾亮点缀
  assert.ok(weather.includes('const meteorCap') && weather.includes('nextMeteor = t + 0.04'));
  assert.ok(weather.includes('function drawBolt') && weather.includes('function thunder'), '雨天闪电加雷声');
  assert.ok(weather.includes('灰蒙蒙'), '阴天灰雾');
  assert.ok(weather.includes("if (next === 'night' && scene !== 'night')"));
  for (const name of ['droplet', 'bird', 'cricket', 'gust']) assert.ok(weather.includes(`function ${name}`), name);
  assert.ok(css.includes('#weatherCanvas') && css.includes('pointer-events:none'));
  // 手机可读：粒子数量密但单颗极小，近层只留少量细粒且压淡，面板深底
  assert.ok(weather.includes('const FRONT_Z = 1.02') && weather.includes('frontAlpha'));
  assert.ok(weather.includes('r: (0.42 + z * 1.05)') && !weather.includes('m.r * 2.5'));
  assert.ok(css.includes('手机可读性收口') && css.includes('body.scene-peek #weatherCanvas{opacity:1}'));
  assert.ok(weather.includes('prefers-reduced-motion'));
  assert.ok(weather.includes('AudioContext') && weather.includes('createBuffer'));
  // MCP 枚举与 eval 口径同步
  assert.ok(read('mcp/server.mjs').includes("enum: ['day', 'cloudy', 'night', 'rain', 'snow']"));
  assert.ok(read('eval/cli.mjs').includes("EVAL_SCENES = ['day', 'night', 'rain']"));
});

test('缓存满了先淘汰最久没用的，刚查过的城市留得住', () => {
  const cache = createProbeCache({ maxEntries: 2 });
  cache.set('常州', { shop: { name: '银丝面馆' } });
  cache.set('北京', { shop: { name: '四季民福' } });
  assert.ok(cache.get('常州'));
  cache.set('杭州', { shop: { name: '菊英面馆' } });
  assert.ok(cache.get('常州'), '刚命中过的不能被淘汰');
  assert.equal(cache.get('北京'), null);

  const serverCache = createProbeResultCache(180_000, 2);
  serverCache.set('a', { n: 1 }, 1_000);
  serverCache.set('b', { n: 2 }, 1_000);
  assert.ok(serverCache.get('a', 2_000));
  serverCache.set('c', { n: 3 }, 2_000);
  assert.ok(serverCache.get('a', 3_000));
  assert.equal(serverCache.get('b', 3_000), null);
});

test('切城市时停掉旧城市的后台预探和刷新', () => {
  const app = read('src/app.js');
  assert.ok(app.includes('cancelBackgroundExcept(key)'));
  assert.ok(app.includes('trackBackground(key, controller)'));
  assert.ok(app.includes("classList.add('probing')"), '切城市时旧结果留着，只加正在探的样式');
});

test('背景任意空白处可拖拽旋转，带惯性与双击回正，地图不参与、手机触屏上下左右都可拖', () => {
  const html = read('index.html');
  const stage = read('src/stage3d.js');
  const css = read('src/app.css') + read('src/app2.css');
  assert.ok(html.includes('BG_EXCLUDE') && html.includes('#map,.map-shell'), '地图不抢背景拖拽');
  assert.ok(!/BG_EXCLUDE = '[^']*\.panel/.test(html), '决策面板非控件区可起拖背景');
  assert.ok(html.includes("classList.add('bg-dragging', 'ui-retreat')"), '拖背景时界面退避');
  assert.ok(html.includes('stage.endDrag(fresh ? d.vx : 0'), '松手惯性只给真正的甩动');
  assert.ok(html.includes('stage.resetView()'), '双击回正');
  assert.ok(!html.includes("e.pointerType === 'touch' && picker.hidden"), '手机首页触屏不再被禁用拖背景');
  assert.ok(!html.includes('触屏方向锁定') && html.includes('Math.hypot(mdx, mdy)'), '触屏无方向锁，纯纵向拖直接俯仰');
  assert.ok(!html.includes("if (!picker.hidden) return false"), '选场景页不再禁用背景拖拽');
  assert.ok(!/BG_EXCLUDE = '[^']*#worldPicker/.test(html), '选场景页空白处可拖背景，只有场景卡按钮除外');
  assert.ok(html.includes('picker-drag-hint'), '选场景页有拖动提示');
  assert.ok(css.includes('#worldPicker,header,footer,#stageCanvas{touch-action:none}') && css.includes('.panel{touch-action:pan-y}'), '背景区上下拖转视角，页面滚动从决策面板起手');
  assert.ok(css.includes('body.bg-dragging .picker-card{opacity:.38}'), '拖背景时选场景卡退避');
  assert.ok(stage.includes('orbit.velAz') && stage.includes('orbit.velPol'), '惯性滑行且四世界全周旋转');
  assert.ok(!stage.includes('azLimit'), '方位角不再夹死');
  assert.ok(css.includes('body.bg-dragging') && css.includes('cursor:grabbing'));
});

test('背景协调收口：松枝锯齿、三世界曝光统一、天气密度可恢复', () => {
  const stage = read('src/stage3d.js');
  const weather = read('src/weather.js');
  const css = read('src/app.css') + read('src/app2.css');
  assert.ok(read('src/world-detail.js').includes('function spruceGeometry'), '针叶树独立枝叶几何');
  assert.ok(stage.includes('closeTrees') && stage.includes('ringFoliage'), '近景高细节与远景实例树');
  assert.ok(stage.includes('WORLD_EXPOSURE'), '三世界曝光有统一锚点');
  assert.ok(stage.includes('composer.renderTarget1.samples = 4'), '桌面合成通道补 MSAA');
  assert.ok(weather.includes('count(3800, 4800)'), '雨丝高档密度不砍');
  assert.ok(weather.includes('fastFrames > 240'), '天气降级后可恢复密度');
  assert.ok(css.includes('max-width:min(1080px,92vw)'), '桌面选场景卡收比例');
  assert.ok(css.includes('mask-image:linear-gradient(90deg,#000 0,#000 calc(100% - 34px)'), '手机横滑行有渐隐提示');
});

test('深夜首秒绘出前景流星，雪天复用旋转雪花精灵', async () => {
  const { initWeatherFx } = await import('../src/weather.js');
  const original = { window: globalThis.window, document: globalThis.document, raf: globalThis.requestAnimationFrame, cancel: globalThis.cancelAnimationFrame, performance: globalThis.performance, random: Math.random };
  const canvases = [];
  let frame;
  let now = 1000;
  let seed = 197;
  Math.random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const gradient = { addColorStop() {} };
  try {
    globalThis.performance = { now: () => now };
    globalThis.window = { innerWidth: 390, innerHeight: 844, devicePixelRatio: 2, matchMedia: () => ({ matches: false }), addEventListener() {} };
    globalThis.document = {
      body: { appendChild() {} }, addEventListener() {},
      createElement() {
        const calls = [];
        const ctx = new Proxy({ calls }, { get(target, key) {
          if (key in target) return target[key];
          if (key === 'createRadialGradient' || key === 'createLinearGradient') return () => gradient;
          return (...args) => { calls.push([key, ...args]); };
        } });
        const canvas = { style: {}, setAttribute() {}, getContext: () => ctx, ctx };
        canvases.push(canvas);
        return canvas;
      }
    };
    globalThis.requestAnimationFrame = (cb) => { frame = cb; return 1; };
    globalThis.cancelAnimationFrame = () => {};
    const fx = initWeatherFx();
    fx.yieldFor(450);
    fx.setScene('night');
    now += 500;
    frame(now);
    const front = canvases[1].ctx.calls;
    assert.ok(front.some((call) => call[0] === 'lineTo'), '首秒内在前景画出流星轨迹');
    assert.ok(front.some((call) => call[0] === 'drawImage'), '前景流星具有头部光晕');
    fx.setScene('snow');
    const previousBack = canvases.find((canvas) => canvas.ctx.calls.some((call) => call[0] === 'drawImage' && call[1] === canvases[0]));
    assert.ok(previousBack, '切换时保存上一帧后景');
    now += 50;
    frame(now);
    assert.ok(canvases[0].ctx.calls.some((call) => call[0] === 'drawImage' && call[1] === previousBack), '新情境绘制时溶解上一帧后景');
    const transitionDraws = canvases[0].ctx.calls.filter((call) => call[0] === 'drawImage' && call[1] === previousBack).length;
    now += 500;
    frame(now);
    assert.equal(canvases[0].ctx.calls.filter((call) => call[0] === 'drawImage' && call[1] === previousBack).length, transitionDraws, '过渡完成后停止重绘上一帧');
    const snowflake = canvases[2];
    const snowDraws = canvases.slice(0, 2).flatMap((c) => c.ctx.calls).filter((call) => call[0] === 'drawImage' && call[1] === snowflake);
    assert.ok(snowDraws.length > 0, '雪片精灵被实际绘制');
    assert.ok(snowDraws.some((call) => call[4] >= 12 && call[4] <= 24), '近景雪片直径达到十几至二十几像素');
    assert.ok(canvases[0].ctx.calls.some((call) => call[0] === 'rotate'), '雪片旋转');
  } finally {
    Math.random = original.random;
    globalThis.performance = original.performance;
    globalThis.window = original.window;
    globalThis.document = original.document;
    globalThis.requestAnimationFrame = original.raf;
    globalThis.cancelAnimationFrame = original.cancel;
  }
});

test('app.js 加载前点天气立刻生效且初始化不重置回晴天', () => {
  const html = read('index.html');
  const app = read('src/app.js');
  assert.ok(html.includes('window.__alleyScene=document.body.dataset.scene'));
  assert.ok(html.includes("addEventListener('pointerdown'"));
  assert.ok(html.includes('syncSceneBtns'));
  assert.ok(app.includes('const earlyScene = window.__alleyScene'));
  assert.ok(app.includes('VALID_SCENES.includes(earlyScene) ? earlyScene'));
});

test('谷歌Agent缺陷回归：不自动开声/联想/厂商错误不直出/地图不跳图', () => {
  const html = read('index.html');
  const app = read('src/app.js');
  const weather = read('src/weather.js');
  const probe = read('server/probe.mjs');
  const server = read('server/index.mjs');
  assert.ok(weather.includes('if (muted || !on) return false'));
  assert.ok(html.includes('id="kwSuggestions"'));
  assert.ok(app.includes('/api/suggest?q='));
  assert.ok(server.includes("pathname === '/api/suggest'"));
  assert.ok(server.includes('assistant/inputtips'));
  assert.ok(!app.includes('fetch failed'));
  assert.ok(!probe.includes('高德接口网络失败'));
  assert.ok(!probe.includes('高德接口返回异常'));
  assert.ok(app.includes('state.lastFitKey !== fitKey'));
  assert.ok(app.includes('friendlyError'));
});
