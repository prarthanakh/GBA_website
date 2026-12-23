// FILE: middleware/security.js
// ROLE: Applies Helmet security headers and a CSP for the portal's required assets.

const helmet = require("helmet");
const { env } = require("../config/env");

const contentSecurityPolicy = {
  directives: {
    defaultSrc: ["'self'"],
    baseUri: ["'self'"],
    connectSrc: ["'self'", "data:"],
    fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
    formAction: ["'self'"],
    frameAncestors: ["'none'"],
    imgSrc: ["'self'", "data:", "blob:", "https://unpkg.com", "https://tile.openstreetmap.org", "https://*.tile.openstreetmap.org"],
    mediaSrc: ["'self'", "blob:"],
    objectSrc: ["'none'"],
    scriptSrc: ["'self'", "https://unpkg.com"],
    styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", "https://unpkg.com"],
    upgradeInsecureRequests: env.nodeEnv === "production" ? [] : null
  }
};

const helmetMiddleware = helmet({ contentSecurityPolicy, crossOriginEmbedderPolicy: false });

module.exports = (req, res, next) => helmetMiddleware(req, res, () => {
  res.setHeader("Permissions-Policy", "camera=(self), geolocation=(self), microphone=()");
  next();
});
