const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const { Complaint } = require("../models/Complaint");
const { User } = require("../models/User");
const StatusHistory = require("../models/StatusHistory");
const AuditLog = require("../models/AuditLog");
const Notification = require("../models/Notification");
const { sendNotificationEmail } = require("./notificationService");
const { runAutoCloseJob } = require("../jobs/autoClose");
const { publish } = require("./realtimeService");

async function decideDispute({ complaintId, supervisor, decision, reason }) {
  const fromStatuses = ["DISPUTED", "ESCALATED"];
  const toStatus = decision === "REOPEN" ? "REOPENED" : decision === "CLOSE" ? "CLOSED_UNCONFIRMED" : null;
  if (!toStatus) throw operationError(400, "Choose reopen or close after review.");
  const complaint = await Complaint.findOne({ _id: complaintId, status: { $in: fromStatuses } }).select("_id status citizenId assignedAdminId complaintCode resolutionRound").lean();
  if (!complaint) throw operationError(409, "This complaint is no longer awaiting a supervisor decision.");

  const set = toStatus === "REOPENED"
    ? { status: toStatus, closureLabel: null, closureConfirmedBy: [], closedAt: null, feedbackDeadline: null }
    : { status: toStatus, closureLabel: "SUPERVISOR_REVIEWED", closureConfirmedBy: [], closedAt: new Date(), feedbackDeadline: null };
  const recipients = [complaint.citizenId, ...(toStatus === "REOPENED" && complaint.assignedAdminId ? [complaint.assignedAdminId] : [])];
  const message = toStatus === "REOPENED"
    ? `Complaint ${complaint.complaintCode} was reopened by a supervisor for further work.`
    : `Complaint ${complaint.complaintCode} was closed as unconfirmed after supervisor review.`;
  await recordAndUpdate({ complaint, actor: supervisor, toStatus, action: `SUPERVISOR_${decision}_COMPLAINT`, reason, set, recipients, message, type: "SUPERVISOR_DECISION" });
}

async function reverseRejection({ complaintId, supervisor, reason }) {
  const complaint = await Complaint.findOne({ _id: complaintId, status: "REJECTED" }).select("_id status citizenId assignedAdminId complaintCode resolutionRound").lean();
  if (!complaint) throw operationError(409, "Only a rejected complaint can be reopened through rejection review.");
  const message = `The rejection of complaint ${complaint.complaintCode} was reversed by a supervisor. The complaint is reopened for action.`;
  await recordAndUpdate({
    complaint,
    actor: supervisor,
    toStatus: "REOPENED",
    action: "SUPERVISOR_REVERSED_REJECTION",
    reason,
    set: { status: "REOPENED", rejectionReason: null, closureLabel: null, closureConfirmedBy: [], closedAt: null, feedbackDeadline: null },
    recipients: [complaint.citizenId, ...(complaint.assignedAdminId ? [complaint.assignedAdminId] : [])],
    message,
    type: "REJECTION_REVERSED"
  });
}

async function reassignComplaint({ complaintId, supervisor, adminId, reason }) {
  const admin = await User.findOne({ _id: adminId, role: "ADMIN", isActive: true }).select("_id name").lean();
  if (!admin) throw operationError(404, "Choose an active admin account.");
  const complaint = await Complaint.findOne({
    _id: complaintId,
    status: { $in: ["UNDER_REVIEW", "ASSIGNED", "IN_PROGRESS", "RESOLVED_PENDING_VERIFICATION", "REOPENED"] }
  }).select("_id status assignedAdminId complaintCode").lean();
  if (!complaint) throw operationError(409, "This complaint cannot be reassigned in its current status.");
  if (String(complaint.assignedAdminId || "") === String(admin._id)) throw operationError(400, "This admin is already assigned to the complaint.");

  const audit = await AuditLog.create({
    actorId: supervisor._id,
    actorRole: supervisor.role,
    action: "SUPERVISOR_REASSIGNED_COMPLAINT",
    targetType: "COMPLAINT",
    targetId: complaint._id,
    details: { fromAdminId: complaint.assignedAdminId, toAdminId: admin._id, reason }
  });
  let notification;
  try {
    notification = await Notification.create({
      userId: admin._id,
      complaintId: complaint._id,
      type: "COMPLAINT_ASSIGNED_BY_SUPERVISOR",
      message: `Complaint ${complaint.complaintCode} was assigned to you by a supervisor. The reason is recorded in the audit trail.`,
      deliveryStatus: "IN_APP"
    });
    const result = await Complaint.updateOne({ _id: complaint._id, status: complaint.status, assignedAdminId: complaint.assignedAdminId }, { $set: { assignedAdminId: admin._id } });
    if (result.modifiedCount !== 1) throw operationError(409, "The complaint changed before reassignment could be saved.");
    await sendNotificationEmail(notification._id);
  } catch (error) {
    await Promise.allSettled([AuditLog.deleteOne({ _id: audit._id }), ...(notification ? [Notification.deleteOne({ _id: notification._id })] : [])]);
    throw error;
  }
  publish("complaint:changed", { complaintId: String(complaint._id), assignedAdminId: String(admin._id) }, { roles: ["ADMIN", "SUPERVISOR"] });
}

