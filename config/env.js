// FILE: config/env.js
// ROLE: Loads environment variables once and provides validated settings with safe defaults.
// USED BY: app.js, server.js and database configuration.

require("dotenv").config();

function positiveInteger(value, fallback) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : fallback;
}

const env = Object.freeze({
  nodeEnv: process.env.NODE_ENV || "development",
  port: positiveInteger(process.env.PORT, 3000),
  mongoUri: process.env.MONGODB_URI || "",
  baseUrl: process.env.BASE_URL || "",
  sessionSecret: process.env.SESSION_SECRET || "development-only-change-this-session-secret",
  mongoConnectRetries: positiveInteger(process.env.MONGO_CONNECT_RETRIES, 5),
  mongoRetryDelayMs: positiveInteger(process.env.MONGO_RETRY_DELAY_MS, 1500),
  maxUploadMb: Math.min(20, Math.max(1, positiveInteger(process.env.MAX_UPLOAD_MB, 5))),
  photoChecks: process.env.PHOTO_CHECKS === "relaxed" ? "relaxed" : "strict",
  photoMaxDistanceMeters: positiveInteger(process.env.PHOTO_MAX_DISTANCE_M, 100),
  photoMaxAgeMinutes: positiveInteger(process.env.PHOTO_MAX_AGE_MIN, 5),
  photoReuseHamming: positiveInteger(process.env.PHOTO_REUSE_HAMMING, 3)
});

function validateEnvironment() {
  if (!env.mongoUri) throw new Error("MONGODB_URI is required");
  if (env.nodeEnv === "production" && (!process.env.SESSION_SECRET || env.sessionSecret.length < 32)) {
    throw new Error("A SESSION_SECRET with at least 32 characters is required in production");
  }
  if (env.nodeEnv === "production" && !/^https:\/\//i.test(env.baseUrl)) {
    throw new Error("BASE_URL must be the public HTTPS URL in production");
  }
  if (env.nodeEnv === "production" && env.photoChecks !== "strict") {
    throw new Error("PHOTO_CHECKS must be strict in production");
  }
}

module.exports = { env, validateEnvironment };
