// FILE: routes/api.js
// ROLE: Supplies minimal role-scoped data for live page updates and polling fallback.

const express = require("express");
const { databaseReadiness } = require("../config/db");
const { Complaint, STATUSES } = require("../models/Complaint");
const Notification = require("../models/Notification");
const AuditLog = require("../models/AuditLog");
const { getPublicStats } = require("../services/statsService");
const { createRateLimit } = require("../middleware/rateLimit");

const router = express.Router();

const summaryRateLimit = createRateLimit({ windowMs: 60 * 1000, max: 120, key: req => `${req.ip}:live-summary` });

router.get("/api/live/summary", summaryRateLimit, async (req, res, next) => {
  if (!databaseReadiness().connected) return res.status(503).json({ error: "Live data is temporarily unavailable." });
  try {
    const summary = { stats: await getPublicStats() };
    if (!req.user) return res.json(summary);

    summary.role = req.user.role;
    summary.notifications = { unreadCount: await Notification.countDocuments({ userId: req.user._id, readAt: null }) };
    if (req.user.role === "ADMIN") {
      const requested = String(req.query.status || "");
      const selectedStatus = STATUSES.includes(requested) || requested === "OVERDUE" ? requested : "";
      const activeStatuses = ["SUBMITTED", "UNDER_REVIEW", "ASSIGNED", "IN_PROGRESS", "RESOLVED_PENDING_VERIFICATION", "REOPENED"];
      const query = selectedStatus === "OVERDUE"
        ? { status: "RESOLVED_PENDING_VERIFICATION", feedbackDeadline: { $lt: new Date() } }
        : selectedStatus ? { status: selectedStatus } : { status: { $in: activeStatuses } };
      const [complaints, statusCounts, overdueCount] = await Promise.all([
        Complaint.find(query).populate("citizenId", "name").populate("assignedAdminId", "name").sort({ createdAt: 1 }).limit(100)
          .select("complaintCode title category status createdAt assignedAdminId citizenId filedOnBehalf intakeVerified intakeCheckCount").lean(),
        Complaint.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
        Complaint.countDocuments({ status: "RESOLVED_PENDING_VERIFICATION", feedbackDeadline: { $lt: new Date() } })
      ]);
      const counts = Object.fromEntries(statusCounts.map(item => [item._id, item.count]));
      summary.admin = {
        selectedStatus,
        complaints,
        counts: Object.fromEntries([...activeStatuses, "OVERDUE"].map(status => [status, status === "OVERDUE" ? overdueCount : counts[status] || 0]))
      };
    }
    if (req.user.role === "SUPERVISOR") {
      const oversightStatuses = ["DISPUTED", "ESCALATED", "CLOSED_UNCONFIRMED", "REJECTED"];
      const [counts, complaints] = await Promise.all([
        Complaint.aggregate([{ $match: { status: { $in: oversightStatuses } } }, { $group: { _id: "$status", count: { $sum: 1 } } }]),
        Complaint.find({ status: { $in: oversightStatuses } }).populate("citizenId", "name").populate("assignedAdminId", "name")
          .sort({ updatedAt: -1 }).limit(100).select("complaintCode title status updatedAt citizenId assignedAdminId").lean()
      ]);
      summary.supervisor = { counts: Object.fromEntries(counts.map(item => [item._id, item.count])), complaints };
      summary.auditFlags = await AuditLog.find({ action: { $in: ["RESOLVE_BLOCKED", "VOLUNTEER_INTAKE_BLOCKED", "VOLUNTEER_FIX_CHECK_BLOCKED"] } })
        .populate("actorId", "name role").sort({ createdAt: -1 }).limit(20).lean();
    }
    if (["CITIZEN", "VOLUNTEER"].includes(req.user.role)) {
      summary.citizen = {
        complaints: await Complaint.find({ citizenId: req.user._id }).sort({ createdAt: -1 }).limit(100)
          .select("complaintCode title category addressText status createdAt").lean()
      };
    }
    return res.json(summary);
  } catch (error) { next(error); }
});

module.exports = router;
