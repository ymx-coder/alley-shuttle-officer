// 只接收舞台输入。地图、定位与搜索数据留在页面端。
// 启动顺序：先在零字节下载前探测离屏 WebGL2 支持，不支持立刻让页面接管，
// 避免在 Worker 里白白下载解析 2MB Three.js 后再在主线程重来一遍。
let engine;
let view;
let queuedWorld = null; // 引擎就绪前点选的场景不能丢
let queuedEngaged = false;
const actions = new Set(['setWorld', 'prewarm', 'poke', 'drag', 'endDrag', 'zoom', 'resetView',
  'toggleWireframe', 'yieldInterface', 'markEngaged', 'addLongTasks']);

function updateView(next) {
  const changed = view && (next.width !== view.width || next.height !== view.height || next.dpr !== view.dpr || next.coarse !== view.coarse);
  const visibilityChanged = view && next.hidden !== view.hidden;
  const motionChanged = view && next.reduced !== view.reduced;
  view = next;
  self.innerWidth = next.width;
  self.innerHeight = next.height;
  self.devicePixelRatio = next.dpr;
  self.coarsePointer = Boolean(next.coarse);
  if (typeof next.reduced === 'boolean') self.reducedMotion = next.reduced;
  self.riverView = next.riverView || 'tour';
  self.weatherScene = next.scene || 'day';
  if (changed) self.dispatchEvent(new Event('resize'));
  if (visibilityChanged) self.dispatchEvent(new Event('stage-visibility'));
  if (motionChanged) self.dispatchEvent(new Event('stage-motion'));
}

// 立即回握：告知主线程 Worker 模块已拉起，缩短卡死检测窗口。
postMessage({ phase: 'boot' });

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'start') {
      updateView(data.view);
      self.reducedMotion = data.view.reduced ?? data.reduced;
      if (data.threeUrl) self.__alleyThreeUrl = data.threeUrl;

      // 1) 零字节前置检查：先测离屏 WebGL2 上下文是否可用，
      // 不支持则在加载 stage3d/Three 前 <5ms 失败，主线程回退零重复解析。
      const workerParams = new URL(self.location.href).searchParams;
      const explicitLite = workerParams.get('quality') === 'lite' || workerParams.get('quality') === 'splat';
      // preserveDrawingBuffer 大画布分块呈现黑矩形风险，恒关（与 stage3d 一致）。
      const wantAntialias = !explicitLite;
      let context = null;
      try {
        context = data.canvas.getContext('webgl2', {
          antialias: wantAntialias,
          alpha: false,
          preserveDrawingBuffer: false,
          powerPreference: 'high-performance'
        });
      } catch { context = null; }
      if (!context) {
        postMessage({ error: 'offscreen-webgl2-unsupported', phase: 'gl-failed', fallbackMain: true });
        return;
      }
      postMessage({ phase: 'loading' });

      // 2) 加载 Three.js (CDN 优先+本地回退) 与舞台引擎。
      // 若 Three 本体全链路加载失败，明确标注 fallbackMain:false，
      // 阻止主线程再次重复下载解析同一份失败模块。
      const stageModule = import('./stage3d.js');
      stageModule.catch(() => {}); // 错误由下方 await 传给宿主
      let threeMod;
      try {
        threeMod = await import('./three-runtime.js');
      } catch (err) {
        postMessage({
          error: `three-unavailable: ${err?.message || err}`,
          phase: 'three-failed',
          fallbackMain: false
        });
        return;
      }
      postMessage({ phase: 'three-ready', threeUrl: threeMod.THREE_URL, threeSource: threeMod.THREE_SOURCE });

      const { initStage } = await stageModule;
      const [initialWorld, initialToken] = queuedWorld || [data.world, data.initialToken];
      queuedWorld = null;
      engine = await initStage(data.canvas, {
        initialWorld, initialToken, context,
        onPresented: (presented, token) => postMessage({presented, token}),
        onStatusFlush: (frameStatus, orbitState, interaction) => postMessage({ frame: { ...frameStatus }, orbitState, interaction }),
        scenic: () => view.scenic,
        hidden: () => view.hidden,
        coarse: () => Boolean(view.coarse),
        engaged: queuedEngaged || Boolean(data.engaged),
        onTelemetry: telemetry => postMessage({ telemetry }),
        onOrbit: orbit => postMessage({ orbit })
      });
      postMessage({ ready: true });
      if (queuedWorld) {
        const next = queuedWorld;
        queuedWorld = null;
        const [nextWorld, nextToken = 0] = next;
        if (nextWorld !== initialWorld || (Number(nextToken) || 0) > (Number(initialToken) || 0)) {
          try { await engine.setWorld(...next); }
          catch (err) { postMessage({ error: String(err.message), action: 'setWorld', world: nextWorld, token: nextToken }); }
        }
      }
      if (queuedEngaged) {
        queuedEngaged = false;
        engine.markEngaged?.();
      }
      postMessage({ frame: { ...engine.status }, orbitState: engine.orbit, interaction: engine.interaction });
    } else if (data.type === 'view') {
      updateView(data.view);
    } else if (actions.has(data.type)) {
      if (!engine) {
        if (data.type === 'setWorld' && Array.isArray(data.args)) {
          const incomingToken = Number(data.args[1]) || 0;
          const prevToken = Number(queuedWorld?.[1]) || 0;
          if (!queuedWorld || (incomingToken >= prevToken && (incomingToken === 0 || incomingToken !== prevToken || data.args[0] === queuedWorld[0]))) queuedWorld = data.args;
        }
        else if (data.type === 'markEngaged') queuedEngaged = true;
      } else {
        try { await engine[data.type]?.(...(data.args || [])); }
        catch (err) { postMessage({ error: String(err.message), action: data.type, world: data.args?.[0], token: data.args?.[1] }); }
      }
    }
  } catch (err) {
    postMessage({ error: String(err?.message || err), fallbackMain: true });
  }
};
