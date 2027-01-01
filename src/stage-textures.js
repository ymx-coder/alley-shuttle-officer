import THREE from './three-runtime.js';

export function makeCanvas(width = 300, height = 150) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  return Object.assign(document.createElement('canvas'), { width, height });
}

// 同一张图只解码一次。各材质仍可独立设置色域、平铺和采样参数。
// 解码完成的位图进入分帧上传队列，避免 20+ 张贴图在同一帧同步 texImage2D + generateMipmap 卡顿。
const sources = new Map();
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
}

export function pendingTextureUploadCount() {
  return uploadQueue.length;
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
    if (item.texture.userData.resizeOnUpload && previous &&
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
  if (uploaded > 0 && typeof globalThis.dispatchEvent === 'function') {
    globalThis.dispatchEvent(new Event('stage-texture'));
  }
  return uploaded;
}

function scheduleFallbackUpload() {
  if (uploadConfig.managed || fallbackFlushTimer || !uploadQueue.length) return;
  fallbackFlushTimer = setTimeout(() => {
    fallbackFlushTimer = 0;
    drainTextureUploads(uploadConfig.maxPerFrame, { force: true });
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
    decode(url).then(resolve, reject).finally(() => {
      active--;
      setTimeout(pump, 0);
    });
  }
}

async function decode(url) {
  if (!globalThis.createImageBitmap) {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  }
  const response = await fetch(url, { mode: 'same-origin', priority: 'low' });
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
  texture.userData.resizeOnUpload = /\/assets\/(v26\/|tower\/|landscape\/|detail-ship-)/.test(url.pathname);
  texture.flipY = !globalThis.createImageBitmap;
  if (texture.image) texture.needsUpdate = true;
  const hero = isHeroTexture(path);
  if (!sources.has(url.href)) {
    sources.set(url.href, new Promise((resolve,reject) => {
      const task = {url:url.href,resolve,reject};
      if (hero) pending.unshift(task);
      else pending.push(task);
      pump();
    }));
  }
  sources.get(url.href).then(bitmap => {
    enqueueTextureUpload(texture, bitmap, hero);
  }, () => {
    sources.delete(url.href);
    console.warn('贴图未就绪', url.pathname);
  });
  return texture;
}
