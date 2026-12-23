// FILE: services/volunteerService.js
// ROLE: Validates volunteer applications and records staff decisions with audit and notification rows.

const mongoose = require("mongoose");
const { User } = require("../models/User");
const AuditLog = require("../models/AuditLog");
const Notification = require("../models/Notification");
const { Complaint } = require("../models/Complaint");
const IntakeCheck = require("../models/IntakeCheck");
const Verification = require("../models/Verification");
const StatusHistory = require("../models/StatusHistory");
const { processAndStore } = require("./photoService");
const { evaluateClosure } = require("./closureService");
const { isInsideGbaArea, isValidCoordinate, distanceMeters } = require("./geoService");
const { sendNotificationEmail } = require("./notificationService");
const { publish } = require("./realtimeService");

const NEARBY_TASK_RADIUS_METERS = 5000;
const ONSITE_MAX_DISTANCE_METERS = 100;

class VolunteerError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = "VolunteerError";
    this.status = status;
  }
}

async function applyForVolunteer({ applicant, phone, area, latitude, longitude, agrees }) {
  if (!applicant || applicant.role !== "CITIZEN") throw new VolunteerError("Only citizen accounts can apply to volunteer.", 403);
  const cleanPhone = String(phone || "").trim();
  const cleanArea = String(area || "").trim();
  if (cleanPhone.length < 7 || cleanPhone.length > 30) throw new VolunteerError("Enter a phone number between 7 and 30 characters.");
  if (cleanArea.length > 120) throw new VolunteerError("Area must be 120 characters or fewer.");
  if (agrees !== true) throw new VolunteerError("Please agree to the volunteer guidelines before applying.");

  const hasLat = latitude !== undefined && latitude !== "";
  const hasLng = longitude !== undefined && longitude !== "";
  if (hasLat !== hasLng) throw new VolunteerError("Enter both home pin coordinates or leave both blank.");
  let homeLocation;
  if (hasLat) {
    const lat = Number(latitude);
    const lng = Number(longitude);
    if (!isValidCoordinate(lat, lng) || !isInsideGbaArea(lat, lng)) throw new VolunteerError("The optional home pin must be inside the service area.");
    homeLocation = { type: "Point", coordinates: [lng, lat] };
  }

  const update = {
    $set: {
      phone: cleanPhone,
      volunteerArea: cleanArea,
      volunteerStatus: "PENDING",
      volunteerAppliedAt: new Date(),
      volunteerDecisionReason: null
    }
  };
  if (homeLocation) update.$set.volunteerHomeLocation = homeLocation;
  else update.$unset = { volunteerHomeLocation: 1 };
  const result = await User.updateOne(
    { _id: applicant._id, role: "CITIZEN", volunteerStatus: { $in: ["NONE", "REJECTED", null] } },
    update
  );
  if (result.modifiedCount !== 1) throw new VolunteerError("Your application is already pending or your account is not eligible.", 409);
  return { volunteerStatus: "PENDING" };
}

async function decideVolunteerApplication({ applicantId, actor, decision, reason }) {
  if (!actor || !["ADMIN", "SUPERVISOR"].includes(actor.role)) throw new VolunteerError("Staff access is required.", 403);
  if (!mongoose.isValidObjectId(applicantId)) throw new VolunteerError("Volunteer application not found.", 404);
  if (!["APPROVE", "REJECT"].includes(decision)) throw new VolunteerError("Choose approve or reject.");
  const cleanReason = String(reason || "").trim();
  if (decision === "REJECT" && (cleanReason.length < 10 || cleanReason.length > 500)) {
    throw new VolunteerError("Give a rejection reason between 10 and 500 characters.");
  }

  const approved = decision === "APPROVE";
  const result = await User.updateOne(
    { _id: applicantId, role: "CITIZEN", volunteerStatus: "PENDING" },
    { $set: {
      volunteerStatus: approved ? "APPROVED" : "REJECTED",
      role: approved ? "VOLUNTEER" : "CITIZEN",
      volunteerDecisionReason: approved ? null : cleanReason
    } }
  );
  if (result.modifiedCount !== 1) throw new VolunteerError("This application is no longer pending.", 409);

  const message = approved
    ? "Your volunteer application was approved. Sign in again to open your volunteer dashboard."
    : `Your volunteer application was not approved. Reason: ${cleanReason}`;
  await AuditLog.create({
    actorId: actor._id,
    actorRole: actor.role,
    action: approved ? "VOLUNTEER_APPLICATION_APPROVED" : "VOLUNTEER_APPLICATION_REJECTED",
    targetType: "User",
    targetId: applicantId,
    details: approved ? {} : { reason: cleanReason }
  });
  await Notification.create({
    userId: applicantId,
    type: approved ? "VOLUNTEER_APPLICATION_APPROVED" : "VOLUNTEER_APPLICATION_REJECTED",
    message
  });
  return { volunteerStatus: approved ? "APPROVED" : "REJECTED" };
}

