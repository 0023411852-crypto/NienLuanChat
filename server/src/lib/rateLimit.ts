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
