// FILE: services/adminWorkflowService.js
// ROLE: Applies authorized admin workflow actions and records their evidence and history.
// USED BY: routes/admin.js.

const { Complaint } = require("../models/Complaint");
const StatusHistory = require("../models/StatusHistory");
const AuditLog = require("../models/AuditLog");
const Notification = require("../models/Notification");
const { sendNotificationEmail } = require("./notificationService");
const { processAndStore } = require("./photoService");
const { publish } = require("./realtimeService");

const ACTIONS = {
  review: { from: "SUBMITTED", to: "UNDER_REVIEW", action: "COMPLAINT_REVIEW_STARTED", reason: "Admin started reviewing the complaint" },
  assign: { from: "UNDER_REVIEW", to: "ASSIGNED", action: "COMPLAINT_ASSIGNED", reason: "Admin accepted the complaint for action" },
  progress: { from: "ASSIGNED", to: "IN_PROGRESS", action: "COMPLAINT_WORK_STARTED", reason: "Work reported as in progress" },
  resume: { from: "REOPENED", to: "IN_PROGRESS", action: "REOPENED_COMPLAINT_WORK_RESUMED", reason: "Work resumed after supervisor review" }
};

async function performAdminAction({ complaintId, actor, action, reason }) {
  const workflow = ACTIONS[action];
  if (!workflow) throw workflowError(400, "Unknown workflow action.");
  const complaint = await Complaint.findOne({
    _id: complaintId,
    status: workflow.from,
    ...(action === "review" ? { assignedAdminId: null } : { assignedAdminId: actor._id })
  }).select("_id status assignedAdminId complaintCode citizenId resolutionRound").lean();
  if (!complaint) throw workflowError(409, "This complaint has changed or is no longer available for that action. Refresh the page and review its current status.");

  const set = { status: workflow.to };
  if (action === "review") set.assignedAdminId = actor._id;
  if (action === "progress" || action === "resume") set.inProgressAt = new Date();
  await recordAndTransition({
    complaint, actor, from: workflow.from, to: workflow.to, action: workflow.action,
    reason: reason || workflow.reason, set,
    notification: action === "assign" ? { userId: complaint.citizenId, type: "COMPLAINT_ACCEPTED", message: `Complaint ${complaint.complaintCode} has been accepted for action.` }
      : action === "progress" || action === "resume" ? { userId: complaint.citizenId, type: "COMPLAINT_STATUS_UPDATED", message: `Work on complaint ${complaint.complaintCode} is in progress.` }
        : null
  });
}

async function rejectComplaint({ complaintId, actor, reason }) {
  const complaint = await Complaint.findOne({ _id: complaintId, status: "UNDER_REVIEW", assignedAdminId: actor._id })
    .select("_id status assignedAdminId complaintCode citizenId").lean();
  if (!complaint) throw workflowError(409, "Only the admin reviewing this complaint can reject it. Refresh the page and check its current status.");
  await recordAndTransition({
    complaint, actor, from: "UNDER_REVIEW", to: "REJECTED", action: "COMPLAINT_REJECTED",
    reason,
    set: { status: "REJECTED", rejectionReason: reason },
    notification: { userId: complaint.citizenId, type: "COMPLAINT_REJECTED", message: `Complaint ${complaint.complaintCode} was rejected. Sign in to review the recorded reason.` }
  });
}

async function resolveComplaint({ complaintId, actor, note, photo, client = {} }) {
  const complaint = await Complaint.findOne({ _id: complaintId, status: "IN_PROGRESS", assignedAdminId: actor._id })
    .select("_id status assignedAdminId complaintCode citizenId location beforeImage inProgressAt resolutionRound updatedAt").lean();
  if (!complaint) throw workflowError(409, "Only the assigned admin can submit resolution evidence for an in-progress complaint.");

  let stored;
  try {
    stored = await processAndStore({ file: photo, kind: "AFTER", user: actor, complaint, client });
  } catch (error) {
    if (error.code === "PHOTO_CHECK_FAILED" || error.code === "GEOTAG_MISSING" || error.status === 400) {
      const failedChecks = (error.checks || [{ name: error.code || "photo_upload", passed: false, detail: error.message }]).filter(item => !item.passed);
      await AuditLog.create({
        actorId: actor._id,
        actorRole: actor.role,
        action: "RESOLVE_BLOCKED",
        targetType: "COMPLAINT",
        targetId: complaint._id,
        details: { complaintCode: complaint.complaintCode, failedChecks: failedChecks.map(item => ({ name: item.name, detail: item.detail })) }
      });
    }
    throw error;
  }
  const now = new Date();
  const deadline = new Date(now.getTime() + feedbackWindowMs());
  const resolutionRound = (Number(complaint.resolutionRound) || 0) + 1;
  await recordAndTransition({
    complaint, actor, from: "IN_PROGRESS", to: "RESOLVED_PENDING_VERIFICATION",
    action: "RESOLUTION_EVIDENCE_SUBMITTED", reason: note,
    set: { status: "RESOLVED_PENDING_VERIFICATION", resolutionNote: note, afterImage: stored.evidence, feedbackDeadline: deadline, resolutionRound, closureConfirmedBy: [] },
    notification: { userId: complaint.citizenId, type: "RESOLUTION_READY", message: `Resolution evidence is ready for complaint ${complaint.complaintCode}. Please review it and provide feedback.` }
  });
}

async function recordAndTransition({ complaint, actor, from, to, action, reason, set, notification }) {
  const updated = await Complaint.updateOne({ _id: complaint._id, status: from, assignedAdminId: complaint.assignedAdminId }, { $set: set }, { runValidators: true });
  if (updated.modifiedCount !== 1) throw workflowError(409, "The complaint changed while you were working. Refresh the page and try again.");

  // History and audit entries are written after the state change and are never removed to simulate rollback.
  const round = set.resolutionRound || complaint.resolutionRound || undefined;
  await StatusHistory.create({ complaintId: complaint._id, fromStatus: from, toStatus: to, changedBy: actor._id, reason, ...(round ? { round } : {}) });
  await AuditLog.create({ actorId: actor._id, actorRole: actor.role, action, targetType: "COMPLAINT", targetId: complaint._id, details: { fromStatus: from, toStatus: to, reason, ...(round ? { round } : {}) } });
  const notificationRecord = notification
    ? await Notification.create({ ...notification, complaintId: complaint._id, deliveryStatus: "IN_APP" })
    : null;
  if (notificationRecord) await sendNotificationEmail(notificationRecord._id);
  publish("complaint:changed", { complaintId: String(complaint._id), status: to }, {
    userIds: [complaint.citizenId, complaint.assignedAdminId].filter(Boolean),
    roles: ["ADMIN", "SUPERVISOR"], public: true
  });
  return notificationRecord;
}

function workflowError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function feedbackWindowMs() {
  const days = Number(process.env.FEEDBACK_WINDOW_DAYS);
  const configuredDays = Number.isFinite(days) && days > 0 && days <= 30 ? days : 7;
  return configuredDays * 24 * 60 * 60 * 1000;
}

module.exports = { performAdminAction, rejectComplaint, resolveComplaint, workflowError, feedbackWindowMs };
