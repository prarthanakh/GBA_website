const attempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;

function loginRateLimit(req, res, next) {
  const key = `${req.ip}:${String(req.body.email || "").toLowerCase().trim()}`;
  const now = Date.now();
  const recent = (attempts.get(key) || []).filter((time) => now - time < WINDOW_MS);
  if (recent.length >= MAX_ATTEMPTS) {
    return res.status(429).render("auth/login", { title: "Sign in", error: "Too many sign-in attempts. Try again in 15 minutes." });
  }
  recent.push(now);
  attempts.set(key, recent);
  next();
}

module.exports = { loginRateLimit };
