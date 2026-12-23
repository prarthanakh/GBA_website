// FILE: services/complaintService.js
// ROLE: Creates complaints, links stored photo evidence and records submission history.
// USED BY: routes/complaints.js.

const crypto = require("crypto");
const { Complaint } = require("../models/Complaint");
const Photo = require("../models/Photo");
const StatusHistory = require("../models/StatusHistory");
const AuditLog = require("../models/AuditLog");
const { processAndStore, getImageType } = require("./photoService");
const { isInsideGbaArea } = require("./geoService");
const { publish } = require("./realtimeService");

async function createComplaint({ citizen, fields, photo, coordinates, client = {}, onBehalfContact = null }) {
  if (!citizen || !["CITIZEN", "VOLUNTEER"].includes(citizen.role)) throw complaintError(403, "Only a citizen or approved volunteer can report an issue.");
  const filedOnBehalf = Boolean(onBehalfContact);
  if (filedOnBehalf && citizen.role !== "VOLUNTEER") throw complaintError(403, "Only an approved volunteer can file a report for a resident.");
  if (filedOnBehalf && (String(onBehalfContact.name || "").trim().length < 2 || String(onBehalfContact.name || "").trim().length > 80 || String(onBehalfContact.phone || "").trim().length < 7 || String(onBehalfContact.phone || "").trim().length > 30)) {
    throw complaintError(400, "Enter the resident's name and phone number for assisted filing.");
  }
  if (!Array.isArray(coordinates) || coordinates.length !== 2 || !isInsideGbaArea(coordinates[1], coordinates[0])) {
    throw complaintError(400, "Choose a location inside the GBA area covered by this prototype.");
  }

  const stored = await processAndStore({ file: photo, kind: "BEFORE", user: citizen, client, requireGeotag: true });
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();
  const complaint = await Complaint.create({
    complaintCode: `GBA-${today}-${suffix}`,
    citizenId: citizen._id,
    filedById: citizen._id,
    filedOnBehalf,
    onBehalfContact: filedOnBehalf ? { name: String(onBehalfContact.name).trim(), phone: String(onBehalfContact.phone).trim() } : undefined,
    category: fields.category,
    title: fields.title,
    description: fields.description,
    addressText: fields.addressText,
    location: { type: "Point", coordinates },
    locationAccuracyM: Number.isFinite(Number(client.accuracyM)) ? Number(client.accuracyM) : null,
    geoSource: stored.evidence.geoSource,
    beforeImage: stored.evidence,
    status: "SUBMITTED"
  });

  await Photo.updateOne({ _id: stored.photo._id, complaintId: null }, { $set: { complaintId: complaint._id } });
  await StatusHistory.create({
    complaintId: complaint._id,
    fromStatus: null,
    toStatus: "SUBMITTED",
    changedBy: citizen._id,
    reason: "Complaint submitted by citizen"
  });
  await AuditLog.create({
    actorId: citizen._id,
    actorRole: citizen.role,
    action: "COMPLAINT_SUBMITTED",
    targetType: "COMPLAINT",
    targetId: complaint._id,
    details: { complaintCode: complaint.complaintCode, filedOnBehalf }
  });
  publish("complaint:created", { complaintId: String(complaint._id), complaintCode: complaint.complaintCode }, {
    userIds: [citizen._id], roles: ["ADMIN", "SUPERVISOR"], public: true
  });
  return complaint;
}

function complaintError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

module.exports = { createComplaint, getImageType, complaintError };
