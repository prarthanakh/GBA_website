// FILE: routes/admin.js
// ROLE: Provides the admin queue and guarded complaint workflow actions.
// USED BY: app.js.

const express = require("express");
const mongoose = require("mongoose");
const { requireRole } = require("../middleware/auth");
const { verifyCsrf } = require("../middleware/csrf");
const { uploadPhoto } = require("../middleware/complaintUpload");
const { Complaint, STATUSES } = require("../models/Complaint");
const { performAdminAction, rejectComplaint, resolveComplaint, workflowError } = require("../services/adminWorkflowService");
const { User } = require("../models/User");
const AuditLog = require("../models/AuditLog");
const { decideVolunteerApplication, VolunteerError } = require("../services/volunteerService");

const router = express.Router();
router.use("/admin", requireRole("ADMIN", "SUPERVISOR"));
const adminOnly = requireRole("ADMIN");

router.get("/admin/dashboard", async (req, res, next) => {
  try {
    const requested = String(req.query.status || "");
    const status = STATUSES.includes(requested) || requested === "OVERDUE" ? requested : "";
    const query = status === "OVERDUE"
      ? { status: "RESOLVED_PENDING_VERIFICATION", feedbackDeadline: { $lt: new Date() } }
      : status ? { status } : { status: { $in: ["SUBMITTED", "UNDER_REVIEW", "ASSIGNED", "IN_PROGRESS", "RESOLVED_PENDING_VERIFICATION", "REOPENED"] } };
    const [complaints, counts, overdueCount] = await Promise.all([
      Complaint.find(query).populate("citizenId", "name").populate("assignedAdminId", "name").sort({ createdAt: 1 }).limit(100).lean(),
      Complaint.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
      Complaint.countDocuments({ status: "RESOLVED_PENDING_VERIFICATION", feedbackDeadline: { $lt: new Date() } })
    ]);
    const countByStatus = Object.fromEntries(counts.map(item => [item._id, item.count]));
    const statuses = ["SUBMITTED", "UNDER_REVIEW", "ASSIGNED", "IN_PROGRESS", "RESOLVED_PENDING_VERIFICATION", "REOPENED"];
    const queueCards = [...statuses.map(key => ({ key, label: key.replaceAll("_", " "), count: countByStatus[key] || 0 })), { key: "OVERDUE", label: "OVERDUE VERIFICATION", count: overdueCount }];
    res.render("admin/dashboard", { title: "Admin complaint queue", complaints, countByStatus, selectedStatus: status, statuses, queueCards });
  } catch (error) { next(error); }
});

router.get("/admin/volunteers", async (req, res, next) => {
  try {
    const [pendingApplications, recentDecisions] = await Promise.all([
      User.find({ volunteerStatus: "PENDING", role: "CITIZEN" }).select("name email phone volunteerArea volunteerHomeLocation volunteerAppliedAt").sort({ volunteerAppliedAt: 1 }).limit(100).lean(),
      User.find({ volunteerStatus: { $in: ["APPROVED", "REJECTED"] } }).select("name email volunteerStatus volunteerDecisionReason updatedAt").sort({ updatedAt: -1 }).limit(20).lean()
    ]);
    res.render("admin/volunteers", { title: "Volunteer applications", pendingApplications, recentDecisions, error: null });
  } catch (error) { next(error); }
});