async function getNearbyTasks({ volunteer, latitude, longitude, maxDistanceMeters = NEARBY_TASK_RADIUS_METERS }) {
  requireVolunteer(volunteer);
  let origin = getPoint(latitude, longitude);
  if ((latitude !== undefined || longitude !== undefined) && !origin) {
    throw new VolunteerError("Choose a valid location inside the GBA area.");
  }
  if (!origin) {
    const profile = await User.findById(volunteer._id).select("volunteerHomeLocation").lean();
    const coordinates = profile && profile.volunteerHomeLocation && profile.volunteerHomeLocation.coordinates;
    if (Array.isArray(coordinates) && coordinates.length === 2) origin = { lng: coordinates[0], lat: coordinates[1] };
  }
  if (!origin) return { origin: null, maxDistanceMeters, tasks: [] };

  const near = { $near: { $geometry: { type: "Point", coordinates: [origin.lng, origin.lat] }, $maxDistance: maxDistanceMeters } };
  const reporterFilter = { filedById: { $ne: volunteer._id } };
  const [intake, fix] = await Promise.all([
    Complaint.find({ ...reporterFilter, status: "SUBMITTED", location: near })
      .select("complaintCode title category addressText location status createdAt intakeVerified filedById").limit(50).lean(),
    Complaint.find({ ...reporterFilter, status: "RESOLVED_PENDING_VERIFICATION", location: near })
      .select("complaintCode title category addressText location status createdAt resolutionRound feedbackDeadline filedById").limit(50).lean()
  ]);
  const tasks = [
    ...intake.map(item => taskSummary(item, "INTAKE", origin)),
    ...fix.map(item => taskSummary(item, "FIXCHECK", origin))
  ].sort((first, second) => first.distanceM - second.distanceM);
  return { origin, maxDistanceMeters, tasks };
}

async function submitIntakeCheck({ complaintId, volunteer, result, note, duplicateCode, photo, client = {} }) {
  requireVolunteer(volunteer);
  if (!["GENUINE", "DUPLICATE", "CANNOT_VERIFY"].includes(result)) throw new VolunteerError("Choose a valid intake result.");
  const cleanNote = String(note || "").trim();
  if (cleanNote.length < 10 || cleanNote.length > 500) throw new VolunteerError("Add an intake note between 10 and 500 characters.");
  const complaint = await loadVolunteerComplaint(complaintId, volunteer, "SUBMITTED");
  if (await IntakeCheck.exists({ complaintId: complaint._id, volunteerId: volunteer._id })) {
    throw new VolunteerError("You have already submitted an intake check for this complaint.", 409);
  }
  let duplicateOf = null;
  const cleanDuplicateCode = String(duplicateCode || "").trim().toUpperCase();
  if (result === "DUPLICATE" && cleanDuplicateCode) {
    const duplicate = await Complaint.findOne({ complaintCode: cleanDuplicateCode }).select("_id").lean();
    if (!duplicate || String(duplicate._id) === String(complaint._id)) throw new VolunteerError("Enter the code of a different existing complaint.");
    duplicateOf = duplicate._id;
  }

  const stored = await storeOnsitePhoto({ complaint, volunteer, photo, client, kind: "INTAKE", auditAction: "VOLUNTEER_INTAKE_BLOCKED" });
  const coordinates = stored.evidence.reportedCoordinates;
  const intakeCheck = await IntakeCheck.create({
    complaintId: complaint._id,
    volunteerId: volunteer._id,
    result,
    note: cleanNote,
    duplicateOf,
    photoId: stored.photo._id,
    geo: { lat: coordinates[1], lng: coordinates[0], accuracyM: stored.evidence.accuracyM },
    distanceM: stored.evidence.distanceFromComplaintM
  }).catch(error => {
    if (error.code === 11000) throw new VolunteerError("You have already submitted an intake check for this complaint.", 409);
    throw error;
  });
  const update = { $inc: { intakeCheckCount: 1 } };
  if (result === "GENUINE") update.$set = { intakeVerified: true };
  const changed = await Complaint.updateOne({ _id: complaint._id, status: "SUBMITTED" }, update);
  if (changed.modifiedCount !== 1) throw new VolunteerError("The complaint changed while your check was being recorded. Reload the task.", 409);

  await AuditLog.create({
    actorId: volunteer._id,
    actorRole: volunteer.role,
    action: "VOLUNTEER_INTAKE_CHECKED",
    targetType: "COMPLAINT",
    targetId: complaint._id,
    details: { result, note: cleanNote, duplicateOf, intakeCheckId: intakeCheck._id, distanceM: intakeCheck.distanceM }
  });
  await notifyAdminsForIntake(complaint, result);
  publish("complaint:intake-checked", { complaintId: String(complaint._id), result }, { roles: ["ADMIN", "SUPERVISOR"], public: true });
  return { result, distanceM: intakeCheck.distanceM, intakeCheckId: intakeCheck._id };
}

