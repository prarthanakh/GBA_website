// FILE: models/User.js
// ROLE: Defines user identity, login credentials, account role and account state.
// USED BY: Authentication, authorization and user management services.

const mongoose = require("mongoose");
const { ROLES } = require("../config/constants");

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ROLES, default: "CITIZEN", required: true },
  phone: { type: String, trim: true, maxlength: 30 },
  isActive: { type: Boolean, default: true },
  verificationOptIn: { type: Boolean, default: false },
  volunteerStatus: { type: String, enum: ["NONE", "PENDING", "APPROVED", "REJECTED"], default: "NONE" },
  volunteerArea: { type: String, trim: true, maxlength: 120 },
  volunteerHomeLocation: {
    type: { type: String, enum: ["Point"] },
    coordinates: { type: [Number], default: undefined, validate: value => value.length === 2 }
  },
  volunteerAppliedAt: { type: Date, default: null },
  volunteerDecisionReason: { type: String, trim: true, maxlength: 500 },
  isTestData: { type: Boolean, default: false, index: true }
}, { timestamps: true });

module.exports = { User: mongoose.model("User", userSchema), ROLES };
