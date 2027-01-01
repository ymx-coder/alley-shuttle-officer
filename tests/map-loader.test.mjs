import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadAmapWithRetry, amapRetryDelay, amapAttemptTimeout } from '../src/map-loader.js';

test('map loader retries after timeouts until success, never permanently degrades', async () => {
  let calls = 0;
  const statuses = [];
  const AMap = await loadAmapWithRetry({ amapJsKey: 'k', securityJsCode: 's' }, {
    loadOnce: async () => { calls++; if (calls < 3) throw new Error('高德 JS API 加载超时'); return { Map: true }; },
    sleepFn: async () => {},
    onStatus: (attempt, error) => statuses.push([attempt, !!error])
  });
  assert.equal(calls, 3);
  assert.equal(AMap.Map, true);
  assert.ok(statuses.some(([, e]) => e));
  assert.ok(amapAttemptTimeout(2) > amapAttemptTimeout(0));
  assert.ok(amapRetryDelay(10) <= 20000);
});

test('no touch-subject or wireframe buttons; direct subject click remains', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(!html.includes('burstBtn'));
  assert.ok(!html.includes('wireBtn'));
  assert.ok(!html.includes('触碰主体'));
  assert.ok(html.includes('stage.poke'));
  const app = fs.readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  assert.ok(!app.includes('底图降级'));
  assert.ok(app.includes('initMap(cfg); // 不 await'));
});

test('scene switch is same-page, map truly deferred, HUD stale telemetry dropped', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const app = fs.readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  const stage = fs.readFileSync(new URL('../src/stage3d.js', import.meta.url), 'utf8');
  const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.ok(html.includes('history.replaceState'));
  assert.ok(!/location\.(href|assign|replace)\s*=/.test(html));
  assert.ok(html.includes('t.world !== world'));
  assert.ok(html.includes('switchToken'));
  assert.ok(app.includes('IntersectionObserver'));
  assert.ok(app.includes('选场景不拉地图'));
  assert.ok(stage.includes('prewarmGeneration++'));
  assert.ok(sw.includes("alley-v49"));
  assert.ok(sw.includes("cache: 'no-cache'"));
  assert.ok(html.includes('modulepreload'));
  assert.ok(html.includes('}, 7000);')); // 首帧看门狗 7 秒重发
  assert.ok(stage.includes('canvas.style ? 48 : 4000'));
});

test('第5轮收口：手机探店/地标/地图/天气声全流程、四场景深链、SW v7、bundle CSS 与 README 同步', async () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const app = fs.readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  const css1 = fs.readFileSync(new URL('../src/app.css', import.meta.url), 'utf8');
  const css2 = fs.readFileSync(new URL('../src/app2.css', import.meta.url), 'utf8');
  const bundle = fs.readFileSync(new URL('../src/app.bundle.css', import.meta.url), 'utf8');
  const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');

  // SW v7 与 bundle CSS 严格同步
  assert.ok(sw.includes("const CACHE = 'alley-v49';"));
  assert.ok(sw.includes('k !== CACHE') && sw.includes("pathname.startsWith('/api/')"));
  assert.equal(bundle, css1 + css2);
  assert.ok(html.includes('app.bundle.css?v=20261227c'));

  // 四场景深链、别名/大小写归一、旧链与 autoprobe/peek 直达回退
  for (const w of ['aurora', 'spaceship', 'landscape', 'tower']) {
    assert.ok(html.includes(`data-world-choice="${w}"`), w);
  }
  assert.ok(html.includes('resolveWorldParam'));
  assert.ok(html.includes("ship:'spaceship',qianli:'landscape',shanshui:'landscape',avengers:'tower'"));
  assert.ok(html.includes('directDeepLink') && html.includes("q.get('autoprobe') === '1'") && html.includes("q.get('peek') === '1'"));
  assert.ok(html.includes('!picker.hidden'));

  // 探店/地标/地图/天气声手机全流程接线
  assert.ok(app.includes('scrollToMapOnMobile()'));
  assert.ok(app.includes('showStaticMap(lng, lat, zoom)'));
  assert.ok(app.includes('isMobileViewport() ? [112, 28, 76, 28] : [60, 60, 60, 60]'));
  assert.ok(app.includes("if (ev?.pointerType === 'touch') return;"));
  assert.ok(app.includes('document.activeElement.blur()'));
  assert.ok(app.includes("for (const id of ['kw', 'city'])"));
  assert.ok(app.includes("btn.setAttribute('aria-pressed', String(state.layers[key]))"));
  assert.ok(app.includes('state.amap?.resize?.()'));
  assert.ok(app.includes('weatherSound.unlock?.()') && app.includes('weatherSound.setPaused?.(document.hidden)'));

  // 保留项：四场景、38000 星、45 架飞行器、真实接口
  assert.ok(html.includes('spaceship: 38000') && html.includes('aircraftCount: 45') && html.includes('onlyFourScenes: true'));
  for (const api of ['/api/config', '/api/probe', '/api/decide', '/api/static-map', '/api/qianyu-task']) {
    assert.ok(app.includes(api) || html.includes(api), api);
  }

  // README 同步现行 v49 手机策略、四场景与资源版本
  for (const token of ['移动端', '深链', '1.25 至 2.0', 'alley-v49', 'app.bundle.css', '390 px', '不小于 44 px', '38,000', '45 架']) {
    assert.ok(readme.includes(token), `README 缺少同步项: ${token}`);
  }

  // 真服务本地静态资源与健康接口校验（不触碰外部付费接口、不提交表单）
  process.env.QIANYU_API_KEY = '';
  const { createAppServer } = await import('../server/index.mjs');
  const server = createAppServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const [swRes, cssRes, healthRes, indexRes] = await Promise.all([
      fetch(`${base}/sw.js`),
      fetch(`${base}/src/app.bundle.css`),
      fetch(`${base}/api/health`),
      fetch(`${base}/?world=tower&scene=rain&layout=mobile`)
    ]);
    assert.equal(swRes.status, 200);
    assert.ok((await swRes.text()).includes('alley-v49'));
    assert.equal(cssRes.status, 200);
    assert.equal(await cssRes.text(), bundle);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.deepEqual(health.capabilities.worlds, ['aurora', 'spaceship', 'landscape', 'tower']);
    assert.equal(indexRes.status, 200);
    assert.ok((await indexRes.text()).includes('app.bundle.css?v=20261227c'));
  } finally {
    server.close();
  }
});

