import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldQueue, materialRoughness, transitionAmount } from '../src/cinematic.js';

test('雾的渐变在不同帧率下按相同时间收敛且不会反向', () => {
  const advance = (fps) => {
    let value = 34;
    for (let i = 0; i < fps; i++) value += (78 - value) * transitionAmount(1 / fps, 1.8);
    return value;
  };
  assert.ok(Math.abs(advance(30) - advance(120)) < 1e-9);
  assert.ok(advance(30) > 34 && advance(30) < 78);
  assert.equal(transitionAmount(-1, 1.8), 0);
});

test('金属保留较柔和的反射层次，非金属不会变成镜面', () => {
  assert.equal(materialRoughness(0.3, 0.45), 0.32);
  assert.equal(materialRoughness(0.3, 0), 0.52);
  assert.equal(materialRoughness(0.88, 0), 0.88);
});

test('世界快速切换只保留最后选择，返回当前世界会取消待切换项', () => {
  const queue = createWorldQueue();
  queue.select('aurora', 'spaceship');
  queue.select('landscape', 'spaceship');
  assert.equal(queue.select('invalid', 'spaceship'), false);
  assert.equal(queue.select('jazz', 'spaceship'), false);
  assert.equal(queue.select('wuxia', 'spaceship'), false);
  assert.equal(queue.take(), 'landscape');
  assert.equal(queue.take(), null);
  queue.select('aurora', 'spaceship');
  queue.select('spaceship', 'spaceship');
  assert.equal(queue.take(), null);
});

test('主体动作包络缓入缓出并在结束后归零', async () => {
  const { pulseEnvelope } = await import('../src/cinematic.js');
  assert.equal(pulseEnvelope(-1), 0);
  assert.equal(pulseEnvelope(0), 0);
  assert.ok(pulseEnvelope(0.45) > 0.95);
  assert.ok(pulseEnvelope(2.6) < pulseEnvelope(1.2));
  assert.equal(pulseEnvelope(3.2), 0);
});

test('主体命中只认椭圆内且取最近主体', async () => {
  const { subjectHit } = await import('../src/cinematic.js');
  const zones = [
    { kind: 'pine', x: 100, y: 100, rx: 90, ry: 120 },
    { kind: 'lantern', x: 130, y: 90, rx: 40, ry: 40 },
  ];
  assert.equal(subjectHit(132, 92, zones).kind, 'lantern');
  assert.equal(subjectHit(40, 180, zones).kind, 'pine');
  assert.equal(subjectHit(400, 400, zones), null);
});

test('四世界一碰立刻起势、360 度旋转，stage3d 不再引入武侠', async () => {
  const fs = await import('node:fs');
  const stage = fs.readFileSync(new URL('../src/stage3d.js', import.meta.url), 'utf8');
  const landscape = fs.readFileSync(new URL('../src/landscape.js', import.meta.url), 'utf8');
  const tower = fs.readFileSync(new URL('../src/tower.js', import.meta.url), 'utf8');
  const { pulseEnvelope, WORLD_NAMES } = await import('../src/cinematic.js');
  assert.ok(pulseEnvelope(0.18) > 0.9); // 一碰立刻明显动
  assert.deepEqual([...WORLD_NAMES], ['aurora','spaceship','landscape','tower']);
  assert.ok(!stage.includes('wuxia.js'));
  assert.ok(landscape.includes('hitTargets') && landscape.includes("pulse?.kind === 'river'"));
  assert.ok(tower.includes('hitTargets') && tower.includes("pulse?.kind === 'tower'"));
  assert.ok(stage.includes('function poke(clientX, clientY)'));
  assert.ok(!stage.includes('azLimit')); // 方位角不夹死，全周旋转
  assert.ok(stage.includes('ringCount')); // 侧后方补松林
});

test('拆分模块后临时变量定义在使用它的文件里', async () => {
  const fs = await import('node:fs');
  const stage = fs.readFileSync(new URL('../src/stage3d.js', import.meta.url), 'utf8');
  // deToy 在 stage3d 里用 _lum，定义就必须在 stage3d，且在 deToy 之前；
  // 曾拆模块时定义被带走，线上三维整层起不来。
  assert.ok(stage.indexOf('const _lum') > -1);
  assert.ok(stage.indexOf('const _lum') < stage.indexOf('function deToy'));
  assert.ok(!stage.includes('wuxia.js'));
});

