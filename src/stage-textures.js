import THREE from './three-runtime.js';

export function makeCanvas(width = 300, height = 150) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  return Object.assign(document.createElement('canvas'), { width, height });
}

// 同一张图只解码一次。各材质仍可独立设置色域、平铺和采样参数。
// 解码完成的位图进入分帧上传队列，避免 20+ 张贴图在同一帧同步 texImage2D + generateMipmap 卡顿。
const sources = new Map();
const loadingSources = new Set();
const failedSources = new Set();
const swatches = new Map();
const pending = [];
const uploadQueue = [];
const parallel = (globalThis.navigator?.hardwareConcurrency ?? 8) <= 4 ? 2 : 4;
let active = 0;
let uploadConfig = { maxPerFrame: 2, isBusy: null, onUpload: null, managed: false };
let fallbackFlushTimer = 0;

// 统一各向异性过滤上限：min(8, renderer.capabilities.getMaxAnisotropy())，
// 消除斜面/地面/建筑幕墙与山体的斜角采样模糊；无渲染器单测环境默认 8。
let maxTextureAnisotropy = 8;
const anisotropicTextures = new Set();

export function getMaxTextureAnisotropy() {
  return maxTextureAnisotropy;
}

export function setMaxTextureAnisotropy(rendererMax) {
  const cap = Math.max(1, Math.min(8, Math.floor(Number(rendererMax) || 1)));
  maxTextureAnisotropy = cap;
  for (const tex of anisotropicTextures) {
    if (!tex) continue;
    const next = Math.max(1, Math.min(cap, tex.userData?._desiredAniso ?? cap));
    if (tex.anisotropy !== next) {
      tex.anisotropy = next;
      tex.needsUpdate = true;
    }
  }
  return cap;
}

export function applyTextureAnisotropy(texture, desired = 8) {
  if (!texture) return texture;
  const target = Math.max(1, Math.min(8, Math.floor(Number(desired) || 8)));
  texture.userData = texture.userData || {};
  texture.userData._desiredAniso = target;
  texture.anisotropy = Math.max(1, Math.min(maxTextureAnisotropy, target));
  anisotropicTextures.add(texture);
  return texture;
}

export function configureTextureUpload({ maxPerFrame = 2, isBusy = null, onUpload = null, managed = true } = {}) {
  uploadConfig = {
    maxPerFrame: Math.max(1, Math.floor(Number(maxPerFrame) || 2)),
    isBusy: typeof isBusy === 'function' ? isBusy : null,
    onUpload: typeof onUpload === 'function' ? onUpload : null,
    managed: Boolean(managed),
  };
  if (uploadConfig.managed && fallbackFlushTimer) {
    clearTimeout(fallbackFlushTimer);
    fallbackFlushTimer = 0;
  } else if (!uploadConfig.managed) scheduleFallbackUpload();
  const installed = uploadConfig;
  return () => {
    if (uploadConfig === installed) configureTextureUpload({ managed: false });
  };
}

export function pendingTextureUploadCount() {
  return uploadQueue.length;
}

export function textureLoadStatus() {
  return loadingSources.size || uploadQueue.length ? 'loading' : failedSources.size ? 'failed' : 'ready';
}

function notifyTextureStatus() {
  if (typeof globalThis.dispatchEvent === 'function') {
    queueMicrotask(() => globalThis.dispatchEvent(new Event('stage-texture')));
  }
}

export function drainTextureUploads(budget = uploadConfig.maxPerFrame, { force = false } = {}) {
  if (!uploadQueue.length) return 0;
  if (!force && uploadConfig.isBusy?.()) return 0;
  const limit = Math.max(1, Math.floor(Number(budget) || 1));
  let uploaded = 0;
  while (uploaded < limit && uploadQueue.length) {
    const item = uploadQueue.shift();
    if (!item || !item.texture) continue;
    // A 2×2 placeholder may have already allocated immutable WebGL storage.
    // Reallocate before uploading the real mip chain. A distinct Source avoids
    // carrying the previous WebGLProperties version into the new storage.
    const previous = item.texture.image;
    if (previous &&
        (previous.width !== item.bitmap.width || previous.height !== item.bitmap.height)) {
      item.texture.dispose();
      item.texture.source = new THREE.Source(item.bitmap);
    } else item.texture.image = item.bitmap;
    item.texture.needsUpdate = true;
    if (uploadConfig.onUpload) {
      try { uploadConfig.onUpload(item.texture); } catch { /* 留到渲染时常规上传 */ }
    }
    uploaded++;
  }
  if (uploaded > 0) notifyTextureStatus();
  return uploaded;
}

