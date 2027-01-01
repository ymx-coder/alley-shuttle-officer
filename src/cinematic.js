// 帧率无关的指数渐近，停帧和异常时长都不会造成反向或越界。
export function transitionAmount(seconds, rate) {
  return 1 - Math.exp(-Math.max(0, seconds) * Math.max(0, rate));
}

export function materialRoughness(roughness, metalness) {
  return Math.max(roughness ?? 0.8, metalness > 0.3 ? 0.32 : 0.52);
}

export function createWorldQueue() {
  let pending = null;
  return {
    select(name, current) {
      if (!WORLD_NAMES.includes(name)) return false;
      pending = name === current ? null : name;
      return true;
    },
    take() { const next = pending; pending = null; return next; },
    clear() { pending = null; }
  };
}

// 点中主体后的一段克制动作：缓入、短暂停留、缓出，之后回到安静。
export function pulseEnvelope(age, duration = 3.2) {
  if (!(age >= 0) || !(duration > 0) || age >= duration) return 0;
  const p = age / duration;
  const smooth = (x) => { const v = Math.min(1, Math.max(0, x)); return v * v * (3 - 2 * v); };
  return smooth(p / 0.055) * (1 - smooth((p - 0.62) / 0.38)); // 一碰立刻起势，不等缓入
}

// 屏幕空间椭圆命中：zones 为 {kind,x,y,rx,ry}（像素），返回归一化距离最小者。
export function subjectHit(px, py, zones) {
  let best = null;
  for (const z of zones || []) {
    if (!(z.rx > 0) || !(z.ry > 0)) continue;
    const d = Math.hypot((px - z.x) / z.rx, (py - z.y) / z.ry);
    if (d <= 1 && (!best || d < best.distance)) best = { ...z, distance: d };
  }
  return best;
}

export const WORLD_NAMES = Object.freeze(['aurora', 'spaceship', 'landscape', 'tower']);

// 首开预构建调度门控：严禁抢占首帧、首帧稳定期、拖动/惯性/冷却期或正在切场景的帧。
export function evaluatePrewarmGate({
  now = 0,
  presentedFrames = 0,
  firstPresentedAt = Infinity,
  compact = false,
  urgent = false,
  reduced = false,
  busy = false,
} = {}) {
  if (busy) return { allowed: false, waitMs: 360, reason: 'busy' };
  if (presentedFrames < 1 || !Number.isFinite(firstPresentedAt)) {
    return { allowed: false, waitMs: 280, reason: 'first-frame' };
  }
  const minFrames = reduced ? 1 : (urgent ? (compact ? 4 : 3) : (compact ? 10 : 6));
  const warmupMs = urgent ? (compact ? 450 : 300) : (compact ? 1400 : 800);
  const earliest = firstPresentedAt + warmupMs;
  if (presentedFrames < minFrames || now < earliest) {
    const remaining = earliest - now;
    return {
      allowed: false,
      waitMs: Math.max(120, Math.min(600, Number.isFinite(remaining) && remaining > 0 ? remaining : 180)),
      reason: 'warmup',
    };
  }
  return { allowed: true, waitMs: 0, reason: 'ready' };
}

// 四场景连点竞态守卫：只接受最新单调递增令牌，避免迟到的旧切换覆盖当前画面或触发残留黑屏。
export function createSwitchRaceGuard(initialWorld = 'spaceship', initialToken = 0) {
  let latestWorld = WORLD_NAMES.includes(initialWorld) ? initialWorld : 'spaceship';
  let latestToken = Number(initialToken) || 0;
  let presentedWorld = '';
  let presentedToken = -1;
  return {
    accept(world, token = 0) {
      if (!WORLD_NAMES.includes(world)) return false;
      const numericToken = Number(token) || 0;
      if (!Number.isSafeInteger(numericToken) || numericToken < latestToken) return false;
      if (numericToken > 0 && numericToken === latestToken && world !== latestWorld) return false;
      if (numericToken > latestToken) latestToken = numericToken;
      latestWorld = world;
      return true;
    },
    isCurrent(world, token = 0) {
      const numericToken = Number(token) || 0;
      if (world !== latestWorld) return false;
      if (numericToken !== latestToken) return false;
      return true;
    },
    markPresented(world, token = 0) {
      const numericToken = Number(token) || 0;
      if (!this.isCurrent(world, numericToken)) return false;
      presentedWorld = world;
      presentedToken = numericToken;
      return true;
    },
    needsSync(world, token = 0) {
      const numericToken = Number(token) || 0;
      if (!WORLD_NAMES.includes(world)) return false;
      if (numericToken < latestToken || (numericToken > 0 && numericToken === latestToken && world !== latestWorld)) return false;
      return world !== latestWorld || numericToken > latestToken || (presentedWorld !== world || presentedToken !== numericToken);
    },
    get state() {
      return { latestWorld, latestToken, presentedWorld, presentedToken };
    },
  };
}