test('触碰脉冲驱动山水与未来大厦主体动画、结束后复原', async () => {
  const fs = await import('node:fs');
  const tower = fs.readFileSync(new URL('../src/tower.js', import.meta.url), 'utf8');
  const landscape = fs.readFileSync(new URL('../src/landscape.js', import.meta.url), 'utf8');
  const { pulseEnvelope } = await import('../src/cinematic.js');
  assert.ok(tower.includes('squadron.update') && landscape.includes('uniforms.surge.value'));
  assert.ok(pulseEnvelope(0.5) > 0.5 && pulseEnvelope(3.2) === 0);
});

test('手机清晰度自适应 DPR 策略：静止高清、拖动短降 1.25、150ms 内恢复、EMA 1.25~2 禁低于 1 且防 setSize 风暴', async () => {
  const { computeDprPolicy, createDprGovernor } = await import('../src/cinematic.js');
  const iphone = computeDprPolicy({ devicePixelRatio: 3, compact: true, mobileLow: false, economy: false });
  assert.equal(iphone.cap, 2);
  assert.equal(iphone.floor, 1.25);
  assert.equal(iphone.motion, 1.25);

  const lowPhone = computeDprPolicy({ devicePixelRatio: 3, compact: true, mobileLow: true, economy: false });
  assert.equal(lowPhone.cap, 1.5);
  assert.equal(lowPhone.floor, 1.25);

  const dpr1Phone = computeDprPolicy({ devicePixelRatio: 1, compact: true, mobileLow: false, economy: false });
  assert.equal(dpr1Phone.cap, 1);
  assert.equal(dpr1Phone.floor, 1);

  const econ = computeDprPolicy({ devicePixelRatio: 3, compact: true, mobileLow: true, economy: true });
  assert.ok(econ.cap < 1 && econ.motion >= 0.6 && econ.motion < econ.cap);

  // 拖动降 1.25、停手 150ms 内恢复至 2.0，且期间最多 2 次离散变化（无逐帧 setSize 风暴）
  const gov = createDprGovernor({ devicePixelRatio: 3, compact: true, mobileLow: false, economy: false });
  assert.equal(gov.dpr, 2);
  let res = gov.evaluate(100, { interacting: true, panoReady: false });
  assert.equal(res.changed, true);
  assert.equal(res.dpr, 1.25);
  // 连续拖动帧不重复触发 resize
  for (let t = 116; t <= 260; t += 16) {
    assert.equal(gov.evaluate(t, { interacting: true, panoReady: false }).changed, false);
  }
  // 停手后 150ms 内平滑恢复至 2.0，统计重分配次数 <= 2
  let resizeCount = 0;
  for (let t = 276; t <= 410; t += 16) {
    res = gov.evaluate(t, { interacting: false, panoReady: false });
    if (res.changed) resizeCount++;
  }
  assert.equal(gov.dpr, 2);
  assert.ok(resizeCount >= 1 && resizeCount <= 2, `期望 1~2 次离散恢复，实际 ${resizeCount}`);

  // EMA 高负载自适应降档到 1.25，绝不低于 1
  let tNow = 1000;
  for (let i = 0; i < 400; i++) {
    tNow += 40;
    gov.recordFrame(40, tNow, { interacting: false });
  }
  assert.equal(gov.governed, 1.25);
  assert.ok(gov.governed >= 1.25 && gov.governed <= 2);

  // EMA 恢复流畅后回升至 2.0
  for (let i = 0; i < 600; i++) {
    tNow += 16;
    const ev = gov.evaluate(tNow, { interacting: false });
    if (ev.changed) { /* 模拟应用到渲染器 */ }
    gov.recordFrame(12, tNow, { interacting: false });
  }
  assert.equal(gov.governed, 2);
});

