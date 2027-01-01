// 高德 JS API 加载：按需拉取，失败指数退避并封顶重试；
// 静态底图已显示时自动收手不再无限重试抢占 CPU/带宽，支持用户交互时按需重连。
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const DEFAULT_AMAP_MAX_ATTEMPTS = 4;
export const STATIC_FALLBACK_MAX_ATTEMPTS = 2;

export function amapRetryDelay(attempt) {
  return Math.min(3000, 300 * 2 ** Math.min(attempt, 4));
}
export function amapAttemptTimeout(attempt) {
  return Math.min(9000, 4500 + attempt * 1500);
}

export function loadAmapOnce(jsKey, securityJsCode, attempt = 0, timeoutMs = amapAttemptTimeout(attempt), { fetchPriority = '' } = {}) {
  return new Promise((resolve, reject) => {
    if (typeof window !== 'undefined' && window.AMap) { resolve(window.AMap); return; }
    if (!jsKey || !securityJsCode) { reject(new Error('服务端未提供 JS API Key 或安全密钥')); return; }
    window._AMapSecurityConfig = { securityJsCode };
    // 复用 index.html 深链预拉的同一支脚本，不重复下载约 1MB。
    const early = document.querySelector('script[data-amap-early]');
    if (early && attempt === 0) {
      let settled = false;
      const timer = setTimeout(() => { if (!settled) { settled = true; clearInterval(poll); reject(new Error('高德 JS API 加载超时')); } }, timeoutMs);
      const poll = setInterval(() => {
        if (window.AMap && !settled) { settled = true; clearTimeout(timer); clearInterval(poll); resolve(window.AMap); }
      }, 100);
      early.addEventListener('error', () => {
        if (!settled) { settled = true; clearTimeout(timer); clearInterval(poll); early.remove(); reject(new Error('高德 JS API 脚本加载失败')); }
      }, { once: true });
      return;
    }
    const script = document.createElement('script');
    script.async = true;
    if (fetchPriority) script.fetchPriority = fetchPriority;
    script.dataset.amapAttempt = String(attempt);
    let settled = false;
    let poll = 0;
    const finish = (fn, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (poll) clearInterval(poll);
      fn(val);
    };
    const timer = setTimeout(() => {
      script.remove();
      finish(reject, new Error('高德 JS API 加载超时'));
    }, timeoutMs);
    script.onload = () => {
      if (window.AMap) { finish(resolve, window.AMap); return; }
      // 仅在 onload 后短轮询等待全局对象挂载，避免下载/超时期间白跑定时器抢 CPU。
      poll = setInterval(() => { if (window.AMap) finish(resolve, window.AMap); }, 200);
    };
    script.onerror = () => { script.remove(); finish(reject, new Error('高德 JS API 脚本加载失败')); };
    script.src = `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(jsKey)}${attempt ? `&_retry=${attempt}` : ''}`;
    document.head.appendChild(script);
  });
}

// 指数退避重试，默认封顶 maxAttempts 次；若 shouldStop(attempt, err) 返回 true（如静态底图已就绪），
// 立即停止后台重试不再抢 CPU，返回 null 交由界面按需重连。
export async function loadAmapWithRetry(cfg, {
  onStatus,
  loadOnce = loadAmapOnce,
  sleepFn = sleep,
  maxAttempts = DEFAULT_AMAP_MAX_ATTEMPTS,
  shouldStop = null,
  fetchPriority = ''
} = {}) {
  const limit = Number.isFinite(maxAttempts) ? Math.max(1, Math.floor(maxAttempts)) : DEFAULT_AMAP_MAX_ATTEMPTS;
  let attempt = 0;
  while (attempt < limit) {
    try {
      onStatus?.(attempt, null, { exhausted: false, stopped: false });
      return await loadOnce(cfg?.amapJsKey, cfg?.securityJsCode, attempt, amapAttemptTimeout(attempt), { fetchPriority });
    } catch (err) {
      attempt++;
      const stoppedByCaller = Boolean(shouldStop?.(attempt, err));
      const exhausted = attempt >= limit || stoppedByCaller;
      onStatus?.(attempt, err, { exhausted, stopped: stoppedByCaller });
      if (exhausted) {
        if (stoppedByCaller) return null;
        throw err;
      }
      await sleepFn(amapRetryDelay(attempt - 1));
      if (shouldStop?.(attempt, err)) {
        onStatus?.(attempt, err, { exhausted: true, stopped: true });
        return null;
      }
    }
  }
  return null;
}
