const CACHE = 'alley-v49';
const CDN_HOSTS = ['cdn.jsdelivr.net', 'fastly.jsdelivr.net', 'unpkg.com'];
self.addEventListener('install', e => { self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.origin === location.origin && url.pathname.startsWith('/api/')) return;
  const isCdn = CDN_HOSTS.includes(url.hostname);
  const isStatic = url.origin === location.origin && /\.(js|css|webp|png|jpg|spz|glb|woff2?)$/.test(url.pathname);
  if (!isCdn && !isStatic) return; // HTML 网络优先，不拦截
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(e.request, { ignoreSearch: isCdn });
    if (isCdn && hit) return hit;
    try {
      // 同源代码每次向服务器校验版本，杜绝回滚/部署后新旧模块混搭卡住 3D；
      // vendor 与资产可走 HTTP 缓存。
      const longLived = url.origin === location.origin && (url.pathname.startsWith('/src/vendor/') || url.pathname.startsWith('/src/assets/'));
      const res = await fetch(e.request, longLived || isCdn ? undefined : { cache: 'no-cache' });
      if (res.ok || res.type === 'opaque') cache.put(e.request, res.clone());
      return res;
    } catch (err) { if (hit) return hit; throw err; }
  })());
});
