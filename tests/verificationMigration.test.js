// FILE: tests/verificationMigration.test.js
// ROLE: Confirms the one-time schema migration preserves old feedback as round one.

jest.mock("../models/Verification", () => ({
  init: jest.fn(),
  updateMany: jest.fn(),
  collection: { indexes: jest.fn(), dropIndex: jest.fn() },
  createIndexes: jest.fn()
}));
jest.mock("../models/Complaint", () => ({ Complaint: { updateMany: jest.fn(), collection: { updateMany: jest.fn() } } }));

const Verification = require("../models/Verification");
const { Complaint } = require("../models/Complaint");
const { migrateVerificationRounds } = require("../services/verificationMigration");

describe("verification round migration", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Verification.collection.indexes.mockResolvedValue([
      { name: "_id_" }, { name: "complaintId_1_verifierId_1", unique: true }
    ]);
    Verification.collection.dropIndex.mockResolvedValue({ ok: 1 });
  });

  test("moves existing verifications to round one and drops the old unique index", async () => {
    await migrateVerificationRounds();
    expect(Verification.updateMany).toHaveBeenCalledWith({ round: { $exists: false } }, { $set: { round: 1 } });
    expect(Complaint.collection.updateMany).toHaveBeenCalledWith(
      { status: "IN_PROGRESS", inProgressAt: null },
      [{ $set: { inProgressAt: "$updatedAt" } }]
    );
    expect(Complaint.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ afterImage: { $ne: null } }),
      { $set: { resolutionRound: 1 } }
    );
    expect(Verification.collection.dropIndex).toHaveBeenCalledWith("complaintId_1_verifierId_1");
    expect(Verification.createIndexes).toHaveBeenCalled();
  });
});
