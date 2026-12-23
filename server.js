// FILE: server.js
// ROLE: Validates configuration, connects to MongoDB, starts background jobs and serves the app.
// USED BY: npm start and npm run dev.

const app = require("./app");
const { env, validateEnvironment } = require("./config/env");
const { connectDatabase } = require("./config/db");
const { startScheduledJobs } = require("./jobs/scheduler");
const { migrateVerificationRounds } = require("./services/verificationMigration");

async function start() {
  validateEnvironment();
  await connectDatabase();
  await migrateVerificationRounds();
  startScheduledJobs();
  const server = app.listen(env.port, () => {
    console.log(`Server listening at http://localhost:${env.port}`);
  });
  const shutdown = signal => server.close(async () => {
    console.log(`${signal} received; closing connections`);
    const mongoose = require("mongoose");
    await mongoose.disconnect();
    process.exit(0);
  });
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
  return server;
}

if (require.main === module) start().catch((error) => {
  console.error("Failed to start server:", error.message);
  process.exit(1);
});

module.exports = { start };