const quantizeDpr = (value) => Math.round(value * 20) / 20;

// 移动端清晰度自适应策略：
// - 硬件普通手机静止/赏景取 min(devicePixelRatio, 2)，mobileLow 至少 1.5（受原生 DPR 封顶）
// - 拖动/切换动画期间短时降至 1.25 保跟手，停手 150ms 内平滑恢复高清
// - 硬件档严禁降到 1 以下（仅 economy 软件渲染保留低档）
export function computeDprPolicy({ devicePixelRatio = 1, compact = false, mobileLow = false, economy = false } = {}) {
  const raw = Math.max(1, Number(devicePixelRatio) || 1);
  if (economy) {
    const cap = quantizeDpr(Math.min(raw, compact ? 0.85 : 0.82));
    const motion = quantizeDpr(Math.min(cap, 0.6));
    return { raw, cap, floor: motion, motion, step: 0.1, economy: true };
  }
  const cap = quantizeDpr(Math.min(raw, compact ? (mobileLow ? 1.5 : 2) : 1.5));
  const floor = quantizeDpr(Math.min(cap, 1.25));
  const motion = compact ? floor : cap;
  return { raw, cap, floor, motion, step: 0.25, economy: false };
}

export function createDprGovernor(initialOptions = {}) {
  let options = { ...initialOptions };
  let policy = computeDprPolicy(options);
  let governed = policy.cap;
  let current = policy.cap;
  let frameEma = 16.6;
  let sampleCount = 0;
  let slowStreak = 0;
  let lastGovernAt = -Infinity;
  let lastChangeAt = -Infinity;
  let lastMotionAt = -Infinity;
  let motionActive = false;
  let qualityStep = 0;
  let msaaBypass = false;

  function reconfigure(nextOptions = {}) {
    options = { ...options, ...nextOptions };
    const previousCap = policy.cap;
    const wasAtCap = Math.abs(governed - previousCap) < 0.001 && qualityStep === 0;
    const wasAtRest = !motionActive && Math.abs(current - governed) < 0.001;
    policy = computeDprPolicy(options);
    governed = policy.economy || wasAtCap ? policy.cap : quantizeDpr(Math.min(policy.cap, Math.max(policy.floor, governed)));
    current = wasAtCap && wasAtRest ? governed : quantizeDpr(Math.min(policy.cap, Math.max(policy.floor, current)));
    return policy;
  }

  function recordFrame(dtMs, now, { interacting = false, renderMs = 0 } = {}) {
    if (policy.economy) return { changed: false, governed, frameEma, qualityStep, msaaBypass: false, particleStride: 1 };
    const raw = Number(dtMs) || 16.6;
    const clamped = Math.max(4, Math.min(100, raw));
    const cost = Math.max(clamped, Math.min(100, Number(renderMs) || 0));
    const slow = cost > 26 || raw > 28;
    // 慢帧快速拉升 EMA、快帧稳步回落：卡顿时 0.5s 内降档，恢复时不震荡。
    const alpha = slow ? 0.16 : 0.10;
    frameEma = frameEma * (1 - alpha) + clamped * alpha;
    if (slow) slowStreak = Math.min(8, slowStreak + 1);
    else slowStreak = 0;
    sampleCount++;

    const fastDrop = slowStreak >= 4 && now - lastGovernAt >= 450;
    const batchReady = sampleCount >= 12;
    if (!fastDrop && !batchReady) {
      return { changed: false, governed, frameEma, qualityStep, msaaBypass, particleStride: getParticleStride(interacting) };
    }
    if (batchReady) sampleCount = 0;

    // 滞回区间 18~24ms + 冷却期：快降缓升，避免边界震荡导致 setSize 风暴。
    if ((fastDrop || frameEma > 24) && (governed > policy.floor + 0.001 || qualityStep < 3) && now - lastGovernAt >= (fastDrop ? 450 : 900)) {
      const nextGov = quantizeDpr(Math.max(policy.floor, governed - policy.step));
      const changed = Math.abs(nextGov - governed) >= 0.001 || qualityStep < 3;
      governed = nextGov;
      qualityStep = Math.min(3, qualityStep + 1);
      slowStreak = 0;
      sampleCount = 0;
      lastGovernAt = now;
      return { changed, governed, frameEma, qualityStep, msaaBypass: Boolean(options.compact), particleStride: getParticleStride(interacting) };
    }
    if (!interacting && slowStreak === 0 && Math.abs(current - governed) < 0.05 && frameEma < 18 && (governed < policy.cap - 0.001 || qualityStep > 0) && now - lastGovernAt >= 1800) {
      governed = quantizeDpr(Math.min(policy.cap, governed + policy.step));
      qualityStep = Math.max(0, qualityStep - 1);
      sampleCount = 0;
      lastGovernAt = now;
      return { changed: true, governed, frameEma, qualityStep, msaaBypass: Boolean(options.compact && qualityStep > 0), particleStride: getParticleStride(interacting) };
    }
    return { changed: false, governed, frameEma, qualityStep, msaaBypass, particleStride: getParticleStride(interacting) };
  }

  function getParticleStride(interacting = false) {
    if (policy.economy) return interacting ? 2 : 1;
    if (qualityStep >= 2) return 3;
    if (qualityStep >= 1 || (options.compact && interacting)) return 2;
    return 1;
  }

  function evaluate(now, { interacting = false, panoReady = false } = {}) {
    const needDrop = interacting && !panoReady && (policy.economy || policy.motion < governed - 0.01);
    const nextMsaaBypass = !policy.economy && Boolean(options.compact) && (needDrop || qualityStep >= 1);
    const particleStride = getParticleStride(interacting);
    if (needDrop) {
      motionActive = true;
      lastMotionAt = now;
      msaaBypass = nextMsaaBypass;
      const target = policy.economy ? policy.motion : Math.min(governed, policy.motion);
      if (Math.abs(target - current) >= 0.08 && now - lastChangeAt >= 90) {
        current = target;
        lastChangeAt = now;
        return { dpr: current, changed: true, pendingRestore: false, msaaBypass, particleStride, qualityStep };
      }
      return { dpr: current, changed: false, pendingRestore: false, msaaBypass, particleStride, qualityStep };
    }

    if (motionActive) {
      motionActive = false;
    }

    const restTarget = policy.economy ? policy.cap : governed;
    const gap = restTarget - current;
    const elapsedSinceMotion = now - lastMotionAt;

    // 停手 150ms 内恢复高清：先防抖 60ms 避开连续滑动，再以最多 1~2 次离散阶跃平滑抬升，无逐帧 setSize。
    if (gap > 0.04) {
      msaaBypass = !policy.economy && Boolean(options.compact);
      if (elapsedSinceMotion < 60) {
        return { dpr: current, changed: false, pendingRestore: true, msaaBypass, particleStride, qualityStep };
      }
      if (!policy.economy && gap >= 0.5 && elapsedSinceMotion < 120) {
        const mid = quantizeDpr(Math.max(policy.floor, Math.min(restTarget, current + gap * 0.5)));
        if (Math.abs(mid - current) >= 0.08 && now - lastChangeAt >= 48) {
          current = mid;
          lastChangeAt = now;
          return { dpr: current, changed: true, pendingRestore: true, msaaBypass, particleStride, qualityStep };
        }
        return { dpr: current, changed: false, pendingRestore: true, msaaBypass, particleStride, qualityStep };
      }
      if (elapsedSinceMotion >= (gap >= 0.5 ? 120 : 80) && now - lastChangeAt >= 48) {
        current = restTarget;
        lastChangeAt = now;
        msaaBypass = nextMsaaBypass;
        return { dpr: current, changed: true, pendingRestore: false, msaaBypass, particleStride, qualityStep };
      }
      return { dpr: current, changed: false, pendingRestore: true, msaaBypass, particleStride, qualityStep };
    }

    msaaBypass = nextMsaaBypass;

    // EMA 降档（restTarget < current）：滞回 + 节流，不每帧重分配。
    if (gap < -0.08 && now - lastChangeAt >= 180) {
      current = restTarget;
      lastChangeAt = now;
      return { dpr: current, changed: true, pendingRestore: false, msaaBypass, particleStride, qualityStep };
    }

    return { dpr: current, changed: false, pendingRestore: false, msaaBypass, particleStride, qualityStep };
  }

  return {
    get policy() { return policy; },
    get dpr() { return current; },
    get governed() { return governed; },
    get frameEma() { return frameEma; },
    get qualityStep() { return qualityStep; },
    get msaaBypass() { return msaaBypass; },
    get particleStride() { return getParticleStride(motionActive); },
    reconfigure,
    recordFrame,
    evaluate,
    setDpr(val, now = -Infinity) {
      current = quantizeDpr(Math.min(policy.cap, Math.max(policy.floor, val)));
      lastChangeAt = now;
      return current;
    }
  };
}

