// FILE: config/db.js
// ROLE: Connects to MongoDB with bounded retries and reports database readiness.
// USED BY: server.js and app.js.

const mongoose = require("mongoose");
const { env } = require("./env");

async function connectDatabase() {
  if (!env.mongoUri) throw new Error("MONGODB_URI is required");

  mongoose.connection.on("connected", () => console.log("MongoDB connected"));
  mongoose.connection.on("disconnected", () => console.warn("MongoDB disconnected"));
  mongoose.connection.on("error", error => console.error(`MongoDB connection error: ${error.message}`));

  let lastError;
  for (let attempt = 1; attempt <= env.mongoConnectRetries; attempt += 1) {
    try {
      await mongoose.connect(env.mongoUri, { serverSelectionTimeoutMS: 5000 });
      return;
    } catch (error) {
      lastError = error;
      console.error(`MongoDB connection attempt ${attempt}/${env.mongoConnectRetries} failed: ${error.message}`);
      if (attempt < env.mongoConnectRetries) {
        const delay = env.mongoRetryDelayMs * Math.min(attempt, 4);
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }
  }
  throw lastError;
}

function databaseReadiness() {
  const states = ["disconnected", "connected", "connecting", "disconnecting"];
  const state = states[mongoose.connection.readyState] || "unknown";
  return { connected: mongoose.connection.readyState === 1, state };
}

module.exports = { connectDatabase, databaseReadiness };
