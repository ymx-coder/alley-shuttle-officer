import { timingSafeEqual } from 'node:crypto';

// 纯函数安全辅助（无副作用、不读 .env），供 server/index.mjs 与单测共用。

// 静态资源白名单：/docs/ 为申报材料目录，不要公开（曾误放行导致暴露面）。
export const STATIC_ALLOW_PREFIXES = ['/index.html', '/sw.js', '/src/', '/SKILL.md', '/mcp.json'];
export const STATIC_DENY_PATTERNS = [
  /(^|\/)\./,
  /config\.local\.js$/i,
  /^\/(server|eval|mcp|tests|node_modules|docs)\//i
];

export function isStaticPathAllowed(safePath) {
  if (typeof safePath !== 'string') return false;
  if (STATIC_DENY_PATTERNS.some((re) => re.test(safePath))) return false;
  return STATIC_ALLOW_PREFIXES.some((prefix) =>
    prefix.endsWith('/') ? safePath.startsWith(prefix) : safePath === prefix
  );
}

export function matchesConfiguredToken(token, configured) {
  if (typeof token !== 'string' || typeof configured !== 'string' || !configured) return false;
  // UTF-16LE preserves the code-unit semantics of JavaScript string equality.
  const received = Buffer.from(token, 'utf16le');
  const expected = Buffer.from(configured, 'utf16le');
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export function isTrustProxyEnabled(env = process.env) {
  return /^(1|true|yes)$/i.test(String(env?.TRUST_PROXY || '').trim());
}

// 默认不信任 X-Forwarded-For（可伪造绕过限流）；
// 仅当部署在可信反向代理之后且显式 TRUST_PROXY=1 时才采信首个地址。
export function getClientIp(req, { trustProxy = false } = {}) {
  if (trustProxy) {
    const xff = req?.headers?.['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) {
      return xff.split(',')[0].trim();
    }
  }
  return req?.socket?.remoteAddress || 'unknown';
}

// 畸形 Host 头（如含空格/非法字符）会让 new URL 抛错；
// 返回 null 由调用方回 400，不要让异常冒泡崩进程。
export function parseRequestUrl(req) {
  try {
    return new URL(req?.url || '/', `http://${req?.headers?.host || 'localhost'}`);
  } catch {
    return null;
  }
}

function todayStr(now) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// 每日预算计数器（按自然日滚动），tryConsume 原子检查并扣减。
export function createDailyBudget(limit, nowFn = () => new Date()) {
  let state = { date: todayStr(nowFn()), calls: 0 };
  function rollover() {
    const today = todayStr(nowFn());
    if (state.date !== today) state = { date: today, calls: 0 };
    return state;
  }
  return {
    peek() {
      const s = rollover();
      return { date: s.date, used: s.calls, limit, remaining: Math.max(0, limit - s.calls) };
    },
    tryConsume(count = 1) {
      const s = rollover();
      if (s.calls + count > limit) {
        return { allowed: false, date: s.date, used: s.calls, limit, remaining: Math.max(0, limit - s.calls) };
      }
      s.calls += count;
      return { allowed: true, date: s.date, used: s.calls, limit, remaining: Math.max(0, limit - s.calls) };
    }
  };
}
