// FILE: models/Complaint.js
// ROLE: Defines civic complaint details, evidence, assignment, lifecycle and location.
// USED BY: Complaint routes and workflow services.

const mongoose = require("mongoose");
const { CATEGORIES, STATUSES } = require("../config/constants");

const evidenceSchema = new mongoose.Schema({
  photoId: { type: mongoose.Schema.Types.ObjectId, ref: "Photo", required: true },
  url: { type: String, required: true },
  uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  uploadedAt: { type: Date, required: true, default: Date.now },
  reportedCoordinates: { type: [Number], default: null },
  geoSource: { type: String, enum: ["CAMERA_CAPTURE", "EXIF", "DEVICE_AT_UPLOAD", null], default: null },
  accuracyM: { type: Number, default: null },
  capturedAt: { type: Date, default: null },
  distanceFromComplaintM: { type: Number, default: null },
  imageHash: { type: String, default: null },
  dHash: { type: String, default: null },
  demoMode: { type: Boolean, default: false },
  checks: { type: [{ name: String, passed: Boolean, detail: String, checkedAt: Date }], default: [] }
}, { _id: false });

const complaintSchema = new mongoose.Schema({
  complaintCode: { type: String, required: true, unique: true, index: true },
  citizenId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  filedById: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  filedOnBehalf: { type: Boolean, default: false },
  onBehalfContact: {
    name: { type: String, trim: true, maxlength: 80 },
    phone: { type: String, trim: true, maxlength: 30 }
  },
  category: { type: String, required: true, enum: CATEGORIES },
  title: { type: String, required: true, trim: true, minlength: 5, maxlength: 120 },
  description: { type: String, required: true, trim: true, minlength: 20, maxlength: 5000 },
  addressText: { type: String, required: true, trim: true, minlength: 5, maxlength: 300 },
  location: {
    type: { type: String, enum: ["Point"], required: true, default: "Point" },
    coordinates: { type: [Number], required: true, validate: v => v.length === 2 }
  },
  locationAccuracyM: { type: Number, default: null },
  geoSource: { type: String, enum: ["CAMERA_CAPTURE", "EXIF", "DEVICE_AT_UPLOAD", null], default: null },
  beforeImage: { type: evidenceSchema, required: true },
  afterImage: { type: evidenceSchema, default: null },
  assignedAdminId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  status: { type: String, enum: STATUSES, default: "SUBMITTED", required: true },
  inProgressAt: { type: Date, default: null },
  resolutionRound: { type: Number, min: 0, default: 0 },
  closureConfirmedBy: { type: [String], default: [] },
  rejectionReason: { type: String, default: null },
  resolutionNote: { type: String, default: null },
  feedbackDeadline: { type: Date, default: null },
  autoCloseProcessedAt: { type: Date, default: null },
  closedAt: { type: Date, default: null },
  closureLabel: { type: String, default: null },
  intakeVerified: { type: Boolean, default: false },
  intakeCheckCount: { type: Number, min: 0, default: 0 },
  isTestData: { type: Boolean, default: false, index: true }
}, { timestamps: true });

complaintSchema.index({ location: "2dsphere" });

module.exports = { Complaint: mongoose.model("Complaint", complaintSchema), CATEGORIES, STATUSES };
