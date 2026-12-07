/** Giới hạn tần suất: đăng nhập sai và gửi tin */

// Giới hạn số lần thử đăng nhập sai liên tục để chống Brute-Force
export const failedLoginAttempts = new Map<string, { count: number; lockedUntil: number }>();
export const messageRateLimits = new Map<string, number[]>();

export function consumeMessageRateLimit(userId: string): boolean {
  const now = Date.now();
  const windowStart = now - 60 * 1000;
  const recent = (messageRateLimits.get(userId) || []).filter((timestamp) => timestamp > windowStart);
  if (recent.length >= 30) {
    messageRateLimits.set(userId, recent);
    return false;
  }
  recent.push(now);
  messageRateLimits.set(userId, recent);
  return true;
}

export function checkLoginRateLimit(key: string): boolean {
  const record = failedLoginAttempts.get(key);
  if (!record) return true;
  if (record.lockedUntil > Date.now()) return false;
  if (record.lockedUntil <= Date.now() && record.count >= 10) {
    failedLoginAttempts.delete(key);
  }
  return true;
}

export function recordFailedLogin(key: string) {
  const now = Date.now();
  const record = failedLoginAttempts.get(key) || { count: 0, lockedUntil: 0 };
  record.count += 1;
  if (record.count >= 10) {
    record.lockedUntil = now + 60 * 1000; // Khóa 1 phút nếu nhập sai quá 10 lần liên tục
  }
  failedLoginAttempts.set(key, record);
}

export function clearFailedLogin(key: string) {
  failedLoginAttempts.delete(key);
}

// ------------------------------------------------------------------ Giới hạn tần suất dùng chung
const buckets = new Map<string, number[]>();

/** Cửa sổ trượt: true nếu còn trong giới hạn `limit` lần mỗi `windowMs`. */
export function consumeRate(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const recent = (buckets.get(key) || []).filter((t) => t > now - windowMs);
  if (recent.length >= limit) {
    buckets.set(key, recent);
    return false;
  }
  recent.push(now);
  buckets.set(key, recent);
  return true;
}

// Dọn khoá cũ định kỳ để Map không phình mãi
setInterval(() => {
  const cutoff = Date.now() - 15 * 60 * 1000;
  for (const [k, v] of buckets) if (!v.length || v[v.length - 1] < cutoff) buckets.delete(k);
  for (const [k, v] of messageRateLimits) if (!v.length || v[v.length - 1] < cutoff) messageRateLimits.delete(k);
}, 5 * 60 * 1000).unref();

/**
 * Middleware Express: theo user (nếu đã xác thực) hoặc theo IP (req.ip; chỉ tin X-Forwarded-For khi đặt TRUST_PROXY).
 * Vượt giới hạn -> 429 { code: 'RATE_LIMITED' }.
 */
export function rateLimit(name: string, limit: number, windowMs: number) {
  return (req: any, res: any, next: () => void) => {
    const who = req.user?.id ? `u:${req.user.id}` : `ip:${req.ip}`;
    if (consumeRate(`${name}:${who}`, limit, windowMs)) return next();
    res.setHeader('Retry-After', String(Math.ceil(windowMs / 1000)));
    res.status(429).json({ error: 'Bạn thao tác quá nhanh, vui lòng thử lại sau', code: 'RATE_LIMITED' });
  };
}