for (const decision of ["approve", "reject"]) {
  router.post(`/admin/volunteers/:id/${decision}`, verifyCsrf, async (req, res, next) => {
    try {
      await decideVolunteerApplication({
        applicantId: req.params.id,
        actor: req.user,
        decision: decision.toUpperCase(),
        reason: req.body.reason
      });
      req.session.notice = decision === "approve" ? "Volunteer application approved." : "Volunteer application rejected with a reason.";
      res.redirect("/admin/volunteers");
    } catch (error) {
      if (!(error instanceof VolunteerError)) return next(error);
      if (error.status === 404) return res.status(404).render("errors/404");
      const [pendingApplications, recentDecisions] = await Promise.all([
        User.find({ volunteerStatus: "PENDING", role: "CITIZEN" }).select("name email phone volunteerArea volunteerHomeLocation volunteerAppliedAt").sort({ volunteerAppliedAt: 1 }).limit(100).lean(),
        User.find({ volunteerStatus: { $in: ["APPROVED", "REJECTED"] } }).select("name email volunteerStatus volunteerDecisionReason updatedAt").sort({ updatedAt: -1 }).limit(20).lean()
      ]);
      res.status(error.status).render("admin/volunteers", { title: "Volunteer applications", pendingApplications, recentDecisions, error: error.message });
    }
  });
}

for (const action of ["review", "assign", "progress", "resume"]) {
  router.post(`/admin/complaints/:id/${action}`, adminOnly, verifyCsrf, async (req, res, next) => {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).render("errors/404");
    try {
      await performAdminAction({ complaintId: req.params.id, actor: req.user, action });
      req.session.notice = `Complaint ${action === "review" ? "claimed for review" : action === "assign" ? "accepted and assigned to you" : action === "resume" ? "reopened work resumed" : "marked in progress"}.`;
      res.redirect(`/complaints/${req.params.id}`);
    } catch (error) { handleWorkflowError(error, req, res, next, req.params.id); }
  });
}

router.post("/admin/complaints/:id/reject", adminOnly, verifyCsrf, async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).render("errors/404");
  const reason = String(req.body.reason || "").trim();
  if (reason.length < 10 || reason.length > 1000) return res.status(400).render("errors/409", { message: "Provide a rejection reason between 10 and 1000 characters." });
  try {
    await rejectComplaint({ complaintId: req.params.id, actor: req.user, reason });
    req.session.notice = "Complaint rejected. The reason is recorded in its history.";
    res.redirect(`/complaints/${req.params.id}`);
  } catch (error) { handleWorkflowError(error, req, res, next, req.params.id); }
});

router.post("/admin/complaints/:id/resolve", adminOnly, parseResolutionPhoto, verifyCsrf, async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).render("errors/404");
  const note = String(req.body.note || "").trim();
  if (note.length < 10 || note.length > 1000 || !req.file) return res.status(400).render("errors/409", { message: !req.file ? "Attach an after-photo to submit resolution." : "Provide a resolution note between 10 and 1000 characters." });
  try {
    const client = {
      photoLat: req.body.photoLatitude,
      photoLng: req.body.photoLongitude,
      photoAccuracyM: req.body.photoAccuracyM,
      capturedAt: req.body.capturedAt,
      captureMethod: req.body.captureMethod
    };
    await resolveComplaint({ complaintId: req.params.id, actor: req.user, note, photo: req.file, client });
    req.session.notice = "Resolution evidence submitted. The complaint is awaiting verification; it is not closed.";
    res.redirect(`/complaints/${req.params.id}`);
  } catch (error) { handleWorkflowError(error, req, res, next, req.params.id); }
});

function parseResolutionPhoto(req, res, next) {
  uploadPhoto(req, res, error => {
    if (!error) return next();
    const message = error.code === "LIMIT_FILE_SIZE" ? `The after-photo must be ${req.app.locals.maxUploadMb} MB or smaller.` : error.message;
    const finish = () => res.status(400).render("errors/409", { message });
    if (!mongoose.isValidObjectId(req.params.id)) return finish();
    AuditLog.create({
      actorId: req.user._id,
      actorRole: req.user.role,
      action: "RESOLVE_BLOCKED",
      targetType: "COMPLAINT",
      targetId: req.params.id,
      details: { failedChecks: [{ name: "upload", detail: message }] }
    }).then(finish).catch(next);
  });
}

function handleWorkflowError(error, req, res, next, id) {
  if (error.status) {
    const failedChecks = (error.checks || []).filter(item => !item.passed);
    return res.status(error.status).render("errors/409", { message: error.message, failedChecks });
  }
  next(error);
}

module.exports = router;
