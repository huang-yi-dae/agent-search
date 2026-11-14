/**
 * ratelimit.mjs — 按 IP 的固定窗口限流，内存实现。
 * 默认每 IP 每分钟 20 次，可通过 maxPerWindow / windowMs 配置。
 */

export function createRateLimit({ maxPerWindow = 20, windowMs = 60_000, clock = { now: () => Date.now() } } = {}) {
  const hits = new Map(); // ip -> { windowStart, count }

  return {
    check(ip) {
      const now = clock.now();
      const entry = hits.get(ip);
      if (!entry || now - entry.windowStart >= windowMs) {
        hits.set(ip, { windowStart: now, count: 1 });
        return true;
      }
      if (entry.count >= maxPerWindow) {
        return false;
      }
      entry.count++;
      return true;
    },
  };
}
