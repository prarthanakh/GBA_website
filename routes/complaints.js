// FILE: routes/complaints.js
// ROLE: Handles complaint reporting, citizen views, feedback and photo access.
// USED BY: app.js.

const express = require("express");
const mongoose = require("mongoose");
const { verifyCsrf } = require("../middleware/csrf");
const { requireRole } = require("../middleware/auth");
const { handleComplaintUpload } = require("../middleware/complaintUpload");
const { Complaint, CATEGORIES } = require("../models/Complaint");
const StatusHistory = require("../models/StatusHistory");
const Verification = require("../models/Verification");
const IntakeCheck = require("../models/IntakeCheck");
const { createComplaint } = require("../services/complaintService");
const { submitCitizenFeedback } = require("../services/feedbackService");

const router = express.Router();
const reporterOnly = requireRole("CITIZEN", "VOLUNTEER");
const feedbackReporter = requireRole("CITIZEN", "VOLUNTEER");

router.get("/complaints/new", reporterOnly, (req, res) => {
  res.render("complaints/new", { title: "Report an issue", error: null, values: {}, categories: CATEGORIES, useMap: true, useCamera: true, maxUploadMb: req.app.locals.maxUploadMb, onBehalf: false });
});

// Multer must parse multipart fields before the CSRF token can be checked.
router.post("/complaints", reporterOnly, handleComplaintUpload, verifyCsrf, async (req, res, next) => {
  const fields = {
    category: String(req.body.category || ""),
    title: String(req.body.title || "").trim(),
    description: String(req.body.description || "").trim(),
    addressText: String(req.body.addressText || "").trim()
  };
  const onBehalf = req.user.role === "VOLUNTEER" && req.body.fileOnBehalf === "yes";
  const onBehalfContact = onBehalf ? {
    name: String(req.body.residentName || "").trim(),
    phone: String(req.body.residentPhone || "").trim()
  } : null;
  const values = {
    ...fields,
    latitude: req.body.latitude,
    longitude: req.body.longitude,
    accuracyM: req.body.accuracyM,
    photoLatitude: req.body.photoLatitude,
    photoLongitude: req.body.photoLongitude,
    photoAccuracyM: req.body.photoAccuracyM,
    capturedAt: req.body.capturedAt,
    captureMethod: req.body.captureMethod,
    onBehalf,
    residentName: onBehalfContact ? onBehalfContact.name : "",
    residentPhone: onBehalfContact ? onBehalfContact.phone : "",
    onBehalfConsent: req.body.onBehalfConsent
  };
  const lat = Number(req.body.latitude);
  const lng = Number(req.body.longitude);
  const validCoordinates = req.body.latitude !== "" && req.body.longitude !== "" && Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
  const validText = fields.title.length >= 5 && fields.title.length <= 120 && fields.description.length >= 20 && fields.description.length <= 5000 && fields.addressText.length >= 5 && fields.addressText.length <= 300;
  const validResident = !onBehalf || (onBehalfContact.name.length >= 2 && onBehalfContact.name.length <= 80 && onBehalfContact.phone.length >= 7 && onBehalfContact.phone.length <= 30 && req.body.onBehalfConsent === "yes");
  if (!CATEGORIES.includes(fields.category) || !validText || !validCoordinates || !req.file || !validResident) {
    return res.status(400).render("complaints/new", {
      title: "Report an issue",
      error: !validCoordinates ? "Choose the issue location on the map." : !req.file ? "Please attach a photo of the issue." : !validText ? "Check the title, description and address lengths." : !validResident ? "For assisted filing, enter the resident's name and phone number and record their consent." : "Choose a valid issue category.",
      values, categories: CATEGORIES, useMap: true, useCamera: true, maxUploadMb: req.app.locals.maxUploadMb, onBehalf: req.user.role === "VOLUNTEER"
    });
  }
  try {
    const client = {
      photoLat: req.body.photoLatitude,
      photoLng: req.body.photoLongitude,
      photoAccuracyM: req.body.photoAccuracyM,
      capturedAt: req.body.capturedAt,
      captureMethod: req.body.captureMethod
    };
    const complaint = await createComplaint({ citizen: req.user, fields, photo: req.file, coordinates: [lng, lat], client, onBehalfContact });
    req.session.notice = `Complaint ${complaint.complaintCode} was submitted.`;
    res.redirect(`/complaints/${complaint.id}`);
  } catch (error) {
    if (error.status === 400) return res.status(400).render("complaints/new", { title: "Report an issue", error: error.message, values, categories: CATEGORIES, useMap: true, useCamera: true, maxUploadMb: req.app.locals.maxUploadMb, onBehalf: req.user.role === "VOLUNTEER" });
    next(error);
  }
});