test('地图不加载回归：深链/遮罩关闭后地图可见即静态先行+自动实时图，不要求滚动', () => {
  const app = fs.readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  assert.ok(!app.includes('userScrolled'));
  assert.ok(!app.includes('滚至地图或探店后加载实时底图'));
  assert.ok(app.includes('静态底图先行 · 实时底图随后连接'));
  assert.ok(app.includes('if (!nearby || isPickerOpen()'));
  assert.ok(!app.includes('scheduleIdleLoad'));
  assert.ok(app.includes('startLoad(true); // 不再空闲等待'));
  const html2 = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(!html2.includes('media="print"'), '样式必须同步加载，不许异步 FOUC 塌地图');
  assert.ok(html2.includes('data-amap-early') && html2.includes('rel="preload" href="/api/static-map'));
  const css2 = fs.readFileSync(new URL('../src/app2.css', import.meta.url), 'utf8');
  assert.ok(css2.includes('地图按键一直固定显示') && css2.includes('z-index:60!important'));
  for (const id of ['toggleWalk','toggleDrive','toggleLandmarks','toggleIsochrone','fitAllBtn']) assert.ok(html2.includes(`id="${id}"`), id);
  assert.ok(app.includes('无 IntersectionObserver 的旧浏览器'));
  assert.ok(app.includes("visibility.observe($('worldPicker')"));
});

