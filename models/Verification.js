const mongoose = require("mongoose");

const verificationSchema = new mongoose.Schema({
  complaintId: { type: mongoose.Schema.Types.ObjectId, ref: "Complaint", required: true, index: true },
  verifierId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  verifierType: { type: String, enum: ["CITIZEN", "VOLUNTEER", "NEARBY_USER", "SUPERVISOR"], required: true },
  decision: { type: String, enum: ["FIXED", "NOT_FIXED"], required: true },
  note: { type: String, trim: true, maxlength: 1000, default: "" },
  round: { type: Number, required: true, min: 1, default: 1 },
  photoId: { type: mongoose.Schema.Types.ObjectId, ref: "Photo", default: null },
  geo: { lat: Number, lng: Number, accuracyM: Number },
  distanceM: { type: Number, default: null },
  evidence: { type: mongoose.Schema.Types.Mixed, default: null }
}, { timestamps: { createdAt: true, updatedAt: false } });

verificationSchema.index({ complaintId: 1, verifierId: 1, round: 1 }, { unique: true });

module.exports = mongoose.model("Verification", verificationSchema);
