// OffscreenCanvas 让模型构建、贴图解码和着色器编译避开地图输入线程。
// 分阶段快速超时 + 零重复解析：
// - Worker 2s 内未响应 boot 或离屏 WebGL2 不支持（<5ms）立即回退主线程（此时未下 Three）；
// - 若 Three.js 本体 CDN+本地均不可用，直接报错降级 CSS 背景，不在主线程重复下载解析；
// - 若 Three 已解析但 Worker 初始化卡死，主线程复用已解析的 threeUrl 命中缓存。
const WORKER_BOOT_TIMEOUT_MS = 2200;
const WORKER_LOAD_TIMEOUT_MS = 7500;
const WORKER_INIT_TIMEOUT_MS = 4500;
const WORKER_SKIP_KEY = 'alley-worker-gl-fail';

// A touchscreen on a desktop does not make its active pointer coarse.
const hasCoarsePointer = () => globalThis.matchMedia?.('(pointer:coarse)')?.matches ?? ('ontouchstart' in window);
const viewport = () => ({
  width: innerWidth,
  height: innerHeight,
  dpr: devicePixelRatio,
  reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
  coarse: hasCoarsePointer(),
  scenic: document.body.classList.contains('scene-peek') || !document.getElementById('worldPicker')?.hidden,
  hidden: document.hidden,
  riverView: document.body.dataset.riverView || 'tour',
  scene: document.body.dataset.scene || 'day'
});

function shouldTryWorker(canvas) {
  if (!canvas.transferControlToOffscreen || !globalThis.Worker || !globalThis.createImageBitmap) return false;
  if (new URLSearchParams(location.search).get('worker') === '0') return false;
  try {
    if (sessionStorage.getItem(WORKER_SKIP_KEY) === '1') return false;
  } catch { /* ignore private mode */ }
  return true;
}