async function recordAndUpdate({ complaint, actor, toStatus, action, reason, set, recipients, message, type }) {
  const result = await Complaint.updateOne({ _id: complaint._id, status: complaint.status }, { $set: set }, { runValidators: true });
  if (result.modifiedCount !== 1) throw operationError(409, "The complaint changed before the supervisor decision could be saved.");
  const round = complaint.resolutionRound || undefined;
  await StatusHistory.create({ complaintId: complaint._id, fromStatus: complaint.status, toStatus, changedBy: actor._id, reason, ...(round ? { round } : {}) });
  await AuditLog.create({ actorId: actor._id, actorRole: actor.role, action, targetType: "COMPLAINT", targetId: complaint._id, details: { fromStatus: complaint.status, toStatus, reason, ...(round ? { round } : {}) } });
  const notifications = await Notification.insertMany([...new Set(recipients.map(String))].map(userId => ({ userId, complaintId: complaint._id, type, message, deliveryStatus: "IN_APP" })));
  await Promise.all(notifications.map(item => sendNotificationEmail(item._id)));
  publish("complaint:changed", { complaintId: String(complaint._id), status: toStatus }, {
    userIds: [complaint.citizenId, complaint.assignedAdminId].filter(Boolean), roles: ["ADMIN", "SUPERVISOR"], public: true
  });
}

async function createAdmin({ supervisor, name, email, password }) {
  const passwordHash = await bcrypt.hash(password, 12);
  const adminId = new mongoose.Types.ObjectId();
  const admin = await User.create({ _id: adminId, name, email, passwordHash, role: "ADMIN", isActive: true });
  try {
    await AuditLog.create({ actorId: supervisor._id, actorRole: supervisor.role, action: "ADMIN_ACCOUNT_CREATED", targetType: "USER", targetId: admin._id, details: { role: "ADMIN", email: admin.email } });
  } catch (error) {
    await User.updateOne({ _id: admin._id }, { $set: { isActive: false } });
    throw error;
  }
  publish("admin:changed", { adminId: String(admin._id) }, { roles: ["SUPERVISOR"] });
  return admin;
}

async function deactivateAdmin({ supervisor, adminId }) {
  const admin = await User.findOne({ _id: adminId, role: "ADMIN", isActive: true }).select("_id email name").lean();
  if (!admin) throw operationError(404, "Active admin account not found.");
  const activeCount = await User.countDocuments({ role: "ADMIN", isActive: true });
  if (activeCount <= 1) throw operationError(409, "Keep at least one active admin account.");
  const activeAssignments = await Complaint.countDocuments({
    assignedAdminId: admin._id,
    status: { $in: ["UNDER_REVIEW", "ASSIGNED", "IN_PROGRESS", "RESOLVED_PENDING_VERIFICATION", "REOPENED"] }
  });
  if (activeAssignments) throw operationError(409, "Reassign this admin's active complaints before deactivating the account.");

  const audit = await AuditLog.create({ actorId: supervisor._id, actorRole: supervisor.role, action: "ADMIN_ACCOUNT_DEACTIVATED", targetType: "USER", targetId: admin._id, details: { email: admin.email } });
  const result = await User.updateOne({ _id: admin._id, role: "ADMIN", isActive: true }, { $set: { isActive: false } });
  if (result.modifiedCount !== 1) {
    await AuditLog.deleteOne({ _id: audit._id });
    throw operationError(409, "The admin account changed before it could be deactivated.");
  }
  publish("admin:changed", { adminId: String(admin._id), isActive: false }, { roles: ["SUPERVISOR"] });
  return admin;
}

async function runDemoAutoClose({ supervisor }) {
  if (process.env.DEMO_MODE !== "true") throw operationError(404, "Demo controls are disabled.");
  const result = await runAutoCloseJob();
  await AuditLog.create({
    actorId: supervisor._id,
    actorRole: supervisor.role,
    action: "DEMO_JOB_RUN",
    targetType: "JOB",
    targetId: supervisor._id,
    details: { job: "AUTO_CLOSE", closed: result.closed, recovered: result.recovered }
  });
  publish("demo:auto-close", result, { roles: ["SUPERVISOR"] });
  return result;
}

function operationError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

module.exports = { decideDispute, reverseRejection, reassignComplaint, createAdmin, deactivateAdmin, runDemoAutoClose, operationError };
