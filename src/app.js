import { analyzeIsochroneTopology, reachRegions } from './reach.js';
import { createWalkCard } from './walk-card.js';
import { installBgm } from './bgm.js';

    import { buildDualNavigationUris, decide, counterfactualMatrix, validateDecision, VALID_SCENES, VALID_WORLDS, normalizeWorld } from './core.js';
    import { createProbeCache, createSerialQueue, probeCacheKey, ageLabel, decisionFingerprint } from './instant.js';
    import { initWeatherFx, createWeatherSound } from './weather.js';
    import { loadAmapWithRetry, DEFAULT_AMAP_MAX_ATTEMPTS, STATIC_FALLBACK_MAX_ATTEMPTS } from './map-loader.js';
    // 二维码在本地画（Byte 模式，ECC-L，Version 1-14），不引外部图片，省得 CSP 拦
    const QR_ALIGN = [
      [],
      [6, 18],
      [6, 22],
      [6, 26],
      [6, 30],
      [6, 34],
      [6, 22, 38],
      [6, 24, 42],
      [6, 26, 46],
      [6, 28, 50],
      [6, 30, 54],
      [6, 32, 58],
      [6, 34, 62],
      [6, 26, 46, 66]
    ];
    // [dataCodewords, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data] for ECC Level L (v=1..14)
    const QR_SPEC_L = [
      [19, 7, 1, 19, 0, 0],
      [34, 10, 1, 34, 0, 0],
      [55, 15, 1, 55, 0, 0],
      [80, 20, 1, 80, 0, 0],
      [108, 26, 1, 108, 0, 0],
      [136, 18, 2, 68, 0, 0],
      [156, 20, 2, 78, 0, 0],
      [194, 24, 2, 97, 0, 0],
      [232, 30, 2, 116, 0, 0],
      [274, 18, 2, 68, 2, 69],
      [324, 20, 4, 81, 0, 0],
      [370, 24, 2, 92, 2, 93],
      [428, 26, 4, 107, 0, 0],
      [461, 30, 3, 115, 1, 116]
    ];

    const GF_EXP = new Uint8Array(512);
    const GF_LOG = new Uint8Array(256);
    {
      let x = 1;
      for (let i = 0; i < 255; i++) {
        GF_EXP[i] = x;
        GF_LOG[x] = i;
        x <<= 1;
        if (x & 0x100) x ^= 0x11d;
      }
      for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
    }

    function gfMul(a, b) {
      if (a === 0 || b === 0) return 0;
      return GF_EXP[GF_LOG[a] + GF_LOG[b]];
    }

    function rsGenerator(degree) {
      let poly = [1];
      for (let i = 0; i < degree; i++) {
        const next = new Array(poly.length + 1).fill(0);
        const factor = GF_EXP[i];
        for (let j = 0; j < poly.length; j++) {
          next[j] ^= poly[j];
          next[j + 1] ^= gfMul(poly[j], factor);
        }
        poly = next;
      }
      return poly;
    }

    function rsComputeEc(data, ecLen) {
      const gen = rsGenerator(ecLen);
      const rem = new Uint8Array(ecLen);
      for (let i = 0; i < data.length; i++) {
        const factor = data[i] ^ rem[0];
        rem.copyWithin(0, 1);
        rem[ecLen - 1] = 0;
        if (factor !== 0) {
          for (let j = 0; j < ecLen; j++) {
            rem[j] ^= gfMul(gen[j + 1], factor);
          }
        }
      }
      return rem;
    }

    function encodeQrMatrix(text) {
      const bytes = new TextEncoder().encode(text);
      let version = -1;
      for (let v = 1; v <= QR_SPEC_L.length; v++) {
        const cap = QR_SPEC_L[v - 1][0] - (v <= 9 ? 2 : 3);
        if (bytes.length <= cap) {
          version = v;
          break;
        }
      }
      if (version === -1) return null;

      const [totalData, ecLen, g1B, g1D, g2B, g2D] = QR_SPEC_L[version - 1];
      const bits = [];
      const pushBits = (val, len) => {
        for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
      };

      pushBits(0b0100, 4); // Byte mode
      pushBits(bytes.length, version <= 9 ? 8 : 16);
      for (const b of bytes) pushBits(b, 8);
      const maxBits = totalData * 8;
      const termLen = Math.min(4, maxBits - bits.length);
      for (let i = 0; i < termLen; i++) bits.push(0);
      while (bits.length % 8 !== 0) bits.push(0);

      const codewords = [];
      for (let i = 0; i < bits.length; i += 8) {
        let v = 0;
        for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
        codewords.push(v);
      }
      const padBytes = [0xec, 0x11];
      let padIdx = 0;
      while (codewords.length < totalData) {
        codewords.push(padBytes[padIdx % 2]);
        padIdx++;
      }

      const dataBlocks = [];
      const ecBlocks = [];
      let offset = 0;
      for (let i = 0; i < g1B; i++) {
        const blk = codewords.slice(offset, offset + g1D);
        offset += g1D;
        dataBlocks.push(blk);
        ecBlocks.push(rsComputeEc(blk, ecLen));
      }
      for (let i = 0; i < g2B; i++) {
        const blk = codewords.slice(offset, offset + g2D);
        offset += g2D;
        dataBlocks.push(blk);
        ecBlocks.push(rsComputeEc(blk, ecLen));
      }

      const finalStream = [];
      const maxDataLen = Math.max(g1D, g2D);
      for (let i = 0; i < maxDataLen; i++) {
        for (const blk of dataBlocks) {
          if (i < blk.length) finalStream.push(blk[i]);
        }
      }
      for (let i = 0; i < ecLen; i++) {
        for (const ec of ecBlocks) finalStream.push(ec[i]);
      }

      const size = version * 4 + 17;
      const mat = Array.from({ length: size }, () => new Int8Array(size));
      const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

      const setFunc = (r, c, val) => {
        if (r < 0 || r >= size || c < 0 || c >= size) return;
        mat[r][c] = val ? 1 : 0;
        isFunc[r][c] = 1;
      };

      const drawFinder = (r0, c0) => {
        for (let dr = -1; dr <= 7; dr++) {
          for (let dc = -1; dc <= 7; dc++) {
            const r = r0 + dr;
            const c = c0 + dc;
            if (r < 0 || r >= size || c < 0 || c >= size) continue;
            const inside = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
            const dark = inside && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
            setFunc(r, c, dark);
          }
        }
      };

      drawFinder(0, 0);
      drawFinder(0, size - 7);
      drawFinder(size - 7, 0);

      for (let i = 8; i < size - 8; i++) {
        setFunc(6, i, i % 2 === 0);
        setFunc(i, 6, i % 2 === 0);
      }

      const coords = QR_ALIGN[version - 1];
      for (const r of coords) {
        for (const c of coords) {
          if (isFunc[r][c]) continue;
          for (let dr = -2; dr <= 2; dr++) {
            for (let dc = -2; dc <= 2; dc++) {
              const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
              setFunc(r + dr, c + dc, dark);
            }
          }
        }
      }

      // Reserve format areas + dark module
      for (let i = 0; i <= 8; i++) {
        if (i !== 6) { setFunc(8, i, 0); setFunc(i, 8, 0); }
      }
      for (let i = size - 8; i < size; i++) {
        setFunc(8, i, 0);
        setFunc(i, 8, 0);
      }
      setFunc(size - 8, 8, 1);

      // Version info for version >= 7
      if (version >= 7) {
        let rem = version << 12;
        for (let i = 17; i >= 12; i--) {
          if ((rem >> i) & 1) rem ^= 0x1f25 << (i - 12);
        }
        const vBits = (version << 12) | rem;
        for (let i = 0; i < 18; i++) {
          const bit = (vBits >> i) & 1;
          const a = Math.floor(i / 3);
          const b = size - 11 + (i % 3);
          setFunc(b, a, bit);
          setFunc(a, b, bit);
        }
      }

      // Place data bits zigzag
      const allBits = [];
      for (const cw of finalStream) {
        for (let i = 7; i >= 0; i--) allBits.push((cw >> i) & 1);
      }
      let bitIdx = 0;
      let upward = true;
      for (let col = size - 1; col >= 1; col -= 2) {
        if (col === 6) col--;
        for (let step = 0; step < size; step++) {
          const r = upward ? size - 1 - step : step;
          for (let dc = 0; dc < 2; dc++) {
            const c = col - dc;
            if (!isFunc[r][c]) {
              mat[r][c] = bitIdx < allBits.length ? allBits[bitIdx++] : 0;
            }
          }
        }
        upward = !upward;
      }

      const maskFn = [
        (r, c) => (r + c) % 2 === 0,
        (r) => r % 2 === 0,
        (_, c) => c % 3 === 0,
        (r, c) => (r + c) % 3 === 0,
        (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
        (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
        (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
        (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
      ];

      const writeFormat = (grid, maskId) => {
        const data = (0b01 << 3) | maskId; // ECC L = 01
        let rem = data << 10;
        for (let i = 14; i >= 10; i--) {
          if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
        }
        const fBits = ((data << 10) | rem) ^ 0x5412;
        const pos1 = [[8,0],[8,1],[8,2],[8,3],[8,4],[8,5],[8,7],[8,8],[7,8],[5,8],[4,8],[3,8],[2,8],[1,8],[0,8]];
        const pos2 = [[size-1,8],[size-2,8],[size-3,8],[size-4,8],[size-5,8],[size-6,8],[size-7,8],[8,size-8],[8,size-7],[8,size-6],[8,size-5],[8,size-4],[8,size-3],[8,size-2],[8,size-1]];
        for (let i = 0; i < 15; i++) {
          const bit = (fBits >> (14 - i)) & 1;
          grid[pos1[i][0]][pos1[i][1]] = bit;
          grid[pos2[i][0]][pos2[i][1]] = bit;
        }
      };

      const scoreGrid = (grid) => {
        let penalty = 0;
        let darkCount = 0;
        for (let r = 0; r < size; r++) {
          let runRow = 1, runCol = 1;
          for (let c = 0; c < size; c++) {
            darkCount += grid[r][c];
            if (c > 0) {
              if (grid[r][c] === grid[r][c - 1]) runRow++;
              else { if (runRow >= 5) penalty += 3 + (runRow - 5); runRow = 1; }
              if (grid[c][r] === grid[c - 1][r]) runCol++;
              else { if (runCol >= 5) penalty += 3 + (runCol - 5); runCol = 1; }
            }
          }
          if (runRow >= 5) penalty += 3 + (runRow - 5);
          if (runCol >= 5) penalty += 3 + (runCol - 5);
        }
        for (let r = 0; r < size - 1; r++) {
          for (let c = 0; c < size - 1; c++) {
            const v = grid[r][c];
            if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) penalty += 3;
          }
        }
        const ratio = Math.abs((darkCount * 100) / (size * size) - 50);
        penalty += Math.floor(ratio / 5) * 10;
        return penalty;
      };

      let bestGrid = null;
      let bestScore = Infinity;
      for (let m = 0; m < 8; m++) {
        const cand = mat.map((row) => Int8Array.from(row));
        for (let r = 0; r < size; r++) {
          for (let c = 0; c < size; c++) {
            if (!isFunc[r][c] && maskFn[m](r, c)) cand[r][c] ^= 1;
          }
        }
        writeFormat(cand, m);
        const s = scoreGrid(cand);
        if (s < bestScore) {
          bestScore = s;
          bestGrid = cand;
        }
      }
      return bestGrid;
    }

    function renderQrToCanvas(canvas, text) {
      const ctx = canvas.getContext('2d');
      const w = canvas.width;
      const h = canvas.height;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      const grid = encodeQrMatrix(text);
      if (!grid) {
        ctx.fillStyle = '#111111';
        ctx.font = '12px sans-serif';
        ctx.fillText('URL过长，请直接点击链接', 6, h / 2);
        return;
      }
      const n = grid.length;
      const quiet = 3;
      const cell = Math.floor(Math.min(w, h) / (n + quiet * 2));
      const drawSize = cell * n;
      const startX = Math.floor((w - drawSize) / 2);
      const startY = Math.floor((h - drawSize) / 2);
      ctx.fillStyle = '#0e1015';
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          if (grid[r][c]) {
            ctx.fillRect(startX + c * cell, startY + r * cell, cell, cell);
          }
        }
      }
    }
    // 拼 DOM 一律走 textContent，店名里有什么字符都不怕
    const $ = (id) => document.getElementById(id);
    function clearNode(node) {
      while (node.firstChild) node.removeChild(node.firstChild);
    }
    function makeEl(tag, className, text) {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined && text !== null) node.textContent = String(text);
      return node;
    }
    // 页面状态
    const initialSceneParam = (new URLSearchParams(window.location.search).get('scene') || '').trim().toLowerCase();
    // 接续 app.js 加载前用户已点的天气（index 内联脚本记在 __alleyScene），不重置回晴天。
    const earlyScene = window.__alleyScene || document.body.dataset.scene;
    const state = {
      config: null,
      scene: VALID_SCENES.includes(earlyScene) ? earlyScene : (VALID_SCENES.includes(initialSceneParam) ? initialSceneParam : 'day'),
      world: normalizeWorld(document.body.dataset.world),
      spatialTimer: null,
      amap: null,
      mapReady: false,
      probeData: null,
      activeController: null,
      demoToken: new URLSearchParams(window.location.search).get('token') || '',
      layers: { walk: true, drive: true, landmarks: true, isochrone: true },
      overlays: { walk: [], drive: [], landmarks: [], base: [], focus: [], isochrone: [], gaps: [] }
    };

    const TMCS_COLOR = {
      '畅通': '#22c55e',
      '缓行': '#eab308',
      '拥堵': '#ef4444',
      '严重拥堵': '#b91c1c',
      '未知': '#a855f7'
    };

    const STRATEGY_LABEL = {
      taxi_dropoff: '巷口落客 + 步行进店',
      walk_entrance: '优选入口步行进入',
      taxi_to_door: '直达店门',
      ABSTAIN_GEOMETRY_ANCHOR: '暗巷主动拒答（几何步距锚定）',
      NO_VALID_ENTRY: '无有效实测入口'
    };

    function setStatus(message, type = '') {
      const bar = $('statusBar');
      bar.textContent = message;
      bar.className = 'status-bar' + (type ? ' ' + type : '');
    }
    // 厂商/网络原始错误不直出给用户：只给可行动的中文提示。
    function friendlyError(err) {
      const raw = String(err?.message || '');
      if (/未找到|核对店名/.test(raw)) return raw;
      if (/频繁|限流|QPS|429/.test(raw)) return '查询太频繁，请稍等几秒再试';
      if (/超时|timeout/i.test(raw)) return '响应超时，请稍后再试';
      return '网络或地图服务暂时不可用，请稍后再试';
    }

    function renderEnvBadges(cfg) {
      const box = $('envBadges');
      clearNode(box);
      box.appendChild(makeEl('span', `badge ${cfg.hasAmapWeb ? 'green' : 'red'}`, cfg.hasAmapWeb ? '后端高德Web代理已就绪' : '地图服务暂未就绪'));
      box.appendChild(makeEl('span', `badge ${cfg.amapJsKey ? 'green' : 'amber'}`, cfg.amapJsKey ? 'JS API 2.0 已配置' : '无JS Key（纯数据模式）'));
      box.appendChild(makeEl('span', `badge ${cfg.qianyuConfigured ? 'cyan' : 'amber'}`, cfg.qianyuConfigured ? '千舆接口已配置' : '千舆未配置（降级规则引擎）'));
    }

    // 地图按需延迟初始化：绝不抢首屏带宽与主线程。
    // 开局选场景遮罩打开时暂不拉取约 1MB 的高德 JS API，等用户选完场景、
    // 聚焦搜索/发起探店、或停留空闲后才低优先级拉取，失败自动重试不永久降级。
    let mapInitStarted = false;
    let mapLoadTriggered = false;
    let mapLoadInFlight = false;
    let mapRetrySettled = false;
    let triggerMapLoad = null;
    const isPickerOpen = () => {
      const p = $('worldPicker');
      return Boolean(p && !p.hidden);
    };
    const fallback = $('mapFallback');
    const mapStatus = $('mapStatusText');
    fallback.addEventListener('load', () => {
      if (state.mapReady) return;
      fallback.hidden = false;
      mapStatus.textContent = mapLoadInFlight
        ? '静态底图已显示 · 实时底图连接中'
        : mapRetrySettled ? '高德静态底图（点击地图可重连实时底图）' : '高德静态底图';
    });
    fallback.addEventListener('error', () => {
      if (state.mapReady) return;
      fallback.hidden = true;
      mapStatus.textContent = mapLoadInFlight ? '底图暂不可用 · 自动重试中' : '底图暂不可用 · 可查看决策卡';
    });
    function showStaticMap(lng, lat, zoom = 15) {
      const fb = $('mapFallback');
      if (!fb || state.mapReady) return;
      const x = Number.isFinite(lng) ? lng : 119.974;
      const y = Number.isFinite(lat) ? lat : 31.779;
      const z = Math.max(3, Math.min(18, Math.round(Number(zoom) || 15)));
      const src = `/api/static-map?lng=${x}&lat=${y}&zoom=${z}`;
      if (fb.dataset.src === src && (!fb.complete || fb.naturalWidth > 0)) return;
      fb.hidden = true;
      fb.dataset.src = src;
      fb.src = src;
      mapStatus.textContent = '静态底图加载中…';
    }
    function initMap(cfg) {
      if (mapInitStarted || state.amap) return;
      mapInitStarted = true;
      const statusEl = $('mapStatusText');
      const onStatus = ({ attempt = 0, error = null, exhausted = false, stopped = false }) => {
        if (state.mapReady) return;
        // 脚本第一次失败就先上真实静态底图，不让地图区一片模糊空等
        if (error && cfg.hasAmapWeb) showStaticMap(state.probeData?.shop?.lng, state.probeData?.shop?.lat);
        if (exhausted || stopped) {
          statusEl.textContent = fallback.hidden
            ? '实时底图暂不可达 · 点击地图可重试'
            : '高德静态底图（点击地图可重连实时底图）';
          return;
        }
        const notice = fallback.hidden ? '' : '静态底图已显示 · ';
        statusEl.textContent = error || attempt > 0
          ? `${notice}实时底图重试中（${attempt}/${DEFAULT_AMAP_MAX_ATTEMPTS}）…`
          : '底图加载中…';
      };
      window.addEventListener('alley-map-status', (e) => onStatus(e.detail || {}));

      let cleanup;
      const startLoad = (urgent = false, { manual = false } = {}) => {
        if (state.mapReady || mapLoadInFlight) return;
        if (state.amap) {
          if (!manual) return;
          clearAllOverlays();
          state.amap.destroy?.();
          state.amap = null;
        }
        if (mapLoadTriggered && !manual) return;
        mapLoadTriggered = true;
        mapLoadInFlight = true;
        mapRetrySettled = false;
        cleanup?.();
        $('mapWaiting').querySelector('span').textContent = '正在连接高德地图…';
        // 静态底图与实时 JS 同一刻并行拉：先出真实地图，实时瓦片到了再无缝替换。
        if (cfg.hasAmapWeb && !state.mapReady) showStaticMap(state.probeData?.shop?.lng, state.probeData?.shop?.lat);
        if (window.__alleyMapStatus && (window.__alleyMapStatus.attempt > 0 || window.__alleyMapStatus.error)) {
          onStatus(window.__alleyMapStatus);
        } else {
          statusEl.textContent = '底图加载中…';
        }
        const pending = loadAmapWithRetry(cfg, {
          fetchPriority: urgent ? '' : 'low',
          maxAttempts: manual ? STATIC_FALLBACK_MAX_ATTEMPTS : DEFAULT_AMAP_MAX_ATTEMPTS,
          shouldStop: (attempt) => !fallback.hidden && attempt >= STATIC_FALLBACK_MAX_ATTEMPTS,
          onStatus: (attempt, error, meta) => onStatus({ attempt, error: error?.message, ...meta })
        });
        pending.then((AMap) => {
          mapLoadInFlight = false;
          if (!AMap || state.amap) {
            mapRetrySettled = true;
            return;
          }
          state.amap = new AMap.Map('map', {
            zoom: 15,
            center: [119.974, 31.779],
            viewMode: '2D',
            resizeEnable: true,
            rotateEnable: false,
            pitchEnable: false,
            keyboardEnable: false,
            animateEnable: false,
            jogEnable: false
          });
          const owner = state.amap;
          const markMapReady = () => {
            if (state.amap !== owner || state.mapReady) return;
            state.mapReady = true;
            fallback.hidden = true;
            shell.classList.add('map-ready');
            $('mapWaiting').style.display = 'none';
            statusEl.textContent = '高德 JS API 2.0 实时底图';
            performance.mark('alley:map-ready');
            state.amap?.resize?.();
          };
          state.amap.on('complete', markMapReady);
          // 瓦片 complete 迟迟不来也不许一直转圈：静态底图顶上并如实标注，可点地图重连。
          setTimeout(() => {
            if (state.amap !== owner || state.mapReady) return;
            mapRetrySettled = true;
            if (cfg.hasAmapWeb) showStaticMap(state.probeData?.shop?.lng, state.probeData?.shop?.lat);
            statusEl.textContent = fallback.hidden
              ? '实时底图连接较慢 · 点击地图可重试'
              : '高德静态底图已显示 · 实时底图连接中';
          }, 4000);
          if (state.probeData) drawMap(state.probeData);
        }).catch(() => {
          mapLoadInFlight = false;
          mapRetrySettled = true;
          onStatus({ exhausted: true });
        });
      };
      triggerMapLoad = startLoad;


      // 选场景遮罩打开时不拉高德 JS（不抢 3D 首帧）；遮罩关闭或深链直达场景页后，
      // 地图框只要进入视口就静态底图与实时 JS 并行即刻拉取，不要求用户滚动、不空闲等待。
      // 桌面首屏地图本就可见、深链 ?world=spaceship、赏景 peek 退出都必须能触发；
      // 旧门控要求 scrollY>24 才加载，桌面不滚动就永远空白（真机已复现）。
      statusEl.textContent = '静态底图先行 · 实时底图随后连接';
      const shell = document.querySelector('.map-shell');
      let nearby = false;
      const recheck = () => {
        if (mapLoadTriggered || state.amap) return;
        if (!nearby || isPickerOpen() || document.body.classList.contains('scene-peek')) return;
        if (cfg.hasAmapWeb) showStaticMap(state.probeData?.shop?.lng, state.probeData?.shop?.lat);
        startLoad(true); // 不再空闲等待：选完场景/深链直达即刻连接，目标秒级出图
      };
      const onScroll = () => recheck();
      if (shell && 'IntersectionObserver' in window) {
        const io = new IntersectionObserver(([entry]) => {
          nearby = entry.isIntersecting;
          recheck();
        }, { rootMargin: '120px 0px', threshold: 0.01 });
        io.observe(shell);
        window.addEventListener('scroll', onScroll, { passive: true });
        // 遮罩的 visibility 变化不会再次触发 IntersectionObserver。
        const visibility = new MutationObserver(recheck);
        visibility.observe($('worldPicker'), {attributes:true, attributeFilter:['hidden']});
        visibility.observe(document.body, {attributes:true, attributeFilter:['class']});
        document.addEventListener('visibilitychange', recheck);
        function disconnect() {
          io.disconnect();
          visibility.disconnect();
          window.removeEventListener('scroll', onScroll);
          document.removeEventListener('visibilitychange', recheck);
        }
        cleanup = disconnect;
      } else {
        // 无 IntersectionObserver 的旧浏览器：视为地图可见，遮罩关闭后同样自动加载，不留空白。
        nearby = true;
        const visibility = new MutationObserver(recheck);
        visibility.observe($('worldPicker'), {attributes:true, attributeFilter:['hidden']});
        visibility.observe(document.body, {attributes:true, attributeFilter:['class']});
        cleanup = () => visibility.disconnect();
        recheck();
      }
      if (state.probeData || document.activeElement === $('kw')) startLoad(true);
    }

    function createPinDom(text, bgColor, textColor = '#14120b') {
      const div = makeEl('div', 'amap-pin', text);
      div.style.background = bgColor;
      div.style.color = textColor;
      return div;
    }

    function clearOverlayGroup(groupName) {
      if (!state.amap) return;
      const list = state.overlays[groupName] || [];
      if (list.length > 0) state.amap.remove(list);
      state.overlays[groupName] = [];
    }

    function clearAllOverlays() {
      for (const k of Object.keys(state.overlays)) clearOverlayGroup(k);
    }

    function applyLayerVisibility() {
      if (!state.amap) return;
      const toggleGroup = (name, visible) => {
        for (const item of state.overlays[name]) {
          if (visible) item.show();
          else item.hide();
        }
      };
      toggleGroup('walk', state.layers.walk);
      toggleGroup('drive', state.layers.drive);
      toggleGroup('landmarks', state.layers.landmarks);
      toggleGroup('isochrone', state.layers.isochrone);
      toggleGroup('gaps', state.layers.walk && state.layers.isochrone);
    }

    function isMobileViewport() {
      return document.body.dataset.layout === 'mobile'
        || (document.body.dataset.layout !== 'desktop' && window.innerWidth < 1100);
    }

    function scrollToMapOnMobile() {
      if (!isMobileViewport()) return;
      const shell = document.querySelector('.map-shell');
      if (shell && typeof shell.scrollIntoView === 'function') {
        shell.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }

    function focusLocation(lng, lat, label, zoom = 18) {
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
      scrollToMapOnMobile();
      if (!state.amap || !window.AMap) {
        if (state.config?.hasAmapWeb) showStaticMap(lng, lat, zoom);
        triggerMapLoad?.(true, { manual: mapRetrySettled });
        if (label) setStatus(`已定位至 ${zoom} 级街角视图：${label}（静态底图）`, 'ok');
        return;
      }
      clearOverlayGroup('focus');
      const pulse = makeEl('div', 'amap-pulse');
      const m = new window.AMap.Marker({
        position: [lng, lat],
        content: pulse,
        offset: new window.AMap.Pixel(-12, -12),
        zIndex: 180
      });
      state.amap.add(m);
      state.overlays.focus.push(m);
      state.amap.setZoomAndCenter(zoom, [lng, lat], false, 300);
      if (label) setStatus(`已聚焦至 ${zoom} 级街角视图：${label}`, 'ok');
    }


    // 决策引擎可见层：探店后直接上图——落客徽章、净效用排行、等时圈/客群状态、
    // 硬约束剔除、降级胶囊。运行时直调高德+千舆的当下结果。
    const fmtMin = (v) => (v === null || v === undefined || !Number.isFinite(Number(v))) ? '缺失' : `${Number(v) > 0 ? '+' : ''}${Number(v).toFixed(1)}分`;
    function econRowMap(decision) {
      const m = new Map();
      for (const r of decision?.economics?.rows || []) m.set(r.id, r);
      return m;
    }
    function rankBarRow(row, rank, min, max, bestId) {
      const d = row.decomposition || {};
      const wrap = makeEl('div', 'rank-row' + (row.id === bestId ? ' best' : ''));
      const head = makeEl('div', 'rank-name');
      head.appendChild(makeEl('span', 'rank-title', `${rank}. ${row.name}`));
      if (row.id === bestId || row.pareto) {
        const tags = makeEl('span', 'rank-tags');
        if (row.id === bestId) tags.appendChild(makeEl('span', 'rank-tag best', '★ 推荐落客'));
        if (row.pareto) tags.appendChild(makeEl('span', 'rank-tag pareto', '✦ 帕累托'));
        head.appendChild(tags);
      }
      wrap.appendChild(head);
      const track = makeEl('span', 'rank-track');
      const fill = makeEl('span', 'rank-fill' + ((d.netUtilityMin ?? 0) < 0 ? ' neg' : ''));
      const span = Math.max(0.1, max - min);
      fill.style.width = `${Math.max(8, Math.min(100, ((d.netUtilityMin ?? min) - min) / span * 100))}%`;
      track.appendChild(fill); wrap.appendChild(track);
      const u = row.uncertainty;
      const parts = [
        `净效用 ${fmtMin(d.netUtilityMin)}`,
        u ? `区间 [${u.low}~${u.high}] · 置信${u.confidence}` : null,
        `成本 ${d.costTermMin ?? '--'}分`,
        `收益 ${d.benefitMissing ? '缺失' : (d.benefitTermMin ?? '--') + '分'}`,
        `权重 ${d.weightedScore ?? '--'}`
      ].filter(Boolean);
      wrap.appendChild(makeEl('span', 'rank-val', parts.join(' · ')));
      if (u) wrap.title = `不确定性±${u.halfWidthMin}等效分钟：${u.reasons.join('、')}`;
      return wrap;
    }
    function renderRankBars(container, decision, limit) {
      clearNode(container);
      const econ = decision?.economics;
      if (!econ?.rows?.length) return;
      const byId = econRowMap(decision);
      const utilityRanked = (econ.rankedIds?.length ? econ.rankedIds : econ.rows.map((r) => r.id))
        .map((id) => byId.get(id)).filter(Boolean);
      // 推荐序置顶：榜首即推荐，避免“推荐非榜首”；净效用数值仍如实显示，差异在文案解释。
      const ranked = [...utilityRanked].sort((a,b)=>(b.id===decision.bestEntryId)-(a.id===decision.bestEntryId)).slice(0, limit);
      const vals = ranked.map((r) => r.decomposition?.netUtilityMin ?? 0);
      ranked.forEach((r, i) => container.appendChild(
        rankBarRow(r, i + 1, Math.min(...vals), Math.max(...vals), decision.bestEntryId)));
    }
    function spatialLayerText(decision) {
      const sp = decision?.spatial;
      const iso = sp?.isochrone, prof = sp?.profile;
      const entrances = decision?.entrances || [];
      const covered = entrances.filter((e) => e.isochroneCovered === true).length;
      const topo = analyzeIsochroneTopology(sp);
      const isoText = reachRegions(sp).length
        ? `千舆步行圈 ${iso.summary.areaKm2 ?? '--'}km²（连通率 ${topo?.networkEfficiency != null ? Math.round(topo.networkEfficiency * 100) + '%' : '--'}·${topo?.barrierLabel || '已测'}）· 入口覆盖 ${covered}/${entrances.length}`
        : iso?.status === 'pending' ? '千舆等时圈计算中，完成后自动上图'
        : '千舆等时圈暂不可用，未画假圈';
      const ins = prof?.summary?.insights?.[0];
      const profText = prof?.status === 'ok'
        ? `客群 500 米 · ${prof.summary?.fieldCount ?? 0}个信号字段${ins ? `（${ins.dimension}主导：${ins.topLabel} ${ins.value}）` : ''}`
        : prof?.status === 'pending' ? '客群画像计算中'
        : '客群画像暂不可用';
      return `${isoText} ｜ ${profText}`;
    }
    function renderEngineHud(data) {
      const hud = $('engineHud');
      if (!hud || !data?.decision) return;
      const { decision } = data;
      hud.hidden = false;
      const deg = decision.degradation || {};
      const cap = $('engineCapsule');
      cap.textContent = `千舆状态：${deg.label || '暂不可用'}（未参与裁决）`;
      cap.className = 'engine-capsule level-' + (deg.level || 3);
      cap.title = deg.lost && deg.lost !== '无' ? `丢失：${deg.lost}` : '空间算子齐备';
      const byId = econRowMap(decision);
      const bestRow = byId.get(decision.bestEntryId);
      const bestEntry = (data.entries || []).find((e) => e.id === decision.bestEntryId);
      $('engineBest').textContent = bestRow
        ? `★落客「${bestRow.name}」净效用${fmtMin(bestRow.decomposition?.netUtilityMin)} · 成本${bestRow.decomposition?.costTermMin ?? '--'}分 · 收益${bestRow.decomposition?.benefitMissing ? '缺失' : (bestRow.decomposition?.benefitTermMin ?? '--') + '分'}`
        : bestEntry ? `★落客「${bestEntry.name}」` : '暂无可行落客点，见兜底阶梯';
      renderRankBars($('engineRank'), decision, 3);
      if (isMobileViewport()) setTimeout(()=>hud.scrollIntoView({behavior:'smooth',block:'start'}),350); // 排行顶对齐视口，不再停在屏下
      const fc = decision.economics?.flipCritical;
      $('engineFlip').textContent = fc ? `翻转临界点：${fc.note}` : '翻转临界点：仅一个可行落客点，无次席可翻转';
      $('engineLayers').textContent = spatialLayerText(decision);
      const excl = decision.constraints?.excluded || [];
      const hard = decision.constraints?.hard || []; const reminders = decision.constraints?.reminders || [];
      $('engineExcluded').textContent =
        (excl.length ? `灰显剔除：${excl.map((x) => `✕${x.name}（${x.reasons.join('、')}）`).join('；')}` : '硬约束剔除：无')
        + (hard.length ? ` ｜ 硬锁定：${hard.map((x) => `${x.name}·${x.rule}`).join('；')}` : '') + (reminders.length ? ` ｜ 提醒（非剔除）：${reminders.map((x) => `${x.name}·${x.rule}`).join('；')}` : '')
        + ' ｜ 步行超过450米或绕行比超过1.85时提醒';
    }

    function drawMap(data) {
      if (!state.amap || !window.AMap || !data) return;
      clearAllOverlays();

      const { shop, entries, routes, decision } = data;
      const bestId = decision.bestEntryId;

      // 1. 门店标记
      const shopMarker = new window.AMap.Marker({
        position: [shop.lng, shop.lat],
        content: createPinDom(`店门 · ${shop.name}`, '#ffffff', '#111827'),
        anchor: 'bottom-center',
        zIndex: 160
      });
      state.amap.add(shopMarker);
      state.overlays.base.push(shopMarker);
      const regions=reachRegions(decision.spatial);
      for(const part of regions) {
        const poly=new window.AMap.Polygon({path:part.length===1?part[0]:part,
          strokeColor:'#34d399',strokeWeight:2,fillColor:'#34d399',fillOpacity:0.14,zIndex:20});
        state.amap.add(poly);
        state.overlays.isochrone.push(poly);
      }
      if(regions.length){
        const summary=decision.spatial.isochrone.summary;
        const covered=(decision.entrances||[]).filter(e=>e.isochroneCovered===true).length;
        const isoLabel=new window.AMap.Marker({position:regions[0][0][0],
          content:createPinDom(`千舆 ${summary.travelTimeMinutes??10} 分钟 · ${summary.areaKm2??'--'} km² · 覆盖 ${covered}/${(decision.entrances||[]).length}`,'#064e3b','#a7f3d0'),
          anchor:'center',zIndex:130});
        state.amap.add(isoLabel); state.overlays.isochrone.push(isoLabel);
      }
      if(decision.spatial?.profile?.status==='ok' && Number.isFinite(shop.lng) && Number.isFinite(shop.lat)){
        const circle=new window.AMap.Circle({center:[shop.lng,shop.lat],radius:500,
          strokeColor:'#c084fc',strokeWeight:2,strokeStyle:'dashed',fillColor:'#c084fc',fillOpacity:0.08,zIndex:15});
        state.amap.add(circle); state.overlays.isochrone.push(circle); if(!state.layers.isochrone) circle.hide();
        const eastLng=shop.lng+0.0035/Math.max(0.3,Math.cos(shop.lat*Math.PI/180));
        const crowdLabel=new window.AMap.Marker({position:[eastLng,shop.lat],
          content:createPinDom(`客群500m · ${decision.spatial.profile.summary?.fieldCount??0}信号`,'#581c87','#e9d5ff'),
          anchor:'center',zIndex:128});
        state.amap.add(crowdLabel); state.overlays.isochrone.push(crowdLabel); if(!state.layers.isochrone) crowdLabel.hide();
      }

      // 2. 真实步行 polyline 渲染（主次分层防打架）
      for (const wr of routes?.walking || []) {
        if (!Array.isArray(wr.polyline) || wr.polyline.length < 2) continue;
        const isBest = wr.entryId === bestId;
        const line = new window.AMap.Polyline({
          path: wr.polyline,
          strokeColor: isBest ? '#4ade80' : '#94a3b8',
          strokeWeight: isBest ? 6 : 3,
          strokeOpacity: isBest ? 0.95 : 0.45,
          strokeStyle: isBest ? 'solid' : 'dashed',
          lineJoin: 'round',
          zIndex: isBest ? 120 : 60
        });
        state.amap.add(line);
        state.overlays.walk.push(line);
      }

      // 3. 真实驾车 polyline + tmcs 分段着色
      for (const dr of routes?.driving || []) {
        const segs = Array.isArray(dr.tmcsSegments) ? dr.tmcsSegments : [];
        let drawnSegments = 0;
        if (segs.length > 0) {
          for (const seg of segs) {
            if (!Array.isArray(seg.polyline) || seg.polyline.length < 2) continue;
            const color = TMCS_COLOR[seg.status] || TMCS_COLOR['未知'];
            const line = new window.AMap.Polyline({
              path: seg.polyline,
              strokeColor: color,
              strokeWeight: seg.status === '严重拥堵' || seg.status === '拥堵' ? 6 : 4,
              strokeOpacity: 0.9,
              strokeStyle: seg.status === '未知' ? 'dashed' : 'solid',
              lineJoin: 'round',
              zIndex: seg.status === '拥堵' || seg.status === '严重拥堵' ? 115 : 85
            });
            state.amap.add(line);
            state.overlays.drive.push(line);
            drawnSegments++;
          }
        }
        if (!drawnSegments && Array.isArray(dr.polyline) && dr.polyline.length >= 2) {
          const line = new window.AMap.Polyline({
            path: dr.polyline,
            strokeColor: '#38bdf8',
            strokeWeight: 4,
            strokeOpacity: 0.75,
            zIndex: 80
          });
          state.amap.add(line);
          state.overlays.drive.push(line);
        }

        if (dr.pedestrianSnapped && dr.dropoffLocation) {
          const parts = dr.dropoffLocation.split(',').map(Number);
          if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
            const snapPin = new window.AMap.Marker({
              position: parts,
              content: createPinDom(`步行街法定落客点（距店${dr.snapDistM}m）`, '#38bdf8', '#0c111d'),
              anchor: 'bottom-center',
              zIndex: 145
            });
            state.amap.add(snapPin);
            state.overlays.drive.push(snapPin);
          }
        }
      }

      // 4. 入口标记：落客点成本收益徽章直接上图，硬约束剔除点灰显带原因
      const econById = econRowMap(decision);
      const excludedById = new Map((decision.constraints?.excluded || []).map((x) => [x.id, x]));
      const hardById = new Map((decision.constraints?.hard || []).map((x) => [x.id, x]));
      for (const entry of entries || []) {
        if (!Number.isFinite(entry.lng) || !Number.isFinite(entry.lat)) continue;
        const isBest = entry.id === bestId;
        const excl = excludedById.get(entry.id);
        if (excl) {
          const gray = new window.AMap.Marker({
            position: [entry.lng, entry.lat],
            content: createPinDom(`✕ ${entry.name} 已剔除·无实测路径`, '#4b5563', '#e5e7eb'),
            anchor: 'bottom-center', zIndex: 90
          });
          gray.on('click', () => setStatus(`硬约束剔除「${entry.name}」：${excl.reasons.join('、')}`, 'error'));
          state.amap.add(gray);
          state.overlays.base.push(gray);
          continue;
        }
        const row = econById.get(entry.id);
        const d = row?.decomposition;
        const badge = d ? ` 净${fmtMin(d.netUtilityMin)} 成本${d.costTermMin ?? '--'} 收益${d.benefitMissing ? '缺失' : (d.benefitTermMin ?? '--')}` : '';
        const lock = hardById.has(entry.id) ? ' 🔒硬锁定' : '';
        const label = `${isBest ? '★落客 ' : ''}${entry.directionLabel ? entry.directionLabel + '·' : ''}${entry.name}${badge}${lock}`;
        const marker = new window.AMap.Marker({
          position: [entry.lng, entry.lat],
          content: createPinDom(label, isBest ? '#4ade80' : '#f59e0b', '#14120b'),
          anchor: 'bottom-center',
          zIndex: isBest ? 150 : 100
        });
        marker.on('click', () => {
          focusLocation(entry.lng, entry.lat, entry.name, 17);
          const ev = (decision.entrances || []).find((x) => x.id === entry.id) || entry;
          const detail = `${entry.name}｜步行 ${ev.walkMin ?? '未测'}分/${ev.walkM ?? '--'}m｜直达 ${ev.directDoorMin ?? '未测'}分｜绕行 ${ev.detourM ?? '—'}m｜净效用 ${d ? fmtMin(d.netUtilityMin) : '缺失'}${isBest ? '｜★推荐落客' : ''}`;
          setStatus(detail, 'ok');
          if (window.AMap?.InfoWindow) {
            const info = new window.AMap.InfoWindow({ content: detail, offset: new window.AMap.Pixel(0, -30) });
            info.open(state.amap, [entry.lng, entry.lat]);
            state.overlays.base.push(info);
          }
        });
        state.amap.add(marker);
        state.overlays.base.push(marker);
      }

      // 5. 拐角真地标标记
      const selLm = decision.selectedLandmark;
      const bestEntry = (entries || []).find((e) => e.id === bestId);
      const renderedLmIds = new Set();
      if (selLm && Number.isFinite(selLm.lng) && Number.isFinite(selLm.lat)) {
        renderedLmIds.add(selLm.id);
        const lmMarker = new window.AMap.Marker({
          position: [selLm.lng, selLm.lat],
          content: createPinDom(`地标 · ${selLm.name}（${selLm.side}）`, '#38bdf8', '#0b111c'),
          anchor: 'bottom-center',
          zIndex: 155
        });
        lmMarker.on('click', () => focusLocation(selLm.lng, selLm.lat, `${selLm.name}（${selLm.turn || ''}）`, 18));
        state.amap.add(lmMarker);
        state.overlays.landmarks.push(lmMarker);
      }
      if (bestEntry && Array.isArray(bestEntry.landmarks)) {
        for (const lm of bestEntry.landmarks.slice(0, 4)) {
          if (renderedLmIds.has(lm.id) || !Number.isFinite(lm.lng) || !Number.isFinite(lm.lat)) continue;
          renderedLmIds.add(lm.id);
          const m = new window.AMap.Marker({
            position: [lm.lng, lm.lat],
            content: createPinDom(`候选 · ${lm.name}`, '#334155', '#e2e8f0'),
            anchor: 'bottom-center',
            zIndex: 95
          });
          m.on('click', () => focusLocation(lm.lng, lm.lat, lm.name, 18));
          state.amap.add(m);
          state.overlays.landmarks.push(m);
        }
      }

      walkCard.draw(state.amap,state.overlays);
      applyLayerVisibility();
      // 只在换店/首次绘制时适配视野；后台刷新、切天气/场景重绘不许跳图。
      const fitKey = `${shop.id || shop.name}|${shop.lng},${shop.lat}`;
      if (state.lastFitKey !== fitKey) { state.lastFitKey = fitKey; fitMapToAll(); }
    }

    function fitMapToAll() {
      if (!state.amap) {
        if (state.probeData?.shop && state.config?.hasAmapWeb) {
          showStaticMap(state.probeData.shop.lng, state.probeData.shop.lat, 15);
        }
        triggerMapLoad?.(true, { manual: mapRetrySettled });
        return;
      }
      const all = [
        ...state.overlays.base,
        ...(state.layers.walk ? state.overlays.walk : []),
        ...(state.layers.drive ? state.overlays.drive : []),
        ...(state.layers.landmarks ? state.overlays.landmarks : []),
        ...(state.layers.isochrone ? state.overlays.isochrone : [])
      ];
      const pad = isMobileViewport() ? [112, 28, 76, 28] : [60, 60, 60, 60];
      if (all.length > 0) { state.amap.setFitView(all, false, pad); return true; }
      return false;
    }
    // 五键反馈：图例首项常驻可见，点按立刻改字，不等探店结果。
    function layerFeedback(msg, type = 'ok') {
      const el = $('mapStatusText');
      if (el) el.textContent = msg;
      setStatus(msg, type);
    }
    const LAYER_LABEL = { walk: '步行路径', drive: '驾车 tmcs 实况', landmarks: '拐角真地标', isochrone: '千舆等时圈' };
    function ensureProbeForLayer(label) {
      triggerMapLoad?.(true, { manual: mapRetrySettled });
      if (state.probeData) return false;
      const kw = $('kw').value.trim() || '故宫博物院';
      const ct = $('city').value.trim() || '北京';
      if (!$('kw').value.trim()) $('kw').value = kw;
      layerFeedback(`已打开「${label}」，正在探「${ct} · ${kw}」把这一层画到地图上…`);
      runProbe(kw, ct);
      return true;
    }
    function focusLayer(key) {
      const list = state.overlays[key] || [];
      if (!state.amap || !list.length) return false;
      const pad = isMobileViewport() ? [112, 28, 76, 28] : [60, 60, 60, 60];
      state.amap.setFitView([...state.overlays.base, ...list], false, pad);
      return true;
    }

    const walkCard=createWalkCard($('walkBudget'), drawMap, ()=>{
      if (!state.amap) { layerFeedback('底图尚未连接，先看步行距离和覆盖结果'); return; }
      if (!state.layers.walk) $('toggleWalk').click();
      if (!state.layers.isochrone && state.overlays.gaps.length) $('toggleIsochrone').click();
      const lines=state.overlays.walk.slice(-2);
      if (lines.length) state.amap.setFitView(lines,false,[90,45,115,45]);
      document.querySelector('.map-shell')?.scrollIntoView({block:'center'});
      layerFeedback('青色为所选步行段，橙色虚线为圈外路段。');
    });

    function renderPanel(data) {
      walkCard.update(data);
      const { shop, entries, decision, evidence } = data;
      const validation = decision.validation || evidence?.validation || { ok: false, errors: ['VALIDATION_MISSING'] };

      // 顶部状态徽章
      const badges = $('resultBadges');
      clearNode(badges);
      badges.appendChild(makeEl('span', 'badge green', evidence?.dataSource==='amap_live'?'真实高德数据':'路线数据'));
      if (evidence?.cachedResult) {
        badges.appendChild(makeEl('span', 'badge amber', `${ageLabel(evidence.cacheAgeMs)}探的 · 已在刷新`));
      }
      badges.appendChild(makeEl('span', 'badge amber', decision.sceneLabel || state.scene));
      badges.appendChild(makeEl('span', 'badge cyan', STRATEGY_LABEL[decision.strategy] || decision.strategy));
      const deg = decision.degradation || {};
      badges.appendChild(makeEl('span', `badge ${deg.level === 1 ? 'cyan' : deg.level === 2 ? 'amber' : 'red'}`,
        `千舆 ${deg.label || '暂不可用'}`));
      badges.appendChild(makeEl(
        'span',
        `badge ${decision.confidence === 'HIGH' ? 'green' : decision.confidence === 'LOW_ABSTAIN' ? 'red' : 'amber'}`,
        `置信 ${decision.confidence}`
      ));
      badges.appendChild(makeEl(
        'span',
        `badge ${validation.ok ? 'green' : 'red'}`,
        validation.ok ? '几何/数值校验通过' : validation.errors?.includes('VALIDATION_MISSING') ? '校验结果缺失（未验证）' : `校验拦截: ${(validation.errors||[]).join(', ')}`
      ));

      // 决策卡文本（纯 textContent）
      const cardEl = $('decisionCard');
      cardEl.textContent = decision.card;
      cardEl.className = 'decision-box' + (decision.strategy === 'ABSTAIN_GEOMETRY_ANCHOR' ? ' abstain' : '');
      const verdictEl = $('verdictSubtitle');
      verdictEl.textContent = String(decision.card || '').split('。')[0] + (decision.card ? '。' : '');
      verdictEl.hidden = !decision.card || verdictEl.textContent === decision.card;

      // 翻转临界条
      const flipBox = $('flipBox');
      flipBox.hidden = false;
      const flipVal = $('flipValue');
      const flipFill = $('flipFill');
      if (decision.flipMin !== null && decision.flipMin !== undefined) {
        const sign = decision.flipMin > 0 ? '+' : '';
        flipVal.textContent = `${sign}${decision.flipMin} 分钟`;
        const pct = Math.max(8, Math.min(95, 50 + decision.flipMin * 7));
        flipFill.style.width = `${pct}%`;
        flipFill.className = 'flip-fill ' + (decision.flipMin > 0 ? 'inverted' : decision.flipMin < -1.5 ? 'safe' : '');
      } else {
        flipVal.textContent = decision.best?.driveTested
          ? '仅驾车实测' : decision.best?.walkMin != null ? '仅步行实测' : '无可对比实测';
        flipFill.style.width = '50%';
        flipFill.className = 'flip-fill';
      }
      $('flipSummary').textContent = decision.flipSummary || '';

      // 18级拐角聚焦卡片
      const cornerBox = $('cornerFocusBox');
      const selLm = decision.selectedLandmark;
      const bestEntry = (entries || []).find((e) => e.id === decision.bestEntryId);
      const primaryCorner = bestEntry?.corners?.[0] || null;
      if (selLm && Number.isFinite(selLm.lng) && Number.isFinite(selLm.lat)) {
        cornerBox.hidden = false;
        $('cornerFocusLabel').textContent = `${selLm.side}「${selLm.name}」· 距拐角 ${selLm.distToCornerM}m（${decision.lockedTurn || '顺行'}）`;
        $('focusCornerBtn').onclick = () => focusLocation(selLm.lng, selLm.lat, selLm.name, 18);
      } else if (primaryCorner && Number.isFinite(primaryCorner.lng) && Number.isFinite(primaryCorner.lat)) {
        cornerBox.hidden = false;
        $('cornerFocusLabel').textContent = `几何步距拐点 · 距店约 ${primaryCorner.distToShopM}m（${decision.lockedTurn || primaryCorner.turn}，无可靠地标）`;
        $('focusCornerBtn').onclick = () => focusLocation(primaryCorner.lng, primaryCorner.lat, '核心几何拐点', 18);
      } else {
        cornerBox.hidden = true;
      }

      // 推理依据与校验保护备注
      $('rationaleText').textContent = `依据：${decision.rationale || ''}（门店：${shop.name}${shop.address ? ' · ' + shop.address : ''}）`;
      const guardList = $('guardList');
      clearNode(guardList);
      if (Array.isArray(decision.guardNotes) && decision.guardNotes.length > 0) {
        guardList.hidden = false;
        for (const note of decision.guardNotes) {
          guardList.appendChild(makeEl('li', '', note));
        }
      } else {
        guardList.hidden = true;
      }

      // 决策透镜 + 反事实 + 千舆空间算子（全部 textContent）
      const lensBox=$('lensBox'); lensBox.hidden=false;
      $('lensTitle').textContent=decision.worldLabel||'决策透镜';
      $('lensText').textContent=decision.lensRationale||'';
      const counterBox=$('counterBox'); const cl=$('counterList'); clearNode(cl);
      const cfs=Array.isArray(decision.counterfactuals)?decision.counterfactuals:[];
      counterBox.hidden=cfs.length===0;
      for(const cf of cfs){const row=makeEl('div','counter-row');const left=makeEl('span','',`${cf.label} → ${STRATEGY_LABEL[cf.strategy]||cf.strategy} · ${cf.bestName||''}`);const right=makeEl('span',cf.changed?'changed':'same',cf.changed?'结论翻转':'结论不变');row.appendChild(left);row.appendChild(right);cl.appendChild(row);}
      renderSpatial(decision.spatial);
      renderEngineHud(data);
      { const hasIso = reachRegions(decision.spatial).length > 0; const t = $('toggleIsochrone');
        if (t) { t.classList.toggle('on', hasIso && state.layers.isochrone); t.setAttribute('aria-pressed', String(hasIso && state.layers.isochrone)); t.textContent = hasIso ? '千舆等时圈' : '千舆等时圈（暂不可用）'; } }
      const econ=decision.economics; const econBox=$('econBox');
      if(econ&&econ.rows&&econ.rows.length){econBox.hidden=false; renderRankBars($('econRank'), decision, 6);
        const top=econ.rows.slice(0,3).map(r=>{const d=r.decomposition||{};return `「${r.name}」净效用分解：收益项${d.benefitTermMin??'缺失'}等效分${d.benefitTermYuan==null?'':'（约'+d.benefitTermYuan+'元）'}−成本项${d.costTermMin??'--'}等效分（绕行${r.cost.detourMin??'--'}+拥堵${r.cost.congestionMin??'--'}+步行${r.cost.walkMinEq??'--'}，约${d.costTermYuan??'--'}元）=净效用${d.netUtilityMin??'--'}等效分（约${d.netUtilityYuan??'--'}元）${d.benefitMissing?'，收益缺失按0计已明示':''}`}).join('；');
        const cons=decision.constraints||{}; const excl=(cons.excluded||[]).map(x=>`「${x.name}」${x.reasons.join('、')}`).join('；');
        const hard=(cons.hard||[]).map(x=>`「${x.name}」${x.rule}→${x.effect}`).join('；'); const reminders=(cons.reminders||[]).map(x=>`「${x.name}」${x.rule}→${x.effect}`).join('；');
        const deg=decision.degradation||{}; const fb=decision.fallback||{};
        const fbText=fb.active?('无解兜底阶梯：'+(fb.steps||[]).map(x=>`${x.step}.${x.action}（${x.status}）`).join('；')+'。'):'无解兜底阶梯未触发（有可行入口）。';
        $('econText').textContent=top+'。'+econ.note+'。'+(econ.valueOfTimeNote||'')+'。'
          +(econ.bestByUtilityId===decision.bestEntryId?'经济模型排序与决策结论一致。':'推荐已置于排行首位；其净效用未必最高，差异来自物理耗时与透镜护栏，数值如实并列。')
          +'硬约束剔除：'+(excl||'无入口被剔除')+'。硬约束锁定：'+(hard||'无')+'。提醒（非剔除）：'+(reminders||'无')+'。'+(cons.note||'')+'。'
          +'千舆降级链：'+(deg.label||'')+'，丢失：'+(deg.lost||'')+'。'+(deg.note||'')+'。'+fbText
          +(econ.flipCritical?'翻转临界点：'+econ.flipCritical.note+'。':'')
          +((econ.paretoIds||[]).length?'帕累托星标（成本/收益/不确定性不被全面压过）：'+econ.rows.filter(r=>r.pareto).map(r=>r.name).join('、')+'。':'');
      }else econBox.hidden=true;
      // 多入口对比表（严格零 innerHTML，零综合分）
      const tbody = $('entriesBody');
      clearNode(tbody);
      const evaluatedList = Array.isArray(decision.entrances) ? decision.entrances : [];
      if (evaluatedList.length === 0) {
        const tr = document.createElement('tr');
        const td = makeEl('td', 'empty-state', '暂无有效入口数据');
        td.colSpan = 6;
        tr.appendChild(td);
        tbody.appendChild(tr);
      } else {
        for (const e of evaluatedList) {
          const isBest = e.id === decision.bestEntryId;
          const tr = document.createElement('tr');
          if (isBest) tr.className = 'best-row';
          tr.tabIndex = 0;
          tr.setAttribute('role', 'button');
          tr.setAttribute('aria-label', `定位入口：${e.name}`);
          tr.onclick = () => focusLocation(e.lng, e.lat, e.name, 17);
          tr.onkeydown = (ev) => {
            if (ev.key === 'Enter' || ev.key === ' ') {
              ev.preventDefault();
              focusLocation(e.lng, e.lat, e.name, 17);
            }
          };

          tr.appendChild(makeEl('td', '', `${isBest ? '★ ' : ''}${e.directionLabel ? e.directionLabel + '·' : ''}${e.name}`));
          tr.appendChild(makeEl('td', '', e.walkMin !== null ? `${e.walkMin}分 / ${e.walkM ?? 0}m` : '未测'));
          tr.appendChild(makeEl('td', '', e.driveTested && e.directDoorMin !== null
            ? `${e.directDoorMin}分${e.pedestrianSnapped ? '（禁车吸附）' : ''}`
            : '未测驾车'));
          tr.appendChild(makeEl('td', '', e.driveTested && e.detourM !== null ? `${e.detourM}m` : '—'));
          tr.appendChild(makeEl('td', '', e.driveTested
            ? `${e.tmcsCongestedM ?? 0}m / 未知${e.tmcsUnknownM ?? 0}m`
            : '—'));
          tr.appendChild(makeEl('td', '', e.abstain
            ? '无（主动拒答）'
            : (e.selectedLandmark ? `${e.selectedLandmark.side}·${e.selectedLandmark.name}` : '步距锚定')));
          tbody.appendChild(tr);
        }
      }

      // 双 URI 真机对比（复用 core.js buildDualNavigationUris：锚点与落客点不同，
      // 避免 best===driveOrigin 时 from===to 的 0 米原地导航；零依赖 Canvas 自绘二维码）
      const dualUris = buildDualNavigationUris({
        shopLocation: shop.location,
        shopName: shop.name,
        entries: entries || [],
        best: bestEntry,
        strategy: decision.strategy
      });
      const dropMode = dualUris.mode;
      const uriDoor = dualUris.toDoor;
      const uriDrop = dualUris.toDropoff;

      $('qrSection').hidden = decision.strategy === 'NO_VALID_ENTRY';
      $('qrComparisonTitle').textContent = dualUris.comparable
        ? '双 URI 真机对比（同起点，高德 /navigation）'
        : '路线示意（没有共同起点，不可直接比较耗时）';
      $('dropTitle').textContent = !dualUris.comparable ? '落客点位置示意（起点不同）'
        : dropMode === 'car' ? '推荐落客点（优化·打车）' : '推荐入口（优化·步行）';
      const linkDoor = $('linkDoor');
      const linkDrop = $('linkDrop');
      if (decision.strategy === 'NO_VALID_ENTRY') {
        linkDoor.removeAttribute('href');
        linkDrop.removeAttribute('href');
      } else {
        linkDoor.href = uriDoor;
        linkDrop.href = uriDrop;
        renderQrToCanvas($('qrDoor'), uriDoor);
        renderQrToCanvas($('qrDrop'), uriDrop);
      }

      // API 调用账本
      const apiCalls = data.apiCalls ?? evidence?.apiCalls ?? 0;
      $('ledgerSummary').textContent = `API 调用账本：本次探店 ${apiCalls} 次高德接口（当前情境切换 0 次） · 总耗时 ${evidence?.totalLatencyMs ?? '--'}ms`;
      $('ledgerMeta').textContent =
        `高德采集 ${evidence?.amapLatencyMs ?? '--'}ms · 千舆状态：${decision.degradation?.label || '暂不可用'}（未参与裁决）`;

      const ledgerBody = $('ledgerBody');
      clearNode(ledgerBody);
      for (const item of evidence?.apiLog || []) {
        const tr = document.createElement('tr');
        tr.appendChild(makeEl('td', '', item.step));
        tr.appendChild(makeEl('td', '', item.label));
        tr.appendChild(makeEl('td', '', item.endpoint));
        tr.appendChild(makeEl('td', '', item.status === '1' ? 'OK' : '—'));
        tr.appendChild(makeEl('td', '', `${item.latencyMs}ms`));
        ledgerBody.appendChild(tr);
      }
    }

    function spatialLine(name, task){
      if(!task) return `${name}：未调用`;
      if(task.status==='ok'&&task.summary){
        if(name==='等时圈'){
          if(task.summary.areaKm2==null) return '步行圈缺少有效边界，跳过覆盖判断';
          const topo=analyzeIsochroneTopology({isochrone:task});
          const eff=topo?.networkEfficiency!=null?`，路网连通率 ${Math.round(topo.networkEfficiency*100)}%（${topo.barrierLabel}）`:'';
          return `步行圈 ${task.summary.areaKm2} km²，${task.summary.regions?.length??1} 片区域，${task.summary.pointCount} 个边界点${eff}`;
        }
        const ins=(task.summary.insights||[]).map(x=>`${x.dimension}:${x.topLabel}=${x.value}`).join('、');
        const top=(task.summary.numericFields||[]).slice(0,4).map(f=>`${f.key}=${f.value}`).join('，');
        const hint=task.summary.accessHint?`；${task.summary.accessHint}`:'';
        return `客群画像：500m / 近一周，${task.summary.fieldCount} 个数值字段${ins?'（语义摘要：'+ins+'）':top?'（'+top+'）':''}${hint}`;
      }
      if(task.status==='pending') return `${name}：千舆异步计算中 ${task.percent??'--'}%（可续查）`;
      return `${name}：暂不可用，已用高德实时数据完成决策，可稍后重试`;
    }
    function renderSpatial(spatial){
      const box=$('spatialBox'); const btn=$('spatialPollBtn');
      if(state.spatialTimer){clearTimeout(state.spatialTimer);state.spatialTimer=null;}
      if(!spatial){box.hidden=true;btn.onclick=null;return;}
      box.hidden=false;
      $('spatialText').textContent=[spatialLine('等时圈',spatial.isochrone),spatialLine('客群画像',spatial.profile),'',spatial.cached?'（缓存命中，结果完成缓存 6 小时）':''].filter(Boolean).join('；');
      const pending=[spatial.isochrone,spatial.profile].filter(t=>t&&t.status==='pending'&&t.taskId);
      btn.hidden=pending.length===0;
      const owner = state.probeData;
      btn.onclick=()=>pollSpatial(pending, 0, owner);
      if(pending.length) state.spatialTimer=setTimeout(()=>pollSpatial(pending, 0, owner),2500);
    }
    // 续查有界（至多 20 轮、退避至 30 秒）+ 串店竞态防护：
    // 以探店对象引用为令牌，期间换店/重探则旧轮询结果直接丢弃，不要写进新店决策。
    const spatialPollingOwners = new WeakSet();
    async function pollSpatial(pending, attempt, owner=state.probeData){
      if(!owner?.decision?.spatial || state.probeData!==owner || spatialPollingOwners.has(owner)) return;
      if(attempt>=20){ setStatus('千舆空间任务续查已达 20 轮上限，保留 taskId 可稍后手动续查','error'); return; }
      spatialPollingOwners.add(owner);
      try{
        for(const t of pending){
          if(state.probeData!==owner) return;
          try{
            const res=await fetch(`/api/qianyu-task?taskId=${encodeURIComponent(t.taskId)}&taskType=${encodeURIComponent(t.taskType||'')}`);
            if(!res.ok) continue;
            const r=await res.json();
            if(!r || !['ok','pending','task_failed','invalid_result','unconfigured'].includes(r.status)) continue;
            if(state.probeData!==owner) return;
            const slot=owner.decision.spatial.isochrone?.taskId===t.taskId?'isochrone':'profile';
            if(owner.decision.spatial[slot]?.taskId!==t.taskId) continue;
            if(r.status==='ok') owner.decision.spatial[slot]={...t,status:'ok',percent:100,summary:r.summary};
            else if(r.status==='pending') owner.decision.spatial[slot]={...t,percent:r.percent};
            else owner.decision.spatial[slot]={...t,status:r.status,message:r.message||''};
          }catch(e){/* 续查失败保留 pending，下轮再试 */}
        }
      } finally { spatialPollingOwners.delete(owner); }
      if(state.probeData!==owner) return;
      renderPanel(owner); drawMap(owner);
      // 等时圈续查完成即以空间证据重裁决一次（0 次高德调用），透镜不确定性真更新而非只上图
      const sig=[owner.decision.spatial.isochrone?.status,owner.decision.spatial.profile?.status].join('/');
      if(sig.includes('ok') && owner._spatialSig!==sig){
        owner._spatialSig=sig; switchScene(state.scene); return;
      }
      const still=[owner.decision.spatial.isochrone,owner.decision.spatial.profile].filter(t=>t&&t.status==='pending'&&t.taskId);
      if(still.length){
        if(state.spatialTimer) clearTimeout(state.spatialTimer);
        state.spatialTimer=setTimeout(()=>pollSpatial(still, attempt+1, owner), Math.min(20000, 4000+attempt*3000));
      }
    }
    function buildHeaders() {
      const headers = { 'Content-Type': 'application/json' };
      if (state.demoToken) headers['X-Demo-Token'] = state.demoToken;
      return headers;
    }

    // 一点就出：页面空闲时后台预探默认快捷地点，点击可先展示保留的结果
    // （界面标明是几分钟前探的），同时后台带 refresh 真查一遍实时 tmcs，
    // 裁决或关键数字变了就平滑更新。没缓存时走原来的真探店，点击瞬间先给骨架反馈。
    const probeCache = createProbeCache();
    const preprobeQueue = createSerialQueue();
    const refreshingKeys = new Map();
    // 后台预探/刷新都登记在这里。用户点了别的城市时把它们停掉，
    // 不然它们还在服务端排队占高德的限流额度，新城市反而要等旧城市。
    const backgroundControllers = new Map();
    let viewSeq = 0;
    let preprobeTimer = null;
    let intentTimer = null;
    let preprobeGeneration = 0;
    let activeProbeKey = null;

    function trackBackground(key, controller) {
      if (!backgroundControllers.has(key)) backgroundControllers.set(key, new Set());
      backgroundControllers.get(key).add(controller);
      return () => {
        const set = backgroundControllers.get(key);
        if (!set) return;
        set.delete(controller);
        if (set.size === 0) backgroundControllers.delete(key);
      };
    }

    function cancelBackgroundExcept(keepKey) {
      for (const [key, set] of backgroundControllers) {
        if (key === keepKey) continue;
        for (const controller of set) controller.abort();
      }
    }

    async function fetchProbe(kw, ct, scene, world, { refresh = false, spatial = true, signal } = {}) {
      const res = await fetch('/api/probe', {
        method: 'POST',
        headers: buildHeaders(),
        body: JSON.stringify({ keyword: kw, city: ct, scene, world, spatial, ...(refresh ? { refresh: true } : {}) }),
        signal
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload?.error?.message || `请求失败（HTTP ${res.status}）`);
      const probedAt = Date.parse(payload.evidence?.probedAt || '') || Date.now();
      probeCache.set(probeCacheKey({ keyword: kw, city: ct, scene, world }), payload, probedAt);
      return payload;
    }

    function decideLocally(base, scene, world) {
      const spatial = base.decision?.spatial || null;
      const result = decide(base.entries, scene, null, { world, spatial });
      return {
        ...base,
        decision: {
          ...result,
          counterfactuals: counterfactualMatrix(base.entries, scene, null, world, spatial),
          spatial,
          validation: validateDecision(result, base.entries)
        },
        evidence: { ...base.evidence, scene, world }
      };
    }

    function showProbe(payload, kw, ct) {
      // 拉取路线期间用户可能已改选透镜或天气，保留刚拿到的实测数据再算一次。
      if (payload.decision?.world !== state.world || payload.decision?.scene !== state.scene) {
        payload = decideLocally(payload, state.scene, state.world);
      }
      state.probeData = payload;
      state.probeKw = kw;
      state.probeCity = ct;
      state.probeAt = Date.parse(payload.evidence?.probedAt || '') || Date.now();
      renderPanel(payload);
      drawMap(payload);
      if (!state.mapReady) showStaticMap(payload.shop?.lng, payload.shop?.lat);
    }

    // 后台刷新：只更新还停留在这一屏的用户，期间换了店/情境就丢弃旧结果
    function refreshInBackground(key, kw, ct, scene, world, seq, beforeFingerprint) {
      const prior = refreshingKeys.get(key);
      if (prior && !prior.controller.signal.aborted) {
        prior.seq = seq;
        prior.beforeFingerprint = beforeFingerprint;
        return prior.task;
      }
      const controller = new AbortController();
      const refresh = { controller, seq, beforeFingerprint, task: null };
      const untrack = trackBackground(key, controller);
      const task = fetchProbe(kw, ct, scene, world, { refresh: true, signal: controller.signal })
        .then((payload) => {
          if (refresh.seq !== viewSeq) return;
          const changed = decisionFingerprint(payload) !== refresh.beforeFingerprint;
          showProbe(payload, kw, ct);
          setStatus(changed
            ? `实时路况已刷新，结论有更新：「${payload.shop.name}」`
            : `实时路况已刷新，结论不变：「${payload.shop.name}」`, 'ok');
        })
        .catch((err) => {
          if (refresh.seq === viewSeq) {
            const age = ageLabel(Date.now() - state.probeAt);
            setStatus(err?.name === 'AbortError'
              ? `刷新已取消，当前是${age}的结果，可再点一次重试。`
              : `后台刷新失败，保留${age}的结果，可再点一次重试。`, 'error');
          }
        })
        .finally(() => {
          if (refreshingKeys.get(key)?.controller === controller) refreshingKeys.delete(key);
          untrack();
        });
      refresh.task = task;
      refreshingKeys.set(key, refresh);
      return task;
    }

    // 预探：串行排队、已有新鲜缓存就跳过，失败静默（不打扰正在看页面的人）
    function preprobe(kw, ct, scene = state.scene, world = state.world) {
      if (!state.config?.hasAmapWeb) return Promise.resolve(null);
      const key = probeCacheKey({ keyword: kw, city: ct, scene, world });
      if (probeCache.has(key)) return Promise.resolve(probeCache.get(key).payload);
      const controller = new AbortController();
      const untrack = trackBackground(key, controller);
      return preprobeQueue.enqueue(key, async () => {
        if (controller.signal.aborted) return null;
        if (probeCache.has(key)) return probeCache.get(key).payload;
        return fetchProbe(kw, ct, scene, world, { spatial: false, signal: controller.signal });
      }).catch(() => null).finally(untrack);
    }

    // 默认快捷地点预探：空闲时再发，场景连点时防抖，只探最后停下的那个情境；
    // 选场景遮罩未关闭时不抢冷启动网络。
    function scheduleDefaultPreprobe() {
      if (state.probeData || !state.config?.hasAmapWeb || isPickerOpen()) return;
      if ($('kw').value.trim()) {
        scheduleIntentPreprobe();
        return;
      }
      clearTimeout(preprobeTimer);
      const generation = ++preprobeGeneration;
      preprobeTimer = setTimeout(() => {
        if (document.hidden || state.probeData || isPickerOpen()) return;
        const kick = () => {
          if (generation === preprobeGeneration && !document.hidden && !state.probeData && !isPickerOpen()) preprobe('故宫博物院', '北京');
        };
        if (typeof requestIdleCallback === 'function') requestIdleCallback(kick, { timeout: 2000 });
        else kick();
      }, 1500);
    }

    // On a different target, old directions/QR are unsafe even during a short
    // request. Keep same-shop cached results, but never leave another city's
    // route actionable beside the newly selected location.
    function resetDifferentProbe(kw,ct){
      if(state.probeKw===kw&&state.probeCity===ct&&state.probeData)return;
      state.probeData=null;
      walkCard.clear();
      if (!state.mapReady) { fallback.hidden = true; fallback.removeAttribute('src'); delete fallback.dataset.src; }
      clearAllOverlays();
      for(const id of ['verdictSubtitle','flipBox','lensBox','spatialBox','counterBox','cornerFocusBox','guardList','qrSection','engineHud','econBox'])$(id).hidden=true;
      for(const id of ['resultBadges','entriesBody','ledgerBody','engineRank','econRank','counterList','guardList'])clearNode($(id)); for(const id of ['engineBest','engineFlip','engineLayers','engineExcluded','econText','spatialText','flipSummary'])$(id).textContent='';
      for(const id of ['linkDoor','linkDrop'])$(id).removeAttribute('href');
      $('rationaleText').textContent='';
      $('ledgerSummary').textContent='API 调用账本与耗时明细（等待本次结果）';
      $('ledgerMeta').textContent='';
      const tr=makeEl('tr'),td=makeEl('td','','正在等待本次地点结果');td.colSpan=6;tr.appendChild(td);$('entriesBody').appendChild(tr);
      $('decisionCard').textContent='正在探测「'+ct+' · '+kw+'」，请等待本次地点结果。';
      $('decisionCard').className='decision-box probing';
    }

    async function runProbe(keyword, city) {
      if (document.activeElement === $('kw') || document.activeElement === $('city')) {
        document.activeElement.blur();
      }
      triggerMapLoad?.(true);
      clearTimeout(intentTimer);
      clearTimeout(preprobeTimer);
      preprobeGeneration++;
      const kw = keyword.trim();
      const ct = city.trim() || '常州';
      if (!kw) {
        setStatus('请先输入门店名称', 'error');
        return;
      }
      const scene = state.scene;
      const world = state.world;
      const key = probeCacheKey({ keyword: kw, city: ct, scene, world });
      // 同一家店已经在探了就别自断重来；换了店则先停掉旧的探店和后台预探/刷新，
      // 让新城市直接用服务端的限流额度，而不是排在旧城市后面。
      if (state.activeController && activeProbeKey === key) return;
      const seq = ++viewSeq;
      cancelBackgroundExcept(key);
      if (state.activeController) {
        state.activeController.abort();
        state.activeController = null;
        activeProbeKey = null;
        $('probeBtn').disabled = false;
      }
      if (state.spatialTimer) { clearTimeout(state.spatialTimer); state.spatialTimer = null; }

      resetDifferentProbe(kw,ct);
      // 命中预探缓存：立刻出结果，标注年龄，后台真刷新
      const hit = probeCache.get(key);
      if (hit) {
        const payload = structuredClone(hit.payload);
        payload.evidence = { ...payload.evidence, cachedResult: true, cacheAgeMs: hit.ageMs };
        showProbe(payload, kw, ct);
        setStatus(`已出历史结果（${ageLabel(hit.ageMs)}探测）· 正在刷新实时路况…`, 'ok');
        refreshInBackground(key, kw, ct, scene, world, seq, decisionFingerprint(payload));
        return;
      }

      // 预探正在后台跑：等它这一份，不重复发请求。旧结果先留着，只加一层正在探的样式。
      if (preprobeQueue.has(key)) {
        setStatus(`正在实时探测「${ct} · ${kw}」…（后台已经在探了）`);
        if (state.probeData) $('decisionCard').classList.add('probing');
        const payload = await preprobeQueue.enqueue(key, () => fetchProbe(kw, ct, scene, world)).catch(() => null);
        if (seq !== viewSeq) return;
        if (payload) {
          showProbe(payload, kw, ct);
          if (payload.evidence?.cachedResult || !payload.decision?.spatial) {
            setStatus('已出预探结果 · 正在刷新实时路况及空间数据…', 'ok');
            refreshInBackground(key, kw, ct, scene, world, seq, decisionFingerprint(payload));
          } else {
            setStatus(`完成「${payload.shop.name}」实测：高德 ${payload.apiCalls} 次接口，总耗时 ${payload.evidence?.totalLatencyMs ?? '--'}ms`, 'ok');
          }
          return;
        }
        // 预探失败就落到下面的真探店路径重试
      }

      // 冷路径：点击瞬间先给反馈，再真探。已有结果时不清空，避免切城市时闪成空白。
      const controller = new AbortController();
      state.activeController = controller;
      activeProbeKey = key;
      $('probeBtn').disabled = true;
      setStatus(`正在实时探测「${ct} · ${kw}」（600m 锚点 + 步行/驾车 tmcs + 拐角 30m 地标）…`);
      if (!state.probeData) {
        const card = $('decisionCard');
        card.textContent = `正在探「${kw}」：拉 600m 入口、步行与驾车实时路况、拐角地标…`;
        card.className = 'decision-box probing';
      } else {
        $('decisionCard').classList.add('probing');
      }
      const slowTimers = [
        setTimeout(() => {
          if (state.activeController === controller) setStatus('网络慢，正在算…（仍在实时探测，请稍候）');
        }, 4000),
        setTimeout(() => {
          if (state.activeController === controller) setStatus('网络较慢，正在等待高德实时返回，稍候即可。');
        }, 8000)
      ];
      try {
        const payload = await fetchProbe(kw, ct, scene, world, { signal: controller.signal });
        if (seq !== viewSeq) return;
        showProbe(payload, kw, ct);
        if (payload.evidence?.cachedResult) {
          setStatus(`已出历史结果（${ageLabel(Date.now() - state.probeAt)}探测）· 正在刷新实时路况…`, 'ok');
          refreshInBackground(key, kw, ct, scene, world, seq, decisionFingerprint(payload));
        } else {
          setStatus(`完成「${payload.shop.name}」实测：高德 ${payload.apiCalls} 次接口，总耗时 ${payload.evidence?.totalLatencyMs ?? '--'}ms`, 'ok');
        }
      } catch (err) {
        if (err?.name === 'AbortError') return;
        if (seq === viewSeq) {
          $('decisionCard').classList.remove('probing');
          if(!state.probeData)$('decisionCard').textContent='本次探测失败，未生成该地点导航建议。';
          setStatus(`探店没成功：${friendlyError(err)}`, 'error');
        }
      } finally {
        slowTimers.forEach((t) => clearTimeout(t));
        if (state.activeController === controller) {
          state.activeController = null;
          activeProbeKey = null;
          $('probeBtn').disabled = false;
        }
      }
    }

    async function switchScene(nextScene) {
      state.scene = nextScene;
      document.body.dataset.scene = nextScene;
      document.querySelectorAll('.scene-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.scene === nextScene);
        btn.setAttribute('aria-pressed', String(btn.dataset.scene === nextScene));
      });
      weatherFx.setScene(nextScene);
      // 切天气只换画面；声音已显式打开时才跟随切换，不自动开声。
      weatherSound.play(nextScene).then(syncSoundBtn).catch(() => {});
      syncSoundBtn();
      return refreshDecision();
    }

    async function refreshDecision() {
      const { world, scene: nextScene } = state;
      if (!state.probeData) {
        // 还没探店：停掉旧情境的预探，改预探默认店的新情境，之后点快捷按钮一点就出
        cancelBackgroundExcept(probeCacheKey({ keyword: '故宫博物院', city: '北京', scene: nextScene, world: state.world }));
        scheduleDefaultPreprobe();
        return;
      }
      // 旧情境的后台刷新回来也会被丢弃，先停掉省得占限流额度
      cancelBackgroundExcept(null);

      // 已有入口数据：本地同一套 decide() 重裁决（0 次高德、不用等网络），
      // 千舆复核放后台。先让按钮高亮和天气这一帧画出去，重活挪到下一帧，
      // 手指按下立刻看得见反应，结果只晚一帧。
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      if (!state.probeData || state.scene !== nextScene || state.world !== world) return;
      const seq = ++viewSeq;
      const base = state.probeData;
      state.probeData = decideLocally(base, nextScene, world);
      const { decision: localDecision } = state.probeData;
      const { spatial } = localDecision;
      const selection = `${localDecision.sceneLabel} · ${localDecision.worldLabel}`;
      renderPanel(state.probeData);
      drawMap(state.probeData);
      setStatus(`已切换至「${selection}」· 正在后台复核…`, 'ok');
      // 本地重裁决的结果也进缓存（年龄按原探店时间算），切回来同样一点就出
      if (state.probeKw) {
        probeCache.set(
          probeCacheKey({ keyword: state.probeKw, city: state.probeCity, scene: nextScene, world: state.world }),
          structuredClone(state.probeData),
          state.probeAt || Date.now()
        );
      }

      if (state.activeController) state.activeController.abort();
      const controller = new AbortController();
      state.activeController = controller;
      activeProbeKey = null;
      $('probeBtn').disabled = false;
      try {
        const res = await fetch('/api/decide', {
          method: 'POST',
          headers: buildHeaders(),
          body: JSON.stringify({
            shop: base.shop,
            entries: base.entries,
            scene: nextScene,
            world: state.world,
            spatial
          }),
          signal: controller.signal
        });
        const payload = await res.json();
        if (!res.ok) throw new Error(payload?.error?.message || `重裁决失败（HTTP ${res.status}）`);
        if (seq !== viewSeq) return;
        const changed = decisionFingerprint({ decision: payload.decision }) !== decisionFingerprint(state.probeData);
        state.probeData = {
          ...state.probeData,
          decision: { ...payload.decision, spatial },
          evidence: {
            ...state.probeData.evidence,
            scene: nextScene,
            qianyuUsed: payload.evidence.qianyuUsed,
            qianyuStatus: payload.evidence.qianyuStatus,
            qianyuLatencyMs: payload.evidence.qianyuLatencyMs,
            validation: payload.evidence.validation
          }
        };
        renderPanel(state.probeData);
        drawMap(state.probeData);
        setStatus(changed
          ? `已切换至「${selection}」：后台复核后结论有更新（高德新增 0 次调用）`
          : `已切换至「${selection}」：高德新增 0 次调用，后台复核结论不变`, 'ok');
      } catch (err) {
        if (err?.name === 'AbortError') return;
        // 后台复核失败不撤掉已出的本地结果，如实说明即可
        if (seq === viewSeq) setStatus(`已切换至「${selection}」（本地重裁决）；后台复核没成，结论先按本地数据。`, 'error');
      } finally {
        if (state.activeController === controller) state.activeController = null;
      }
    }

    async function bootstrap() {
      try {
        // index.html 已与样式/脚本并行拉好配置，这里直接取；没有就现拉。
        let cfg = window.__alleyConfig ? await window.__alleyConfig : null;
        for (let i = 0; !cfg && i < 4; i++) {
          try {
            const res = await fetch('/api/config');
            if (res.ok) cfg = await res.json();
          } catch { /* 退避后重试 */ }
          if (!cfg) await new Promise((r) => setTimeout(r, 600 * (i + 1)));
        }
        if (!cfg) throw new Error('配置接口无响应');
        state.config = cfg;
        renderEnvBadges(cfg);

        if (cfg.amapJsKey && cfg.securityJsCode) initMap(cfg); // 不 await：地图慢不拖搜索
        else {
          $('mapStatusText').textContent = '未配置 JS Key（纯数据面板模式）';
          $('mapWaiting').querySelector('span').textContent = cfg.hasAmapWeb ? '搜索店铺后显示静态底图' : '地图服务尚未配置';
        }

        if (cfg.hasAmapWeb) {
          setStatus('后端高德代理已就绪，请输入地点或点击快捷实测。', 'ok');
        } else {
          setStatus('地图服务暂未就绪，请稍后再试。', 'error');
        }
      } catch (err) {
        setStatus('初始化没成功：网络连接不稳定，请刷新再试。', 'error');
        $('mapStatusText').textContent = '后端未连接';
        $('mapWaiting').querySelector('span').textContent = '地图服务暂不可用';
      }
    }

    // 天气氛围层与合成声景：点哪个情境按钮，画面和声音一起换；
    // 首次打开页面不出声，点过天气后才启动（浏览器自动播放限制）。
    let weather;
    const weatherFx = {
      setScene(next) {
        // 晴天也初始化氛围层：太阳/浮尘首开就看得见，不等切过别的天气。
        (weather ||= initWeatherFx()).setScene(next);
      },
      yieldFor(ms) { weather?.yieldFor(ms); }
    };
    window.addEventListener('alley-stage-request', () => weatherFx.yieldFor(180));
    // 地图拖动/搜索输入时让天气与三维舞台让路，主线程全给跟手操作。
    let lastYieldAt = 0;
    const yieldFx = (ms = 700) => {
      const now = performance.now();
      if (now - lastYieldAt < 180) return;
      lastYieldAt = now;
      weatherFx.yieldFor?.(ms);
      window.dispatchEvent(new CustomEvent('alley-interact', { detail: { ms } }));
    };
    const weatherSound = createWeatherSound();
    function syncSoundBtn() {
      const btn = $('soundBtn');
      if (!btn) return;
      btn.disabled = false;
      btn.setAttribute('aria-pressed', String(weatherSound.on));
      btn.textContent = weatherSound.on ? '🔊 天气声开' : '🔇 天气声';
      btn.title = '开关当前天气的合成声音（雨声、风声、鸟鸣或虫鸣）';
    }
    // 按下即响应：不等手指抬起的 click。触摸从按下到抬起常有 80-150ms，
    // 这段全是白等；pointerdown 直接执行，紧随的 click 吞掉防重复触发。
    // 键盘 Enter/空格没有 pointerdown，click 照常走（detail 为 0 不会被吞）。
    function onInstant(el, handler) {
      if (!el) return;
      let firedAt = -Infinity;
      el.addEventListener('pointerdown', (ev) => {
        if (el.disabled || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
        firedAt = performance.now();
        yieldFx(450);
        handler(ev);
      });
      el.addEventListener('click', (ev) => {
        weatherSound.unlock?.();
        if (ev.detail !== 0 && performance.now() - firedAt < 800) { ev.preventDefault(); return; }
        handler(ev);
      });
    }
    const recoverAudio = () => { if (weatherSound.needsUnlock) weatherSound.unlock(); };
    document.addEventListener('touchend', recoverAudio, { passive: true });
    document.addEventListener('click', recoverAudio, { passive: true });
    weatherFx.setScene(state.scene);
    document.body.dataset.scene = state.scene;
    document.querySelectorAll('.scene-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.scene === state.scene);
      btn.setAttribute('aria-pressed', String(btn.dataset.scene === state.scene));
    });
    syncSoundBtn();
    installBgm();
    // These are live cameras on the current scene. No duplicate world or render target.
    const riverViews=document.createElement('div');
    riverViews.id='riverViews';
    riverViews.setAttribute('role','group');
    riverViews.setAttribute('aria-label','千里江山赏景机位');
    const selectView=(name,reset=true)=>{
      document.body.dataset.riverView=name;
      for(const b of riverViews.children) b.setAttribute('aria-pressed',String(b.dataset.view===name));
      if(reset) window.__alleyStage?.resetView?.();
    };
    for(const [key,label] of [['tour','漫游'],['ferry','渔舟'],['portrait','船夫'],['quay','村桥']]) {
      const b=document.createElement('button');
      b.type='button';b.textContent=label;b.dataset.view=key;
      b.addEventListener('click',()=>selectView(key));
      riverViews.append(b);
    }
    document.body.append(riverViews);
    selectView('tour',false);
    new MutationObserver(()=>{
      if(document.body.dataset.riverView!=='tour' &&
         (!document.body.classList.contains('scene-peek')||document.body.dataset.world!=='landscape')) selectView('tour',false);
    }).observe(document.body,{attributes:true,attributeFilter:['class','data-world']});
    onInstant($('soundBtn'), async () => {
      const pending = weatherSound.toggle(state.scene);
      syncSoundBtn();
      await pending;
      syncSoundBtn();
    });

    // 意图预热：用户聚焦输入框/悬停探店按钮时先唤醒服务端实例与连接，
    // 真点击时少一段冷启动；只打 health，不烧探店配额。
    let prewarmed = false;
    const prewarm = () => {
      if (prewarmed) return;
      prewarmed = true;
      fetch('/api/health').catch(() => {});
    };
    $('kw').addEventListener('focus', () => { prewarm(); triggerMapLoad?.(true); });
    for (const id of ['kw', 'city']) {
      $(id).addEventListener('input', () => yieldFx(650), { passive: true });
      $(id).addEventListener('focus', () => yieldFx(650));
    }
    const mapShellEl = document.querySelector('.map-shell');
    if (mapShellEl) {
      mapShellEl.addEventListener('pointerdown', (ev) => {
        if (ev.target?.closest?.('.map-hud-top')) return;
        triggerMapLoad?.(true, { manual: mapRetrySettled });
      }, { passive: true });
      for (const ev of ['pointerdown', 'pointermove', 'wheel', 'touchmove']) {
        mapShellEl.addEventListener(ev, () => yieldFx(800), { passive: true });
      }
    }
    const scheduleIntentPreprobe = () => {
      clearTimeout(intentTimer);
      clearTimeout(preprobeTimer);
      preprobeGeneration++;
      const kw = $('kw').value.trim();
      const ct = $('city').value.trim() || '常州';
      const key = probeCacheKey({ keyword: kw, city: ct, scene: state.scene, world: state.world });
      cancelBackgroundExcept(key);
      if (kw.length < 2 || kw.length > 60 || ct.length > 30) return;
      intentTimer = setTimeout(() => {
        if (!document.hidden && !state.activeController) preprobe(kw, ct);
      }, 450);
    };
    $('kw').addEventListener('input', scheduleIntentPreprobe);
    $('city').addEventListener('input', scheduleIntentPreprobe);
    $('probeBtn').addEventListener('pointerenter', () => {
      prewarm();
      const kw = $('kw').value.trim();
      if (kw.length >= 2) preprobe(kw, $('city').value.trim() || '常州');
    });
    document.querySelectorAll('.preset-btn').forEach((btn) => btn.addEventListener('pointerenter', prewarm));
    onInstant($('probeBtn'), () => runProbe($('kw').value, $('city').value));
    // 搜索联想：输入停顿 280ms 拉高德输入提示（服务端代理），点选填店名+城市；失败静默不打扰。
    (() => {
      const kwEl = $('kw'), box = $('kwSuggestions');
      if (!kwEl || !box) return;
      let timer = 0, seq = 0, items = [], activeIdx = -1;
      let controller = null;
      const close = () => {
        clearTimeout(timer);
        seq++;
        controller?.abort();
        controller = null;
        items = [];
        box.hidden = true;
        kwEl.setAttribute('aria-expanded', 'false');
        activeIdx = -1;
      };
      const pick = (tip) => {
        if (!tip) return;
        kwEl.value = tip.name;
        if (tip.city) $('city').value = tip.city.replace(/市$/, '');
        close();
        runProbe(kwEl.value, $('city').value);
      };
      const render = () => {
        box.replaceChildren(...items.map((tip, i) => {
          const li = document.createElement('li');
          li.className = 'suggest-item' + (i === activeIdx ? ' active' : '');
          li.setAttribute('role', 'option');
          li.textContent = tip.name;
          const sub = [tip.district, tip.address].filter(Boolean).join(' · ');
          if (sub) { const sm = document.createElement('small'); sm.textContent = sub; li.appendChild(sm); }
          li.addEventListener('pointerdown', (ev) => { ev.preventDefault(); pick(tip); });
          return li;
        }));
        box.hidden = items.length === 0;
        kwEl.setAttribute('aria-expanded', String(items.length > 0));
      };
      const schedule = () => {
        close();
        const q = kwEl.value.trim();
        const city = $('city').value.trim();
        if (!q) return;
        const my = seq;
        timer = setTimeout(async () => {
          if (my !== seq) return;
          const request = new AbortController();
          controller = request;
          try {
            const r = await fetch(`/api/suggest?q=${encodeURIComponent(q)}&city=${encodeURIComponent(city)}`, {signal: request.signal});
            if (!r.ok) throw new Error('suggest request failed');
            const data = await r.json();
            if (my !== seq) return;
            items = Array.isArray(data.tips) ? data.tips : [];
            activeIdx = -1;
            render();
          } catch { if (my === seq) close(); }
          finally { if (controller === request) controller = null; }
        }, 280);
      };
      kwEl.addEventListener('input', schedule);
      $('city').addEventListener('input', schedule);
      kwEl.addEventListener('keydown', (ev) => {
        if (box.hidden) return;
        if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
          ev.preventDefault();
          activeIdx = activeIdx < 0
            ? (ev.key === 'ArrowDown' ? 0 : items.length - 1)
            : (activeIdx + (ev.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
          render();
        } else if (ev.key === 'Enter' && activeIdx >= 0) {
          ev.preventDefault(); ev.stopImmediatePropagation(); pick(items[activeIdx]);
        } else if (ev.key === 'Escape') close();
      });
      kwEl.addEventListener('blur', close);
    })();
    for (const id of ['kw', 'city']) {
      $(id).addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') runProbe($('kw').value, $('city').value);
      });
    }
    document.querySelectorAll('.scene-btn').forEach((btn) => {
      onInstant(btn, () => switchScene(btn.dataset.scene));
    });
    document.querySelectorAll('.preset-btn').forEach((btn) => {
      // 悬停停留一小会儿就后台预探这家店，真点下去直接出结果；
      // 快速划过与触屏点击不触发悬停预探，避免移动端点击后再多发一次重复请求。
      let dwell = null;
      const arm = (ev) => {
        if (ev?.pointerType === 'touch') return;
        clearTimeout(dwell);
        dwell = setTimeout(() => preprobe(btn.dataset.kw || '', btn.dataset.city || '常州'), 120);
      };
      btn.addEventListener('pointerenter', arm);
      btn.addEventListener('focus', arm);
      btn.addEventListener('pointerleave', () => clearTimeout(dwell));
      onInstant(btn, () => {
        clearTimeout(dwell);
        $('kw').value = btn.dataset.kw || '';
        $('city').value = btn.dataset.city || '常州';
        runProbe($('kw').value, $('city').value);
      });
    });

    document.querySelectorAll('.scenario-btn').forEach((btn) => {
      onInstant(btn, () => {
        $('kw').value = btn.dataset.kw || ''; $('city').value = btn.dataset.city || '常州';
        if (btn.dataset.world && btn.dataset.world !== state.world) {
          document.querySelector(`[data-world-choice="${btn.dataset.world}"]`)?.click();
        }
        if (btn.dataset.scene && btn.dataset.scene !== state.scene) switchScene(btn.dataset.scene);
        setStatus(`真实场景预设「${btn.textContent}」：情境与透镜已切换，实时探店裁决中`, 'ok');
        runProbe($('kw').value, $('city').value);
      });
    });
    const bindLayerToggle = (btnId, key) => {
      const btn = $(btnId);
      const label = LAYER_LABEL[key];
      const sync = () => {
        btn.classList.toggle('on', state.layers[key]);
        btn.setAttribute('aria-pressed', String(state.layers[key]));
        btn.title = state.layers[key] ? `已显示${label}，点按隐藏` : `已隐藏${label}，点按显示`;
      };
      if (btn) sync();
      onInstant(btn, () => {
        state.layers[key] = !state.layers[key];
        sync();
        applyLayerVisibility();
        const count = (state.overlays[key] || []).length;
        if (!state.layers[key]) {
          layerFeedback(`已隐藏「${label}」${count ? `（${count} 个图元）` : ''}，再点一次恢复显示`);
          return;
        }
        if (ensureProbeForLayer(label)) return;
        if (count && focusLayer(key)) {
          layerFeedback(`已显示「${label}」（${count} 个图元），视野已框住这一层`);
        } else if (!state.amap) {
          layerFeedback(`已打开「${label}」，实时底图连接后自动画上这一层`);
        } else {
          layerFeedback(`已打开「${label}」，本次结果暂无这一层数据，换个地点探店后自动显示`, 'error');
        }
      });
    };
    bindLayerToggle('toggleWalk', 'walk');
    bindLayerToggle('toggleDrive', 'drive');
    bindLayerToggle('toggleLandmarks', 'landmarks');
    bindLayerToggle('toggleIsochrone', 'isochrone');
    onInstant($('fitAllBtn'), () => {
      if (!state.probeData) { ensureProbeForLayer('重置视野'); return; }
      if (fitMapToAll()) layerFeedback('已重置视野：门店、入口与已打开的图层全部框入画面');
      else layerFeedback('已重置视野，实时底图连接后自动框住全部图层');
    });
    window.addEventListener('resize', () => { state.amap?.resize?.(); });
    window.addEventListener('orientationchange', () => { setTimeout(() => state.amap?.resize?.(), 160); });

    window.addEventListener('alley-world', ({ detail: world }) => {
      // 选场景不拉地图，避免与 3D 首帧抢主线程；探店/接近地图时再拉。
      if (!VALID_WORLDS.includes(world)) return;
      if (world === state.world) {
        if (!state.probeData) scheduleDefaultPreprobe();
        return;
      }
      state.world = world;
      // 换透镜不改变天气，也不启动声音。
      if (state.probeData) refreshDecision();
      else scheduleDefaultPreprobe();
    });
    // 页面切回前台时，若预探缓存已过期就悄悄补探一次；切后台同步暂停/恢复天气声
    document.addEventListener('visibilitychange', () => {
      weatherSound.setPaused?.(document.hidden);
      if (document.hidden) {
        preprobeGeneration++;
        clearTimeout(intentTimer);
        clearTimeout(preprobeTimer);
        cancelBackgroundExcept(null);
      } else scheduleDefaultPreprobe();
    });
    // 深链参数（演示/截图用）：?scene=day|cloudy|night|rain|snow&kw=店名&city=城市&autoprobe=1
    // 仅预填与触发与手动点击完全相同的探店流程，不改变任何决策口径。
    (async () => {
      await bootstrap();
      const q = new URLSearchParams(window.location.search);
      if (q.get('kw')) $('kw').value = q.get('kw');
      if (q.get('city')) $('city').value = q.get('city');
      if (q.get('autoprobe') === '1' && $('kw').value.trim()) {
        runProbe($('kw').value, $('city').value);
      } else {
        // 打开页面先不打扰人，空闲时后台预探默认快捷地点，点下去一点就出
        scheduleDefaultPreprobe();
      }
    })();
  