async function workerStage(canvas, options) {
  const url = new URL('./stage-worker.js', import.meta.url);
  const params = new URLSearchParams(location.search);
  const quality = params.get('quality');
  if (['lite', 'splat'].includes(quality)) url.searchParams.set('quality', quality);
  if (params.get('dirtycache') === '0') url.searchParams.set('dirtycache', '0');

  const offscreen = canvas.transferControlToOffscreen();
  const worker = new Worker(url, { type: 'module', name: 'alley-stage' });
  let orbit, interaction, pending = true;
  let sentWorld = options.getInitialWorld ? options.getInitialWorld() : options.initialWorld;
  let sentToken = options.getSelection?.() ?? 0;
  // 页面在握手期间仍可切换，直接把最新选择转给 Worker（按单调令牌防旧消息倒灌）。
  const forward = ({ detail }) => {
    if (!detail?.key) return;
    const tok = Number(detail.token) || 0;
    if (tok < sentToken || (tok > 0 && tok === sentToken && detail.key !== sentWorld)) return;
    sentWorld = detail.key;
    sentToken = tok;
    worker.postMessage({ type: 'setWorld', args: [detail.key, tok] });
  };
  addEventListener('alley-stage-request', forward);
  let resolvedThreeUrl = '';
  let timer = 0;

  const ready = new Promise((resolve, reject) => {
    const armTimeout = (ms, label) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const err = new Error(`stage worker ${label} timeout (${ms}ms)`);
        err.fallbackMain = label !== 'load';
        err.threeUrl = resolvedThreeUrl;
        failed(err);
      }, ms);
    };
    const failed = (reason, extra = {}) => {
      clearTimeout(timer);
      const err = reason instanceof Error ? reason : new Error(String(reason || 'worker error'));
      if (extra.fallbackMain !== undefined) err.fallbackMain = extra.fallbackMain;
      if (extra.phase) err.phase = extra.phase;
      if (resolvedThreeUrl && !err.threeUrl) err.threeUrl = resolvedThreeUrl;
      if (pending) {
        pending = false;
        reject(err);
      } else {
        console.warn('舞台暂不可用', err.message);
      }
    };

    armTimeout(WORKER_BOOT_TIMEOUT_MS, 'boot');

    worker.onerror = (e) => failed(e?.message || 'worker script error', { fallbackMain: true });
    worker.onmessageerror = () => failed('worker message error', { fallbackMain: true });
    worker.onmessage = ({ data }) => {
      if (!data) return;
      if (data.phase) performance.mark('alley:worker:' + data.phase);
      if (data.presented) options.onPresented?.(data.presented, data.token);
      if (data.phase === 'boot') {
        armTimeout(WORKER_BOOT_TIMEOUT_MS, 'gl-check');
      } else if (data.phase === 'loading') {
        armTimeout(WORKER_LOAD_TIMEOUT_MS, 'load');
      } else if (data.phase === 'three-ready') {
        resolvedThreeUrl = data.threeUrl || '';
        if (resolvedThreeUrl) {
          try { globalThis.__alleyThreeUrl = resolvedThreeUrl; } catch { /* ignore */ }
        }
        armTimeout(WORKER_INIT_TIMEOUT_MS, 'init');
      }
      if (data.error) {
        if (!pending && data.action === 'setWorld') {
          options.onWorldError?.(data.world, data.token, data.error);
          return;
        }
        if (data.phase === 'gl-failed') {
          try { sessionStorage.setItem(WORKER_SKIP_KEY, '1'); } catch { /* ignore */ }
        }
        failed(data.error, { fallbackMain: data.fallbackMain !== false, phase: data.phase });
        return;
      }
      if (data.ready) {
        clearTimeout(timer);
        pending = false;
        resolve();
      }
      if (data.telemetry) options.onTelemetry?.(data.telemetry);
      if (data.orbit) options.onOrbit?.(data.orbit);
      if (data.frame) {
        orbit = data.orbitState;
        interaction = data.interaction;
        for (const [key, value] of Object.entries(data.frame)) {
          if (canvas.dataset[key] !== value) canvas.dataset[key] = value;
        }
      }
    };
  });

  worker.postMessage({
    type: 'start',
    canvas: offscreen,
    view: viewport(),
    world: sentWorld,
    initialToken: sentToken,
    engaged: Boolean(options.engaged),
    threeUrl: globalThis.__alleyThreeUrl || '',
    reduced: matchMedia('(prefers-reduced-motion: reduce)').matches
  }, [offscreen]);

  try {
    await ready;
  } catch (e) {
    clearTimeout(timer);
    worker.terminate();
    throw e;
  } finally {
    removeEventListener('alley-stage-request', forward);
  }

  const notify = () => worker.postMessage({ type: 'view', view: viewport() });
  const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
  if (motionQuery.addEventListener) motionQuery.addEventListener('change', notify);
  else motionQuery.addListener?.(notify);
  const coarseQuery = matchMedia('(pointer:coarse)');
  if (coarseQuery.addEventListener) coarseQuery.addEventListener('change', notify);
  else coarseQuery.addListener?.(notify);
  addEventListener('resize', notify);
  document.addEventListener('visibilitychange', notify);
  const observer = new MutationObserver(notify);
  observer.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-scene','data-river-view'] });
  const pickerEl = document.getElementById('worldPicker');
  if (pickerEl) observer.observe(pickerEl, { attributes: true, attributeFilter: ['hidden'] });
  notify();

  const send = type => (...args) => worker.postMessage({ type, args });
  const latestWorld = options.getInitialWorld ? options.getInitialWorld() : options.initialWorld;
  const latestToken = options.getSelection?.() ?? sentToken;
  if (latestWorld && (latestWorld !== sentWorld || latestToken > sentToken)) {
    sentWorld = latestWorld;
    sentToken = latestToken;
    worker.postMessage({ type: 'setWorld', args: [latestWorld, latestToken] });
  }
  return {
    setWorld: send('setWorld'),
    prewarm: send('prewarm'),
    drag: send('drag'),
    endDrag: send('endDrag'),
    zoom: send('zoom'),
    resetView: send('resetView'),
    toggleWireframe: send('toggleWireframe'),
    yieldInterface: send('yieldInterface'),
    markEngaged: send('markEngaged'),
    addLongTasks: send('addLongTasks'),
    poke(x, y) { worker.postMessage({ type: 'poke', args: [x, y] }); return true; },
    toggleAtmosphere() { canvas.style.opacity = canvas.style.opacity === '0.25' ? '1' : '0.25'; },
    get world() { return canvas.dataset.world; },
    get orbit() { return orbit; },
    get interaction() { return interaction; },
    dispose() {
      observer.disconnect();
      if (motionQuery.removeEventListener) motionQuery.removeEventListener('change', notify);
      else motionQuery.removeListener?.(notify);
      if (coarseQuery.removeEventListener) coarseQuery.removeEventListener('change', notify);
      else coarseQuery.removeListener?.(notify);
      removeEventListener('resize', notify);
      document.removeEventListener('visibilitychange', notify);
      worker.terminate();
    }
  };
}

