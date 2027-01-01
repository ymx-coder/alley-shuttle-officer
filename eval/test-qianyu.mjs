#!/usr/bin/env node
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try { for (const l of fs.readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/)) { const i = l.indexOf('='); if (i > 0 && !(l.slice(0,i).trim() in process.env)) process.env[l.slice(0,i).trim()] = l.slice(i+1).trim(); } } catch {}
const { createQianyuRestClient } = await import('../server/qianyu-rest.mjs');
const c = createQianyuRestClient();
if (!c.configured) { console.log('QIANYU_API_KEY missing: honest fallback, set env to test live'); process.exit(0); }
console.log('key masked', process.env.QIANYU_API_KEY.slice(0,4) + '****' + process.env.QIANYU_API_KEY.slice(-4));
for (const [name, fn] of [['geo', () => c.geo('常州市钟楼区南大街', '常州')], ['text_search', () => c.textSearch('银丝面馆', '常州')], ['direction', () => c.direction('119.955988,31.777375', '119.96,31.78', 'walking')], ['regeo', () => c.regeo('119.955988,31.777375')], ['ip_location', () => c.ipLocation()]]) {
  const r = await fn(); console.log(name, r.ok ? 'OK' : 'FAIL', r.status, 'attempts=' + (r.attempts || 1), JSON.stringify(r.data || r.message || r.error || '').slice(0, 200));
}
