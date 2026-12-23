// FILE: scripts/reset-demo.js
// ROLE: Removes only documents explicitly marked as demo test data from the connected database.

require("dotenv").config();
const mongoose = require("mongoose");
const { connectDatabase } = require("../config/db");
const { User } = require("../models/User");
const { Complaint } = require("../models/Complaint");
const Photo = require("../models/Photo");
const StatusHistory = require("../models/StatusHistory");
const AuditLog = require("../models/AuditLog");

async function resetDemoData(env = process.env) {
  if (env.SEED_DEMO !== "true") throw new Error("Set SEED_DEMO=true to remove marked classroom demo data.");
  const [photos, complaints, users, statusHistory, auditLog] = await Promise.all([
    Photo.deleteMany({ isTestData: true }),
    Complaint.deleteMany({ isTestData: true }),
    User.deleteMany({ isTestData: true }),
    StatusHistory.deleteMany({ isTestData: true }),
    AuditLog.deleteMany({ isTestData: true })
  ]);
  return {
    photos: photos.deletedCount,
    complaints: complaints.deletedCount,
    users: users.deletedCount,
    statusHistory: statusHistory.deletedCount,
    auditLog: auditLog.deletedCount
  };
}

async function main() {
  try {
    await connectDatabase();
    const removed = await resetDemoData();
    console.log(`Removed marked demo data: ${removed.users} users, ${removed.complaints} complaints, ${removed.photos} photos, ${removed.statusHistory} history rows and ${removed.auditLog} audit rows.`);
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) main().catch(error => {
  console.error(`Demo reset failed: ${error.message}`);
  process.exitCode = 1;
});

module.exports = { resetDemoData };