router.get("/citizen/complaints", reporterOnly, async (req, res, next) => {
  try {
    const complaints = await Complaint.find({ citizenId: req.user._id }).sort({ createdAt: -1 }).lean();
    res.render("complaints/list", { title: "My complaints", complaints });
  } catch (error) { next(error); }
});

router.post("/complaints/:id/feedback", feedbackReporter, verifyCsrf, async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).render("errors/404");
  const decision = String(req.body.decision || "");
  const note = String(req.body.note || "").trim();
  if (!["FIXED", "NOT_FIXED"].includes(decision)) return res.status(400).render("errors/409", { message: "Choose Fixed or Not fixed." });
  if (note.length > 400 || (decision === "NOT_FIXED" && note.length < 10)) return res.status(400).render("errors/409", { message: "For a not-fixed report, describe what remains unresolved in 10–400 characters." });
  try {
    const result = await submitCitizenFeedback({ complaintId: req.params.id, citizen: req.user, decision, note });
    req.session.notice = result.outcome === "CLOSE"
      ? `Your confirmation was recorded in resolution round ${result.round}.`
      : result.outcome === "DISPUTE"
        ? `Your not-fixed report was recorded for round ${result.round} and sent for supervisor review.`
        : `Your feedback was recorded for resolution round ${result.round}.`;
    res.redirect(`/complaints/${req.params.id}`);
  } catch (error) {
    if (error.status) return res.status(error.status).render("errors/409", { message: error.message });
    next(error);
  }
});

router.get("/complaints/:id", async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).render("errors/404");
    const complaint = await Complaint.findById(req.params.id).populate("citizenId", "name").lean();
    if (!complaint) return res.status(404).render("errors/404");
    const staff = req.user && ["ADMIN", "SUPERVISOR"].includes(req.user.role);
    const isOwner = req.user && ["CITIZEN", "VOLUNTEER"].includes(req.user.role) && complaint.citizenId && String(complaint.citizenId._id) === String(req.user._id);
    if (!isOwner && !staff) return res.status(403).render("errors/403");
    const history = await StatusHistory.find({ complaintId: complaint._id }).populate("changedBy", "name role").sort({ createdAt: 1 }).lean();
    const verifications = await Verification.find({ complaintId: complaint._id }).populate("verifierId", "name role").sort({ createdAt: 1 }).lean();
    const intakeChecks = await IntakeCheck.find({ complaintId: complaint._id }).populate("volunteerId", "name").populate("duplicateOf", "complaintCode").sort({ createdAt: 1 }).lean();
    const currentResolutionRound = Math.max(Number(complaint.resolutionRound) || 0, complaint.status === "RESOLVED_PENDING_VERIFICATION" ? 1 : 0);
    const citizenFeedback = verifications.some(item =>
      String(item.verifierId && item.verifierId._id) === String(complaint.citizenId && complaint.citizenId._id) &&
      Number(item.round || 1) === currentResolutionRound
    );
    const canOwnerFeedback = req.user && (req.user.role === "CITIZEN" ||
      (req.user.role === "VOLUNTEER" && complaint.filedOnBehalf && String(complaint.filedById) === String(req.user._id)));
    const useCamera = req.user && req.user.role === "ADMIN" && complaint.status === "IN_PROGRESS" && String(complaint.assignedAdminId || "") === String(req.user._id);
    res.render("complaints/detail", { title: complaint.complaintCode, complaint, history, verifications, intakeChecks, citizenFeedback, canOwnerFeedback, currentResolutionRound, maxUploadMb: req.app.locals.maxUploadMb, useCamera });
  } catch (error) { next(error); }
});

module.exports = router;
