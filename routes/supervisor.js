const express = require("express");
const mongoose = require("mongoose");
const { requireRole } = require("../middleware/auth");
const { verifyCsrf } = require("../middleware/csrf");
const { Complaint } = require("../models/Complaint");
const StatusHistory = require("../models/StatusHistory");
const Verification = require("../models/Verification");
const IntakeCheck = require("../models/IntakeCheck");
const AuditLog = require("../models/AuditLog");
const Notification = require("../models/Notification");
const { User } = require("../models/User");
const { decideDispute, reverseRejection, reassignComplaint, createAdmin, deactivateAdmin, runDemoAutoClose } = require("../services/supervisorService");

const router = express.Router();
const supervisorOnly = requireRole("SUPERVISOR");
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
router.use("/supervisor", supervisorOnly);

router.get("/supervisor/dashboard", async (req, res, next) => {
  try {
    const [complaints, activity, admins, statusCounts, adminMetrics, auditFlags] = await Promise.all([
      Complaint.find({ status: { $in: ["DISPUTED", "ESCALATED", "CLOSED_UNCONFIRMED", "REJECTED"] } })
        .populate("citizenId", "name").populate("assignedAdminId", "name").sort({ updatedAt: -1 }).limit(100).lean(),
      AuditLog.find({ $or: [{ actorRole: "ADMIN" }, { action: { $regex: "^SUPERVISOR_" } }] })
        .populate("actorId", "name role").sort({ createdAt: -1 }).limit(40).lean(),
      User.find({ role: "ADMIN" }).select("name email isActive createdAt").sort({ isActive: -1, name: 1 }).lean(),
      Complaint.aggregate([{ $match: { status: { $in: ["DISPUTED", "ESCALATED", "CLOSED_UNCONFIRMED", "REJECTED"] } } }, { $group: { _id: "$status", count: { $sum: 1 } } }]),
      Complaint.aggregate([
        { $match: { assignedAdminId: { $ne: null } } },
        { $group: {
          _id: "$assignedAdminId",
          assigned: { $sum: 1 },
          completed: { $sum: { $cond: [{ $in: ["$status", ["CLOSED_VERIFIED", "CLOSED_UNCONFIRMED"]] }, 1, 0] } },
          disputed: { $sum: { $cond: [{ $in: ["$status", ["DISPUTED", "ESCALATED"]] }, 1, 0] } }
        } }
      ]),
      AuditLog.find({ action: { $in: ["RESOLVE_BLOCKED", "VOLUNTEER_INTAKE_BLOCKED", "VOLUNTEER_FIX_CHECK_BLOCKED"] } })
        .populate("actorId", "name role").sort({ createdAt: -1 }).limit(20).lean()
    ]);
    const statusCountsByKey = Object.fromEntries(statusCounts.map(item => [item._id, item.count]));
    const counts = {
      disputed: statusCountsByKey.DISPUTED || 0,
      escalated: statusCountsByKey.ESCALATED || 0,
      audit: statusCountsByKey.CLOSED_UNCONFIRMED || 0,
      rejected: statusCountsByKey.REJECTED || 0
    };
    const metricsByAdmin = new Map(adminMetrics.map(item => [String(item._id), item]));
    const adminPerformance = admins.map(admin => ({ admin, ...(metricsByAdmin.get(String(admin._id)) || { assigned: 0, completed: 0, disputed: 0 }) }));
    res.render("supervisor/dashboard", { title: "Supervisor oversight", complaints, activity, admins, counts, adminPerformance, auditFlags, demoMode: process.env.DEMO_MODE === "true" });
  } catch (error) { next(error); }
});

router.get("/supervisor/audit", async (req, res, next) => {
  try {
    const actors = await User.find({ role: { $in: ["ADMIN", "SUPERVISOR", "VOLUNTEER"] } }).select("name role").sort({ name: 1 }).lean();
    const actionOptions = await AuditLog.distinct("action");
    const filters = {
      actor: mongoose.isValidObjectId(req.query.actor) ? String(req.query.actor) : "",
      action: actionOptions.includes(String(req.query.action || "")) ? String(req.query.action) : "",
      from: validDateInput(req.query.from) ? String(req.query.from) : "",
      to: validDateInput(req.query.to) ? String(req.query.to) : ""
    };
    const query = {};
    if (filters.actor) query.actorId = filters.actor;
    if (filters.action) query.action = filters.action;
    if (filters.from || filters.to) {
      query.createdAt = {};
      if (filters.from) query.createdAt.$gte = new Date(`${filters.from}T00:00:00.000Z`);
      if (filters.to) query.createdAt.$lt = new Date(new Date(`${filters.to}T00:00:00.000Z`).getTime() + 86400000);
    }
    const entries = await AuditLog.find(query).populate("actorId", "name role").sort({ createdAt: -1 }).limit(200).lean();
    res.render("supervisor/audit", { title: "Audit log", actors, actionOptions: actionOptions.sort(), filters, entries });
  } catch (error) { next(error); }
});

