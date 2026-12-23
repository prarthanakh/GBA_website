const mongoose = require("mongoose");
const { STATUSES } = require("./Complaint");

const statusHistorySchema = new mongoose.Schema({
  complaintId: { type: mongoose.Schema.Types.ObjectId, ref: "Complaint", required: true, index: true },
  fromStatus: { type: String, enum: STATUSES, default: null },
  toStatus: { type: String, enum: STATUSES, required: true },
  changedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  round: { type: Number, min: 1, default: null },
  eventKey: { type: String, default: undefined, unique: true, sparse: true },
  reason: { type: String, trim: true, maxlength: 500, default: "Complaint submitted by citizen" },
  isTestData: { type: Boolean, default: false, index: true }
}, { timestamps: { createdAt: true, updatedAt: false } });

module.exports = mongoose.model("StatusHistory", statusHistorySchema);