async function submitFixCheck({ complaintId, volunteer, decision, note, photo, client = {} }) {
  requireVolunteer(volunteer);
  if (!["FIXED", "NOT_FIXED"].includes(decision)) throw new VolunteerError("Choose Fixed or Not fixed.");
  const cleanNote = String(note || "").trim();
  if (cleanNote.length > 400 || (decision === "NOT_FIXED" && cleanNote.length < 10)) {
    throw new VolunteerError("A not-fixed report needs a note between 10 and 400 characters.");
  }
  const complaint = await loadVolunteerComplaint(complaintId, volunteer, "RESOLVED_PENDING_VERIFICATION");
  const round = Math.max(1, Number(complaint.resolutionRound) || 0);
  if (await Verification.exists({ complaintId: complaint._id, verifierId: volunteer._id, round })) {
    throw new VolunteerError("You have already submitted a fix check in this round.", 409);
  }
  const stored = await storeOnsitePhoto({ complaint, volunteer, photo, client, kind: "FIXCHECK", auditAction: "VOLUNTEER_FIX_CHECK_BLOCKED" });
  const coordinates = stored.evidence.reportedCoordinates;
  let verification;
  try {
    verification = await Verification.create({
      complaintId: complaint._id,
      verifierId: volunteer._id,
      verifierType: "VOLUNTEER",
      decision,
      note: cleanNote,
      round,
      photoId: stored.photo._id,
      geo: { lat: coordinates[1], lng: coordinates[0], accuracyM: stored.evidence.accuracyM },
      distanceM: stored.evidence.distanceFromComplaintM,
      evidence: { checks: stored.evidence.checks, photoId: stored.photo._id }
    });
  } catch (error) {
    if (error.code === 11000) throw new VolunteerError("You have already submitted a fix check in this round.", 409);
    throw error;
  }

  const checks = await Verification.find({ complaintId: complaint._id, round }).lean();
  const closure = evaluateClosure(round, checks);
  let statusChanged = false;
  if (closure.status) {
    const update = closure.outcome === "CLOSE"
      ? { status: closure.status, closureLabel: closure.closureLabel, closureConfirmedBy: closure.closureConfirmedBy, closedAt: new Date() }
      : { status: closure.status, closureLabel: null, closureConfirmedBy: [], closedAt: null, feedbackDeadline: null };
    const changed = await Complaint.updateOne(
      { _id: complaint._id, status: "RESOLVED_PENDING_VERIFICATION", resolutionRound: complaint.resolutionRound || round },
      { $set: update },
      { runValidators: true }
    );
    statusChanged = changed.modifiedCount === 1;
  }
  const outcome = !statusChanged && closure.status ? "RECORDED" : closure.outcome;
  await AuditLog.create({
    actorId: volunteer._id,
    actorRole: volunteer.role,
    action: "VOLUNTEER_FIX_CHECKED",
    targetType: "COMPLAINT",
    targetId: complaint._id,
    details: { decision, note: cleanNote, round, closureOutcome: outcome, statusChanged, verificationId: verification._id, distanceM: verification.distanceM }
  });
  if (statusChanged) {
    await StatusHistory.create({
      complaintId: complaint._id,
      fromStatus: complaint.status,
      toStatus: closure.status,
      changedBy: volunteer._id,
      reason: `Volunteer reported ${decision === "FIXED" ? "fixed" : "not fixed"} in resolution round ${round}${cleanNote ? `: ${cleanNote}` : ""}`,
      round
    });
  }
  await notifyFixCheckParties(complaint, closure.outcome, round);
  publish("complaint:changed", { complaintId: String(complaint._id), status: statusChanged ? closure.status : complaint.status }, {
    userIds: [complaint.citizenId, complaint.assignedAdminId, volunteer._id],
    roles: closure.outcome === "DISPUTE" ? ["ADMIN", "SUPERVISOR"] : ["ADMIN"], public: true
  });
  return { outcome, toStatus: statusChanged ? closure.status : complaint.status, round, statusChanged, verificationId: verification._id };
}

