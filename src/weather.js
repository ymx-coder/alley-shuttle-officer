// 情境氛围层：点哪个天气按钮，整页就进入哪种天气。
// 远景保持密集，近景粒子克制并压淡：
// 只有少量细粒从面板前飘过留裸眼纵深，绝不糊字、不糊地图。
// 鼠标或手指移动时三层按不同幅度错开。纯装饰，不参与决策。
// 声音全部用 WebAudio 现场合成，没有音频文件；只在用户点按钮后启动。

const REDUCED = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const TAU = Math.PI * 2;
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

function makeSprite(size, stops) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [at, color] of stops) grad.addColorStop(at, color);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

function makeSnowflakeSprite() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.translate(32, 32);
  ctx.strokeStyle = 'rgba(245,251,255,.95)';
  ctx.lineWidth = 3.6;
  ctx.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    ctx.rotate(TAU / 6);
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(0, -27);
    ctx.moveTo(0, -14); ctx.lineTo(-6, -20);
    ctx.moveTo(0, -14); ctx.lineTo(6, -20);
    ctx.moveTo(0, -21); ctx.lineTo(-4, -26);
    ctx.moveTo(0, -21); ctx.lineTo(4, -26);
    ctx.stroke();
  }
  return canvas;
}

// 协调天气画布与主 WebGL 舞台画布的 DPR：
// 主画布在手机端已跑 1.25~2.0 高清，天气氛围层为柔和雨雪/云雾叠加，绝不重复铺高清双倍像素，
// 手机端主舞台启用时后景 0.65~0.75、前景 0.75~0.85；桌面有 3D 舞台时封顶 1.0。
export function coordinateWeatherDpr({ width = 1280, devicePixelRatio = 1, stageDpr = 0, stageActive = false, lowTier = false } = {}) {
  const nativeDpr = Math.max(1, Number(devicePixelRatio) || 1);
  const mobile = width < 1100;
  const activeStageDpr = Number(stageDpr) || 0;
  const hasStage = Boolean(stageActive) || activeStageDpr > 0;
  if (mobile) {
    // 主 3D 画布硬件档常驻 1.25~2.0 高清，天气画布稳定协调在后景 0.65~0.75 / 前景 0.75~0.85，
    // 既显著降低双全屏填充率，也不会因主画布拖拽降档(1.25<->2.0)触发天气画布反复重分配。
    if (activeStageDpr >= 1.25 || hasStage || lowTier) {
      const back = Math.min(nativeDpr, lowTier ? 0.65 : 0.75);
      const front = Math.min(nativeDpr, lowTier ? 0.75 : 0.85);
      return { back, front };
    }
    const base = Math.min(nativeDpr, 0.9);
    return { back: base, front: base };
  }
  const desktopCap = hasStage ? 1.0 : 1.25;
  const dpr = Math.min(nativeDpr, desktopCap);
  return { back: dpr, front: dpr };
}

