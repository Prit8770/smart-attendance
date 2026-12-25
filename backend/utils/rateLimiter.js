/**
 * Lightweight in-memory sliding-window rate limiter & attempt tracker.
 * Prevents brute-force password guessing, OTP enumeration, and endpoint flooding.
 */

const windowStore = new Map();
const MAX_STORE_ENTRIES = 10000;

function pruneExpired(nowMs) {
  if (windowStore.size < MAX_STORE_ENTRIES) return;
  for (const [key, entry] of windowStore.entries()) {
    if (!entry || entry.resetAt <= nowMs) {
      windowStore.delete(key);
    }
  }
}

function getClientIp(req) {
  const forwarded = req.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.connection?.remoteAddress || 'unknown';
}

function consumeRateWindow(key, windowMs, maxAttempts) {
  const nowMs = Date.now();
  pruneExpired(nowMs);

  let entry = windowStore.get(key);
  if (!entry || entry.resetAt <= nowMs) {
    entry = { count: 1, resetAt: nowMs + windowMs };
    windowStore.set(key, entry);
    return { allowed: true, remaining: Math.max(0, maxAttempts - 1), retryAfterSeconds: 0 };
  }

  entry.count += 1;
  const remaining = Math.max(0, maxAttempts - entry.count);
  if (entry.count > maxAttempts) {
    const retryAfterSeconds = Math.max(1, Math.ceil((entry.resetAt - nowMs) / 1000));
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }

  return { allowed: true, remaining, retryAfterSeconds: 0 };
}

function checkRateWindowBlocked(key, maxAttempts) {
  const nowMs = Date.now();
  const entry = windowStore.get(key);
  if (!entry || entry.resetAt <= nowMs) {
    if (entry) windowStore.delete(key);
    return { blocked: false, retryAfterSeconds: 0 };
  }
  if (entry.count >= maxAttempts) {
    return {
      blocked: true,
      retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - nowMs) / 1000))
    };
  }
  return { blocked: false, retryAfterSeconds: 0 };
}

function clearRateWindow(key) {
  windowStore.delete(key);
}

function createRateLimitMiddleware({ windowMs, maxRequests, keyPrefix = 'rl', message = 'Too many requests. Please try again later.', skip }) {
  return (req, res, next) => {
    if (typeof skip === 'function' && skip(req)) {
      return next();
    }
    const clientIp = getClientIp(req);
    const result = consumeRateWindow(`${keyPrefix}:${clientIp}`, windowMs, maxRequests);
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      return res.status(429).json({
        error: message,
        retryAfterSeconds: result.retryAfterSeconds
      });
    }
    return next();
  };
}

module.exports = {
  createRateLimitMiddleware,
  consumeRateWindow,
  checkRateWindowBlocked,
  clearRateWindow,
  getClientIp
};