async function loadVolunteerComplaint(complaintId, volunteer, expectedStatus) {
  if (!mongoose.isValidObjectId(complaintId)) throw new VolunteerError("Complaint not found.", 404);
  const complaint = await Complaint.findById(complaintId)
    .select("_id complaintCode title category addressText location status filedById citizenId assignedAdminId filedOnBehalf beforeImage resolutionRound feedbackDeadline intakeVerified")
    .lean();
  if (!complaint) throw new VolunteerError("Complaint not found.", 404);
  if (String(complaint.filedById) === String(volunteer._id)) throw new VolunteerError("You cannot verify a complaint you filed.", 403);
  if (complaint.status !== expectedStatus) throw new VolunteerError("This complaint is not available for that check anymore.", 409);
  return complaint;
}

async function storeOnsitePhoto({ complaint, volunteer, photo, client, kind, auditAction }) {
  try {
    return await processAndStore({ file: photo, kind, user: volunteer, complaint, client });
  } catch (error) {
    if (error.status) {
      const failedChecks = (error.checks || [{ name: error.code || "photo_upload", passed: false, detail: error.message }])
        .filter(item => !item.passed).map(item => ({ name: item.name, detail: item.detail }));
      await AuditLog.create({
        actorId: volunteer._id,
        actorRole: volunteer.role,
        action: auditAction,
        targetType: "COMPLAINT",
        targetId: complaint._id,
        details: { failedChecks }
      });
    }
    throw error;
  }
}

async function notifyAdminsForIntake(complaint, result) {
  const recipients = complaint.assignedAdminId
    ? [String(complaint.assignedAdminId)]
    : (await User.find({ role: "ADMIN", isActive: true }).select("_id").lean()).map(item => String(item._id));
  await sendToUsers(recipients, {
    complaintId: complaint._id,
    type: "VOLUNTEER_INTAKE_CHECK",
    message: `A volunteer marked complaint ${complaint.complaintCode} as ${result.replaceAll("_", " ").toLowerCase()} during an on-site intake check.`
  });
}

async function notifyFixCheckParties(complaint, outcome, round) {
  const recipients = new Set([String(complaint.citizenId)]);
  if (complaint.assignedAdminId) recipients.add(String(complaint.assignedAdminId));
  if (outcome === "DISPUTE") {
    const supervisors = await User.find({ role: "SUPERVISOR", isActive: true }).select("_id").lean();
    supervisors.forEach(item => recipients.add(String(item._id)));
  }
  const type = outcome === "CLOSE" ? "COMPLAINT_CLOSED_VERIFIED" : outcome === "DISPUTE" ? "COMPLAINT_DISPUTED" : "VOLUNTEER_FIX_CHECK_RECORDED";
  const message = outcome === "CLOSE"
    ? `A volunteer's check verified complaint ${complaint.complaintCode} in round ${round}.`
    : outcome === "DISPUTE"
      ? `A volunteer reports complaint ${complaint.complaintCode} is not fixed in round ${round}. Supervisor review is needed.`
      : `A volunteer fix check was recorded for complaint ${complaint.complaintCode}, round ${round}.`;
  await sendToUsers([...recipients], { complaintId: complaint._id, type, message });
}

async function sendToUsers(userIds, message) {
  if (!userIds.length) return;
  const notifications = await Notification.insertMany([...new Set(userIds)].map(userId => ({
    userId,
    ...message,
    deliveryStatus: "IN_APP"
  })));
  await Promise.all(notifications.map(item => sendNotificationEmail(item._id)));
}

function getPoint(latitude, longitude) {
  if (!isValidCoordinate(latitude, longitude)) return null;
  const point = { lat: Number(latitude), lng: Number(longitude) };
  return isInsideGbaArea(point.lat, point.lng) ? point : null;
}

function taskSummary(complaint, type, origin) {
  const [lng, lat] = complaint.location.coordinates;
  return { ...complaint, taskType: type, distanceM: distanceMeters(origin, { lat, lng }) };
}

function requireVolunteer(volunteer) {
  if (!volunteer || volunteer.role !== "VOLUNTEER") throw new VolunteerError("An approved volunteer account is required.", 403);
}

module.exports = {
  VolunteerError, applyForVolunteer, decideVolunteerApplication,
  getNearbyTasks, submitIntakeCheck, submitFixCheck, loadVolunteerComplaint,
  NEARBY_TASK_RADIUS_METERS, ONSITE_MAX_DISTANCE_METERS
};