export function initWeatherFx() {
  const back = document.createElement('canvas');
  back.id = 'weatherBackCanvas';
  const front = document.createElement('canvas');
  front.id = 'weatherCanvas';
  for (const c of [back, front]) {
    c.setAttribute('aria-hidden', 'true');
    document.body.appendChild(c);
  }
  const getStageCanvas = () => document.getElementById?.('stageCanvas') || document.querySelector?.('#stageCanvas');
  const getActiveWorld = () => String(
    document.body?.dataset?.world || getStageCanvas()?.dataset?.visualWorld || getStageCanvas()?.dataset?.world || ''
  ).toLowerCase();
  const bctx = back.getContext('2d');
  const fctx = front.getContext('2d');

  const sprites = {
    snowflake: makeSnowflakeSprite(),
    soft: makeSprite(64, [[0, 'rgba(255,255,255,1)'], [0.35, 'rgba(255,255,255,.72)'], [1, 'rgba(255,255,255,0)']]),
    warm: makeSprite(64, [[0, 'rgba(255,238,196,1)'], [0.4, 'rgba(255,196,110,.55)'], [1, 'rgba(255,170,70,0)']]),
    cloud: makeSprite(256, [[0, 'rgba(226,232,240,.88)'], [0.45, 'rgba(148,163,184,.52)'], [0.78, 'rgba(71,85,105,.20)'], [1, 'rgba(51,65,85,0)']]),
    darkCloud: makeSprite(256, [[0, 'rgba(100,116,139,.92)'], [0.5, 'rgba(51,65,85,.58)'], [1, 'rgba(15,23,42,0)']]),
    drop: makeSprite(96, [[0, 'rgba(220,242,255,.10)'], [0.62, 'rgba(186,230,253,.16)'], [0.86, 'rgba(224,242,254,.52)'], [1, 'rgba(224,242,254,0)']])
  };

  const previousBack = document.createElement('canvas');
  const previousBackCtx = previousBack.getContext('2d');
  const transitionMs = 380;
  let transitionStarted = 0;
  let transitioning = false;

  let scene = 'day';
  let raf = 0;
  let w = 0;
  let h = 0;
  let backDpr = 1;
  let frontDpr = 1;
  let lowTier = false;
  let quality = 1;
  let slowFrames = 0;
  let fastFrames = 0;
  let qualityChangedAt = 0;
  let pointerX = 0;
  let pointerY = 0;
  let viewX = 0;
  let viewY = 0;
  let rain = [];
  let snow = [];
  let clouds = [];
  let motes = [];
  let stars = [];
  let splashes = [];
  let lensDrops = [];
  let meteors = [];
  let nextMeteor = 0;
  let bolt = null;
  let nextBolt = 0;
  const auditFx = typeof location !== 'undefined' && new URLSearchParams(location.search).get('audit') === '1';
  let milky = [];
  let milkyLayer = null;
  let milkyDirty = true;
  let yieldUntil = 0;
  let lastDraw = 0;
  let effectiveQuality = 1;

  // 近层门槛抬高：只有约一成半细粒在文字前，其余全在面板后。
  const FRONT_Z = 1.02;
  const frontAlpha = (a) => a * (w <= 1099 ? 0.78 : 0.72);

  // z 越大离镜头越近：略大、更快，视差也越明显；尺寸有硬上限。
  function depth() {
    const r = Math.random();
    if (r < 0.32) return rnd(0.16, 0.4);
    if (r < 0.68) return rnd(0.42, 0.72);
    return rnd(0.74, 1.3);
  }

  function seed() {
    const area = (w * h) / 10000;
    const scale = Math.min(1.35, Math.max(0.72, area / 130));
    const count = (base, cap) => Math.round(Math.min(cap, base * scale));

    rain = Array.from({ length: Math.max(3800, count(3800, 4800)) }, () => {
      const z = depth();
      return {
        x: rnd(-80, w + 80), y: rnd(-h, h), z,
        len: (9 + z * 20) * rnd(0.75, 1.2),
        speed: 520 + z * 980,
        drift: 55 + z * 150,
        width: 0.4 + z * 0.65,
        alpha: 0.15 + z * 0.30
      };
    });
    snow = Array.from({ length: Math.max(5200, count(5200, 6400)) }, () => {
      const z = depth();
      return {
        x: rnd(-40, w + 40), y: rnd(-h * 0.3, h), z,
        r: z < 0.42 ? rnd(0.8, 1.7) : z < 0.85 ? rnd(4, 7) : rnd(7, 14),
        flake: z >= 0.42 && Math.random() < (z > FRONT_Z ? 0.38 : 0.6),
        rotation: rnd(0, TAU), spin: rnd(-0.8, 0.8),
        speed: 24 + z * 105,
        sway: rnd(0.35, 1.7), phase: rnd(0, TAU),
        alpha: 0.42 + z * 0.42
      };
    });
    clouds = Array.from({ length: 62 }, (_, i) => {
      const z = i < 20 ? rnd(0.18, 0.45) : i < 44 ? rnd(0.48, 0.8) : rnd(0.84, 1.25);
      return {
        x: rnd(-w * 0.35, w * 1.15), y: rnd(-h * 0.18, h * 1.02), z,
        rx: (105 + z * 210) * rnd(0.75, 1.2),
        ry: (24 + z * 48) * rnd(0.75, 1.15),
        speed: 5 + z * 34,
        alpha: 0.14 + z * 0.24,
        dark: Math.random() < 0.58
      };
    });
    motes = Array.from({ length: count(2000, 2500) }, () => {
      const z = depth();
      return {
        x: rnd(0, w), y: rnd(0, h), z,
        r: (0.42 + z * 1.05) * rnd(0.6, 1.15),
        speed: 5 + z * 34, phase: rnd(0, TAU),
        alpha: 0.24 + z * 0.40
      };
    });
    stars = Array.from({ length: count(2500, 3100) }, () => {
      const z = depth();
      return {
        x: rnd(0, w), y: Math.pow(Math.random(), 1.12) * h, z,
        r: (0.34 + z * 0.9) * rnd(0.6, 1.2),
        phase: rnd(0, TAU), tw: rnd(0.5, 2.8),
        warm: Math.random() < 0.28
      };
    });
    splashes = [];
    lensDrops = Array.from({ length: w <= 1099 ? 12 : 20 }, () => ({
      x: rnd(0, w), y: rnd(0, h), r: rnd(4, 13), life: rnd(0, 1), speed: rnd(0.025, 0.08)
    }));
    meteors = [];
    milky = Array.from({ length: 420 }, (_, i) => ({
      x: Math.sin(i * 12.9898) * 0.62, y: Math.sin(i * 78.233) * 0.075,
      rx: rnd(5, 16), ry: rnd(2, 6)
    }));
  }

  let stageSynced = false;
  function syncWeatherBackingStore() {
    const stageCanvas = getStageCanvas();
    const stageDpr = Number(stageCanvas?.dataset?.renderDpr) || 0;
    const stageActive = Boolean(window.__alleyStage || stageDpr > 0);
    if (stageActive) stageSynced = true;
    const next = coordinateWeatherDpr({
      width: w,
      devicePixelRatio: window.devicePixelRatio || 1,
      stageDpr,
      stageActive,
      lowTier
    });
    const nextBackW = Math.max(1, Math.round(w * next.back));
    const nextBackH = Math.max(1, Math.round(h * next.back));
    const nextFrontW = Math.max(1, Math.round(w * next.front));
    const nextFrontH = Math.max(1, Math.round(h * next.front));
    const changed = back.width !== nextBackW || back.height !== nextBackH
      || front.width !== nextFrontW || front.height !== nextFrontH;
    backDpr = next.back;
    frontDpr = next.front;
    if (changed) {
      back.width = nextBackW;
      back.height = nextBackH;
      bctx.setTransform(backDpr, 0, 0, backDpr, 0, 0);
      front.width = nextFrontW;
      front.height = nextFrontH;
      fctx.setTransform(frontDpr, 0, 0, frontDpr, 0, 0);
      previousBack.width = back.width;
      previousBack.height = back.height;
    }
    if (back.dataset) back.dataset.weatherDpr = `${backDpr.toFixed(2)}/${frontDpr.toFixed(2)}`;
    return changed;
  }

  function resize() {
    w = window.innerWidth;
    h = window.innerHeight;
    lowTier = w < 1100 && (
      (typeof navigator !== 'undefined' && navigator.deviceMemory && navigator.deviceMemory <= 4) ||
      (typeof navigator !== 'undefined' && navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4) ||
      Boolean(typeof navigator !== 'undefined' && navigator.connection?.saveData)
    );
    const baseQuality = w < 1100 ? (lowTier ? 0.5 : 0.68) : 1;
    if (quality === 1 || quality > baseQuality) quality = baseQuality;
    syncWeatherBackingStore();
    transitioning = false;
    milkyDirty = true;
    seed();
  }

  function offset(z) {
    return {
      x: viewX * (4 + z * 34),
      y: viewY * (3 + z * 22)
    };
  }

  function drawSprite(ctx, sprite, x, y, rx, ry, alpha) {
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.drawImage(sprite, x - rx, y - ry, rx * 2, ry * 2);
    ctx.globalAlpha = 1;
  }

  function wash(ctx, stops) {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    for (const [at, color] of stops) g.addColorStop(at, color);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }

  function drawRain(dt, t) {
    wash(bctx, [[0, 'rgba(15,35,58,.34)'], [0.55, 'rgba(20,48,72,.18)'], [1, 'rgba(8,20,34,.30)']]);
    const active = Math.floor(rain.length * effectiveQuality);
    if (auditFx) back.dataset.rain = String(active);
    for (let i = 0; i < active; i++) {
      const d = rain[i];
      d.y += d.speed * dt;
      d.x -= d.drift * dt;
      if (d.y > h + 50) {
        if (d.z > 0.72 && splashes.length < 220 && Math.random() < 0.65) {
          splashes.push({ x: d.x, y: rnd(h * 0.55, h - 6), r: 1, max: rnd(7, 18), life: 0 });
        }
        d.y = rnd(-90, -20);
        d.x = rnd(0, w + 160);
      }
      if (d.x < -90) d.x = w + 60;
    }
    // 按透明度分 6 档批量描边：3800 条雨丝只描 12 次，画面不变、主线程大减负。
    for (const pass of [0, 1]) {
      const ctx = pass ? fctx : bctx;
      ctx.lineCap = 'round';
      for (let b = 0; b < 6; b++) {
        const a = 0.15 + (b + 0.5) / 6 * 0.42;
        ctx.strokeStyle = `rgba(214,236,255,${pass ? frontAlpha(a) : a})`;
        ctx.lineWidth = 0.45 + b * 0.16;
        ctx.beginPath();
        for (let i = 0; i < active; i++) {
          const d = rain[i];
          if ((d.z > FRONT_Z) !== Boolean(pass)) continue;
          if (Math.min(5, (d.z * 4.2) | 0) !== b) continue;
          const x = d.x + viewX * (4 + d.z * 34);
          const y = d.y + viewY * (3 + d.z * 22);
          ctx.moveTo(x, y);
          ctx.lineTo(x - d.len * 0.16, y + d.len);
        }
        ctx.stroke();
      }
    }
    fctx.lineWidth = 1.1;
    for (let i = splashes.length - 1; i >= 0; i--) {
      const sp = splashes[i];
      sp.life += dt * 1.9;
      sp.r = 1 + sp.max * sp.life;
      const a = Math.max(0, frontAlpha(0.28) * (1 - sp.life));
      fctx.strokeStyle = `rgba(191,219,254,${a})`;
      fctx.beginPath();
      fctx.ellipse(sp.x, sp.y, sp.r, sp.r * 0.24, 0, 0, TAU);
      fctx.stroke();
      if (sp.life >= 1) splashes.splice(i, 1);
    }
    for (const d of lensDrops) {
      d.life += dt * d.speed;
      if (d.life > 1) {
        d.x = rnd(0, w); d.y = rnd(-30, h * 0.55); d.r = rnd(4, 14); d.life = 0;
      }
      const y = d.y + d.life * h * 0.42;
      const a = Math.sin(Math.min(1, d.life) * Math.PI) * frontAlpha(0.26);
      drawSprite(fctx, sprites.drop, d.x + viewX * 18, y, d.r, d.r * 1.18, a);
    }
    drawBolt(t);
  }


  // 雨天闪电：分叉电光 + 整屏照亮，频率克制（4–9 秒一次，双闪）
  function makeBolt() {
    const x0 = rnd(w * 0.12, w * 0.88);
    const pts = [[x0, -10]];
    let x = x0, y = -10;
    while (y < h * rnd(0.55, 0.85)) { y += rnd(26, 58); x += rnd(-34, 34); pts.push([x, y]); }
    const branches = [];
    for (let i = 2; i < pts.length - 1; i += 2) {
      if (Math.random() < 0.55) {
        const bp = [pts[i]]; let bx = pts[i][0], by = pts[i][1];
        const dir = Math.random() < 0.5 ? -1 : 1;
        for (let j = 0; j < 4; j++) { bx += dir * rnd(14, 42); by += rnd(16, 40); bp.push([bx, by]); }
        branches.push(bp);
      }
    }
    return { pts, branches, at: performance.now() / 1000 };
  }
  function drawBolt(t) {
    if (t >= nextBolt) { bolt = makeBolt(); nextBolt = t + rnd(4, 9); if (auditFx) back.dataset.boltAt = String(t); }
    if (!bolt) return;
    const age = t - bolt.at;
    if (age > 0.55) { bolt = null; return; }
    // 双闪包络：主闪 + 回闪
    const env = Math.max(Math.exp(-age * 14), age > 0.16 ? Math.exp(-(age - 0.16) * 11) * 0.75 : 0);
    bctx.fillStyle = `rgba(214,230,255,${0.34 * env})`;
    bctx.fillRect(0, 0, w, h);
    fctx.fillStyle = `rgba(230,240,255,${0.10 * env})`;
    fctx.fillRect(0, 0, w, h);
    const stroke = (pts, width, alpha) => {
      bctx.strokeStyle = `rgba(240,248,255,${alpha * env})`;
      bctx.lineWidth = width; bctx.lineCap = 'round'; bctx.lineJoin = 'round';
      bctx.beginPath(); bctx.moveTo(pts[0][0], pts[0][1]);
      for (const [x, y] of pts.slice(1)) bctx.lineTo(x, y);
      bctx.stroke();
    };
    stroke(bolt.pts, 7, 0.28); stroke(bolt.pts, 2.6, 0.95);
    for (const bp of bolt.branches) { stroke(bp, 3.4, 0.20); stroke(bp, 1.3, 0.8); }
    if (auditFx) back.dataset.boltEnv = env.toFixed(3);
  }

  function drawSnow(dt, t) {
    wash(bctx, [[0, 'rgba(71,105,140,.28)'], [0.6, 'rgba(148,184,214,.12)'], [1, 'rgba(226,240,252,.20)']]);
    const active = Math.floor(snow.length * effectiveQuality);
    if (auditFx) back.dataset.snow = String(active);
    for (let i = 0; i < active; i++) {
      const f = snow[i];
      f.y += f.speed * dt;
      f.x += Math.sin(t * 0.7 + f.phase) * dt * (3 + f.z * 12);
      if (f.y > h + 18) { f.y = rnd(-50, -8); f.x = rnd(-30, w + 30); }
    }
    for (const pass of [0, 1]) {
      const ctx = pass ? fctx : bctx;
      ctx.fillStyle = `rgba(255,255,255,${pass ? frontAlpha(0.65) : 0.68})`;
      ctx.beginPath();
      for (let i = 0; i < active; i++) {
        const f = snow[i];
        if (f.flake || (f.z > FRONT_Z) !== Boolean(pass)) continue;
        const x = f.x + Math.sin(t * f.sway + f.phase) * (5 + f.z * 24) + viewX * (4 + f.z * 34);
        const y = f.y + viewY * (3 + f.z * 22);
        const r = Math.min(2.6, f.r * 0.42);
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, TAU);
      }
      ctx.fill();
      for (let i = 0; i < active; i++) {
        const f = snow[i];
        if (!f.flake || (f.z > FRONT_Z) !== Boolean(pass)) continue;
        const x = f.x + Math.sin(t * f.sway + f.phase) * (5 + f.z * 24) + viewX * (4 + f.z * 34);
        const y = f.y + viewY * (3 + f.z * 22);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(f.rotation + t * f.spin);
        ctx.globalAlpha = pass ? frontAlpha(f.alpha * 0.9) : Math.min(1, f.alpha + 0.12);
        ctx.drawImage(sprites.snowflake, -f.r, -f.r, f.r * 2, f.r * 2);
        ctx.restore();
      }
    }
    const g = fctx.createLinearGradient(0, h - 92, 0, h);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(1, 'rgba(248,252,255,.18)');
    fctx.fillStyle = g;
    fctx.beginPath();
    fctx.moveTo(0, h);
    for (let x = 0; x <= w; x += 36) {
      fctx.lineTo(x, h - 22 - Math.sin(x * 0.012 + 1.7) * 13 - Math.sin(x * 0.031) * 5);
    }
    fctx.lineTo(w, h);
    fctx.closePath();
    fctx.fill();
  }

  function drawCloudy(dt, t) {
    wash(bctx, [[0, 'rgba(82,92,104,.34)'], [0.52, 'rgba(128,138,150,.20)'], [1, 'rgba(70,80,92,.30)']]); // 灰蒙蒙：整体灰雾压色，景仍可见
    const activeClouds = Math.max(18, Math.round(clouds.length * effectiveQuality));
    const layers = w < 1100 ? 3 : 4;
    for (const pass of [0, 1]) {
      const ctx = pass ? fctx : bctx;
      for (let idx = 0; idx < activeClouds; idx++) {
        const c = clouds[idx];
        if ((c.z > FRONT_Z) !== Boolean(pass)) continue;
        const o = offset(c.z);
        const bob = Math.sin(t * 0.22 + c.x * 0.004) * (2 + c.z * 7);
        // 一团云由几层错开的软边叠出来，不是一张椭圆贴图。
        for (let k = 0; k < layers; k++) {
          const spread = (k - 1.5) * c.rx * 0.34;
          const lift = Math.sin(k * 1.7 + c.z * 4) * c.ry * 0.34;
          drawSprite(
            ctx,
            c.dark ? sprites.darkCloud : sprites.cloud,
            c.x + spread + o.x,
            c.y + lift + bob + o.y,
            c.rx * (0.58 + k * 0.09),
            c.ry * (1.25 - k * 0.1),
            c.alpha * (pass ? 0.14 : 0.52)
          );
        }
        c.x += c.speed * dt;
        if (c.x - c.rx * 1.7 > w) {
          c.x = -c.rx * 1.7;
          c.y = rnd(-h * 0.18, h * 1.02);
        }
      }
    }
    // 低处雾带横着推过去，阴天也有流动感。
    const fogBands = Math.max(6, Math.round(16 * effectiveQuality));
    for (let i = 0; i < fogBands; i++) {
      const y = h * (0.16 + i * 0.055) + Math.sin(t * 0.35 + i) * 8;
      const x = ((t * (14 + i * 7) + i * w * 0.37) % (w * 1.7)) - w * 0.35;
      drawSprite(fctx, sprites.cloud, x, y, w * 0.52, 34 + i * 4, 0.042);
    }
  }

  function drawDay(dt, t) {
    const activeWorld = getActiveWorld();
    const isTower = activeWorld === 'tower';
    const isSpaceship = activeWorld === 'spaceship';
    const isLandscape = activeWorld === 'landscape';
    const sunX = w * 0.86 + viewX * -12;
    const sunY = h * 0.1 + viewY * -8;

    // 按场景特性精细收束晴天日光：
    // - landscape（千里江山图）：彻底去除硬边假圆盘与刺眼蓝橙洗屏，改为极柔和绢色天光晕染；
    // - tower：保留深蓝夜空与金青/蓝紫霓虹，绝不被橙黄暖雾洗成粉灰；
    // - spaceship：保留 38000 深空星空可见度，轨道星芒柔边微晕，不绘硬圆盘。
    if (isLandscape) {
      wash(bctx, [[0, 'rgba(236,225,196,.08)'], [0.45, 'rgba(242,226,188,.05)'], [1, 'rgba(234,220,190,.03)']]);
      const rOuter = Math.max(w, h) * 0.28;
      const silkSun = bctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, rOuter);
      silkSun.addColorStop(0, 'rgba(255,246,222,.34)');
      silkSun.addColorStop(0.18, 'rgba(248,232,192,.22)');
      silkSun.addColorStop(0.46, 'rgba(236,214,168,.10)');
      silkSun.addColorStop(1, 'rgba(236,214,168,0)');
      bctx.fillStyle = silkSun;
      bctx.beginPath();
      bctx.arc(sunX, sunY, rOuter, 0, TAU);
      bctx.fill();
    } else if (!isTower && !isSpaceship) {
      wash(bctx, [[0, 'rgba(125,190,255,.30)'], [0.45, 'rgba(255,214,140,.16)'], [1, 'rgba(255,183,77,.20)']]); // 蓝天饱和 + 强日照
      drawSprite(bctx, sprites.warm, sunX, sunY, Math.max(w, h) * 0.34, Math.max(w, h) * 0.34, 0.55);
      bctx.save();
      bctx.translate(sunX, sunY);
      bctx.rotate(0.35); // 晴天光束静止，不再常驻旋转
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * TAU;
        const len = Math.max(w, h) * (i % 2 ? 0.34 : 0.52);
        const grad = bctx.createLinearGradient(0, 0, Math.cos(a) * len, Math.sin(a) * len);
        grad.addColorStop(0, 'rgba(255,224,160,.045)');
        grad.addColorStop(1, 'rgba(255,224,160,0)');
        bctx.strokeStyle = grad;
        bctx.lineWidth = i % 2 ? 3 : 7;
        bctx.beginPath();
        bctx.moveTo(Math.cos(a) * 34, Math.sin(a) * 34);
        bctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
        bctx.stroke();
      }
      bctx.restore();
      drawSprite(bctx, sprites.warm, sunX, sunY, 64, 64, 0.95);
      bctx.fillStyle = 'rgba(255,250,224,.96)';
      bctx.beginPath();
      bctx.arc(sunX, sunY, 24, 0, TAU);
      bctx.fill();
    } else if (isSpaceship) {
      // 飞船晴天：极克制柔边远景轨道恒星微晕（无硬边白圆盘），绝不吃掉 38000 星海
      const rHalo = Math.min(w, h) * 0.12;
      drawSprite(bctx, sprites.warm, sunX, sunY, rHalo, rHalo, 0.18);
      drawSprite(bctx, sprites.soft, sunX, sunY, 22, 22, 0.28);
    } else {
      // 复联大厦晴天：弱化暖光仅保留右上角极细微轮廓辉光，防止蓝紫夜空被洗成粉灰
      drawSprite(bctx, sprites.soft, sunX, sunY, 44, 44, 0.14);
    }

    const active = Math.floor(motes.length * effectiveQuality * (isTower ? 0.28 : isSpaceship ? 0.36 : isLandscape ? 0.32 : 1));
    const moteGain = isTower ? 0.34 : isSpaceship ? 0.42 : isLandscape ? 0.42 : 1;
    // 飞船晴天星尘仅限舷窗上空，绝不撒落到室内地板与礼盒上
    const moteMaxY = isSpaceship ? h * (w < h ? 0.36 : 0.46) : h + 20;
    for (let i = 0; i < active; i++) {
      const m = motes[i];
      m.y -= m.speed * dt;
      m.x += dt * (2 + m.z * 9);
      if (m.y < -16) { m.y = h + 16; m.x = rnd(0, w); }
      if (m.x > w + 20) m.x = -20;
    }
    for (const pass of [0, 1]) {
      const ctx = pass ? fctx : bctx;
      if (isSpaceship && pass === 1) continue;
      for (let b = 0; b < 5; b++) {
        const a = (0.14 + (b + 0.5) / 5 * 0.5) * moteGain;
        ctx.fillStyle = isTower
          ? `rgba(180,226,255,${pass ? frontAlpha(a) : a})`
          : `rgba(255,222,160,${pass ? frontAlpha(a) : a})`;
        ctx.beginPath();
        for (let i = 0; i < active; i++) {
          const m = motes[i];
          if (m.z > 1.0 || (m.z > FRONT_Z) !== Boolean(pass)) continue;
          const twinkle = 0.55 + 0.45 * Math.sin(t * 1.7 + m.phase);
          if (Math.min(4, (m.alpha * twinkle * 7) | 0) !== b) continue;
          const x = m.x + Math.sin(t * (0.45 + m.z) + m.phase) * (6 + m.z * 22) + viewX * (4 + m.z * 34);
          const y = m.y + Math.cos(t * 0.4 + m.phase) * 5 + viewY * (3 + m.z * 22);
          if (y > moteMaxY) continue;
          const r = m.r * 1.25;
          ctx.moveTo(x + r, y);
          ctx.arc(x, y, r, 0, TAU);
        }
        ctx.fill();
      }
      for (let i = 0; i < active; i++) {
        const m = motes[i];
        if (m.z <= 1.0 || (m.z > FRONT_Z) !== Boolean(pass)) continue;
        const x = m.x + Math.sin(t * (0.45 + m.z) + m.phase) * (6 + m.z * 22) + viewX * (4 + m.z * 34);
        const y = m.y + Math.cos(t * 0.4 + m.phase) * 5 + viewY * (3 + m.z * 22);
        if (y > moteMaxY) continue;
        const twinkle = 0.55 + 0.45 * Math.sin(t * 1.7 + m.phase);
        drawSprite(ctx, isTower ? sprites.soft : sprites.warm, x, y, m.r * 1.6, m.r * 1.6, (pass ? frontAlpha(m.alpha) : m.alpha) * twinkle * moteGain);
      }
    }
  }

  function ensureMilkyLayer() {
    if (!milkyLayer) milkyLayer = document.createElement('canvas');
    const mw = Math.max(1, Math.round(w * backDpr));
    const mh = Math.max(1, Math.round(h * backDpr));
    if (!milkyDirty && milkyLayer.width === mw && milkyLayer.height === mh) return milkyLayer;
    milkyLayer.width = mw;
    milkyLayer.height = mh;
    const mctx = milkyLayer.getContext('2d');
    if (mctx) {
      mctx.setTransform(backDpr, 0, 0, backDpr, 0, 0);
      mctx.clearRect(0, 0, w, h);
      mctx.save();
      mctx.translate(w * 0.5, h * 0.34);
      mctx.rotate(-0.42);
      for (const p of milky) {
        const x = p.x * w;
        drawSprite(mctx, sprites.soft, x, p.y * h + Math.sin(x * 0.004) * 24, p.rx, p.ry, 0.06);
      }
      mctx.restore();
    }
    milkyDirty = false;
    return milkyLayer;
  }

  function drawNight(dt, t) {
    const activeWorld = getActiveWorld();
    const isSpaceship = activeWorld === 'spaceship';
    const isTower = activeWorld === 'tower';
    const isAurora = activeWorld === 'aurora';
    // 按各场景真实天空/舷窗边界收束 2D 天气星光与闪光，杜绝亮片罩在室内地板、礼盒、楼体或雪地仪表盘上
    const skyCutoff = isSpaceship
      ? h * (w < h ? 0.40 : 0.50)
      : isTower
        ? h * (w < h ? 0.38 : 0.44)
        : isAurora
          ? h * (w < h ? 0.42 : 0.46)
          : h * (w < h ? 0.56 : 0.62);
    const skyFadeSpan = Math.max(36, h * 0.08);

    if (isSpaceship) {
      // 圣诞飞船深夜：仅在舷窗上空轻薄深空晕染，绝不遮糊 38000 3D 星海与室内暖舱
      wash(bctx, [[0, 'rgba(1,2,8,.10)'], [0.38, 'rgba(2,4,12,.03)'], [0.46, 'rgba(2,5,16,0)'], [1, 'rgba(2,5,16,0)']]);
    } else if (isTower || isAurora) {
      wash(bctx, [[0, 'rgba(2,8,28,.30)'], [0.44, 'rgba(8,16,42,.08)'], [0.58, 'rgba(4,8,24,0)'], [1, 'rgba(4,8,24,0)']]);
    } else {
      wash(bctx, [[0, 'rgba(2,8,28,.44)'], [0.58, 'rgba(10,18,48,.20)'], [1, 'rgba(4,8,24,.38)']]);
    }

    // 银河斜带预烘焙为静态离屏层：飞船/塔楼/极光下裁剪至天空/舷窗上域，不蒙前景
    bctx.save();
    if (skyCutoff < h) {
      bctx.beginPath();
      bctx.rect(0, 0, w, skyCutoff);
      bctx.clip();
    }
    bctx.globalAlpha = isSpaceship ? 0.95 : isTower ? 0.48 : 0.82;
    bctx.drawImage(ensureMilkyLayer(), 0, 0, w, h);
    bctx.restore();

    const moonX = w * 0.84 + viewX * -10;
    const moonY = h * 0.14 + viewY * -7;
    // 飞船、极光与塔楼场景均自带 3D 月球或专属夜空；其余夜空使用球面明暗立体月球+弱化柔边光晕（杜绝双月重叠与扁平圆盘）
    if (!isSpaceship && !isAurora && !isTower) {
      // 弱化后的自然冷蓝夜空柔边月晕（不再糊成过亮奶白光团）
      const haloR = isTower ? 46 : 56;
      const haloGrad = bctx.createRadialGradient(moonX, moonY, 15, moonX, moonY, haloR);
      haloGrad.addColorStop(0, isTower ? 'rgba(176,204,242,.15)' : 'rgba(205,220,248,.18)');
      haloGrad.addColorStop(0.45, isTower ? 'rgba(116,154,218,.06)' : 'rgba(140,170,224,.08)');
      haloGrad.addColorStop(1, 'rgba(70,108,186,0)');
      bctx.fillStyle = haloGrad;
      bctx.beginPath();
      bctx.arc(moonX, moonY, haloR, 0, TAU);
      bctx.fill();

      const mr = isTower ? 18.5 : 20;
      bctx.save();
      bctx.beginPath();
      bctx.arc(moonX, moonY, mr, 0, TAU);
      bctx.clip();

      // 1) 球面立体明暗底色：左上迎太阳高地微暖米白 -> 右下晨昏临边深冷灰蓝影（真实月球三维体积）
      const sphereGrad = bctx.createRadialGradient(
        moonX - mr * 0.36, moonY - mr * 0.34, mr * 0.10,
        moonX + mr * 0.16, moonY + mr * 0.18, mr * 1.24
      );
      sphereGrad.addColorStop(0.0, 'rgba(245,241,226,.95)');
      sphereGrad.addColorStop(0.46, 'rgba(218,216,202,.93)');
      sphereGrad.addColorStop(0.78, 'rgba(148,154,166,.90)');
      sphereGrad.addColorStop(1.0, 'rgba(74,84,108,.88)');
      bctx.fillStyle = sphereGrad;
      bctx.fillRect(moonX - mr - 1, moonY - mr - 1, mr * 2 + 2, mr * 2 + 2);

      // 2) 多尺度月海暗斑（软边径向羽化，绝无生硬圆洞贴片感）
      const maria = [
        [-0.30, -0.24, 0.42, 0.34, 'rgba(114,118,124,.36)'],
        [ 0.18, -0.18, 0.36, 0.30, 'rgba(106,112,120,.34)'],
        [ 0.34,  0.14, 0.40, 0.34, 'rgba(92,98,112,.42)'],
        [-0.08,  0.22, 0.32, 0.26, 'rgba(122,124,128,.28)'],
        [-0.46,  0.18, 0.26, 0.22, 'rgba(118,120,124,.24)'],
        [ 0.04, -0.46, 0.24, 0.18, 'rgba(126,126,124,.22)']
      ];
      for (const [ox, oy, rx, ry, col] of maria) {
        const cx = moonX + ox * mr, cy = moonY + oy * mr, rad = Math.max(rx, ry) * mr;
        const mg = bctx.createRadialGradient(cx, cy, rad * 0.15, cx, cy, rad);
        mg.addColorStop(0, col);
        mg.addColorStop(1, 'rgba(110,115,124,0)');
        bctx.fillStyle = mg;
        bctx.beginPath();
        bctx.ellipse(cx, cy, rx * mr, ry * mr, ox * 1.4, 0, TAU);
        bctx.fill();
      }

      // 3) 细微亮缘环形山与高地反照（左上迎光微亮，右下微影）
      for (const [ox, oy, r] of [[-0.22, 0.36, 0.13], [0.22, -0.34, 0.10], [-0.06, -0.04, 0.09], [0.40, -0.06, 0.08]]) {
        const cx = moonX + ox * mr, cy = moonY + oy * mr, rr = r * mr;
        bctx.strokeStyle = 'rgba(255,252,240,.24)';
        bctx.lineWidth = 0.8;
        bctx.beginPath();
        bctx.arc(cx, cy, rr, Math.PI * 0.85, Math.PI * 1.9);
        bctx.stroke();
        bctx.fillStyle = 'rgba(82,88,102,.20)';
        bctx.beginPath();
        bctx.arc(cx + rr * 0.18, cy + rr * 0.18, rr * 0.72, 0, TAU);
        bctx.fill();
      }

      // 4) 柔和临边暗化与右下半球地球反照明暗界（彻底立体化、柔边融合夜空）
      const limbGrad = bctx.createRadialGradient(moonX, moonY, mr * 0.62, moonX, moonY, mr);
      limbGrad.addColorStop(0, 'rgba(14,22,48,0)');
      limbGrad.addColorStop(0.82, 'rgba(18,28,58,.24)');
      limbGrad.addColorStop(1, 'rgba(12,20,46,.62)');
      bctx.fillStyle = limbGrad;
      bctx.fillRect(moonX - mr - 1, moonY - mr - 1, mr * 2 + 2, mr * 2 + 2);
      bctx.restore();
    }

    const active = Math.floor(stars.length * effectiveQuality * (isSpaceship ? 0.45 : 1));
    const starMaxY = skyCutoff;
    for (const pass of [0, 1]) {
      const ctx = pass ? fctx : bctx;
      // 3D 场景下前景画布不再满屏撒 2D 十字闪光亮片（保留背景天空微星 + 前景流星）
      if (pass === 1 && (isSpaceship || isTower || isAurora)) continue;
      for (let b = 0; b < 5; b++) {
        const a = (0.18 + (b + 0.5) / 5 * 0.68) * (isSpaceship ? 0.65 : 1);
        ctx.fillStyle = `rgba(235,244,255,${pass ? frontAlpha(a) : a})`;
        ctx.beginPath();
        for (let i = 0; i < active; i++) {
          const st = stars[i];
          if (st.z > 1.02 || (st.z > FRONT_Z) !== Boolean(pass)) continue;
          const x = st.x + viewX * (4 + st.z * 34);
          const y = st.y + viewY * (3 + st.z * 22);
          if (y > starMaxY) continue;
          const edgeAtten = skyFadeSpan > 0 ? Math.min(1, Math.max(0, (starMaxY - y) / skyFadeSpan)) : 1;
          if (edgeAtten < 0.08) continue;
          const rawA = (0.30 + st.z * 0.56) * (0.62 + 0.38 * Math.sin(t * st.tw + st.phase)) * edgeAtten;
          if (Math.min(4, (rawA * 6.2) | 0) !== b) continue;
          const r = st.r * (isSpaceship ? 0.95 : 1.12);
          ctx.moveTo(x + r, y);
          ctx.arc(x, y, r, 0, TAU);
        }
        ctx.fill();
      }
      for (let i = 0; i < active; i++) {
        const st = stars[i];
        if (st.z <= 1.02 || (st.z > FRONT_Z) !== Boolean(pass)) continue;
        const x = st.x + viewX * (4 + st.z * 34);
        const y = st.y + viewY * (3 + st.z * 22);
        if (y > starMaxY) continue;
        const edgeAtten = skyFadeSpan > 0 ? Math.min(1, Math.max(0, (starMaxY - y) / skyFadeSpan)) : 1;
        if (edgeAtten < 0.12) continue;
        const rawA = (0.32 + st.z * 0.58) * (0.62 + 0.38 * Math.sin(t * st.tw + st.phase)) * edgeAtten;
        const a = pass ? frontAlpha(rawA) : rawA;
        drawSprite(ctx, st.warm ? sprites.warm : sprites.soft, x, y, st.r * 2.2, st.r * 2.2, a * 0.78);
        ctx.strokeStyle = `rgba(255,248,225,${a * 0.52})`;
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(x - st.r * 2.8, y);
        ctx.lineTo(x + st.r * 2.8, y);
        ctx.moveTo(x, y - st.r * 2.8);
        ctx.lineTo(x, y + st.r * 2.8);
        ctx.stroke();
      }
    }

    // Keep the 2D shower on fallback devices and until the first WebGL night frame.
    if (isSpaceship && getStageCanvas()?.dataset?.skyTrails==='depth') return;
    // 深夜流星雨加大加粗加浓加密：同屏高密度锥形渐变流星（手机上限74/桌面128，降档仍保底65%），
    // 分段合批实现尖细拖尾到炽白粗头的自然锥度，28% 炽亮火流星带粗辉光尾迹与流星头芒。
    const meteorCap = Math.round((w <= 1099 ? 74 : 128) * Math.max(0.65, effectiveQuality));
    const meteorYMax = isSpaceship ? skyCutoff * 0.96 : Math.min(h * 0.72, skyCutoff * 1.18);
    const lenScale = w <= 1099 ? 0.78 : 1.0;
    const spawnMeteor = (seeded, i) => {
      const bright = seeded ? i % 4 === 0 : Math.random() < 0.28;
      meteors.push({
        x: rnd(w * 0.04, w * 1.22), y: rnd(-26, Math.max(h * 0.14, Math.min(meteorYMax * 0.80, h * (isSpaceship ? 0.36 : 0.56)))),
        life: seeded ? rnd(0, 0.58) : 0, duration: bright ? rnd(1.15, 1.85) : rnd(0.85, 1.45),
        speed: bright ? rnd(560, 860) : rnd(420, 720),
        len: (bright ? rnd(210, 360) : rnd(95, 205)) * lenScale,
        width: (bright ? rnd(2.6, 4.4) : rnd(1.2, 2.2)) * (w <= 1099 ? 0.88 : 1.0),
        alpha: bright ? rnd(0.92, 1.0) : rnd(0.66, 0.94),
        front: isSpaceship ? false : (bright ? Math.random() < 0.36 : Math.random() < 0.14),
        bright,
        tint: pick(['255,255,255', '255,236,186', '175,226,255', '210,255,235', '255,214,164'])
      });
    };
    if (t >= nextMeteor) {
      if (nextMeteor === 0) {
        const seedCount = Math.min(w <= 1099 ? 42 : 74, meteorCap);
        for (let i = 0; i < seedCount; i++) spawnMeteor(true, i);
      } else if (meteors.length < meteorCap && Math.random() < (isSpaceship ? 0.92 : 0.97)) {
        const burst = 2 + (Math.random() < 0.75 ? 1 : 0) + (Math.random() < 0.48 ? 1 : 0) + (Math.random() < 0.26 ? 1 : 0);
        for (let i = 0; i < burst && meteors.length < meteorCap; i++) spawnMeteor(false, i);
      }
      nextMeteor = t + 0.04;
    }
    if (auditFx) back.dataset.meteors = String(meteors.length);
    for (const pass of [0, 1]) {
      const ctx = pass ? fctx : bctx;
      ctx.save();
      if (skyCutoff < h) {
        ctx.beginPath();
        ctx.rect(0, 0, w, meteorYMax);
        ctx.clip();
      }
      ctx.lineCap = 'round';
      for (let b = 0; b < 4; b++) {
        const alphaBase = pass ? 0.48 : 0.90;
        const bucket = [];
        for (let i = meteors.length - 1; i >= 0; i--) {
          const m = meteors[i];
          if (m.bright || m.front !== Boolean(pass)) continue;
          if (Math.min(3, (m.alpha * 3.8) | 0) !== b) continue;
          if (m.life < 0 || m.y > meteorYMax) continue;
          const fade = Math.sin(Math.min(1, m.life / m.duration) * Math.PI);
          if (fade < 0.08) continue;
          bucket.push([m.x, m.y, m.len * (0.34 + 0.66 * fade), fade]);
        }
        if (!bucket.length) continue;
        ctx.beginPath();
        for (const [mx, my, ml] of bucket) {
          ctx.moveTo(mx, my);
          ctx.lineTo(mx + ml * 0.92, my - ml * 0.39);
        }
        ctx.strokeStyle = `rgba(175,224,255,${alphaBase * (0.20 + b * 0.08)})`;
        ctx.lineWidth = 0.72 + b * 0.32;
        ctx.stroke();
        ctx.beginPath();
        for (const [mx, my, ml] of bucket) {
          ctx.moveTo(mx, my);
          ctx.lineTo(mx + ml * 0.57, my - ml * 0.242);
        }
        ctx.strokeStyle = `rgba(165,220,255,${alphaBase * (0.18 + b * 0.07)})`;
        ctx.lineWidth = 2.0 + b * 0.78;
        ctx.stroke();
        ctx.strokeStyle = `rgba(238,248,255,${Math.min(1, alphaBase * (0.46 + b * 0.14))})`;
        ctx.lineWidth = 0.95 + b * 0.42;
        ctx.stroke();
        ctx.beginPath();
        for (const [mx, my, ml] of bucket) {
          ctx.moveTo(mx, my);
          ctx.lineTo(mx + ml * 0.258, my - ml * 0.109);
        }
        ctx.strokeStyle = `rgba(180,226,255,${alphaBase * (0.16 + b * 0.06)})`;
        ctx.lineWidth = 3.2 + b * 1.05;
        ctx.stroke();
        ctx.strokeStyle = `rgba(255,254,248,${Math.min(1, alphaBase * (0.64 + b * 0.12))})`;
        ctx.lineWidth = 1.35 + b * 0.54;
        ctx.stroke();
        if (b >= 1) {
          ctx.fillStyle = `rgba(255,254,245,${Math.min(1, alphaBase * (0.62 + b * 0.12))})`;
          ctx.beginPath();
          for (const [mx, my, , fade] of bucket) {
            const hr = (1.15 + b * 0.45) * (0.65 + 0.35 * fade);
            ctx.moveTo(mx + hr, my);
            ctx.arc(mx, my, hr, 0, TAU);
          }
          ctx.fill();
        }
      }
      ctx.restore();
    }
    for (let i = meteors.length - 1; i >= 0; i--) {
      const m = meteors[i];
      m.life += dt;
      if (m.life < 0) continue;
      m.x -= m.speed * dt;
      m.y += m.speed * 0.42 * dt;
      const progress = Math.min(1, m.life / m.duration);
      if (m.bright && m.y < meteorYMax + m.len * 0.45) {
        const fade = Math.sin(progress * Math.PI);
        const skyEdge = skyCutoff < h ? Math.min(1, Math.max(0, (meteorYMax - m.y) / Math.max(32, skyFadeSpan))) : 1;
        const ctx = m.front ? fctx : bctx;
        const overPanel = m.x > w * 0.18 && m.x < w * 0.82 && m.y > h * 0.22;
        const a = Math.min(1, m.alpha * fade * skyEdge * (m.front && overPanel ? 0.58 : 1.0));
        if (a > 0.01) {
          ctx.save();
          if (skyCutoff < h) {
            ctx.beginPath();
            ctx.rect(0, 0, w, meteorYMax);
            ctx.clip();
          }
          const tailX = m.x + m.len * 0.92, tailY = m.y - m.len * 0.39;
          const midX = m.x + m.len * 0.48, midY = m.y - m.len * 0.203;
          const auraGrad = ctx.createLinearGradient(m.x, m.y, midX, midY);
          auraGrad.addColorStop(0, `rgba(${m.tint},${a * 0.48})`);
          auraGrad.addColorStop(0.45, `rgba(${m.tint},${a * 0.20})`);
          auraGrad.addColorStop(1, `rgba(${m.tint},0)`);
          ctx.strokeStyle = auraGrad; ctx.lineWidth = m.width * 2.6; ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(midX, midY); ctx.stroke();
          const tailGrad = ctx.createLinearGradient(m.x, m.y, tailX, tailY);
          tailGrad.addColorStop(0, `rgba(${m.tint},${a * 0.88})`);
          tailGrad.addColorStop(0.38, `rgba(${m.tint},${a * 0.42})`);
          tailGrad.addColorStop(1, `rgba(${m.tint},0)`);
          ctx.strokeStyle = tailGrad; ctx.lineWidth = Math.max(1.1, m.width * 0.48); ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(tailX, tailY); ctx.stroke();
          const headGrad = ctx.createLinearGradient(m.x, m.y, midX, midY);
          headGrad.addColorStop(0, `rgba(255,255,255,${a})`);
          headGrad.addColorStop(0.35, `rgba(${m.tint},${a * 0.85})`);
          headGrad.addColorStop(1, `rgba(${m.tint},0)`);
          ctx.strokeStyle = headGrad; ctx.lineWidth = m.width * 0.92; ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(midX, midY); ctx.stroke();
          const headSize = 14 + m.width * 3.6;
          drawSprite(ctx, sprites.soft, m.x, m.y, headSize, headSize, a * 0.94);
          ctx.fillStyle = `rgba(255,255,255,${a})`;
          ctx.beginPath(); ctx.arc(m.x, m.y, Math.max(2.0, m.width * 0.78), 0, TAU); ctx.fill();
          if (m.width > 3.0) {
            const sp = 6.5 + m.width * 2.1;
            ctx.strokeStyle = `rgba(255,254,242,${a * 0.75})`;
            ctx.lineWidth = 1.15;
            ctx.beginPath();
            ctx.moveTo(m.x - sp, m.y); ctx.lineTo(m.x + sp, m.y);
            ctx.moveTo(m.x, m.y - sp); ctx.lineTo(m.x, m.y + sp);
            ctx.stroke();
          }
          ctx.restore();
        }
      }
      if (progress >= 1 || m.x < -m.len || m.y > Math.min(h + m.len, meteorYMax + m.len * 0.5)) meteors.splice(i, 1);
    }
  }

  let last = performance.now();
  function frame(now) {
    raf = requestAnimationFrame(frame);
    // 不可见/退后台或按钮按下让路期间暂停天气绘制，避免与主线程/WebGL 抢帧。
    if (document.hidden || back.style.display === 'none') { stop(); return; }
    if (now < yieldUntil) { last = now; return; }
    // 晴天也要看得见：太阳光晕 + 金色浮尘常驻绘制（限帧见下），
    // 不再因三维舞台存在就停绘——真机反馈晴雨特效全无。
    const stageCanvas = getStageCanvas();
    const perf = stageCanvas?.dataset;
    const dragging = document.body.classList?.contains('ui-retreat') || document.body.classList?.contains('bg-dragging');
    const switching = Boolean(perf?.switching);
    const busy = dragging || switching || perf?.performanceActive === 'true';
    const stageStep = Number(perf?.qualityStep) || 0;
    const slow = perf?.performanceTier === 'software-lite' || Number(perf?.renderCostMs) > 35 || stageStep >= 1 || perf?.msaa === 'off-rt';
    if (!transitioning && !stageSynced && (window.__alleyStage || perf?.renderDpr)) syncWeatherBackingStore();
    // 手机与 WebGL 舞台协调限帧：拖动/切场景暂停让路，手机常驻 24~28fps，舞台降档时自动回退至 ~15fps 并收紧密度。
    const interval = busy ? 140 : slow ? 66 : scene === 'day' ? (w < 1100 ? 66 : 40) : w < 1100 ? (lowTier ? 48 : 36) : 20;
    if (now - lastDraw < interval) return;
    lastDraw = now;
    const rawDt = (now - last) / 1000;
    const dt = Math.min(0.05, rawDt);
    last = now;
    effectiveQuality = stageStep >= 2 ? Math.min(quality, 0.48) : slow ? Math.min(quality, 0.62) : quality;

    // 手机主动限帧后以约 36~48ms 为正常间隔，不能按桌面阈值判断恢复。
    // 降档和恢复都留观察窗口，且两次调整之间保持冷却，避免密度闪动。
    const mobile = w < 1100;
    const slowLimit = Math.max(mobile ? 0.068 : 0.048, interval / 1000 + 0.026);
    const fastLimit = Math.max(mobile ? 0.048 : 0.028, interval / 1000 + 0.012);
    if (rawDt > slowLimit) { slowFrames++; fastFrames = 0; }
    else {
      slowFrames = Math.max(0, slowFrames - 1);
      if (rawDt < fastLimit) fastFrames++; else fastFrames = 0;
    }
    if (now - qualityChangedAt > 5000 && slowFrames > 14 && quality > 0.5) {
      quality = Math.max(0.5, quality - 0.15);
      slowFrames = 0;
      fastFrames = 0;
      qualityChangedAt = now;
    } else if (now - qualityChangedAt > 10000 && fastFrames > 240 && quality < 1) {
      quality = Math.min(1, quality + 0.1);
      slowFrames = 0;
      fastFrames = 0;
      qualityChangedAt = now;
    }

    // 视差带惯性，手指停下后画面还会轻轻漂一小段。
    const idleX = Math.sin(now / 5200) * 0.16;
    const idleY = Math.cos(now / 6800) * 0.1;
    viewX += ((pointerX + idleX) - viewX) * Math.min(1, dt * 3.2);
    viewY += ((pointerY + idleY) - viewY) * Math.min(1, dt * 3.2);

    bctx.clearRect(0, 0, w, h);
    fctx.clearRect(0, 0, w, h);
    const t = now / 1000;
    if (scene === 'rain') drawRain(dt, t);
    else if (scene === 'snow') drawSnow(dt, t);
    else if (scene === 'cloudy') drawCloudy(dt, t);
    else if (scene === 'night') drawNight(dt, t);
    else drawDay(dt, t);
    if (transitioning) {
      const remaining = 1 - Math.max(0, now - transitionStarted) / transitionMs;
      if (remaining > 0) {
        bctx.globalAlpha = remaining;
        bctx.drawImage(previousBack, 0, 0, w, h);
        bctx.globalAlpha = 1;
      } else transitioning = false;
    }
  }

  function start() {
    if (REDUCED()) {
      back.style.display = 'none';
      front.style.display = 'none';
      return;
    }
    back.style.display = '';
    front.style.display = '';
    if (!raf) {
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
  }
  function stop() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    bctx.clearRect(0, 0, w, h);
    fctx.clearRect(0, 0, w, h);
  }

  window.addEventListener('pointermove', (ev) => {
    pointerX = (ev.clientX / Math.max(1, w) - 0.5) * 2;
    pointerY = (ev.clientY / Math.max(1, h) - 0.5) * 2;
  }, { passive: true });
  window.addEventListener('deviceorientation', (ev) => {
    if (typeof ev.gamma !== 'number' || typeof ev.beta !== 'number') return;
    pointerX = Math.max(-1, Math.min(1, ev.gamma / 28));
    pointerY = Math.max(-1, Math.min(1, (ev.beta - 42) / 34));
  }, { passive: true });

  resize();
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 160);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
    else start();
  });

  return {
    yieldFor(ms) { yieldUntil = Math.max(yieldUntil, performance.now() + ms); },
    setScene(next) {
      if (next !== scene) {
        previousBackCtx.clearRect(0, 0, previousBack.width, previousBack.height);
        previousBackCtx.drawImage(back, 0, 0);
        transitionStarted = performance.now();
        transitioning = true;
      }
      if (next === 'rain' && scene !== 'rain') { bolt = null; nextBolt = performance.now() / 1000 + rnd(0.8, 2.2); }
      if (next === 'night' && scene !== 'night') {
        meteors = [];
        nextMeteor = 0;
      }
      scene = next;
      start();
    },
    get scene() { return scene; }
  };
}