export async function initStage(canvas, options) {
  let stage;
  if (shouldTryWorker(canvas)) {
    try {
      stage = await workerStage(canvas, options);
      canvas.dataset.thread = 'worker';
    } catch (error) {
      // Three.js 本身加载失败时不在主线程重复下载解析，直接降级 CSS 氛围背景。
      if (error && error.fallbackMain === false) {
        throw error;
      }
      console.warn('离屏渲染快速回退页面渲染:', error.message);
      const replacement = canvas.cloneNode(false);
      canvas.replaceWith(replacement);
      canvas = replacement;
    }
  }
  if (!stage) {
    const renderer = await import('./stage3d.js');
    const initialWorld = options.getInitialWorld ? options.getInitialWorld() : options.initialWorld;
    const initialToken = options.getSelection?.() ?? 0;
    stage = await renderer.initStage(canvas, {
      ...options,
      initialWorld,
      initialToken,
      coarse: () => hasCoarsePointer()
    });
    canvas.dataset.thread = 'main';
    const latestWorld = options.getInitialWorld ? options.getInitialWorld() : initialWorld;
    const latestToken = options.getSelection?.() ?? initialToken;
    if (latestWorld && (latestWorld !== initialWorld || latestToken > initialToken)) {
      Promise.resolve(stage.setWorld(latestWorld, latestToken)).catch(() => {});
    }
  }
  // 主线程长任务探针：统计真实 >50ms LongTask 并汇总到舞台帧计时探针（不每帧刷 DOM）。
  let longTaskObserver = null;
  if (typeof PerformanceObserver === 'function') {
    try {
      const supported = PerformanceObserver.supportedEntryTypes || [];
      if (supported.includes('longtask')) {
        longTaskObserver = new PerformanceObserver((list) => {
          const entries = list.getEntries();
          if (entries.length) stage.addLongTasks?.(entries.length);
        });
        longTaskObserver.observe({ type: 'longtask', buffered: true });
      }
    } catch { longTaskObserver = null; }
  }
  const controller = new AbortController();
  const passive = { passive: true, signal: controller.signal };
  const yieldInput = (ms) => () => stage.yieldInterface(ms);
  addEventListener('alley-interact', yieldInput(550), passive);
  addEventListener('pointerdown', yieldInput(500), passive);
  addEventListener('touchstart', yieldInput(600), passive);
  addEventListener('wheel', yieldInput(450), passive);
  document.addEventListener('input', yieldInput(320), passive);
  document.addEventListener('keydown', yieldInput(320), passive);
  const dispose = stage.dispose;
  stage.dispose = () => { longTaskObserver?.disconnect(); controller.abort(); dispose(); };
  return stage;
}