// 零每帧分配的帧计时探针：固定环形缓冲统计 fps / p95 / longtask，仅在稀疏上报时排序求分位，不刷 DOM。
export function createFrameProbe({ windowSize = 60, longTaskThresholdMs = 50 } = {}) {
  const cap = Math.max(8, Math.floor(windowSize));
  const ring = new Float64Array(cap);
  const scratch = new Float64Array(cap);
  let writeIdx = 0;
  let filled = 0;
  let sum = 0;
  let totalFrames = 0;
  let longTasks = 0;
  let externalLongTasks = 0;

  function record(frameMs) {
    const ms = Number(frameMs);
    if (!Number.isFinite(ms) || ms <= 0) return;
    const clamped = Math.min(1000, ms);
    if (filled === cap) sum -= ring[writeIdx];
    else filled++;
    ring[writeIdx] = clamped;
    sum += clamped;
    writeIdx = (writeIdx + 1) % cap;
    totalFrames++;
    if (clamped >= longTaskThresholdMs) longTasks++;
  }

  function addLongTasks(count = 1) {
    const n = Number(count) || 0;
    if (n > 0) externalLongTasks += n;
  }

  function snapshot() {
    if (filled === 0) {
      return { fps: 0, p95: 0, avgMs: 0, longtask: externalLongTasks, longFrames: longTasks, frames: totalFrames };
    }
    for (let i = 0; i < filled; i++) scratch[i] = ring[i];
    const view = scratch.subarray(0, filled);
    view.sort();
    const avgMs = sum / filled;
    const p95Idx = Math.min(filled - 1, Math.ceil(filled * 0.95) - 1);
    const p95 = view[p95Idx];
    const fps = avgMs > 0 ? Math.min(120, 1000 / avgMs) : 0;
    return {
      fps: Math.round(fps * 10) / 10,
      p95: Math.round(p95 * 10) / 10,
      avgMs: Math.round(avgMs * 10) / 10,
      longtask: externalLongTasks,
      longFrames: longTasks,
      frames: totalFrames,
    };
  }

  return { record, addLongTasks, snapshot };
}


// A renderer can switch between continuous and on-demand frames without
// ever owning two pending callbacks. The generation also discards callbacks
// delivered after cancellation by a host.
export function createStageFrameScheduler({ request, cancel, draw, keepRunning }) {
  let pending = null;
  let generation = 0;
  let disposed = false;
  function wake() {
    if (disposed || pending !== null) return;
    const token = ++generation;
    pending = request(now => {
      if (disposed || token !== generation) return;
      pending = null;
      draw(now);
      if (token === generation && keepRunning(now)) wake();
    });
  }
  function stop() {
    ++generation;
    if (pending !== null) cancel(pending);
    pending = null;
  }
  return { wake, stop, dispose() { disposed = true; stop(); } };
}
