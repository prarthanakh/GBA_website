// FILE: scripts/check-env.js
// ROLE: Checks the runtime, required settings and MongoDB connection before deployment or a demo.

const mongoose = require("mongoose");
const { env, validateEnvironment } = require("../config/env");
const { connectDatabase, databaseReadiness } = require("../config/db");

async function main() {
  const majorVersion = Number(process.versions.node.split(".")[0]);
  if (!Number.isInteger(majorVersion) || majorVersion < 22) throw new Error("Node.js 22 or later is required.");
  validateEnvironment();

  if (env.nodeEnv === "production") {
    if (!/^https:\/\//i.test(String(process.env.BASE_URL || ""))) throw new Error("BASE_URL must be the public HTTPS URL in production.");
    if (env.photoChecks !== "strict") throw new Error("PHOTO_CHECKS must be strict in production.");
  }

  console.log(`Node.js ${process.versions.node}: OK`);
  console.log(`Environment: ${env.nodeEnv}`);
  console.log("Required settings: present (secret values are not displayed)");
  await connectDatabase();
  const database = databaseReadiness();
  if (!database.connected) throw new Error("MongoDB did not reach the connected state.");
  console.log("MongoDB: connected");
  console.log("Environment check passed.");
}

if (require.main === module) {
  main().catch(error => {
    console.error(`Environment check failed: ${error.message}`);
    process.exitCode = 1;
  }).finally(async () => {
    await mongoose.disconnect().catch(() => {});
  });
}

module.exports = { main };
