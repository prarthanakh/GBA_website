// FILE: services/feedbackService.js
// ROLE: Records owner feedback per resolution round and applies the independent closure rule.
// USED BY: routes/complaints.js.

const { Complaint } = require("../models/Complaint");
const Verification = require("../models/Verification");
const StatusHistory = require("../models/StatusHistory");
const AuditLog = require("../models/AuditLog");
const Notification = require("../models/Notification");
const { User } = require("../models/User");
const { evaluateClosure } = require("./closureService");
const { sendNotificationEmail } = require("./notificationService");
const { publish } = require("./realtimeService");

async function submitCitizenFeedback({ complaintId, citizen, decision, note }) {
  if (!citizen || !["CITIZEN", "VOLUNTEER"].includes(citizen.role)) throw workflowError(403, "Only the reporting citizen can submit this feedback.");
  if (!["FIXED", "NOT_FIXED"].includes(decision)) throw workflowError(400, "Choose Fixed or Not fixed.");
  const cleanNote = String(note || "").trim();
  if (cleanNote.length > 400 || (decision === "NOT_FIXED" && cleanNote.length < 10)) {
    throw workflowError(400, "For a not-fixed report, describe what remains unresolved in 10 to 400 characters.");
  }

  const complaint = await Complaint.findOne({
    _id: complaintId,
    citizenId: citizen._id,
    status: "RESOLVED_PENDING_VERIFICATION"
  }).select("_id status citizenId filedById filedOnBehalf assignedAdminId complaintCode resolutionRound feedbackDeadline").lean();
  if (!complaint) throw workflowError(409, "This complaint is not waiting for your feedback.");
  if (citizen.role === "VOLUNTEER" && !(complaint.filedOnBehalf && String(complaint.filedById) === String(citizen._id))) {
    throw workflowError(403, "You can confirm only a report you filed on a resident's behalf.");
  }
  if (complaint.feedbackDeadline && complaint.feedbackDeadline <= new Date()) {
    throw workflowError(409, "The feedback period has ended. The complaint is waiting for automatic closure.");
  }
  const round = Math.max(1, Number(complaint.resolutionRound) || 0);

  let verification;
  try {
    verification = await Verification.create({
      complaintId: complaint._id,
      verifierId: citizen._id,
      verifierType: "CITIZEN",
      decision,
      note: cleanNote,
      round
    });
  } catch (error) {
    if (error.code === 11000) throw workflowError(409, "Feedback has already been recorded for this resolution round.");
    throw error;
  }

  const checks = await Verification.find({ complaintId: complaint._id, round }).lean();
  const closureResult = evaluateClosure(round, checks);
  const now = new Date();
  let statusChanged = false;
  if (closureResult.status) {
    const update = closureResult.outcome === "CLOSE"
      ? { status: closureResult.status, closureLabel: closureResult.closureLabel, closureConfirmedBy: closureResult.closureConfirmedBy, closedAt: now }
      : { status: closureResult.status, closureLabel: null, closureConfirmedBy: [], closedAt: null, feedbackDeadline: null };
    const changed = await Complaint.updateOne(
      { _id: complaint._id, status: "RESOLVED_PENDING_VERIFICATION", resolutionRound: complaint.resolutionRound || round },
      { $set: update },
      { runValidators: true }
    );
    statusChanged = changed.modifiedCount === 1;
  }
  const outcome = !statusChanged && closureResult.status ? "RECORDED" : closureResult.outcome;

  const actionPrefix = citizen.role === "VOLUNTEER" ? "VOLUNTEER_PROXY" : "CITIZEN";
  const action = decision === "FIXED" ? `${actionPrefix}_CONFIRMED_FIXED` : `${actionPrefix}_REPORTED_NOT_FIXED`;
  await AuditLog.create({
    actorId: citizen._id,
    actorRole: citizen.role,
    action,
    targetType: "COMPLAINT",
    targetId: complaint._id,
    details: { decision, note: cleanNote, round, closureOutcome: outcome, statusChanged }
  });
  if (statusChanged) {
    const confirmer = citizen.role === "VOLUNTEER" ? "Volunteer acting for the resident" : "Citizen";
    const reason = decision === "FIXED"
      ? `${confirmer} confirmed the issue is fixed in resolution round ${round}`
      : `${confirmer} reports the issue is not fixed in resolution round ${round}${cleanNote ? `: ${cleanNote}` : ""}`;
    await StatusHistory.create({
      complaintId: complaint._id,
      fromStatus: complaint.status,
      toStatus: closureResult.status,
      changedBy: citizen._id,
      reason,
      round
    });
  }

  const recipients = new Set();
  if (complaint.assignedAdminId) recipients.add(String(complaint.assignedAdminId));
  if (closureResult.outcome === "DISPUTE") {
    const supervisors = await User.find({ role: "SUPERVISOR", isActive: true }).select("_id").lean();
    supervisors.forEach(user => recipients.add(String(user._id)));
  }
  const message = closureResult.outcome === "CLOSE"
    ? `Complaint ${complaint.complaintCode} was verified in resolution round ${round}.`
    : closureResult.outcome === "DISPUTE"
      ? `Citizen reported complaint ${complaint.complaintCode} is not fixed in round ${round}. Supervisor review is needed.`
      : `Citizen feedback for complaint ${complaint.complaintCode} was recorded for round ${round}.`;
  if (recipients.size) {
    const notifications = await Notification.insertMany([...recipients].map(userId => ({
      userId,
      complaintId: complaint._id,
      type: closureResult.outcome === "CLOSE" ? "COMPLAINT_CLOSED_VERIFIED" : closureResult.outcome === "DISPUTE" ? "COMPLAINT_DISPUTED" : "CITIZEN_FEEDBACK_RECORDED",
      message,
      deliveryStatus: "IN_APP"
    })));
    await Promise.all(notifications.map(item => sendNotificationEmail(item._id)));
  }
  publish("complaint:changed", { complaintId: String(complaint._id), status: statusChanged ? closureResult.status : complaint.status }, {
    userIds: [complaint.citizenId, complaint.assignedAdminId, ...recipients].filter(Boolean),
    roles: closureResult.outcome === "DISPUTE" ? ["SUPERVISOR", "ADMIN"] : ["ADMIN"], public: true
  });
  return { toStatus: statusChanged ? closureResult.status : complaint.status, round, outcome, statusChanged, verificationId: verification._id };
}

function workflowError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

module.exports = { submitCitizenFeedback, workflowError };
