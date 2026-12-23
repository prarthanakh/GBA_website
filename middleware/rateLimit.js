// FILE: middleware/rateLimit.js
// ROLE: Limits repeated requests by client address and returns a friendly 429 page.

const windows = new Map();
let requestsSinceCleanup = 0;

function createRateLimit({ windowMs = 15 * 60 * 1000, max = 100, key = req => req.ip } = {}) {
  return function rateLimit(req, res, next) {
    const now = Date.now();
    const bucketKey = String(key(req) || "unknown");
    let bucket = windows.get(bucketKey);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      windows.set(bucketKey, bucket);
    }
    bucket.count += 1;
    requestsSinceCleanup += 1;
    if (requestsSinceCleanup >= 250) {
      requestsSinceCleanup = 0;
      for (const [entryKey, entry] of windows) if (entry.resetAt <= now) windows.delete(entryKey);
    }
    const remaining = Math.max(0, max - bucket.count);
    const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    res.set({
      "RateLimit-Limit": String(max),
      "RateLimit-Remaining": String(remaining),
      "RateLimit-Reset": String(Math.ceil(bucket.resetAt / 1000))
    });
    if (bucket.count > max) {
      res.set("Retry-After", String(retryAfter));
      if (!req.accepts("html")) return res.status(429).json({ error: "Too many requests. Please try again later.", retryAfter });
      return res.status(429).render("errors/429", { retryAfter });
    }
    next();
  };
}

function clearRateLimits() { windows.clear(); }

module.exports = { createRateLimit, clearRateLimits };