router.post("/supervisor/demo/run-auto-close", verifyCsrf, async (req, res, next) => {
  if (process.env.DEMO_MODE !== "true") return res.status(404).render("errors/404");
  try {
    const result = await runDemoAutoClose({ supervisor: req.user });
    req.session.notice = `Auto-close demo run finished: ${result.closed} case(s) closed and ${result.recovered} incomplete side effect(s) recovered. The run is in the audit log.`;
    res.redirect("/supervisor/dashboard");
  } catch (error) { handleError(error, req, res, next); }
});

router.get("/supervisor/complaints/:id/review", async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).render("errors/404");
  try {
    const complaint = await Complaint.findById(req.params.id).populate("citizenId", "name").populate("assignedAdminId", "name").lean();
    if (!complaint) return res.status(404).render("errors/404");
    const [history, verifications, intakeChecks, audit, activeAdmins] = await Promise.all([
      StatusHistory.find({ complaintId: complaint._id }).populate("changedBy", "name role").sort({ createdAt: 1 }).lean(),
      Verification.find({ complaintId: complaint._id }).populate("verifierId", "name role").sort({ createdAt: 1 }).lean(),
      IntakeCheck.find({ complaintId: complaint._id }).populate("volunteerId", "name").populate("duplicateOf", "complaintCode").sort({ createdAt: 1 }).lean(),
      AuditLog.find({ targetType: "COMPLAINT", targetId: complaint._id }).populate("actorId", "name role").sort({ createdAt: -1 }).lean(),
      User.find({ role: "ADMIN", isActive: true }).select("name email").sort({ name: 1 }).lean()
    ]);
    res.render("supervisor/review", { title: `Review ${complaint.complaintCode}`, complaint, history, verifications, intakeChecks, audit, activeAdmins });
  } catch (error) { next(error); }
});

router.post("/supervisor/complaints/:id/decision", verifyCsrf, async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).render("errors/404");
  const decision = String(req.body.decision || "");
  const reason = String(req.body.reason || "").trim();
  if (!(["REOPEN", "CLOSE"].includes(decision)) || reason.length < 10 || reason.length > 500) {
    return res.status(400).render("errors/409", { message: "Choose reopen or close and provide a reason of 10–500 characters." });
  }
  try {
    await decideDispute({ complaintId: req.params.id, supervisor: req.user, decision, reason });
    req.session.notice = decision === "REOPEN" ? "Complaint reopened. The prior history is preserved." : "Complaint closed as unconfirmed after supervisor review.";
    res.redirect(`/supervisor/complaints/${req.params.id}/review`);
  } catch (error) { handleError(error, req, res, next); }
});

router.post("/supervisor/complaints/:id/reverse-rejection", verifyCsrf, async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).render("errors/404");
  const reason = String(req.body.reason || "").trim();
  if (reason.length < 10 || reason.length > 500) return res.status(400).render("errors/409", { message: "Provide a reason of 10–500 characters." });
  try {
    await reverseRejection({ complaintId: req.params.id, supervisor: req.user, reason });
    req.session.notice = "The rejection was reversed and the complaint was reopened.";
    res.redirect(`/supervisor/complaints/${req.params.id}/review`);
  } catch (error) { handleError(error, req, res, next); }
});

router.post("/supervisor/complaints/:id/reassign", verifyCsrf, async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.id) || !mongoose.isValidObjectId(req.body.adminId)) return res.status(404).render("errors/404");
  const reason = String(req.body.reason || "").trim();
  if (reason.length < 10 || reason.length > 500) return res.status(400).render("errors/409", { message: "Provide a reassignment reason of 10–500 characters." });
  try {
    await reassignComplaint({ complaintId: req.params.id, supervisor: req.user, adminId: req.body.adminId, reason });
    req.session.notice = "Complaint reassigned. The decision is recorded in the audit trail.";
    res.redirect(`/supervisor/complaints/${req.params.id}/review`);
  } catch (error) { handleError(error, req, res, next); }
});

router.post("/supervisor/admins", verifyCsrf, async (req, res, next) => {
  const name = String(req.body.name || "").trim();
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  if (name.length < 2 || name.length > 80 || !EMAIL_RE.test(email) || email.length > 254 || password.length < 10 || Buffer.byteLength(password, "utf8") > 72) {
    return res.status(400).render("errors/409", { message: "Enter a valid name and email, and a password with at least 10 characters and no more than 72 bytes." });
  }
  try {
    const admin = await createAdmin({ supervisor: req.user, name, email, password });
    req.session.notice = `Admin account created for ${admin.email}.`;
    res.redirect("/supervisor/dashboard");
  } catch (error) {
    if (error.code === 11000) return res.status(409).render("errors/409", { message: "An account with that email already exists." });
    handleError(error, req, res, next);
  }
});

router.post("/supervisor/admins/:id/deactivate", verifyCsrf, async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).render("errors/404");
  try {
    const admin = await deactivateAdmin({ supervisor: req.user, adminId: req.params.id });
    req.session.notice = `Admin account ${admin.email} has been deactivated.`;
    res.redirect("/supervisor/dashboard");
  } catch (error) { handleError(error, req, res, next); }
});

function handleError(error, req, res, next) {
  if (error.status) return res.status(error.status).render("errors/409", { message: error.message });
  next(error);
}

function validDateInput(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

module.exports = router;