test('手机抗锯齿、贴图统一各向异性 min(8,max)、毛玻璃降载、天气 DPR 协调与去 30ms 节流', async () => {
  const fs = await import('node:fs');
  const { setMaxTextureAnisotropy, getMaxTextureAnisotropy } = await import('../src/stage-textures.js');
  const { detailMap } = await import('../src/detail-materials.js');
  const { polarTexture } = await import('../src/polar-detail-v6.js');
  const { earthTexture } = await import('../src/ship-detail-v6.js');
  const { coordinateWeatherDpr } = await import('../src/weather.js');

  const dTex = detailMap('snow-color', 1, true);
  const pTex = polarTexture('spruce-far-v15', true, 1);
  const sTex = earthTexture();
  assert.equal(setMaxTextureAnisotropy(16), 8);
  assert.equal(getMaxTextureAnisotropy(), 8);
  assert.equal(dTex.anisotropy, 8);
  assert.equal(pTex.anisotropy, 8);
  assert.equal(sTex.anisotropy, 8);
  assert.equal(setMaxTextureAnisotropy(4), 4);
  assert.equal(dTex.anisotropy, 4);
  assert.equal(pTex.anisotropy, 4);
  assert.equal(sTex.anisotropy, 4);
  setMaxTextureAnisotropy(8);

  const stage = fs.readFileSync(new URL('../src/stage3d.js', import.meta.url), 'utf8');
  const worker = fs.readFileSync(new URL('../src/stage-worker.js', import.meta.url), 'utf8');
  assert.ok(stage.includes('antialias: wantAntialias') && worker.includes('antialias: wantAntialias'));
  assert.ok(!stage.includes('now - lastRender < 30'));
  assert.ok(!stage.includes("prepareWorld('landscape').catch"));

  const mobileWeather = coordinateWeatherDpr({ width: 390, devicePixelRatio: 3, stageDpr: 2, stageActive: true, lowTier: false });
  assert.ok(mobileWeather.back <= 0.85 && mobileWeather.front <= 1.0);
  const mobileLowWeather = coordinateWeatherDpr({ width: 390, devicePixelRatio: 3, stageDpr: 1.5, stageActive: true, lowTier: true });
  assert.ok(mobileLowWeather.back <= 0.75 && mobileLowWeather.front <= 0.85);
  // 主画布拖拽降 1.25 时天气画布 DPR 不抖动重分配
  const duringDrag = coordinateWeatherDpr({ width: 390, devicePixelRatio: 3, stageDpr: 1.25, stageActive: true, lowTier: false });
  assert.deepEqual(duringDrag, mobileWeather);

  const css1 = fs.readFileSync(new URL('../src/app.css', import.meta.url), 'utf8');
  const css2 = fs.readFileSync(new URL('../src/app2.css', import.meta.url), 'utf8');
  const bundle = fs.readFileSync(new URL('../src/app.bundle.css', import.meta.url), 'utf8');
  assert.equal(bundle, css1 + css2, 'app.bundle.css 与 app.css + app2.css 保持一致');
  // 确认移动端媒体查询内无 >8px 模糊
  const mobileBlocks = [...css2.matchAll(/@media\s*\(max-width:1099px\)\{([\s\S]*?)\n\s*\}/g)].map(m => m[1]).join('\n');
  for (const m of mobileBlocks.matchAll(/blur\((\d+(?:\.\d+)?)px\)/g)) {
    assert.ok(Number(m[1]) <= 8, `移动端毛玻璃模糊超 8px: ${m[0]}`);
  }
});

test('首开预构建门控：不抢首帧、稳定期与拖动/惯性帧，空闲后才放行', async () => {
  const fs = await import('node:fs');
  const { evaluatePrewarmGate } = await import('../src/cinematic.js');

  assert.equal(evaluatePrewarmGate({ now: 500, presentedFrames: 0, firstPresentedAt: Infinity }).allowed, false);
  assert.equal(evaluatePrewarmGate({ now: 1100, presentedFrames: 1, firstPresentedAt: 1000, urgent: true }).allowed, false);
  assert.equal(evaluatePrewarmGate({ now: 1350, presentedFrames: 3, firstPresentedAt: 1000, urgent: false }).allowed, false);
  assert.equal(evaluatePrewarmGate({ now: 1350, presentedFrames: 3, firstPresentedAt: 1000, urgent: true }).allowed, true);
  assert.equal(evaluatePrewarmGate({ now: 2600, presentedFrames: 12, firstPresentedAt: 1000, compact: true, busy: true }).allowed, false);
  assert.equal(evaluatePrewarmGate({ now: 2600, presentedFrames: 12, firstPresentedAt: 1000, compact: true, busy: false }).allowed, true);
  assert.equal(evaluatePrewarmGate({ now: 2600, presentedFrames: 1, firstPresentedAt: 1000, reduced: true, busy: false }).allowed, true);

  const stage = fs.readFileSync(new URL('../src/stage3d.js', import.meta.url), 'utf8');
  assert.ok(stage.includes('evaluatePrewarmGate('));
  assert.ok(stage.includes('deferPrewarmForMotion('));
  assert.ok(stage.includes('background ? (compact ? 4 : 6) : baseBudget'));
  assert.ok(stage.includes('while (!stale() && !REDUCED && presentedFrames < 2)'));
});

