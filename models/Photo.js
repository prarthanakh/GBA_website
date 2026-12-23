// FILE: models/Photo.js
// ROLE: Stores processed photo bytes, geotags, hashes and capture details in MongoDB.
// USED BY: services/photoService.js and routes/photos.js.

const mongoose = require("mongoose");

const photoSchema = new mongoose.Schema({
  complaintId: { type: mongoose.Schema.Types.ObjectId, ref: "Complaint", default: null, index: true },
  kind: { type: String, enum: ["BEFORE", "AFTER", "INTAKE", "FIXCHECK"], required: true },
  uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  contentType: { type: String, enum: ["image/jpeg"], required: true, default: "image/jpeg" },
  data: { type: Buffer, required: true, select: false },
  sizeBytes: { type: Number, required: true, max: 450 * 1024 },
  width: { type: Number, required: true },
  height: { type: Number, required: true },
  sha256: { type: String, required: true, index: true },
  dHash: { type: String, required: true, index: true },
  geo: {
    lat: { type: Number, default: null },
    lng: { type: Number, default: null },
    accuracyM: { type: Number, default: null }
  },
  geoSource: { type: String, enum: ["CAMERA_CAPTURE", "EXIF", "DEVICE_AT_UPLOAD", null], default: null },
  capturedAt: { type: Date, default: null },
  receivedAt: { type: Date, required: true, default: Date.now },
  exifGps: { type: Boolean, default: false },
  demoMode: { type: Boolean, default: false },
  isTestData: { type: Boolean, default: false, index: true }
}, { timestamps: { createdAt: true, updatedAt: false } });

photoSchema.index({ complaintId: 1, kind: 1 });
photoSchema.index({ dHash: 1, receivedAt: -1 });
photoSchema.index({ receivedAt: 1 });

module.exports = mongoose.model("Photo", photoSchema);
