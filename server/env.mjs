// 安全环境变量解析：非法/NaN/负数一律回退默认值，限流熔断永不因 NaN 失效 
export function envNumber(name, fallback, {min=-Infinity,max=Infinity}={}) {
  const raw = process.env[name];
  if (raw === undefined || String(raw).trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}
export function envInt(name, fallback, opts={}) { return Math.trunc(envNumber(name, fallback, opts)); }
