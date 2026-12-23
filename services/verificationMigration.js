// FILE: services/verificationMigration.js
// ROLE: Upgrades existing feedback rows and indexes so repeat resolutions can be checked per round.

const Verification = require("../models/Verification");
const { Complaint } = require("../models/Complaint");

async function migrateVerificationRounds() {
  await Verification.init();
  await Verification.updateMany({ round: { $exists: false } }, { $set: { round: 1 } });
  await Complaint.updateMany(
    { afterImage: { $ne: null }, $or: [{ resolutionRound: { $exists: false } }, { resolutionRound: 0 }] },
    { $set: { resolutionRound: 1 } }
  );
  await Complaint.collection.updateMany(
    { status: "IN_PROGRESS", inProgressAt: null },
    [{ $set: { inProgressAt: "$updatedAt" } }]
  );

  const indexes = await Verification.collection.indexes();
  const oldIndex = indexes.find(index => index.name === "complaintId_1_verifierId_1");
  if (oldIndex) await Verification.collection.dropIndex(oldIndex.name);
  await Verification.createIndexes();
}

module.exports = { migrateVerificationRounds };
