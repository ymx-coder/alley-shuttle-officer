// Three.js runtime with a same-origin fast path and staggered CDN recovery.
// Works identically in Browser Main Thread, ES Module Web Worker (where importmaps
// do not apply), and Node.js (local vendor for deterministic offline tests).
// Guarantees a single loaded Three.js module instance across all callers and addons
// so there is zero duplicate download/parse and no cross-instance prototype mismatch.

export const THREE_VERSION = '0.180.0';
export const SPARK_VERSION = '2.4.0';

export const THREE_CDN_BASES = [
  `https://cdn.jsdelivr.net/npm/three@${THREE_VERSION}`,
  `https://fastly.jsdelivr.net/npm/three@${THREE_VERSION}`,
  `https://unpkg.com/three@${THREE_VERSION}`
];

export const SPARK_CDN_URLS = [
  `https://cdn.jsdelivr.net/npm/@sparkjsdev/spark@${SPARK_VERSION}/dist/spark.module.min.js`,
  `https://fastly.jsdelivr.net/npm/@sparkjsdev/spark@${SPARK_VERSION}/dist/spark.module.min.js`,
  `https://unpkg.com/@sparkjsdev/spark@${SPARK_VERSION}/dist/spark.module.min.js`
];

const IS_NODE = typeof process !== 'undefined' && Boolean(process.versions?.node);
const LOCAL_THREE_URL = new URL('./vendor/three.module.min.js', import.meta.url).href;
const LOCAL_ADDONS_BASE = new URL('./vendor/addons/', import.meta.url).href;
const LOCAL_SPARK_URL = new URL('./vendor/spark.module.js?v=39', import.meta.url).href;

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timeout (${ms}ms)`)), ms);
    })
  ]).finally(() => clearTimeout(timer));
}

async function fetchTextWithTimeout(url, ms = 4500) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), ms) : null;
  try {
    const sameOrigin = typeof location !== 'undefined' && new URL(url, location.href).origin === location.origin;
    const opts = sameOrigin
      ? { credentials: 'same-origin', signal: controller?.signal }
      : { mode: 'cors', credentials: 'omit', signal: controller?.signal };
    const res = await fetch(url, opts);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return await res.text();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function importFromUrl(url, timeoutMs = 4500) {
  return withTimeout(import(/* @vite-ignore */ url), timeoutMs, url);
}

// 同源与已命中的地址优先。慢连接只错开一次短延迟，不等三个 CDN 依次超时。
export async function resolveThree({
  preferUrl = globalThis.__alleyThreeUrl || '',
  cdnBases = THREE_CDN_BASES,
  localUrl = LOCAL_THREE_URL,
  importer = importFromUrl,
  hedgeMs = 450,
  timeoutMs = 4500,
  isNode = IS_NODE
} = {}) {
  const local = {url:localUrl, source:'local', cdnBase:null};
  if (isNode) return {...local, THREE:await importer(localUrl,timeoutMs)};
  const candidates = [local, ...cdnBases.map(cdnBase => ({
    url:cdnBase + '/build/three.module.min.js', source:'cdn', cdnBase
  }))];
  const preferred = candidates.findIndex(c => c.url === preferUrl);
  if (preferred > 0) candidates.unshift(...candidates.splice(preferred,1));
  return new Promise((resolve, reject) => {
    let active = 0, timer, done = false;
    function start() {
      clearTimeout(timer);
      if (done || !candidates.length) return;
      const candidate = candidates.shift();
      active++;
      if (candidates.length) timer = setTimeout(start, hedgeMs);
      Promise.resolve().then(() => importer(candidate.url,timeoutMs)).then(THREE => {
        done = true;
        clearTimeout(timer);
        resolve({...candidate, THREE});
      }, error => {
        active--;
        if (candidates.length) start();
        else if (!active) reject(error);
      });
    }
    start();
  });
}

const resolved = await resolveThree();
export const THREE = resolved.THREE;
export const THREE_URL = resolved.url;
export const THREE_SOURCE = resolved.source;
export const THREE_CDN_BASE = resolved.cdnBase;
try { globalThis.__alleyThreeUrl = THREE_URL; } catch { /* ignore */ }

// Rewrite bare 'three' and relative sibling imports inside CDN addon modules
// to Blob module URLs pointing at our single already-loaded THREE_URL.
// Works identically in Main Thread and ES Module Web Workers (no importmap needed).
const blobCache = new Map();
const addonModuleCache = new Map();

const IMPORT_RE = /(^|[;\r\n]\s*)((?:import|export)\b[\w$*,\s{}]*?\bfrom\s*)(['"])([^'"]+)\3/g;

export async function rewriteModuleImports(code, resolveSpec) {
  const matches = [...code.matchAll(IMPORT_RE)];
  const replacements = new Map();
  for (const m of matches) {
    const spec = m[4];
    if (replacements.has(spec)) continue;
    const target = await resolveSpec(spec);
    if (target) replacements.set(spec, target);
  }
  return code.replace(IMPORT_RE, (full, lead, prefix, quote, spec) => {
    const target = replacements.get(spec);
    return target ? `${lead}${prefix}${JSON.stringify(target)}` : full;
  });
}

async function buildBlobModule(remoteUrl, { rewriteMap = null, fetcher = fetchTextWithTimeout } = {}) {
  if (blobCache.has(remoteUrl)) return blobCache.get(remoteUrl);
  const task = (async () => {
    const code = await fetcher(remoteUrl, 5000);
    const rewritten = await rewriteModuleImports(code, async (spec) => {
      if (spec === 'three' || spec.endsWith('/three.module.js') || spec.endsWith('/three.module.min.js') || spec === './three.module.js') {
        return THREE_URL;
      }
      if (rewriteMap && rewriteMap.has(spec)) {
        return rewriteMap.get(spec)();
      }
      if (spec.startsWith('three/addons/')) {
        const sub = spec.slice('three/addons/'.length);
        const subUrl = THREE_CDN_BASE
          ? `${THREE_CDN_BASE}/examples/jsm/${sub}`
          : new URL(sub, LOCAL_ADDONS_BASE).href;
        return buildBlobModule(subUrl, { rewriteMap, fetcher });
      }
      if (spec.startsWith('./') || spec.startsWith('../')) {
        const childUrl = new URL(spec, remoteUrl).href;
        return buildBlobModule(childUrl, { rewriteMap, fetcher });
      }
      return null;
    });
    const blob = new Blob([rewritten], { type: 'application/javascript' });
    return URL.createObjectURL(blob);
  })().catch((err) => {
    blobCache.delete(remoteUrl);
    throw err;
  });
  blobCache.set(remoteUrl, task);
  return task;
}

export async function loadAddon(relPath) {
  if (addonModuleCache.has(relPath)) return addonModuleCache.get(relPath);
  const promise = (async () => {
    const localUrl = new URL(relPath, LOCAL_ADDONS_BASE).href;
    if (IS_NODE || THREE_SOURCE === 'local') {
      return import(/* @vite-ignore */ localUrl);
    }
    // 即使主库走 CDN，插件仍可直接使用同源文件，只重写 Three 的模块身份。
    try {
      return await import(/* @vite-ignore */ await buildBlobModule(localUrl));
    } catch { /* 同源插件缺失时使用 CDN */ }
    const bases = [THREE_CDN_BASE, ...THREE_CDN_BASES.filter((b) => b !== THREE_CDN_BASE)].filter(Boolean);
    for (const base of bases) {
      try {
        const blobUrl = await buildBlobModule(`${base}/examples/jsm/${relPath}`);
        return await import(/* @vite-ignore */ blobUrl);
      } catch { /* try next CDN */ }
    }
    // Local fallback while keeping single THREE_URL identity
    const blobUrl = await buildBlobModule(localUrl);
    return import(/* @vite-ignore */ blobUrl);
  })().catch((err) => {
    addonModuleCache.delete(relPath);
    throw err;
  });
  addonModuleCache.set(relPath, promise);
  return promise;
}

let postprocessingPromise = null;
export function loadPostprocessing() {
  if (!postprocessingPromise) {
    postprocessingPromise = Promise.all([
      loadAddon('postprocessing/EffectComposer.js'),
      loadAddon('postprocessing/RenderPass.js'),
      loadAddon('postprocessing/UnrealBloomPass.js'),
      loadAddon('postprocessing/OutputPass.js')
    ]).then(([ec, rp, ub, op]) => ({
      EffectComposer: ec.EffectComposer,
      RenderPass: rp.RenderPass,
      UnrealBloomPass: ub.UnrealBloomPass,
      OutputPass: op.OutputPass
    })).catch((err) => {
      postprocessingPromise = null;
      throw err;
    });
  }
  return postprocessingPromise;
}

let sparkPromise = null;
export function loadSparkModule() {
  if (sparkPromise) return sparkPromise;
  sparkPromise = (async () => {
    if (IS_NODE || THREE_SOURCE === 'local') {
      return import(/* @vite-ignore */ LOCAL_SPARK_URL);
    }
    const passUrl = () => {
      const base = THREE_CDN_BASE || THREE_CDN_BASES[0];
      return buildBlobModule(`${base}/examples/jsm/postprocessing/Pass.js`);
    };
    const rewriteMap = new Map([
      ['./addons/postprocessing/Pass.js', passUrl],
      ['three/addons/postprocessing/Pass.js', passUrl],
      ['three/examples/jsm/postprocessing/Pass.js', passUrl]
    ]);
    for (const url of SPARK_CDN_URLS) {
      try {
        const blobUrl = await buildBlobModule(url, { rewriteMap });
        return await import(/* @vite-ignore */ blobUrl);
      } catch { /* try next CDN */ }
    }
    // Local fallback (rewritten to reuse CDN THREE_URL so Three is never downloaded twice)
    const blobUrl = await buildBlobModule(LOCAL_SPARK_URL, { rewriteMap });
    return import(/* @vite-ignore */ blobUrl);
  })().catch((err) => {
    sparkPromise = null;
    throw err;
  });
  return sparkPromise;
}

export default THREE;