test('地图不占下半屏盖UI：去sticky、高度封顶、选景不穿透、五键框内固定', () => {
  const css2 = fs.readFileSync(new URL('../src/app2.css', import.meta.url), 'utf8');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(css2.includes('地图框高度/布局恢复'));
  assert.ok(css2.includes('main .map-shell{position:relative!important;top:auto!important'));
  assert.ok(!/main \.map-shell\{position:sticky/.test(css2.split('地图框高度/布局恢复')[1]));
  assert.ok(css2.includes('height:clamp(440px,calc(100dvh - 360px),620px)'));
  assert.ok(css2.includes('height:clamp(320px,46dvh,480px)'));
  assert.ok(css2.includes('body:has(#worldPicker:not([hidden])) :is(.map-hud-top,.map-legend,#map,#mapFallback,#mapWaiting)'));
  assert.ok(html.includes('height:clamp(320px,52vh,560px);min-height:320px'));
  assert.ok(!html.includes('height:min(68vh,660px)'));
});

test('地图可收起：默认展开、收起键固定、收起后场景全屏、展开通知高德重算', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const css2 = fs.readFileSync(new URL('../src/app2.css', import.meta.url), 'utf8');
  const bundle = fs.readFileSync(new URL('../src/app.bundle.css', import.meta.url), 'utf8');
  // 默认展开：按钮 aria-expanded=true，body 初始无 map-collapsed
  assert.ok(html.includes('id="mapCollapseBtn" aria-expanded="true" aria-controls="map"'));
  assert.ok(html.includes('收起地图 ▾'));
  assert.ok(!/<body[^>]*map-collapsed/.test(html));
  // 五键仍在且固定层未动
  for (const id of ['toggleWalk','toggleDrive','toggleLandmarks','toggleIsochrone','fitAllBtn']) assert.ok(html.includes(`id="${id}"`), id);
  assert.ok(css2.includes('z-index:60!important'));
  // 收起后场景全屏：藏顶栏/决策卡/页脚/地图，只留展开键 fixed
  assert.ok(css2.includes('地图可收起'));
  assert.ok(css2.includes('body.map-collapsed footer,body.map-collapsed .panel{display:none!important}'));
  assert.ok(css2.includes('搜索入口常驻')&&css2.includes('body.map-collapsed header .toolbar{display:flex!important'));
  for(const id of ['kw','city','probeBtn'])assert.ok(html.includes(`id="${id}"`),id);
  assert.ok(html.includes('preset-btn'));
  assert.ok(css2.includes('body.map-collapsed :is(#map,#mapFallback,#mapWaiting,.map-legend){display:none!important}'));
  assert.ok(css2.includes('body.map-collapsed .map-hud-top .layer-toggle:not(.map-collapse-btn){display:none!important}'));
  assert.ok(/body\.map-collapsed \.map-hud-top\{[^}]*position:fixed!important/.test(css2));
  assert.ok(bundle.includes('地图可收起'), 'bundle 必须同步 app2.css');
  assert.ok(css2.includes('transform:none!important;will-change:auto!important'), '收起时壳 transform 必须清掉，否则 fixed 展开键被困在壳里跑屏外');
  assert.ok(css2.includes('backdrop-filter:none!important;filter:none!important'), '毛玻璃也会困住 fixed 展开键，收起时必须清掉');
  // 切换逻辑 + 展开后 resize 让高德重算 + Esc 展开
  assert.ok(html.includes("classList.toggle('map-collapsed')"));
  assert.ok(html.includes('展开地图 ▴'));
  assert.ok(html.includes("dispatchEvent(new Event('resize'))"));
  assert.ok(html.includes("classList.contains('map-collapsed')) mapBtn?.click()"));
  const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.ok(sw.includes('alley-v49'));
  assert.ok(html.includes('app.bundle.css?v=20261227c'));
});

test('首页不得超部署单文件上限：超 60000 会被拆成 index.html.part0 并以 octet-stream 截断下发，手机当数据文件', async () => {
  const buf = fs.readFileSync(new URL('../index.html', import.meta.url));
  assert.ok(buf.length <= 60000, `index.html ${buf.length} 字节超 60000，部署会拆分片导致首页变下载文件`);
  assert.ok(buf.toString('utf8').trimEnd().endsWith('</html>'));
  const serverSrc = fs.readFileSync(new URL('../server/index.mjs', import.meta.url), 'utf8');
  assert.ok(serverSrc.includes('const partType = MIME_TYPES['), '分片拼回须按扩展名给 Content-Type');
});

test('五键点按有可见效果：强状态、图例反馈、无数据自动探、开层框层、重置回全景', () => {
  const app = fs.readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const css2 = fs.readFileSync(new URL('../src/app2.css', import.meta.url), 'utf8');
  for (const id of ['toggleWalk','toggleDrive','toggleLandmarks','toggleIsochrone'])
    assert.ok(html.includes(`id="${id}" aria-pressed="true"`), id);
  assert.ok(css2.includes('五键强状态') && css2.includes('.layer-toggle.on{background:#f59e0b!important'));
  assert.ok(app.includes('function layerFeedback') && app.includes("$('mapStatusText')"));
  assert.ok(app.includes('function ensureProbeForLayer') && app.includes('把这一层画到地图上'));
  assert.ok(app.includes('function focusLayer') && app.includes('视野已框住这一层'));
  assert.ok(app.includes('已隐藏「${label}」') && app.includes('已重置视野'));
  assert.ok(app.includes('...(state.layers.isochrone ? state.overlays.isochrone : [])'), '重置视野须含等时圈');
});
