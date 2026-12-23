// FILE: models/IntakeCheck.js
// ROLE: Stores volunteer on-site intake findings without changing the complaint lifecycle status.

const mongoose = require("mongoose");

const intakeCheckSchema = new mongoose.Schema({
  complaintId: { type: mongoose.Schema.Types.ObjectId, ref: "Complaint", required: true, index: true },
  volunteerId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  result: { type: String, enum: ["GENUINE", "DUPLICATE", "CANNOT_VERIFY"], required: true },
  note: { type: String, trim: true, minlength: 10, maxlength: 500, required: true },
  duplicateOf: { type: mongoose.Schema.Types.ObjectId, ref: "Complaint", default: null },
  photoId: { type: mongoose.Schema.Types.ObjectId, ref: "Photo", required: true },
  geo: { lat: { type: Number, required: true }, lng: { type: Number, required: true }, accuracyM: { type: Number, default: null } },
  distanceM: { type: Number, required: true, min: 0 }
}, { timestamps: { createdAt: true, updatedAt: false } });

intakeCheckSchema.index({ complaintId: 1, volunteerId: 1 }, { unique: true });

module.exports = mongoose.model("IntakeCheck", intakeCheckSchema);
