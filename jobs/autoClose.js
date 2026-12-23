const { Complaint } = require("../models/Complaint");
const StatusHistory = require("../models/StatusHistory");
const AuditLog = require("../models/AuditLog");
const Notification = require("../models/Notification");
const { sendNotificationEmail } = require("../services/notificationService");

const STATUS_PENDING = "RESOLVED_PENDING_VERIFICATION";
const STATUS_CLOSED = "CLOSED_UNCONFIRMED";
const CLOSURE_LABEL = "CITIZEN_UNCONFIRMED";
const REQUIRED_AFTER_CHECKS = ["image_type", "geotag_present", "camera_only", "near_complaint", "fresh_capture", "not_reused", "accuracy_ok"];

async function runAutoCloseJob(now = new Date()) {
  const due = await Complaint.find({ status: STATUS_PENDING, feedbackDeadline: { $lte: now } })
    .select("_id complaintCode citizenId assignedAdminId status feedbackDeadline afterImage resolutionRound")
    .sort({ feedbackDeadline: 1 }).limit(200).lean();
  let closed = 0;
  let recovered = 0;

  for (const complaint of due) {
    if (!evidenceChecksPassed(complaint.afterImage)) continue;
    const changed = await Complaint.updateOne({
      _id: complaint._id,
      status: STATUS_PENDING,
      feedbackDeadline: { $lte: now },
      "afterImage.imageHash": complaint.afterImage.imageHash,
      "afterImage.checks.0": { $exists: true },
      "afterImage.checks": { $not: { $elemMatch: { passed: { $ne: true } } } }
    }, {
      $set: { status: STATUS_CLOSED, closureLabel: CLOSURE_LABEL, closureConfirmedBy: [], closedAt: now, autoCloseProcessedAt: null }
    });
    if (!changed.modifiedCount) continue;
    await completeAutoCloseEffects(complaint, now);
    closed += 1;
  }

  // A previous run may have closed the case but failed before writing all side effects.
  const unfinished = await Complaint.find({ status: STATUS_CLOSED, closureLabel: CLOSURE_LABEL, autoCloseProcessedAt: null })
    .select("_id complaintCode citizenId assignedAdminId status feedbackDeadline afterImage resolutionRound")
    .sort({ closedAt: 1 }).limit(200).lean();
  for (const complaint of unfinished) {
    await completeAutoCloseEffects(complaint, now);
    recovered += 1;
  }

  return { closed, recovered };
}

async function completeAutoCloseEffects(complaint, now) {
  const eventKey = `auto-close:${complaint._id}`;
  const round = Math.max(1, Number(complaint.resolutionRound) || 1);
  const reason = "Citizen did not respond before the seven-day feedback deadline; evidence checks passed";
  await StatusHistory.updateOne({ eventKey }, {
    $setOnInsert: { eventKey, complaintId: complaint._id, fromStatus: STATUS_PENDING, toStatus: STATUS_CLOSED, changedBy: null, reason, round }
  }, { upsert: true });
  await AuditLog.updateOne({ eventKey }, {
    $setOnInsert: {
      eventKey, actorId: null, actorRole: "SYSTEM", action: "COMPLAINT_AUTO_CLOSED_UNCONFIRMED",
      targetType: "COMPLAINT", targetId: complaint._id,
      details: { fromStatus: STATUS_PENDING, toStatus: STATUS_CLOSED, reason, feedbackDeadline: complaint.feedbackDeadline, round }
    }
  }, { upsert: true });
  const dedupeKey = eventKey;
  await Notification.updateOne({ dedupeKey }, {
    $setOnInsert: {
      dedupeKey, userId: complaint.citizenId, complaintId: complaint._id,
      type: "COMPLAINT_CLOSED_UNCONFIRMED",
      message: `Complaint ${complaint.complaintCode} was closed as unconfirmed because no feedback was received within seven days.`,
      deliveryStatus: "IN_APP", emailStatus: "NOT_CONFIGURED"
    }
  }, { upsert: true });
  const notification = await Notification.findOne({ dedupeKey }).select("_id").lean();
  if (notification) await sendNotificationEmail(notification._id);
  await Complaint.updateOne({ _id: complaint._id, status: STATUS_CLOSED, closureLabel: CLOSURE_LABEL, autoCloseProcessedAt: null }, { $set: { autoCloseProcessedAt: now } });
}

function evidenceChecksPassed(evidence) {
  if (!evidence || !Array.isArray(evidence.checks) || !evidence.checks.length || !evidence.checks.every(check => check.passed === true)) return false;
  const names = new Set(evidence.checks.map(check => check.name));
  return REQUIRED_AFTER_CHECKS.every(name => names.has(name));
}

module.exports = { runAutoCloseJob, evidenceChecksPassed, completeAutoCloseEffects };