test('四场景连点竞态守卫与无残留黑屏：单调令牌、握手补同步与单场景可见', async () => {
  const fs = await import('node:fs');
  const { createSwitchRaceGuard } = await import('../src/cinematic.js');

  const guard = createSwitchRaceGuard('spaceship', 0);
  assert.equal(guard.accept('aurora', 1), true);
  assert.equal(guard.accept('landscape', 2), true);
  assert.equal(guard.accept('tower', 3), true);
  assert.equal(guard.accept('spaceship', 4), true);
  assert.equal(guard.accept('aurora', 2), false, '旧令牌不能倒灌');
  assert.equal(guard.markPresented('tower', 3), false, '迟到旧场景不能上屏');
  assert.equal(guard.needsSync('spaceship', 4), true);
  assert.equal(guard.markPresented('spaceship', 4), true);
  assert.equal(guard.needsSync('spaceship', 4), false);

  const stage = fs.readFileSync(new URL('../src/stage3d.js', import.meta.url), 'utf8');
  const host = fs.readFileSync(new URL('../src/stage-host.js', import.meta.url), 'utf8');
  const worker = fs.readFileSync(new URL('../src/stage-worker.js', import.meta.url), 'utf8');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(stage.includes('function syncWorldVisibility('));
  assert.ok(stage.includes('webglcontextlost') && stage.includes('webglcontextrestored'));
  assert.ok(host.includes('latestWorld !== sentWorld || latestToken > sentToken'));
  assert.ok(worker.includes('incomingToken >= prevToken'));
  assert.ok(html.includes('pendingSwitches.clear()') && html.includes('presentedToken !== switchToken'));
});

