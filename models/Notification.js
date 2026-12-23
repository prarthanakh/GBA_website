const mongoose = require("mongoose");

const notificationSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  complaintId: { type: mongoose.Schema.Types.ObjectId, ref: "Complaint", default: null },
  type: { type: String, required: true },
  message: { type: String, required: true, maxlength: 500 },
  readAt: { type: Date, default: null },
  deliveryStatus: { type: String, enum: ["IN_APP", "EMAIL_PENDING", "EMAIL_SENT", "EMAIL_FAILED"], default: "IN_APP" },
  emailStatus: { type: String, enum: ["NOT_CONFIGURED", "PENDING", "SENT", "FAILED"], default: "NOT_CONFIGURED" },
  emailAttempts: { type: Number, default: 0 },
  lastEmailAttemptAt: { type: Date, default: null },
  dedupeKey: { type: String, default: undefined, unique: true, sparse: true }
}, { timestamps: { createdAt: true, updatedAt: false } });

notificationSchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.model("Notification", notificationSchema);
