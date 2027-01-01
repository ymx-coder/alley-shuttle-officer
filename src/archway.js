import { polarTexture } from './polar-detail-v6.js';
import { applyTextureAnisotropy, makeCanvas } from './stage-textures.js';
import THREE from './three-runtime.js';
import { mergeGeometries } from './three-utils.js';

let _microTex = null;
export function microTexture() {
  if (_microTex) return _microTex;
  const c = makeCanvas(); c.width = c.height = 256;
  const x = c.getContext('2d'); const img = x.createImageData(256, 256);
  for (let i = 0; i < img.data.length; i += 4) {
    const px = (i / 4) % 256, py = Math.floor(i / 1024);
    const n = 128 + Math.random() * 26 + Math.sin(px * 0.7) * 5 + Math.cos(py * 0.9) * 4;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.max(0, Math.min(255, n));
    img.data[i + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  _microTex = new THREE.CanvasTexture(c);
  _microTex.wrapS = _microTex.wrapT = THREE.RepeatWrapping;
  _microTex.repeat.set(10, 10);
  _microTex.colorSpace = THREE.NoColorSpace;
  return applyTextureAnisotropy(_microTex);
}
function canvasTex(w, h, draw, rx = 1, ry = 1, opts = {}) {
  const c = makeCanvas();
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = opts.wrapS ?? THREE.RepeatWrapping;
  t.wrapT = opts.wrapT ?? THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  t.colorSpace = opts.colorSpace ?? THREE.SRGBColorSpace;
  t.anisotropy = opts.aniso ?? 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function archHash(ix, iy) {
  const n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function archNoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = archHash(ix, iy), b = archHash(ix + 1, iy);
  const c = archHash(ix, iy + 1), d = archHash(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function archFbm(x, y) {
  return archNoise(x, y) * 0.55 + archNoise(x * 2.07 + 7.3, y * 2.07 + 3.1) * 0.30
    + archNoise(x * 4.19 + 19.1, y * 4.19 + 11.7) * 0.15;
}

function smoothstep(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

// 匾额和旋子彩画保留原画布高度，直接由着色器采样，避免构建时读回整张画布。
function heightMap(canvas, opts) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = opts.wrapS ?? THREE.RepeatWrapping;
  tex.wrapT = opts.wrapT ?? THREE.RepeatWrapping;
  tex.anisotropy = opts.aniso ?? 8;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}

// 盒体世界尺度 UV：自动将每个面长边映射到 U（木纹/石缝永不倒置拉伸）
function bakeBoxUV(geo, w, h, d, unitU, unitV, orientAlongLong = true) {
  const uv = geo.attributes.uv;
  const norm = geo.attributes.normal;
  const pos = geo.attributes.position;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    let a, b, da, db;
    if (nx > 0.5) {
      a = pos.getZ(i) + d / 2; b = pos.getY(i) + h / 2; da = d; db = h;
    } else if (ny > 0.5) {
      a = pos.getX(i) + w / 2; b = pos.getZ(i) + d / 2; da = w; db = d;
    } else {
      a = pos.getX(i) + w / 2; b = pos.getY(i) + h / 2; da = w; db = h;
    }
    if (orientAlongLong && db > da) uv.setXY(i, b / unitU, a / unitV);
    else uv.setXY(i, a / unitU, b / unitV);
  }
  uv.needsUpdate = true;
  return geo;
}

// 非平铺彩画/匾额盒体：四条薄边 UV 钳到纯边框色，消除六面拉花
function clampSideUV(geo, u0 = 0.008, v0 = 0.08) {
  const uv = geo.attributes.uv;
  const norm = geo.attributes.normal;
  for (let i = 0; i < uv.count; i++) {
    if (Math.abs(norm.getZ(i)) < 0.5) uv.setXY(i, u0, v0);
  }
  uv.needsUpdate = true;
  return geo;
}

function scaleCylUV(geo, su, sv) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  uv.needsUpdate = true;
  return geo;
}

function ensureVertexColor(geo, r = 1, g = 1, b = 1) {
  if (geo.attributes.color) return geo;
  const n = geo.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    col[i * 3] = r; col[i * 3 + 1] = g; col[i * 3 + 2] = b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

// 粉墙返潮+檐下 AO 顶点色（局部 y 区间 [-h/2, +h/2]）
function paintWallVertexColor(geo, h) {
  const pos = geo.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const cBot = new THREE.Color('#787d7a');
  const cMid = new THREE.Color('#ffffff');
  const cTop = new THREE.Color('#858a8c');
  const tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const t = Math.max(0, Math.min(1, (pos.getY(i) + h / 2) / h));
    if (t < 0.24) tmp.copy(cBot).lerp(cMid, smoothstep(0.0, 0.24, t));
    else if (t > 0.78) tmp.copy(cMid).lerp(cTop, smoothstep(0.78, 1.0, t));
    else tmp.copy(cMid);
    col[i * 3] = tmp.r; col[i * 3 + 1] = tmp.g; col[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

// 宫墙朱漆（淡刷痕+底部受潮微斑驳，roughness 0.55–0.71）
function makeLacquerPair(aniso) {
  const rng = makeRng(407);
  const w = 512, h = 512;
  const rc = makeCanvas(); rc.width = w; rc.height = h;
  const rx = rc.getContext('2d');
  rx.fillStyle = 'rgb(155,155,155)'; rx.fillRect(0, 0, w, h);

  const map = canvasTex(w, h, (x) => {
    x.fillStyle = '#7d2719'; x.fillRect(0, 0, w, h);
    // 斑驳旧漆微明度起伏（±6%）
    for (let i = 0; i < 160; i++) {
      const px = rng() * w, py = rng() * h, rad = 18 + rng() * 52;
      const g = x.createRadialGradient(px, py, 2, px, py, rad);
      const darker = rng() < 0.55;
      g.addColorStop(0, darker ? 'rgba(42,10,6,0.12)' : 'rgba(176,72,46,0.08)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = g; x.fillRect(px - rad, py - rad, rad * 2, rad * 2);

      const rv = darker ? 182 : 140;
      const rg = rx.createRadialGradient(px, py, 2, px, py, rad);
      rg.addColorStop(0, `rgba(${rv},${rv},${rv},0.45)`);
      rg.addColorStop(1, 'rgba(155,155,155,0)');
      rx.fillStyle = rg; rx.fillRect(px - rad, py - rad, rad * 2, rad * 2);
    }
    // 极淡竖向漆刷痕
    for (let i = 0; i < 140; i++) {
      const gx = rng() * w;
      x.strokeStyle = rng() < 0.5 ? 'rgba(40,10,5,0.09)' : 'rgba(195,86,58,0.06)';
      x.lineWidth = 0.8 + rng() * 1.4;
      x.beginPath(); x.moveTo(gx, 0); x.lineTo(gx + (rng() - 0.5) * 4, h); x.stroke();
    }
    // 贴近下沿轻微磨损压暗（约 12%）
    const wear = x.createLinearGradient(0, h * 0.78, 0, h);
    wear.addColorStop(0, 'rgba(28,8,5,0)');
    wear.addColorStop(1, 'rgba(28,8,5,0.22)');
    x.fillStyle = wear; x.fillRect(0, h * 0.78, w, h * 0.22);
  }, 1, 1, { aniso });

  const roughnessMap = new THREE.CanvasTexture(rc);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.anisotropy = aniso;
  return { map, roughnessMap };
}

// 官式旋子彩画（枋心—找头—箍头三段式，0.61x 圆形补偿，匹配 5.06x0.38 与 4.40x0.34）
function makePaintSet(aniso) {
  const rng = makeRng(619);
  const w = 1024, h = 128;
  const kx = 0.61; // 8:1 画布贴到 ~13.1:1 彩画板时还原正圆

  const hc = makeCanvas(); hc.width = w; hc.height = h;
  const hx = hc.getContext('2d');
  hx.fillStyle = '#707070'; hx.fillRect(0, 0, w, h);

  const rc = makeCanvas(); rc.width = w; rc.height = h;
  const rx = rc.getContext('2d');
  rx.fillStyle = 'rgb(168,168,168)'; rx.fillRect(0, 0, w, h); // 底漆 0.66

  const drawGoldLine = (ctx, drawFn, lw) => {
    ctx.strokeStyle = '#cfa652'; ctx.lineWidth = lw; drawFn(ctx);
    hx.strokeStyle = '#d8d8d8'; hx.lineWidth = lw + 1; drawFn(hx);
    rx.strokeStyle = 'rgb(71,71,71)'; rx.lineWidth = lw + 1; drawFn(rx); // 描金 0.28
  };

  const map = canvasTex(w, h, (x) => {
    // 外沿深朱边框（供 clampSideUV 采样）
    x.fillStyle = '#4d1810'; x.fillRect(0, 0, w, h);
    // 内区青绿地底
    x.fillStyle = '#234c54'; x.fillRect(10, 10, w - 20, h - 20);

    // 三段分区：箍头 10% | 找头 24% | 枋心 32% | 找头 24% | 箍头 10%
    const gW = Math.round(w * 0.10);
    const zW = Math.round(w * 0.24);
    const fx0 = gW + zW, fx1 = w - gW - zW;

    // 两侧找头绿地底
    x.fillStyle = '#2c5d4c';
    x.fillRect(gW, 14, zW, h - 28);
    x.fillRect(fx1, 14, zW, h - 28);

    // 箍头朱青退晕竖带
    for (const startX of [10, w - gW]) {
      const len = gW - 10;
      const bands = ['#5e2016', '#214854', '#2e6352', '#1d3c47'];
      bands.forEach((col, bi) => {
        x.fillStyle = col;
        x.fillRect(startX + (len / 4) * bi, 14, len / 4 + 1, h - 28);
      });
    }

    // 找头旋花（每侧 3 朵主旋花 + 退晕三环 + 金心）
    const drawXuanzi = (cx, cy, rad) => {
      const rings = [
        [rad, '#1a3c45'],
        [rad * 0.78, '#2d6858'],
        [rad * 0.56, '#4c8b76'],
        [rad * 0.32, '#8b3222'],
      ];
      rings.forEach(([r, col]) => {
        x.fillStyle = col;
        x.beginPath(); x.ellipse(cx, cy, r * kx, r, 0, 0, Math.PI * 2); x.fill();
      });
      // 花瓣分割与金线退晕
      drawGoldLine(x, (ctx) => {
        ctx.beginPath(); ctx.ellipse(cx, cy, rad * 0.80 * kx, rad * 0.80, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.ellipse(cx, cy, rad * 0.34 * kx, rad * 0.34, 0, 0, Math.PI * 2); ctx.stroke();
        for (let p = 0; p < 8; p++) {
          const a = (p / 8) * Math.PI * 2;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * rad * 0.34 * kx, cy + Math.sin(a) * rad * 0.34);
          ctx.lineTo(cx + Math.cos(a) * rad * 0.80 * kx, cy + Math.sin(a) * rad * 0.80);
          ctx.stroke();
        }
      }, 1.8);
      x.fillStyle = '#d9b45e';
      x.beginPath(); x.ellipse(cx, cy, rad * 0.16 * kx, rad * 0.16, 0, 0, Math.PI * 2); x.fill();
      rx.fillStyle = 'rgb(71,71,71)';
      rx.beginPath(); rx.ellipse(cx, cy, rad * 0.16 * kx, rad * 0.16, 0, 0, Math.PI * 2); rx.fill();
    };

    for (const baseX of [gW, fx1]) {
      drawXuanzi(baseX + zW * 0.22, h * 0.5, 34);
      drawXuanzi(baseX + zW * 0.50, h * 0.5, 40);
      drawXuanzi(baseX + zW * 0.78, h * 0.5, 34);
    }

    // 中央枋心：深青绿底 + 双金框 + 收敛回纹（正对匾额后不抢字）
    x.fillStyle = '#1b3f47';
    x.fillRect(fx0 + 8, 18, fx1 - fx0 - 16, h - 36);
    drawGoldLine(x, (ctx) => {
      ctx.strokeRect(fx0 + 8, 18, fx1 - fx0 - 16, h - 36);
      ctx.strokeRect(fx0 + 16, 26, fx1 - fx0 - 32, h - 52);
      // 枋心上下回纹齿
      for (let gx = fx0 + 26; gx < fx1 - 36; gx += 26) {
        ctx.strokeRect(gx, 32, 16, 12);
        ctx.strokeRect(gx, h - 44, 16, 12);
      }
    }, 2.0);

    // 外框双线描金与区段竖线
    drawGoldLine(x, (ctx) => {
      ctx.strokeRect(6, 6, w - 12, h - 12);
    }, 4.0);
    drawGoldLine(x, (ctx) => {
      ctx.strokeRect(14, 14, w - 28, h - 28);
      for (const sx of [gW, fx0, fx1, w - gW]) {
        ctx.beginPath(); ctx.moveTo(sx, 14); ctx.lineTo(sx, h - 14); ctx.stroke();
      }
    }, 2.0);

    // 旧彩画细微裂漆与褪色微噪
    for (let i = 0; i < 620; i++) {
      x.fillStyle = rng() < 0.6 ? 'rgba(18,12,10,0.12)' : 'rgba(240,225,195,0.06)';
      x.fillRect(rng() * w, rng() * h, 1 + rng() * 3, 1 + rng() * 2);
    }
  }, 1, 1, { aniso, wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping });

  const roughnessMap = new THREE.CanvasTexture(rc);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.ClampToEdgeWrapping;
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.anisotropy = aniso;

  const bumpMap = heightMap(hc, {
    aniso, wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping,
  });
  return { map, bumpMap, roughnessMap };
}

// 匾额 1024x320（精准匹配 2.50x0.78，阳刻金字 bumpMap + roughnessMap）
function makeBoardSet(aniso) {
  const rng = makeRng(211);
  const w = 1024, h = 320;
  const hc = makeCanvas(); hc.width = w; hc.height = h;
  const hx = hc.getContext('2d');
  hx.fillStyle = '#585858'; hx.fillRect(0, 0, w, h);

  const rc = makeCanvas(); rc.width = w; rc.height = h;
  const rx = rc.getContext('2d');
  rx.fillStyle = 'rgb(148,148,148)'; rx.fillRect(0, 0, w, h); // 黑褐漆底 0.58

  const map = canvasTex(w, h, (x) => {
    x.fillStyle = '#18110c'; x.fillRect(0, 0, w, h);
    // 极细暗木纹底
    for (let i = 0; i < 90; i++) {
      const gy = rng() * h;
      x.strokeStyle = rng() < 0.5 ? 'rgba(65,42,24,0.16)' : 'rgba(8,5,3,0.22)';
      x.lineWidth = 1 + rng() * 2;
      x.beginPath(); x.moveTo(0, gy); x.lineTo(w, gy + (rng() - 0.5) * 6); x.stroke();
    }
    // 内凹双金线
    const drawFrame = (ctx, col, lw1, lw2) => {
      ctx.strokeStyle = col;
      ctx.lineWidth = lw1; ctx.strokeRect(18, 18, w - 36, h - 36);
      ctx.lineWidth = lw2; ctx.strokeRect(32, 32, w - 64, h - 64);
    };
    drawFrame(x, '#c89e4c', 8, 3);
    drawFrame(hx, '#dcdcdc', 9, 4);
    drawFrame(rx, 'rgb(66,66,66)', 9, 4); // 金线 0.26

    // 阳刻描金字“巷 口”
    const font = '700 176px "Songti SC","STSong","SimSun","Noto Serif SC",serif';
    x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = font;
    x.fillStyle = 'rgba(0,0,0,0.55)';
    x.fillText('巷  口', w / 2 + 4, h / 2 + 12);
    const tg = x.createLinearGradient(0, 72, 0, h - 72);
    tg.addColorStop(0, '#f0d284'); tg.addColorStop(0.55, '#d5a84e'); tg.addColorStop(1, '#a97b2c');
    x.fillStyle = tg;
    x.fillText('巷  口', w / 2, h / 2 + 6);

    hx.textAlign = 'center'; hx.textBaseline = 'middle'; hx.font = font;
    hx.fillStyle = '#f2f2f2'; hx.fillText('巷  口', w / 2, h / 2 + 6);

    rx.textAlign = 'center'; rx.textBaseline = 'middle'; rx.font = font;
    rx.fillStyle = 'rgb(66,66,66)'; rx.fillText('巷  口', w / 2, h / 2 + 6);
  }, 1, 1, { aniso, wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping });

  const roughnessMap = new THREE.CanvasTexture(rc);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.ClampToEdgeWrapping;
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.anisotropy = aniso;

  const bumpMap = heightMap(hc, {
    aniso, wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping,
  });
  return { map, bumpMap, roughnessMap };
}

// 4 行 × 2 列错缝青石条石（512x512，同步 bumpMap + roughnessMap）
function makeStoneSet(aniso) {
  const rng = makeRng(937);
  const w = 512, h = 512;
  const rows = 4, cols = 2;
  const rowH = h / rows, colW = w / cols;

  const hc = makeCanvas(); hc.width = w; hc.height = h;
  const hx = hc.getContext('2d');
  hx.fillStyle = '#b4b4b4'; hx.fillRect(0, 0, w, h);

  const rc = makeCanvas(); rc.width = w; rc.height = h;
  const rx = rc.getContext('2d');
  rx.fillStyle = 'rgb(200,200,200)'; rx.fillRect(0, 0, w, h); // 石面 0.78

  const map = canvasTex(w, h, (x) => {
    x.fillStyle = '#484f55'; x.fillRect(0, 0, w, h);
    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * (colW * 0.5);
      for (let c = -1; c <= cols; c++) {
        const bx = c * colW + offset;
        const by = r * rowH;
        const tone = (rng() - 0.5) * 18;
        const br = Math.round(72 + tone), bg = Math.round(79 + tone), bb = Math.round(85 + tone);
        x.fillStyle = `rgb(${br},${bg},${bb})`;
        x.fillRect(bx + 3, by + 3, colW - 6, rowH - 6);
        // 倒角亮边
        x.strokeStyle = 'rgba(155,168,178,0.22)'; x.lineWidth = 2;
        x.strokeRect(bx + 4, by + 4, colW - 8, rowH - 8);
        // 勾缝压暗 + 高度凹槽 + 缝粗糙度 0.95
        x.strokeStyle = 'rgba(20,24,28,0.75)'; x.lineWidth = 5;
        x.strokeRect(bx, by, colW, rowH);
        hx.strokeStyle = '#262626'; hx.lineWidth = 6;
        hx.strokeRect(bx, by, colW, rowH);
        rx.strokeStyle = 'rgb(242,242,242)'; rx.lineWidth = 6;
        rx.strokeRect(bx, by, colW, rowH);
      }
    }
    // fBM 石斑与凿痕短斜线
    for (let i = 0; i < 3200; i++) {
      const px = rng() * w, py = rng() * h;
      const f = archFbm(px * 0.04, py * 0.04);
      const v = Math.round(54 + f * 52);
      x.fillStyle = `rgba(${v},${v + 5},${v + 9},0.28)`;
      x.fillRect(px, py, 2 + rng() * 3, 2 + rng() * 3);
      const hv = Math.round(135 + (f - 0.5) * 70);
      hx.fillStyle = `rgba(${hv},${hv},${hv},0.28)`;
      hx.fillRect(px, py, 3, 3);
    }
    for (let i = 0; i < 240; i++) {
      const px = rng() * w, py = rng() * h;
      x.strokeStyle = 'rgba(18,22,26,0.22)'; x.lineWidth = 1.1;
      x.beginPath(); x.moveTo(px, py); x.lineTo(px + 5 + rng() * 8, py + 2 + rng() * 3); x.stroke();
      hx.strokeStyle = 'rgba(60,60,60,0.35)'; hx.lineWidth = 1.1;
      hx.beginPath(); hx.moveTo(px, py); hx.lineTo(px + 5 + rng() * 8, py + 2 + rng() * 3); hx.stroke();
    }
  }, 1, 1, { aniso });

  const roughnessMap = new THREE.CanvasTexture(rc);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.anisotropy = aniso;

  const bumpMap = heightMap(hc, { aniso });
  return { map, bumpMap, roughnessMap };
}

// 江南抹灰粉墙（512x512，泥刀波纹 + 隐砖纹 + 细裂纹 + bumpMap）
function makeWallSet(aniso) {
  const rng = makeRng(521);
  const w = 512, h = 512;
  const hc = makeCanvas(); hc.width = w; hc.height = h;
  const hx = hc.getContext('2d');
  hx.fillStyle = '#808080'; hx.fillRect(0, 0, w, h);

  const map = canvasTex(w, h, (x) => {
    x.fillStyle = '#b2b0a6'; x.fillRect(0, 0, w, h);
    // 抹灰泥刀软波纹
    for (let i = 0; i < 85; i++) {
      const px = rng() * w, py = rng() * h, rad = 36 + rng() * 78;
      const bright = rng() < 0.5;
      const g = x.createRadialGradient(px, py, 4, px, py, rad);
      g.addColorStop(0, bright ? 'rgba(210,208,198,0.14)' : 'rgba(116,120,115,0.14)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = g; x.fillRect(px - rad, py - rad, rad * 2, rad * 2);
      const hg = hx.createRadialGradient(px, py, 4, px, py, rad);
      hg.addColorStop(0, bright ? 'rgba(165,165,165,0.22)' : 'rgba(95,95,95,0.22)');
      hg.addColorStop(1, 'rgba(128,128,128,0)');
      hx.fillStyle = hg; hx.fillRect(px - rad, py - rad, rad * 2, rad * 2);
    }
    // 5% 微弱青砖透底隐纹
    x.strokeStyle = 'rgba(62,68,72,0.05)'; x.lineWidth = 2;
    for (let ry = 0; ry < h; ry += 32) {
      x.beginPath(); x.moveTo(0, ry); x.lineTo(w, ry); x.stroke();
      const off = ((ry / 32) % 2) * 32;
      for (let rx = off; rx < w; rx += 64) {
        x.beginPath(); x.moveTo(rx, ry); x.lineTo(rx, ry + 32); x.stroke();
      }
    }
    // 12 条随机细裂纹
    for (let i = 0; i < 12; i++) {
      let cx = rng() * w, cy = rng() * h;
      x.strokeStyle = 'rgba(58,62,60,0.22)'; x.lineWidth = 0.9;
      hx.strokeStyle = 'rgba(40,40,40,0.45)'; hx.lineWidth = 1.0;
      x.beginPath(); hx.beginPath();
      x.moveTo(cx, cy); hx.moveTo(cx, cy);
      for (let s = 0; s < 7; s++) {
        cx += (rng() - 0.5) * 26; cy += 8 + rng() * 18;
        x.lineTo(cx, cy); hx.lineTo(cx, cy);
      }
      x.stroke(); hx.stroke();
    }
  }, 1, 1, { aniso });

  const bumpMap = heightMap(hc, { aniso });
  return { map, bumpMap };
}

// 灯笼绢纸竹骨纹理（256x256，中段暖金芯 #ffd084 -> 上下极暗朱红 #8c1f0e）
function makeLanternTexture(aniso) {
  const rng = makeRng(313);
  return canvasTex(256, 256, (x, w, h) => {
    const g = x.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0.0, '#8c1f0e');
    g.addColorStop(0.22, '#df5c1f');
    g.addColorStop(0.42, '#ffd084');
    g.addColorStop(0.58, '#ffd084');
    g.addColorStop(0.78, '#df5c1f');
    g.addColorStop(1.0, '#8c1f0e');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
    // 16 道横向细竹骨暗线
    for (let i = 1; i < 16; i++) {
      const py = (i / 16) * h;
      x.fillStyle = 'rgba(84,18,6,0.26)'; x.fillRect(0, py, w, 1.8);
      x.fillStyle = 'rgba(255,232,175,0.14)'; x.fillRect(0, py + 1.8, w, 1.0);
    }
    // 绢纸纤维微噪
    for (let i = 0; i < 1400; i++) {
      x.fillStyle = rng() < 0.5 ? 'rgba(255,244,210,0.06)' : 'rgba(110,24,8,0.07)';
      x.fillRect(rng() * w, rng() * h, 1 + rng() * 3, 1 + rng() * 2);
    }
  }, 1, 1, { aniso, wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping });
}

// 底部接触阴影贴片（12.6x6.8 圆角矩形径向羽化）
function makeAoDecalTex(aniso) {
  const w = 256, h = 128;
  const c = makeCanvas(); c.width = w; c.height = h;
  const x = c.getContext('2d');
  const img = x.createImageData(w, h);
  for (let py = 0; py < h; py++) {
    const ny = (py / (h - 1)) * 2 - 1;
    for (let px = 0; px < w; px++) {
      const nx = (px / (w - 1)) * 2 - 1;
      // 圆角矩形距离场
      const qx = Math.max(0, Math.abs(nx) - 0.62);
      const qy = Math.max(0, Math.abs(ny) - 0.48);
      const d = Math.hypot(qx / 0.38, qy / 0.52);
      const a = (1 - smoothstep(0.0, 1.0, d)) * 0.50;
      const i = (py * w + px) * 4;
      img.data[i] = 4; img.data[i + 1] = 13; img.data[i + 2] = 22;
      img.data[i + 3] = Math.round(a * 255);
    }
  }
  x.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = aniso;
  return tex;
}

// ---------- 四坡闭环歇山檐参数化曲面公式（tGable = 0.40，起翘 0.36 * height） ----------
const ROOF_TGABLE = 0.40;

function roofLift(e, s, height) {
  return height * 0.36 * Math.pow(e, 2.2) * Math.pow(s, 1.8);
}
function roofFlareX(e, s, width) {
  return (width * 0.032) * Math.pow(e, 2.2) * Math.pow(s, 1.6);
}
function roofFlareZ(e, s, depth) {
  return (depth * 0.055) * Math.pow(e, 2.2) * Math.pow(s, 1.6);
}

function evalRoofFrontBack(u, t, width, depth, height, ridgeRatio, side) {
  const ridgeHalf = (width * 0.5) * ridgeRatio;
  const s = Math.max(0, (t - ROOF_TGABLE) / (1 - ROOF_TGABLE));
  const edgeU = Math.max(0, (Math.abs(u) - 0.58) / 0.42);
  const halfW = ridgeHalf + (width * 0.5 - ridgeHalf) * s;
  const x = u * halfW + Math.sign(u) * roofFlareX(edgeU, s, width);
  const z = side * ((depth * 0.5) * t + roofFlareZ(edgeU, s, depth));
  const y = height * (1 - Math.pow(t, 1.55)) + roofLift(edgeU, s, height);
  return { x, y, z, edgeU, s };
}

function evalRoofWing(v, s, width, depth, height, ridgeRatio, sideX) {
  const ridgeHalf = (width * 0.5) * ridgeRatio;
  const t = ROOF_TGABLE + s * (1 - ROOF_TGABLE);
  const eV = Math.abs(v);
  const x = sideX * (ridgeHalf + (width * 0.5 - ridgeHalf) * s + roofFlareX(eV, s, width));
  const z = v * ((depth * 0.5) * t + roofFlareZ(eV, s, depth));
  const y = height * (1 - Math.pow(t, 1.55)) + roofLift(eV, s, height);
  return { x, y, z, eV, t };
}

// 生成四坡闭环厚屋壳（tileGeo 屋面 + underGeo 望板与封檐 + gableGeo 山花板 + eaveEdges 四边檐口曲线）
function roofGeometry(width, depth, height, ridgeRatio, thick) {
  const segX = 32, segT = 12, segV = 12, segS = 8;
  const tPos = [], tUv = [], tIdx = [];
  const uPos = [], uUv = [], uIdx = [];

  // 1) 前后两坡
  for (const side of [-1, 1]) {
    const tBase = tPos.length / 3;
    const uBase = uPos.length / 3;
    const arcLen = new Float32Array(segX + 1);
    const prevP = Array.from({ length: segX + 1 }, () => null);

    for (let it = 0; it <= segT; it++) {
      const t = it / segT;
      for (let ix = 0; ix <= segX; ix++) {
        const u = (ix / segX) * 2 - 1;
        const p = evalRoofFrontBack(u, t, width, depth, height, ridgeRatio, side);
        if (prevP[ix]) {
          arcLen[ix] += Math.hypot(p.x - prevP[ix].x, p.y - prevP[ix].y, p.z - prevP[ix].z);
        }
        prevP[ix] = p;
        const uvU = p.x / 1.60;
        const uvV = arcLen[ix] / 1.20;
        tPos.push(p.x, p.y, p.z); tUv.push(uvU, uvV);
        uPos.push(p.x, p.y - thick, p.z); uUv.push(uvU, uvV);
      }
    }
    for (let it = 0; it < segT; it++) {
      for (let ix = 0; ix < segX; ix++) {
        const a = tBase + it * (segX + 1) + ix, b = a + 1, c = a + segX + 1, d = c + 1;
        const ua = uBase + it * (segX + 1) + ix, ub = ua + 1, uc = ua + segX + 1, ud = uc + 1;
        if (side > 0) {
          tIdx.push(a, c, b, b, c, d);
          uIdx.push(ua, ub, uc, ub, ud, uc);
        } else {
          tIdx.push(a, b, c, b, d, c);
          uIdx.push(ua, uc, ub, ub, uc, ud);
        }
      }
    }
  }

  // 2) 左右两翼坡（s ∈ [0, 1]，在 |u|=1 / |v|=1 处与前后坡零裂缝咬合）
  for (const sideX of [-1, 1]) {
    const tBase = tPos.length / 3;
    const uBase = uPos.length / 3;
    const arcLen = new Float32Array(segV + 1);
    const prevP = Array.from({ length: segV + 1 }, () => null);

    for (let is = 0; is <= segS; is++) {
      const s = is / segS;
      for (let iv = 0; iv <= segV; iv++) {
        const v = (iv / segV) * 2 - 1;
        const p = evalRoofWing(v, s, width, depth, height, ridgeRatio, sideX);
        if (prevP[iv]) {
          arcLen[iv] += Math.hypot(p.x - prevP[iv].x, p.y - prevP[iv].y, p.z - prevP[iv].z);
        }
        prevP[iv] = p;
        const uvU = p.z / 1.60;
        const uvV = arcLen[iv] / 1.20;
        tPos.push(p.x, p.y, p.z); tUv.push(uvU, uvV);
        uPos.push(p.x, p.y - thick, p.z); uUv.push(uvU, uvV);
      }
    }
    for (let is = 0; is < segS; is++) {
      for (let iv = 0; iv < segV; iv++) {
        const a = tBase + is * (segV + 1) + iv, b = a + 1, c = a + segV + 1, d = c + 1;
        const ua = uBase + is * (segV + 1) + iv, ub = ua + 1, uc = ua + segV + 1, ud = uc + 1;
        if (sideX > 0) {
          tIdx.push(a, b, c, b, d, c);
          uIdx.push(ua, uc, ub, ub, uc, ud);
        } else {
          tIdx.push(a, c, b, b, c, d);
          uIdx.push(ua, ub, uc, ub, ud, uc);
        }
      }
    }
  }

  // 3) 封檐板带：沿 t=1 四周逆时针闭环缝合上下屋壳
  const eaveFront = [], eaveBack = [], eaveRight = [], eaveLeft = [];
  for (let ix = 0; ix <= segX; ix++) {
    const u = (ix / segX) * 2 - 1;
    eaveFront.push(evalRoofFrontBack(u, 1, width, depth, height, ridgeRatio, 1));
    eaveBack.push(evalRoofFrontBack(-u, 1, width, depth, height, ridgeRatio, -1));
  }
  for (let iv = 0; iv <= segV; iv++) {
    const v = 1 - (iv / segV) * 2; // +1 -> -1
    eaveRight.push(evalRoofWing(v, 1, width, depth, height, ridgeRatio, 1));
    eaveLeft.push(evalRoofWing(-v, 1, width, depth, height, ridgeRatio, -1));
  }
  const stitchEdge = (pts) => {
    const base = uPos.length / 3;
    let acc = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (i > 0) acc += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y, p.z - pts[i - 1].z);
      uPos.push(p.x, p.y, p.z); uUv.push(acc / 1.80, 1);
      uPos.push(p.x, p.y - thick, p.z); uUv.push(acc / 1.80, 0);
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const t0 = base + i * 2, b0 = t0 + 1, t1 = t0 + 2, b1 = t0 + 3;
      uIdx.push(t0, b0, t1, t1, b0, b1);
    }
  };
  stitchEdge(eaveFront);
  stitchEdge(eaveRight);
  stitchEdge(eaveBack);
  stitchEdge(eaveLeft);

  // 4) 两侧山花板（封闭 t ∈ [0, tGable] 曲边三角形）
  const gPos = [], gUv = [], gIdx = [];
  const ridgeHalf = (width * 0.5) * ridgeRatio;
  const gSeg = 6;
  for (const sideX of [-1, 1]) {
    const gx = sideX * (ridgeHalf - 0.06);
    const base = gPos.length / 3;
    const apexY = height;
    const baseY = height * (1 - Math.pow(ROOF_TGABLE, 1.55)) - thick * 0.5;
    gPos.push(gx, apexY, 0); gUv.push(0.5, 1);
    for (let i = 1; i <= gSeg; i++) {
      const t = (i / gSeg) * ROOF_TGABLE;
      const z = (depth * 0.5) * t;
      const y = height * (1 - Math.pow(t, 1.55)) - thick * 0.35;
      gPos.push(gx, y, z); gUv.push(0.5 + t, y / height);
      gPos.push(gx, y, -z); gUv.push(0.5 - t, y / height);
    }
    // 顶部扇面与下段条带
    for (let i = 1; i <= gSeg; i++) {
      const fCur = base + 1 + (i - 1) * 2;
      const bCur = fCur + 1;
      if (i === 1) {
        if (sideX > 0) gIdx.push(base, fCur, bCur);
        else gIdx.push(base, bCur, fCur);
      } else {
        const fPrev = base + 1 + (i - 2) * 2;
        const bPrev = fPrev + 1;
        if (sideX > 0) gIdx.push(fPrev, fCur, bPrev, bPrev, fCur, bCur);
        else gIdx.push(fPrev, bPrev, fCur, bPrev, bCur, fCur);
      }
    }
    // 补底封边防止微缝
    const fLast = base + 1 + (gSeg - 1) * 2;
    const bLast = fLast + 1;
    const cBot = gPos.length / 3;
    gPos.push(gx, baseY, 0); gUv.push(0.5, 0);
    if (sideX > 0) gIdx.push(fLast, cBot, bLast);
    else gIdx.push(fLast, bLast, cBot);
  }

  const mkGeo = (pos, uv, idx) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  };

  return {
    tileGeo: mkGeo(tPos, tUv, tIdx),
    underGeo: mkGeo(uPos, uUv, uIdx),
    gableGeo: mkGeo(gPos, gUv, gIdx),
    eaveEdges: [eaveFront, eaveRight, eaveBack, eaveLeft],
  };
}

// 屋面连续贴坡雪壳（复用四坡闭环公式，翘角风口收薄，瓦沟对齐 alphaMap + 冷暖顶点色）
function roofSnowThick(u, t, edge) {
  const drift = 0.5 + 0.5 * Math.sin(u * 5.7 + 0.8) * Math.cos(t * 6.4 - 0.4);
  const overhang = 0.052 + 0.031 * Math.sin(16 * u + 1.6) + 0.012 * Math.sin(45 * u);
  const eaveLip = Math.pow(Math.max(0, (t - 0.84) / 0.16), 1.4) * overhang;
  const windBlown = 1.0 - Math.pow(edge, 1.8) * 0.72;
  return (0.014 + drift * 0.036 + eaveLip) * windBlown;
}

function roofSnowGeometry(width, depth, height, ridgeRatio) {
  const segX = 32, segT = 12, segV = 12, segS = 8;
  const pos = [], uv = [], col = [], idx = [];
  const cShade = new THREE.Color('#adc5d4');
  const cLit = new THREE.Color('#edf6fa');
  const tmp = new THREE.Color();

  for (const side of [-1, 1]) {
    const base = pos.length / 3;
    for (let it = 0; it <= segT; it++) {
      const t = it / segT;
      for (let ix = 0; ix <= segX; ix++) {
        const u = (ix / segX) * 2 - 1;
        const p = evalRoofFrontBack(u, t, width, depth, height, ridgeRatio, side);
        const th = roofSnowThick(u, t, p.edgeU);
        pos.push(p.x, p.y + th, p.z);
        uv.push(p.x / 1.60, t);
        tmp.copy(cShade).lerp(cLit, Math.min(1, th / 0.055));
        col.push(tmp.r, tmp.g, tmp.b);
      }
    }
    for (let it = 0; it < segT; it++) {
      for (let ix = 0; ix < segX; ix++) {
        const a = base + it * (segX + 1) + ix, b = a + 1, c = a + segX + 1, d = c + 1;
        if (side > 0) idx.push(a, c, b, b, c, d);
        else idx.push(a, b, c, b, d, c);
      }
    }
  }

  for (const sideX of [-1, 1]) {
    const base = pos.length / 3;
    for (let is = 0; is <= segS; is++) {
      const s = is / segS;
      for (let iv = 0; iv <= segV; iv++) {
        const v = (iv / segV) * 2 - 1;
        const p = evalRoofWing(v, s, width, depth, height, ridgeRatio, sideX);
        const th = roofSnowThick(v, p.t, p.eV);
        pos.push(p.x, p.y + th, p.z);
        uv.push(p.z / 1.60, p.t);
        tmp.copy(cShade).lerp(cLit, Math.min(1, th / 0.055));
        col.push(tmp.r, tmp.g, tmp.b);
      }
    }
    for (let is = 0; is < segS; is++) {
      for (let iv = 0; iv < segV; iv++) {
        const a = base + is * (segV + 1) + iv, b = a + 1, c = a + segV + 1, d = c + 1;
        if (sideX > 0) idx.push(a, b, c, b, d, c);
        else idx.push(a, c, b, b, c, d);
      }
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// L 形 45° 对角拼接侧墙小瓦檐（纵墙+翼墙连续无 Z-fighting，同物理瓦宽 1.60/1.20，翼墙柱下遮蔽区无雪）
function makeWallLRoof(sx) {
  const halfSpan = 0.52, h = 0.36, thick = 0.06;
  const cx = sx * 4.25, cz = -0.35;
  const zBack = -5.90, xInner = sx * 3.04;
  const tPos = [], tUv = [], tIdx = [];
  const uPos = [], uUv = [], uIdx = [];
  const sPos = [], sUv = [], sCol = [], sIdx = [];
  const cShade = new THREE.Color('#adc5d4');
  const cLit = new THREE.Color('#edf6fa');
  const tmp = new THREE.Color();

  const addQuad = (posArr, uvArr, idxArr, p00, p10, p01, p11, uv00, uv10, uv01, uv11, wantUp) => {
    const base = posArr.length / 3;
    posArr.push(p00[0], p00[1], p00[2], p10[0], p10[1], p10[2], p01[0], p01[1], p01[2], p11[0], p11[1], p11[2]);
    uvArr.push(uv00[0], uv00[1], uv10[0], uv10[1], uv01[0], uv01[1], uv11[0], uv11[1]);
    const ux = p10[0] - p00[0], uy = p10[1] - p00[1], uz = p10[2] - p00[2];
    const vx = p01[0] - p00[0], vy = p01[1] - p00[1], vz = p01[2] - p00[2];
    const ny = uz * vx - ux * vz;
    if ((ny >= 0) === wantUp) idxArr.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    else idxArr.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
  };

  const slopeY = (t) => h * (1 - Math.pow(t, 1.35));
  const segT = 4;

  // 1) 纵墙双坡（dir = +1 外坡, -1 内坡，拐角按 45° 对角斜接）
  for (const dir of [-1, 1]) {
    for (let it = 0; it < segT; it++) {
      const t0 = it / segT, t1 = (it + 1) / segT;
      const o0 = t0 * halfSpan, o1 = t1 * halfSpan;
      const x0 = cx + sx * dir * o0, x1 = cx + sx * dir * o1;
      const y0 = slopeY(t0), y1 = slopeY(t1);
      const zEnd0 = cz + dir * o0, zEnd1 = cz + dir * o1;
      const sLen0 = Math.hypot(o0, h - y0) / 1.20;
      const sLen1 = Math.hypot(o1, h - y1) / 1.20;
      addQuad(tPos, tUv, tIdx, [x0, y0, zBack], [x0, y0, zEnd0], [x1, y1, zBack], [x1, y1, zEnd1],
        [zBack / 1.60, sLen0], [zEnd0 / 1.60, sLen0], [zBack / 1.60, sLen1], [zEnd1 / 1.60, sLen1], true);
      addQuad(uPos, uUv, uIdx, [x0, y0 - thick, zBack], [x0, y0 - thick, zEnd0],
        [x1, y1 - thick, zBack], [x1, y1 - thick, zEnd1], [0, 0], [1, 0], [0, 1], [1, 1], false);
      // 纵墙顶连续薄雪（厚 0.025–0.048）
      const th0 = 0.025 + t0 * 0.020, th1 = 0.025 + t1 * 0.020;
      const sb = sPos.length / 3;
      addQuad(sPos, sUv, sIdx, [x0, y0 + th0, zBack], [x0, y0 + th0, zEnd0], [x1, y1 + th1, zBack], [x1, y1 + th1, zEnd1],
        [zBack / 1.60, t0], [zEnd0 / 1.60, t0], [zBack / 1.60, t1], [zEnd1 / 1.60, t1], true);
      for (let k = sb; k < sPos.length / 3; k++) {
        tmp.copy(cShade).lerp(cLit, k % 2 ? 0.85 : 0.55);
        sCol.push(tmp.r, tmp.g, tmp.b);
      }
    }
  }

  // 2) 翼墙双坡（dir = +1 前坡, -1 后坡，拐角与纵墙严格拼缝）
  for (const dir of [-1, 1]) {
    for (let it = 0; it < segT; it++) {
      const t0 = it / segT, t1 = (it + 1) / segT;
      const o0 = t0 * halfSpan, o1 = t1 * halfSpan;
      const z0 = cz + dir * o0, z1 = cz + dir * o1;
      const y0 = slopeY(t0), y1 = slopeY(t1);
      const xEnd0 = cx + sx * dir * o0, xEnd1 = cx + sx * dir * o1;
      const sLen0 = Math.hypot(o0, h - y0) / 1.20;
      const sLen1 = Math.hypot(o1, h - y1) / 1.20;
      addQuad(tPos, tUv, tIdx, [xInner, y0, z0], [xEnd0, y0, z0], [xInner, y1, z1], [xEnd1, y1, z1],
        [xInner / 1.60, sLen0], [xEnd0 / 1.60, sLen0], [xInner / 1.60, sLen1], [xEnd1 / 1.60, sLen1], true);
      addQuad(uPos, uUv, uIdx, [xInner, y0 - thick, z0], [xEnd0, y0 - thick, z0],
        [xInner, y1 - thick, z1], [xEnd1, y1 - thick, z1], [0, 0], [1, 0], [0, 1], [1, 1], false);
      // 翼墙雪避开主檐下 |x|<3.45 遮蔽区，仅在外露段铺雪并向内羽化收零
      const xSnowStart = sx * 3.45;
      const th0 = 0.020 + t0 * 0.018, th1 = 0.020 + t1 * 0.018;
      const sb = sPos.length / 3;
      addQuad(sPos, sUv, sIdx, [xSnowStart, y0 + 0.004, z0], [xEnd0, y0 + th0, z0],
        [xSnowStart, y1 + 0.004, z1], [xEnd1, y1 + th1, z1],
        [xSnowStart / 1.60, 0.02], [xEnd0 / 1.60, t0], [xSnowStart / 1.60, 0.02], [xEnd1 / 1.60, t1], true);
      for (let k = sb; k < sPos.length / 3; k++) {
        tmp.copy(cShade).lerp(cLit, k % 2 ? 0.80 : 0.45);
        sCol.push(tmp.r, tmp.g, tmp.b);
      }
    }
  }

  const build = (p, u, idx, col) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
    if (col) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  };
  return {
    tileGeo: build(tPos, tUv, tIdx),
    underGeo: build(uPos, uUv, uIdx),
    snowGeo: build(sPos, sUv, sIdx, sCol),
  };
}

// 变半径管体（用于正脊两端收尖波浪雪管）
function makeVariableTube(points, radii, radialSegs = 10) {
  const pos = [], uv = [], col = [], idx = [];
  const cShade = new THREE.Color('#adc5d4');
  const cLit = new THREE.Color('#edf6fa');
  const tmp = new THREE.Color();
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const p = points[i], r = radii[i];
    const t = i / (n - 1);
    for (let j = 0; j <= radialSegs; j++) {
      const a = (j / radialSegs) * Math.PI * 2;
      const ny = Math.sin(a), nz = Math.cos(a);
      pos.push(p.x, p.y + ny * r * 0.78, p.z + nz * r);
      uv.push(t * 3, j / radialSegs);
      tmp.copy(cShade).lerp(cLit, 0.5 + 0.5 * ny);
      col.push(tmp.r, tmp.g, tmp.b);
    }
  }
  const stride = radialSegs + 1;
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j, b = a + 1, c = a + stride, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// 三阶卷草雀替（ExtrudeGeometry，厚 0.18，跨度 0.90，下探 0.66）
function makeQuetiGeometry(span, drop, thick, dirX) {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.lineTo(dirX * span, 0);
  s.lineTo(dirX * span, -drop * 0.24);
  s.quadraticCurveTo(dirX * span * 0.86, -drop * 0.34, dirX * span * 0.72, -drop * 0.30);
  s.lineTo(dirX * span * 0.64, -drop * 0.54);
  s.quadraticCurveTo(dirX * span * 0.48, -drop * 0.66, dirX * span * 0.36, -drop * 0.60);
  s.lineTo(dirX * span * 0.28, -drop * 0.88);
  s.quadraticCurveTo(dirX * span * 0.14, -drop * 1.02, 0, -drop);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: true, bevelSize: 0.014, bevelThickness: 0.014, bevelSegments: 2 });
  g.translate(0, 0, -thick * 0.5);
  return g;
}

// S 形向内反卷吞脊鸱吻（宽 0.36，高 0.60，厚 0.22）
function makeChiwenGeometry(dirX) {
  // dirX = +1 位于右端(+2.10)，尾尖向内(-X)反卷
  const inv = -dirX;
  const s = new THREE.Shape();
  s.moveTo(-inv * 0.14, 0.0);
  s.lineTo(inv * 0.20, 0.0);
  s.quadraticCurveTo(inv * 0.22, 0.18, inv * 0.10, 0.30);
  s.quadraticCurveTo(inv * 0.24, 0.44, inv * 0.14, 0.60);
  s.quadraticCurveTo(-inv * 0.02, 0.58, -inv * 0.10, 0.44);
  s.quadraticCurveTo(-inv * 0.18, 0.24, -inv * 0.14, 0.0);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.20, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 2 });
  g.translate(0, 0, -0.10);
  return g;
}

// 台基 28x14 位移积雪（边缘 0.25 归零，过道/柱脚压低，侧墙根堆高至 0.09）
function makePlatformSnowGeometry() {
  const w = 9.76, d = 4.26;
  const g = new THREE.PlaneGeometry(w, d, 28, 14);
  g.rotateX(-Math.PI / 2);
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const cShade = new THREE.Color('#adc5d4');
  const cLit = new THREE.Color('#edf6fa');
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const lx = pos.getX(i), lz = pos.getZ(i);
    const wz = lz - 0.35;
    const edgeX = smoothstep(0.0, 0.25, w * 0.5 - Math.abs(lx));
    const edgeZ = smoothstep(0.0, 0.25, d * 0.5 - Math.abs(lz));
    const edge = edgeX * edgeZ;

    // 两侧纵墙根部堆雪高（最高 0.09）
    const wallDrift = smoothstep(2.9, 4.4, Math.abs(lx)) * 0.068;
    const ripple = (archFbm(lx * 0.65 + 4.2, wz * 0.65 + 1.9) - 0.3) * 0.032;
    let h = (0.024 + wallDrift + Math.max(0, ripple)) * edge;

    // 中央过道踩踏压低至 0–0.015
    const walkClear = 1 - smoothstep(0.85, 1.45, Math.abs(lx));
    h *= (1 - walkClear * 0.72);
    // 柱脚与抱鼓石周边收薄
    const colDist = Math.min(Math.hypot(lx - 2.80, wz), Math.hypot(lx + 2.80, wz));
    h *= smoothstep(0.45, 0.95, colDist);

    pos.setY(i, h);
    tmp.copy(cShade).lerp(cLit, Math.min(1, h / 0.075 + 0.18));
    col[i * 3] = tmp.r; col[i * 3 + 1] = tmp.g; col[i * 3 + 2] = tmp.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

export function buildArchway(aniso = 8) {
  const steps = archwaySteps(aniso);
  let step;
  do step = steps.next(); while (!step.done);
  return step.value;
}

export function* archwaySteps(aniso = 8) {
  const micro = microTexture();
  micro.colorSpace = THREE.NoColorSpace;

  const woodTex = polarTexture('cedar');
  const woodNormal = polarTexture('cedar-normal', false);
  const woodRough = polarTexture('cedar-rough', false);
  yield;
  const redTex = makeLacquerPair(aniso);
  const paintTex = makePaintSet(aniso);
  yield;
  const stoneTex = makeStoneSet(aniso);
  yield;
  const wallTex = makeWallSet(aniso);
  yield;
  const boardTex = makeBoardSet(aniso);
  yield;
  const lanternTex = makeLanternTexture(aniso);
  const snowRough = polarTexture('snow-rough-v13', false);
  const snowMask = polarTexture('eave-snow', false);
  snowMask.wrapT = THREE.ClampToEdgeWrapping;

  const mats = {
    wood: new THREE.MeshStandardMaterial({
      map: woodTex, normalMap: woodNormal, normalScale: new THREE.Vector2(0.45, 0.45),
      roughness: 1.0, roughnessMap: woodRough, metalness: 0.0, vertexColors: true,
    }),
    red: new THREE.MeshStandardMaterial({
      map: redTex.map, bumpMap: micro, bumpScale: 0.008,
      roughness: 1.0, roughnessMap: redTex.roughnessMap, metalness: 0.04,
      envMapIntensity: 0.52,
    }),
    paint: new THREE.MeshStandardMaterial({
      map: paintTex.map, bumpMap: paintTex.bumpMap, bumpScale: .011,
      roughness: 1.0, roughnessMap: paintTex.roughnessMap, metalness: 0.08,
    }),
    tile: new THREE.MeshStandardMaterial({
      map: polarTexture('pantile'), normalMap: polarTexture('pantile-normal', false), normalScale: new THREE.Vector2(0.75, 0.75),
      roughness: 1.0, roughnessMap: polarTexture('pantile-rough', false), metalness: 0.05, vertexColors: true,
    }),
    stone: new THREE.MeshStandardMaterial({
      map: stoneTex.map, bumpMap: stoneTex.bumpMap, bumpScale: .025,
      roughness: 1.0, roughnessMap: stoneTex.roughnessMap, metalness: 0.0, vertexColors: true,
    }),
    wall: new THREE.MeshStandardMaterial({
      map: wallTex.map, bumpMap: wallTex.bumpMap, bumpScale: .018,
      roughness: 0.92, metalness: 0.0, vertexColors: true,
    }),
    gold: new THREE.MeshStandardMaterial({
      color: '#c9a04e', bumpMap: micro, bumpScale: 0.004, roughness: 0.43, metalness: 0.82, envMapIntensity: 0.95,
    }),
    board: new THREE.MeshStandardMaterial({
      map: boardTex.map, bumpMap: boardTex.bumpMap, bumpScale: .016,
      roughness: 1.0, roughnessMap: boardTex.roughnessMap, metalness: 0.15,
    }),
    lantern: new THREE.MeshStandardMaterial({
      map: lanternTex, roughness: 0.78, metalness: 0.0,
      emissive: '#ffffff', emissiveMap: lanternTex, emissiveIntensity: 1.35,
    }),
    snow: new THREE.MeshStandardMaterial({
      color: '#d8e7ef', bumpMap: micro, bumpScale: 0.018,
      roughness: 1.0, roughnessMap: snowRough, metalness: 0.0,
      emissive: '#0f242e', emissiveIntensity: 0.11, vertexColors: true,
    }),
    snowRoof: new THREE.MeshStandardMaterial({
      color: '#d8e7ef', bumpMap: micro, bumpScale: 0.016,
      roughness: 1.0, roughnessMap: snowRough, metalness: 0.0,
      emissive: '#0f242e', emissiveIntensity: 0.11, vertexColors: true,
      alphaMap: snowMask, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    }),
  };

  const buckets = new Map(Object.keys(mats).map((k) => [k, []]));
  const colorMats = new Set(['wood', 'tile', 'stone', 'wall', 'snow', 'snowRoof']);
  const darkAliases = {
    woodDark: ['wood', new THREE.Color('#806754')],
    stoneDark: ['stone', new THREE.Color('#747a80')],
    tileDark: ['tile', new THREE.Color('#64707a')],
  };

  const put = (mat, rawGeo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
    const alias = darkAliases[mat];
    const targetMat = alias ? alias[0] : mat;
    let geo = rawGeo;
    if (geo.index) {
      const flat = geo.toNonIndexed();
      geo.dispose();
      geo = flat;
    }
    if (!geo.attributes.normal) geo.computeVertexNormals();
    if (!geo.attributes.uv) {
      geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
    }
    if (alias) ensureVertexColor(geo, alias[1].r, alias[1].g, alias[1].b);
    else if (colorMats.has(targetMat)) ensureVertexColor(geo, 1, 1, 1);
    else if (geo.attributes.color) geo.deleteAttribute('color');

    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
      new THREE.Vector3(1, 1, 1),
    );
    geo.applyMatrix4(m);
    buckets.get(targetMat).push(geo);
  };

  const box = (mat, w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (mat === 'wood' || mat === 'woodDark') bakeBoxUV(g, w, h, d, 1.80, 0.70, true);
    else if (mat === 'stone' || mat === 'stoneDark') bakeBoxUV(g, w, h, d, 1.60, 1.20, false);
    else if (mat === 'wall') { bakeBoxUV(g, w, h, d, 2.40, 2.40, false); paintWallVertexColor(g, h); }
    else if (mat === 'red') bakeBoxUV(g, w, h, d, 1.80, 1.80, true);
    else if (mat === 'paint' || mat === 'board') clampSideUV(g, 0.008, 0.08);
    put(mat, g, x, y, z, rx, ry, rz);
  };

  const cyl = (mat, r0, r1, h, x, y, z, seg = 18, rx = 0, ry = 0, rz = 0, uvScale = null) => {
    const g = new THREE.CylinderGeometry(r0, r1, h, seg);
    if (uvScale) scaleCylUV(g, uvScale[0], uvScale[1]);
    put(mat, g, x, y, z, rx, ry, rz);
  };

  // 1) 埋地基脚 + 台基 + 修正递降三阶石梯 + 位移台基雪
  box('stoneDark', 10.2, 1.20, 4.6, 0, -0.60, -0.35);
  box('stone', 10.0, 0.32, 4.5, 0, 0.16, -0.35);
  put('snow', makePlatformSnowGeometry(), 0, 0.32, -0.35);

  const stepSpecs = [
    [5.0, 0.24, 0.12, 2.13],
    [5.4, 0.16, 0.08, 2.57],
    [5.8, 0.08, 0.04, 3.01],
  ];
  stepSpecs.forEach(([sw, sh, sy, sz], idx) => {
    box('stone', sw, sh, 0.46, 0, sy, sz);
    // 石阶左右外端(|x|>1.75)零星残雪坡，中段留青石踏面
    for (const sx of [-1, 1]) {
      const snowW = sw * 0.5 - 1.75;
      if (snowW > 0.2) {
        const sg = new THREE.SphereGeometry(1, 10, 6);
        sg.scale(snowW * 0.48, 0.022 + idx * 0.004, 0.17);
        ensureVertexColor(sg, 0.85, 0.91, 0.95);
        put('snow', sg, sx * (1.75 + snowW * 0.52), sy + sh * 0.5 + 0.006, sz + 0.02);
      }
    }
  });

  yield;
  // 2) 双柱（柱距 5.60，柱高 5.52，两级收分柱础，前后夹柱抱鼓石，三阶卷草雀替）
  for (const sx of [-1, 1]) {
    const x = sx * 2.80;
    // 两级柱础 + 莲瓣环
    box('stoneDark', 0.94, 0.40, 0.94, x, 0.52, 0);
    cyl('stone', 0.35, 0.45, 0.24, x, 0.84, 0, 20);
    cyl('stone', 0.33, 0.37, 0.12, x, 1.02, 0, 20);
    // 朱漆柱身 + 底金箍 + 顶紧颈木箍（已去石柱头）
    cyl('red', 0.27, 0.32, 5.52, x, 3.82, 0, 24, 0, 0, 0, [1.0, 3.0]);
    cyl('gold', 0.33, 0.33, 0.07, x, 1.12, 0, 22);
    cyl('woodDark', 0.30, 0.30, 0.10, x, 6.06, 0, 20);

    // 前后夹柱式抱鼓石（须弥底座 + 束腰 + 前后双鼓身与鼓心凸台）
    box('stoneDark', 0.38, 0.24, 1.48, x, 0.44, 0);
    box('stone', 0.32, 0.26, 1.30, x, 0.69, 0);
    for (const sz of [-1, 1]) {
      cyl('stone', 0.26, 0.26, 0.24, x, 0.96, sz * 0.54, 20, 0, 0, Math.PI / 2);
      cyl('stone', 0.14, 0.14, 0.30, x, 0.96, sz * 0.54, 16, 0, 0, Math.PI / 2);
    }
    // 露天前抱鼓石顶微型收边拱雪（替代被遮蔽的柱头方雪）
    const dSnow = new THREE.SphereGeometry(0.19, 10, 6);
    dSnow.scale(0.68, 0.15, 0.95);
    ensureVertexColor(dSnow, 0.88, 0.94, 0.97);
    put('snow', dSnow, x, 1.22, 0.54);

    // 三阶卷草雀替
    put('wood', makeQuetiGeometry(0.90, 0.66, 0.18, -sx), x - sx * 0.28, 6.10, 0);
  }

  yield;
  // 3) 额枋、彩画板（5.06x0.38 严卡柱间）、垫板、小额枋、平板枋
  box('wood', 7.40, 0.44, 0.42, 0, 6.32, 0);
  box('paint', 5.06, 0.38, 0.04, 0, 6.32, 0.22);
  box('paint', 5.06, 0.38, 0.04, 0, 6.32, -0.22);
  box('red', 7.50, 0.10, 0.48, 0, 6.59, 0);
  box('wood', 7.60, 0.14, 0.50, 0, 6.71, 0);
  box('woodDark', 8.00, 0.10, 0.58, 0, 6.83, 0);

  // 4) 匾额（前倾 +0.08 rad，四边实框 + 金线槽）
  const boardTilt = 0.08;
  const boardMat4 = new THREE.Matrix4().compose(
    new THREE.Vector3(0, 6.48, 0.34),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(boardTilt, 0, 0)),
    new THREE.Vector3(1, 1, 1),
  );
  const putBoardPart = (mat, w, h, d, lx, ly, lz) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (mat === 'board') clampSideUV(g, 0.008, 0.08);
    else if (mat === 'woodDark') bakeBoxUV(g, w, h, d, 1.80, 0.70, true);
    g.translate(lx, ly, lz);
    g.applyMatrix4(boardMat4);
    put(mat, g);
  };
  putBoardPart('board', 2.50, 0.78, 0.07, 0, 0, 0);
  putBoardPart('woodDark', 2.68, 0.09, 0.11, 0, 0.435, 0.01);
  putBoardPart('woodDark', 2.68, 0.09, 0.11, 0, -0.435, 0.01);
  putBoardPart('woodDark', 0.09, 0.78, 0.11, -1.295, 0, 0.01);
  putBoardPart('woodDark', 0.09, 0.78, 0.11, 1.295, 0, 0.01);
  putBoardPart('gold', 2.50, 0.03, 0.09, 0, 0.375, 0.015);
  putBoardPart('gold', 2.50, 0.03, 0.09, 0, -0.375, 0.015);
  putBoardPart('gold', 0.03, 0.72, 0.09, -1.235, 0, 0.015);
  putBoardPart('gold', 0.03, 0.72, 0.09, 1.235, 0, 0.015);

  yield;
  // 5) 下檐斗拱（5 攒 × 4 层，y ∈ [6.88, 7.52]）
  for (const cx of [-2.80, -1.40, 0, 1.40, 2.80]) {
    box('woodDark', 0.32, 0.14, 0.32, cx, 6.95, 0);
    // 第一跳：泥道拱 + 华拱 + 4 散斗
    box('wood', 0.82, 0.12, 0.15, cx, 7.08, 0);
    box('wood', 0.15, 0.12, 0.68, cx, 7.08, 0);
    for (const dx of [-0.34, 0.34]) box('woodDark', 0.13, 0.07, 0.13, cx + dx, 7.16, 0);
    for (const dz of [-0.28, 0.28]) box('woodDark', 0.13, 0.07, 0.13, cx, 7.16, dz);
    // 第二跳：前后瓜子拱 + 前后双向斜昂 + 6 散斗
    for (const sz of [-1, 1]) {
      box('wood', 0.98, 0.12, 0.13, cx, 7.24, sz * 0.28);
      box('woodDark', 0.13, 0.11, 0.62, cx, 7.23, sz * 0.28, sz * 0.16, 0, 0);
      for (const dx of [-0.42, 0, 0.42]) box('woodDark', 0.12, 0.07, 0.12, cx + dx, 7.32, sz * 0.28);
    }
    // 第三跳：前后慢拱
    for (const sz of [-1, 1]) box('wood', 1.14, 0.12, 0.13, cx, 7.40, sz * 0.48);
  }
  for (const sz of [-1, 1]) box('red', 8.20, 0.12, 0.15, 0, 7.46, sz * 0.54);

  yield;
  // 6) 歇山檐装配函数（四坡厚壳 + 山花 + 博风板 + 悬鱼 + 曲线瓦当管 + 垂/戗脊 + 扇形椽头 + 羽化雪壳）
  function* addRoofAssembly(baseY, width, depth, height, ridgeRatio, thick, rafterCount) {
    const built = roofGeometry(width, depth, height, ridgeRatio, thick);
    put('tile', built.tileGeo, 0, baseY, 0);
    put('woodDark', built.underGeo, 0, baseY, 0);
    put('woodDark', built.gableGeo, 0, baseY, 0);
    put('snowRoof', roofSnowGeometry(width, depth, height, ridgeRatio), 0, baseY, 0);

    yield;
    // 博风板与菱形悬鱼
    const ridgeHalf = (width * 0.5) * ridgeRatio;
    for (const sideX of [-1, 1]) {
      const bx = sideX * (ridgeHalf + 0.04);
      for (const side of [-1, 1]) {
        const pts = [];
        for (let k = 0; k <= 6; k++) {
          const t = (k / 6) * ROOF_TGABLE;
          pts.push(new THREE.Vector3(bx, baseY + height * (1 - Math.pow(t, 1.55)) - 0.04, side * (depth * 0.5) * t));
        }
        put('woodDark', new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 8, 0.075, 6, false));
      }
      box('gold', 0.06, 0.26, 0.16, bx + sideX * 0.02, baseY + height - 0.24, 0, Math.PI / 4, 0, 0);
    }

    // 曲线瓦当管（四条檐口边严格贴合翘角，零直杆穿帮）
    built.eaveEdges.forEach((edgePts) => {
      const curvePts = edgePts.map((p) => new THREE.Vector3(p.x, baseY + p.y + 0.015, p.z));
      put('tileDark', new THREE.TubeGeometry(new THREE.CatmullRomCurve3(curvePts), Math.max(12, curvePts.length - 1), 0.085, 8, false));
    });

    yield;
    // 阴面雪舌沿瓦口堆积，尖端离开木椽；按现有雪材质合批。
    for (const side of [-1, 1]) {
      for (let i = -7; i <= 7; i++) {
        const u = i / 8;
        const load = .5 + .5 * Math.sin(16 * u + 1.6);
        if (load < .39) continue;
        const edge = evalRoofFrontBack(u, 1, width, depth, height, ridgeRatio, side);
        const snow = new THREE.SphereGeometry(1, 9, 5);
        snow.scale(.17 + load * .16, .045 + load * .044, .125);
        put('snow', snow, edge.x, baseY + edge.y + .051, edge.z);
        if (load > .75) {
          const len = .14 + .17 * load;
          cyl('snow', .033, .004, len, edge.x, baseY + edge.y - len * .5, edge.z + .105 * side, 6);
        }
      }
    }

    yield;
    // 垂脊 (t ∈ [0, 0.40], r = 0.075) + 戗脊 (t ∈ [0.40, 1.0], r = 0.068) + 角端小立饰
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const chuiPts = [], qiangPts = [];
        for (let k = 0; k <= 6; k++) {
          const t = (k / 6) * ROOF_TGABLE;
          const p = evalRoofFrontBack(sx, t, width, depth, height, ridgeRatio, sz);
          chuiPts.push(new THREE.Vector3(p.x, baseY + p.y + 0.065, p.z));
        }
        for (let k = 0; k <= 8; k++) {
          const t = ROOF_TGABLE + (k / 8) * (1 - ROOF_TGABLE);
          const p = evalRoofFrontBack(sx, t, width, depth, height, ridgeRatio, sz);
          qiangPts.push(new THREE.Vector3(p.x, baseY + p.y + 0.065, p.z));
        }
        put('tileDark', new THREE.TubeGeometry(new THREE.CatmullRomCurve3(chuiPts), 8, 0.075, 7, false));
        put('tileDark', new THREE.TubeGeometry(new THREE.CatmullRomCurve3(qiangPts), 10, 0.068, 7, false));
        const finial = evalRoofFrontBack(sx, 0.93, width, depth, height, ridgeRatio, sz);
        box('tileDark', 0.07, 0.18, 0.07, finial.x, baseY + finial.y + 0.13, finial.z);
      }
    }

    // 曲线扇形椽头（加粗至 0.055x0.065x0.36 压制远景亚像素闪烁）
    for (const side of [-1, 1]) {
      for (let i = 0; i < rafterCount; i++) {
        const u = -0.92 + (i / (rafterCount - 1)) * 1.84;
        const p = evalRoofFrontBack(u, 0.95, width, depth, height, ridgeRatio, side);
        const pIn = evalRoofFrontBack(u, 0.80, width, depth, height, ridgeRatio, side);
        const slopePitch = Math.atan2(p.y - pIn.y, Math.abs(p.z - pIn.z));
        const ry = Math.sign(u) * p.edgeU * 0.28;
        box('wood', 0.055, 0.065, 0.36, p.x, baseY + p.y - thick + 0.02, p.z, -side * slopePitch, ry, 0);
      }
    }
  };

  // 下檐：baseY=7.52, w=10.40, d=3.40, h=1.12, ridgeRatio=0.62, thick=0.13, 22 椽头
  yield* addRoofAssembly(7.52, 10.40, 3.40, 1.12, 0.62, 0.13, 22);

  yield;
  // 7) 双檐过渡夹层（净露 0.94）+ 上檐斗拱（3 攒 2 跳）
  box('wood', 4.80, 0.66, 1.56, 0, 8.81, 0);
  box('paint', 4.40, 0.34, 0.04, 0, 8.92, 0.79);
  box('paint', 4.40, 0.34, 0.04, 0, 8.92, -0.79);
  for (const ix of [-2.32, -0.85, 0.85, 2.32]) {
    for (const iz of [-0.76, 0.76]) cyl('red', 0.10, 0.10, 0.62, ix, 8.83, iz, 12);
  }
  box('woodDark', 5.20, 0.10, 1.72, 0, 9.19, 0);
  for (const cx of [-1.70, 0, 1.70]) {
    box('woodDark', 0.26, 0.10, 0.26, cx, 9.29, 0);
    box('wood', 0.64, 0.09, 0.13, cx, 9.38, 0);
    box('wood', 0.13, 0.09, 0.52, cx, 9.38, 0);
    for (const dx of [-0.26, 0.26]) box('woodDark', 0.10, 0.05, 0.10, cx + dx, 9.44, 0);
    for (const sz of [-1, 1]) box('wood', 0.78, 0.09, 0.11, cx, 9.49, sz * 0.24);
    box('woodDark', 0.11, 0.09, 0.76, cx, 9.48, 0);
  }
  for (const sz of [-1, 1]) box('red', 5.60, 0.10, 0.12, 0, 9.53, sz * 0.40);

  // 上檐：baseY=9.58, w=7.20, d=2.65, h=1.04, ridgeRatio=0.58, thick=0.12, 16 椽头
  yield* addRoofAssembly(9.58, 7.20, 2.65, 1.04, 0.58, 0.12, 16);

  yield;
  // 8) 正脊（4.28 双层）+ 波浪收尖脊雪 + S 形反卷鸱吻与脊鳍
  box('tileDark', 4.28, 0.16, 0.22, 0, 10.70, 0);
  box('tileDark', 4.34, 0.10, 0.26, 0, 10.81, 0);
  const ridgePts = [], ridgeRadii = [];
  for (let i = 0; i <= 18; i++) {
    const t = i / 18;
    const rx = -1.92 + t * 3.84;
    const taper = Math.sin(t * Math.PI);
    const wave = 0.07 + (0.035 * (0.5 + 0.5 * Math.sin(t * Math.PI * 5))) * taper;
    ridgePts.push(new THREE.Vector3(rx, 10.88 + wave * 0.25, 0));
    ridgeRadii.push(Math.max(0.012, wave * Math.pow(taper, 0.35)));
  }
  put('snow', makeVariableTube(ridgePts, ridgeRadii, 10));

  for (const sx of [-1, 1]) {
    put('tileDark', makeChiwenGeometry(sx), sx * 2.10, 10.82, 0);
    box('gold', 0.07, 0.24, 0.06, sx * 2.16, 11.12, 0, 0, 0, sx * 0.18);
    // 鸱吻内弯背脊残雪
    const cSnow = new THREE.SphereGeometry(0.11, 8, 6);
    cSnow.scale(1.1, 0.22, 0.85);
    ensureVertexColor(cSnow, 0.88, 0.94, 0.97);
    put('snow', cSnow, sx * 2.04, 11.40, 0, 0, 0, -sx * 0.25);
  }

  yield;
  // 9) 两盏灯笼（x=±1.92, y=4.96, z=+0.58，贴合曲面的 8 条金筋 r=0.014）
  const lanternProfile = [
    [0.02, -0.42], [0.19, -0.39], [0.32, -0.27], [0.375, -0.09],
    [0.38, 0.09], [0.32, 0.27], [0.19, 0.39], [0.02, 0.42],
  ].map(([r, y]) => new THREE.Vector2(r, y));

  for (const sx of [-1, 1]) {
    const lx = sx * 1.92, lz = 0.58;
    // 额枋悬挑挂杆 + 吊绳
    box('woodDark', 0.035, 0.035, 0.44, lx, 6.08, 0.40);
    cyl('woodDark', 0.016, 0.016, 0.72, lx, 5.74, lz, 8);
    put('lantern', new THREE.LatheGeometry(lanternProfile, 24), lx, 4.96, lz);
    // 8 条贴面弧形金筋（r=0.014 防亚像素闪烁，贴合 r_k + 0.008）
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const ribPts = lanternProfile.slice(1, -1).map((pt) =>
        new THREE.Vector3(lx + ca * (pt.x + 0.008), 4.96 + pt.y, lz + sa * (pt.x + 0.008)));
      put('gold', new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ribPts), 12, 0.014, 5, false));
    }
    cyl('gold', 0.16, 0.20, 0.09, lx, 5.40, lz, 16);
    cyl('gold', 0.20, 0.16, 0.09, lx, 4.52, lz, 16);
    cyl('red', 0.048, 0.025, 0.52, lx, 4.22, lz, 10);
  }

  yield;
  // 10) 侧墙内收至 ±4.25 + 正面连柱翼墙插柱 + 转角壁柱 + L 形连续小瓦檐
  for (const sx of [-1, 1]) {
    // 纵墙与勒脚
    box('wall', 0.34, 3.88, 5.40, sx * 4.25, 2.26, -3.05);
    box('stoneDark', 0.42, 0.50, 5.44, sx * 4.25, 0.57, -3.05);
    // 正面连柱翼墙（x 覆盖 ±3.01..±4.27，插进红柱外皮）与勒脚
    box('wall', 1.26, 3.88, 0.34, sx * 3.64, 2.26, -0.35);
    box('stoneDark', 1.28, 0.50, 0.42, sx * 3.64, 0.57, -0.35);
    // 转角壁柱（严密止于 4.24 墙檐之下，绝不悬空）
    box('woodDark', 0.24, 3.92, 0.24, sx * 4.25, 2.28, -0.35);
    // L 形连续小瓦檐与正脊
    const lRoof = makeWallLRoof(sx);
    put('tile', lRoof.tileGeo, 0, 4.20, 0);
    put('woodDark', lRoof.underGeo, 0, 4.20, 0);
    put('snowRoof', lRoof.snowGeo, 0, 4.20, 0);
    box('tileDark', 0.12, 0.10, 5.62, sx * 4.25, 4.58, -3.12);
    box('tileDark', 1.26, 0.10, 0.12, sx * 3.64, 4.58, -0.35);
  }

  yield;
  const group = new THREE.Group();
  for (const [name, geos] of buckets) {
    if (!geos.length) continue;
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mats[name]);
    // 透明羽化雪壳不投射阴影，避免投出硬矩形黑影
    mesh.castShadow = name !== 'snowRoof';
    mesh.receiveShadow = true;
    group.add(mesh);
    if (name === 'tile' || name === 'wall') yield;
  }

  // 底部接触阴影贴片（把台基与石阶锁进雪地接缝，消除贴纸浮空感）
  const aoGeo = new THREE.PlaneGeometry(12.6, 6.8);
  aoGeo.rotateX(-Math.PI / 2);
  const aoMat = new THREE.MeshBasicMaterial({
    map: makeAoDecalTex(aniso), transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const aoDecal = new THREE.Mesh(aoGeo, aoMat);
  aoDecal.position.set(0, 0.03, -0.35);
  aoDecal.castShadow = false;
  aoDecal.receiveShadow = false;
  group.add(aoDecal);

  return group;
}