test('真机卡顿治理回归：快速自适应降级、非MSAA等效RT、GPU静态粒子、分帧贴图上传、真延后地图、触屏去毛玻璃与帧探针', async () => {
  const fs = await import('node:fs');
  const { createDprGovernor, createFrameProbe } = await import('../src/cinematic.js');
  const { snowfall, streakField, tickSnow } = await import('../src/stage-helpers.js');
  const { shipStars } = await import('../src/ship-detail-v6.js');
  const { configureTextureUpload, drainTextureUploads, pendingTextureUploadCount } = await import('../src/stage-textures.js');
  const { coordinateWeatherDpr } = await import('../src/weather.js');

  // 1) 帧预算快降级 + MSAA 等效关闭 + 粒子降频 + 阶跃恢复
  const gov = createDprGovernor({ devicePixelRatio: 3, compact: true, mobileLow: false, economy: false });
  assert.equal(gov.msaaBypass, false);
  assert.equal(gov.particleStride, 1);
  // 连续 4 个慢帧 (<500ms) 即触发快速降档，不再空等 20 帧 + 1.2s
  let t = 500;
  let dropped = false;
  for (let i = 0; i < 6; i++) {
    t += 42;
    const r = gov.recordFrame(42, t, { interacting: false, renderMs: 36 });
    if (r.changed) { dropped = true; break; }
  }
  assert.equal(dropped, true, '连续慢帧应在 6 帧内快速降档');
  assert.ok(gov.governed < 2 && gov.qualityStep >= 1);
  const evLag = gov.evaluate(t + 16, { interacting: false, panoReady: false });
  assert.equal(evLag.msaaBypass, true, '卡顿降档时手机启用非 MSAA 等效快速通道');
  assert.ok(evLag.particleStride >= 2, '卡顿降档时同步降低次级粒子 CPU 更新频率');
  // 恢复流畅后逐步阶跃回满清晰度并重新开启原生 MSAA
  for (let i = 0; i < 400; i++) {
    t += 16;
    gov.evaluate(t, { interacting: false, panoReady: false });
    gov.recordFrame(12, t, { interacting: false, renderMs: 8 });
  }
  const evRestored = gov.evaluate(t + 16, { interacting: false, panoReady: false });
  assert.equal(gov.governed, 2);
  assert.equal(gov.qualityStep, 0);
  assert.equal(evRestored.msaaBypass, false, '静止流畅恢复原生 MSAA 清晰度');
  assert.equal(evRestored.particleStride, 1);

  // 2) 零分配帧计时探针：fps / p95 / longtask
  const probe = createFrameProbe({ windowSize: 20, longTaskThresholdMs: 50 });
  for (let i = 0; i < 18; i++) probe.record(16);
  probe.record(62);
  probe.record(84);
  probe.addLongTasks(3);
  const snap = probe.snapshot();
  assert.ok(snap.fps > 30 && snap.fps <= 65);
  assert.ok(snap.p95 >= 62);
  assert.equal(snap.longtask, 3, 'PerformanceObserver long tasks');
  assert.equal(snap.longFrames, 2, 'long renderer frame intervals');

  // 3) 静态 Points GPU 动画：飘雪与流线零每帧 CPU 重传，飞船保留 38000 颗星且零 discard/exp
  const snow = snowfall(1200, 46, 26, -48, 54);
  assert.equal(snow.userData.gpuAnimated, true);
  assert.equal(snow.userData.base, undefined);
  const posAttr = snow.geometry.attributes.position;
  const vBefore = posAttr.version;
  tickSnow(snow, 3.5, 0.05);
  assert.equal(posAttr.version, vBefore, 'tickSnow 不得每帧触发 position 缓冲重上传');
  assert.ok(snow.material.uniforms.uFall.value > 0 && snow.material.uniforms.uSnowTime.value === 3.5);

  const streaks = streakField([{ x: 0, y: 1, z: -10, color: '#dde6ea' }]);
  assert.equal(streaks.userData.gpuAnimated, true);
  assert.ok('uTravel' in streaks.material.uniforms);

  const stars38k = shipStars(38000, 100, ['#ffffff', '#e2d5ba', '#cfe6ff', '#ffd9a8'], 0.042);
  assert.equal(stars38k.geometry.attributes.position.count, 38000);
  assert.equal(stars38k.userData.splatCount, 38000);
  assert.equal(stars38k.userData.gpuAnimated, true);
  assert.ok(!stars38k.material.fragmentShader.includes('discard'));
  assert.ok(!stars38k.material.fragmentShader.includes('exp('));

  // 4) 分帧贴图上传队列配置可用
  configureTextureUpload({ maxPerFrame: 1, isBusy: () => false, managed: true });
  assert.equal(typeof drainTextureUploads, 'function');
  assert.equal(typeof pendingTextureUploadCount, 'function');

  // 5) 天气 DPR 进一步压低且拖动不抖动
  const wMob = coordinateWeatherDpr({ width: 390, devicePixelRatio: 3, stageDpr: 2, stageActive: true, lowTier: false });
  assert.ok(wMob.back <= 0.75 && wMob.front <= 0.85);

  // 6) 静态源码守卫：无每帧刷 DOM/双 rAF、分片预编译、真延后地图、will-change 慎用、触屏去大面积毛玻璃
  const stage = fs.readFileSync(new URL('../src/stage3d.js', import.meta.url), 'utf8');
  const worker = fs.readFileSync(new URL('../src/stage-worker.js', import.meta.url), 'utf8');
  const host = fs.readFileSync(new URL('../src/stage-host.js', import.meta.url), 'utf8');
  const app = fs.readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  const weather = fs.readFileSync(new URL('../src/weather.js', import.meta.url), 'utf8');
  const css1 = fs.readFileSync(new URL('../src/app.css', import.meta.url), 'utf8');
  const css2 = fs.readFileSync(new URL('../src/app2.css', import.meta.url), 'utf8');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

  assert.ok(stage.includes('ensureFastPass') && stage.includes('isXRRenderTarget = true'));
  assert.ok(stage.includes('precompileWorldSliced') && stage.includes('drainTextureUploads'));
  assert.ok(stage.includes('function flushStatus(') && stage.includes("writeStatus('p95'"));
  assert.ok(stage.includes('getFastHitTargets'));
  assert.ok(!worker.includes('function publish()'), 'Worker 取消重复第二条 rAF 循环');
  assert.ok(worker.includes('onStatusFlush'));
  assert.ok(host.includes("supported.includes('longtask')"));
  assert.ok(!app.includes('userScrolled'), '地图加载不再要求用户滚动');
  assert.ok(app.includes('静态底图先行 · 实时底图随后连接') && app.includes('showStaticMap(state.probeData?.shop?.lng'));
  assert.ok(app.includes("document.body.classList.contains('scene-peek')"), 'peek 退出补触发地图');
  assert.ok(weather.includes('ensureMilkyLayer') && weather.includes('document.hidden || back.style.display'));
  assert.ok(!css1.includes('.map-shell{transform-style:preserve-3d;will-change:transform}'));
  assert.ok(css1.includes('.map-shell.orbiting{transition:none;will-change:transform}'));
  assert.ok(css2.includes('@media (pointer:coarse)') && css2.includes('body.touch header,body.touch .panel'));
  assert.ok(!css1.includes('blur(26px)') && !css1.includes('blur(24px)') && !css1.includes('blur(22px)') && !css1.includes('blur(20px)'));
  assert.ok(html.includes('get fps()') && html.includes('get p95()') && html.includes('get longtask()'));
});