function scheduleFallbackUpload() {
  if (uploadConfig.managed || fallbackFlushTimer || !uploadQueue.length) return;
  fallbackFlushTimer = setTimeout(() => {
    fallbackFlushTimer = 0;
    if (!uploadConfig.managed) drainTextureUploads(uploadConfig.maxPerFrame);
    if (uploadQueue.length) scheduleFallbackUpload();
  }, 16);
}

const HERO_TEX_RE = /galaxy|riverbank-|face\.webp|earth|moon-relief|ridge|portal|office|glazing|limestone|strata|boat-craft|silk-mineral|mtn-|spruce-|snow-color/;

function isHeroTexture(pathOrUrl) {
  return HERO_TEX_RE.test(String(pathOrUrl || ''));
}

function enqueueTextureUpload(texture, bitmap, priority = false) {
  if (priority) uploadQueue.unshift({ texture, bitmap });
  else uploadQueue.push({ texture, bitmap });
  if (!uploadConfig.managed) scheduleFallbackUpload();
}

function pump() {
  while (active < parallel && pending.length) {
    active++;
    const {url, resolve, reject} = pending.shift();
    decodeWithRetry(url).then(resolve, reject).finally(() => {
      active--;
      setTimeout(pump, 0);
    });
  }
}

// Limit the duration even when the underlying decoder itself cannot be aborted.
export async function withAssetDeadline(operation, timeoutMs = 8000, onLate = null) {
  const controller = new AbortController();
  let timer;
  let timedOut = false;
  const work = Promise.resolve().then(() => operation(controller.signal)).then(value => {
    if (timedOut) onLate?.(value);
    return value;
  });
  try {
    return await Promise.race([work, new Promise((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        reject(new Error('Asset load deadline exceeded'));
        controller.abort();
      }, timeoutMs);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

async function decodeWithRetry(url) {
  for (let attempt = 0; ; attempt++) {
    try { return await withAssetDeadline(signal => decode(url, signal), 8000, bitmap => bitmap?.close?.()); }
    catch (err) {
      if (attempt === 1) throw err;
      await new Promise(resolve => setTimeout(resolve, 150));
    }
  }
}

async function decode(url, signal) {
  if (!globalThis.createImageBitmap) {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  }
  const response = await fetch(url, { mode: 'same-origin', priority: 'low', signal });
  if (!response.ok) throw new Error('贴图读取失败');
  return createImageBitmap(await response.blob(), {
    imageOrientation:'flipY', premultiplyAlpha:'none', colorSpaceConversion:'none'
  });
}

function placeholder(path, color) {
  // 反射贴图第一帧会生成并缓存 PMREM，等原图就绪再生成。
  if (/reflection|winter-env/.test(path)) return null;
  color ??= path.includes('normal') ? '#8080ff'
    : path.includes('nebula') ? '#11192c'
    : path.includes('rough') ? '#dedede' : '#ffffff';
  if (!swatches.has(color)) {
    const canvas = makeCanvas(2,2);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = color;
    ctx.fillRect(0,0,2,2);
    swatches.set(color,canvas);
  }
  return swatches.get(color);
}

export function loadTexture(path, fallback) {
  const url = new URL(path, new URL('../', import.meta.url));
  if (url.origin !== new URL(import.meta.url).origin) throw new Error('舞台仅加载本站贴图');
  if (!globalThis.createImageBitmap && !globalThis.Image) return new THREE.Texture();
  const texture = new THREE.Texture(placeholder(path, fallback));
  texture.flipY = !globalThis.createImageBitmap;
  if (texture.image) texture.needsUpdate = true;
  const hero = isHeroTexture(path);
  if (!sources.has(url.href)) {
    loadingSources.add(url.href);
    failedSources.delete(url.href);
    notifyTextureStatus();
    const taskPromise = new Promise((resolve,reject) => {
      const task = {url:url.href,resolve,reject};
      if (hero) pending.unshift(task);
      else pending.push(task);
      pump();
    }).then(bitmap => {
      loadingSources.delete(url.href);
      return bitmap;
    }, err => {
      loadingSources.delete(url.href);
      failedSources.add(url.href);
      if (sources.get(url.href) === taskPromise) sources.delete(url.href);
      notifyTextureStatus();
      throw err;
    });
    sources.set(url.href, taskPromise);
  }
  sources.get(url.href).then(bitmap => {
    enqueueTextureUpload(texture, bitmap, hero);
    notifyTextureStatus();
  }, () => {
    console.warn('贴图未就绪', url.pathname);
  });
  return texture;
}