// 五种天气各有自己的合成声景：
// 雨是密集雨幕加随机水滴，雪是闷风，阴天是阵风，晴天有鸟鸣，深夜有虫鸣。
export function createWeatherSound() {
  let ctx = null;
  let master = null;
  let noiseGain = null;
  let noiseFilter = null;
  let noiseSource = null;
  let atmosphereGain = null;
  let atmosphereFilter = null;
  let breath = null;
  let timer = 0;
  let scene = 'day';
  let on = false;
  let muted = false;
  let pausedByVisibility = false;

  const levels = {
    day: { gain: 0.018, filter: 620, atmosphere: 0.009, low: 170, type: 'lowpass' },
    cloudy: { gain: 0.055, filter: 480, atmosphere: 0.025, low: 140, type: 'lowpass' },
    night: { gain: 0.012, filter: 360, atmosphere: 0.008, low: 110, type: 'lowpass' },
    rain: { gain: 0.16, filter: 2400, atmosphere: 0.035, low: 230, type: 'lowpass' },
    snow: { gain: 0.045, filter: 520, atmosphere: 0.022, low: 120, type: 'lowpass' }
  };

  function noiseBuffer() {
    const len = ctx.sampleRate * 3;
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let pink = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      pink = (pink + 0.025 * white) / 1.025;
      // 粉噪声打底，再掺一点白噪声，雨点才有颗粒感。
      data[i] = pink * 2.7 + white * 0.16;
    }
    return buffer;
  }

  function build() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);

    noiseSource = ctx.createBufferSource();
    noiseSource.buffer = noiseBuffer();
    noiseSource.loop = true;
    noiseFilter = ctx.createBiquadFilter();
    noiseFilter.type = 'lowpass';
    noiseGain = ctx.createGain();
    noiseGain.gain.value = 0;
    noiseSource.connect(noiseFilter).connect(noiseGain).connect(master);
    // 低频空气层独立缓慢起伏，随场景与主音量一起淡入淡出。
    atmosphereFilter = ctx.createBiquadFilter();
    atmosphereFilter.type = 'lowpass';
    atmosphereGain = ctx.createGain();
    atmosphereGain.gain.value = 0;
    noiseSource.connect(atmosphereFilter).connect(atmosphereGain).connect(master);
    breath = ctx.createOscillator();
    const breathDepth = ctx.createGain();
    breath.frequency.value = 0.09;
    breathDepth.gain.value = 35;
    breath.connect(breathDepth).connect(atmosphereFilter.frequency);
    breath.start();
    noiseSource.start();
    return true;
  }

  function blip({ freq, end, at, dur, gain, type = 'sine' }) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, at);
    osc.frequency.exponentialRampToValueAtTime(Math.max(30, end), at + dur);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(gain, at + 0.018);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    osc.connect(g).connect(master);
    osc.start(at);
    osc.stop(at + dur + 0.03);
  }

  function thunder() {
    // 雷声：低频噪声轰隆 + 滚雷尾巴，天气声开关控制（on 才响）
    if (!ctx || !on || pausedByVisibility || ctx.state !== 'running') return;
    const at = ctx.currentTime + rnd(0.25, 0.9);
    const src = ctx.createBufferSource(); src.buffer = noiseBuffer();
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.setValueAtTime(420, at);
    lp.frequency.exponentialRampToValueAtTime(58, at + 2.6);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(0.55, at + 0.07);
    g.gain.exponentialRampToValueAtTime(0.16, at + 0.55);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 3.1);
    src.connect(lp).connect(g).connect(master);
    src.start(at); src.stop(at + 3.3);
    const sub = ctx.createOscillator(); sub.type = 'sine';
    sub.frequency.setValueAtTime(64, at);
    sub.frequency.exponentialRampToValueAtTime(34, at + 1.8);
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.0001, at);
    sg.gain.exponentialRampToValueAtTime(0.20, at + 0.09);
    sg.gain.exponentialRampToValueAtTime(0.0001, at + 2.2);
    sub.connect(sg).connect(master); sub.start(at); sub.stop(at + 2.4);
  }
  let thunderTimer = 0;
  function scheduleThunder() {
    clearTimeout(thunderTimer);
    if (!ctx || !on || scene !== 'rain') return;
    thunderTimer = setTimeout(() => { thunder(); scheduleThunder(); }, rnd(4200, 9800));
  }

  function droplet() {
    const at = ctx.currentTime + rnd(0, 0.12);
    blip({ freq: rnd(1250, 2600), end: rnd(650, 1050), at, dur: rnd(0.035, 0.085), gain: rnd(0.008, 0.028) });
  }

  function bird() {
    const base = rnd(2400, 3900);
    const notes = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < notes; i++) {
      blip({
        freq: base * rnd(0.92, 1.12), end: base * rnd(1.08, 1.3),
        at: ctx.currentTime + i * rnd(0.11, 0.17), dur: rnd(0.07, 0.13),
        gain: rnd(0.012, 0.026)
      });
    }
  }

  function cricket() {
    const at = ctx.currentTime;
    for (let i = 0; i < 7; i++) {
      blip({ freq: rnd(4200, 4900), end: rnd(4100, 4800), at: at + i * 0.055, dur: 0.032, gain: 0.008 });
    }
  }

  function gust() {
    const at = ctx.currentTime;
    noiseFilter.frequency.cancelScheduledValues(at);
    noiseFilter.frequency.setValueAtTime(noiseFilter.frequency.value, at);
    noiseFilter.frequency.linearRampToValueAtTime(rnd(650, 1050), at + rnd(0.8, 1.6));
    noiseFilter.frequency.linearRampToValueAtTime(levels[scene].filter, at + rnd(2.2, 3.6));
  }

  function schedule() {
    clearTimeout(timer);
    if (!ctx || !on) return;
    const wait = scene === 'rain' ? rnd(45, 150)
      : scene === 'day' ? rnd(1300, 3800)
      : scene === 'night' ? rnd(650, 1700)
      : scene === 'cloudy' ? rnd(1800, 4200)
      : rnd(2400, 5200);
    timer = setTimeout(() => {
      if (!on || pausedByVisibility) return;
      if (ctx.state === 'running') {
        if (scene === 'rain') {
          const drops = 2 + Math.floor(Math.random() * 5);
          for (let i = 0; i < drops; i++) droplet();
        } else if (scene === 'day') bird();
        else if (scene === 'night') cricket();
        else gust();
      }
      schedule();
    }, wait);
  }

  function apply(nextScene, fade = 0.45) {
    scene = nextScene || scene;
    if (!ctx) return;
    const audible = on && !pausedByVisibility;
    const level = levels[scene] || levels.day;
    const at = ctx.currentTime;
    noiseFilter.type = level.type;
    noiseFilter.frequency.setTargetAtTime(level.filter, at, fade);
    noiseGain.gain.setTargetAtTime(audible ? level.gain : 0, at, fade);
    atmosphereFilter.frequency.setTargetAtTime(level.low, at, fade);
    atmosphereGain.gain.setTargetAtTime(audible ? level.atmosphere : 0, at, fade);
    master.gain.setTargetAtTime(audible ? 0.9 : 0, at, fade * 0.8);
  }

  async function tryResume() {
    if (!ctx || ctx.state === 'running' || typeof ctx.resume !== 'function') return;
    try {
      await Promise.race([
        ctx.resume(),
        new Promise((resolve) => setTimeout(resolve, 120))
      ]);
    } catch { /* iOS/WebView 受限时延后至 click/touchend unlock */ }
  }

  return {
    get on() { return on; },
    get muted() { return muted; },
    get needsUnlock() { return Boolean(on && !pausedByVisibility && ctx && ctx.state !== 'running'); },

    // 切天气只换画面；声音必须用户先点「天气声」显式打开，
    // 已打开时切天气才跟着换声景，绝不自动开声。
    async play(nextScene) {
      scene = nextScene;
      if (muted || !on) return false;
      if (!ctx && !build()) return false;
      on = true;
      pausedByVisibility = false;
      apply(scene);
      schedule(); scheduleThunder();
      await tryResume();
      return true;
    },

    async toggle(nextScene) {
      scene = nextScene || scene;
      if (!ctx && !build()) return false;
      on = !on;
      muted = !on;
      pausedByVisibility = false;
      if (!on) {
        clearTimeout(timer); clearTimeout(thunderTimer);
        apply(scene, 0.25);
        return false;
      }
      apply(scene);
      schedule(); scheduleThunder();
      await tryResume();
      return true;
    },

    // iOS Safari 等移动端在 pointerdown 下可能暂缓解锁 AudioContext，
    // 在同一次点击的 touchend/click 补调用 unlock() 即可可靠恢复出声。
    unlock() {
      if (!on || pausedByVisibility || !ctx || ctx.state === 'running') return false;
      if (typeof ctx.resume === 'function') {
        Promise.resolve(ctx.resume()).then(() => {
          if (on && !pausedByVisibility && ctx?.state === 'running') {
            apply(scene, 0.2);
            schedule(); scheduleThunder();
          }
        }).catch(() => {});
      }
      return true;
    },

    setPaused(paused) {
      const nextPaused = Boolean(paused);
      if (nextPaused === pausedByVisibility) return;
      pausedByVisibility = nextPaused;
      if (!ctx || !on) return;
      if (pausedByVisibility) {
        clearTimeout(timer); clearTimeout(thunderTimer);
        apply(scene, 0.15);
        if (typeof ctx.suspend === 'function') ctx.suspend().catch(() => {});
      } else if (!muted) {
        if (ctx.state !== 'running' && typeof ctx.resume === 'function') ctx.resume().catch(() => {});
        apply(scene, 0.25);
        schedule(); scheduleThunder();
      }
    },

    retune(nextScene) {
      scene = nextScene;
      if (ctx && on && !pausedByVisibility) {
        apply(scene);
        schedule(); scheduleThunder();
      }
    },

    hush() {
      if (!ctx || !on) return;
      on = false;
      pausedByVisibility = false;
      clearTimeout(timer); clearTimeout(thunderTimer);
      apply(scene, 0.25);
    }
  };
}
