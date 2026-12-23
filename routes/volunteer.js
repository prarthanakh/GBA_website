// FILE: routes/volunteer.js
// ROLE: Provides volunteer applications, nearby tasks, on-site checks and assisted filing.
// USED BY: app.js.

const express = require("express");
const mongoose = require("mongoose");
const { requireAuth, requireRole } = require("../middleware/auth");
const { verifyCsrf } = require("../middleware/csrf");
const { uploadPhoto } = require("../middleware/complaintUpload");
const { User } = require("../models/User");
const { CATEGORIES } = require("../models/Complaint");
const { createComplaint } = require("../services/complaintService");
const {
  applyForVolunteer, VolunteerError, getNearbyTasks, loadVolunteerComplaint,
  submitIntakeCheck, submitFixCheck
} = require("../services/volunteerService");

const router = express.Router();
const volunteerOnly = requireRole("VOLUNTEER");

router.get("/volunteer/apply", requireRole("CITIZEN"), (req, res) => {
  res.render("auth/volunteer-apply", {
    title: "Become a volunteer",
    error: null,
    values: { phone: req.user.phone || "", area: req.user.volunteerArea || "" },
    volunteerStatus: req.user.volunteerStatus || "NONE",
    decisionReason: req.user.volunteerDecisionReason || ""
  });
});

router.post("/volunteer/apply", requireRole("CITIZEN"), verifyCsrf, async (req, res, next) => {
  const values = { phone: String(req.body.phone || ""), area: String(req.body.area || "") };
  try {
    await applyForVolunteer({
      applicant: req.user,
      phone: values.phone,
      area: values.area,
      latitude: req.body.latitude,
      longitude: req.body.longitude,
      agrees: req.body.agrees === "yes"
    });
    req.session.notice = "Your volunteer application was submitted for staff review.";
    res.redirect("/dashboard");
  } catch (error) {
    if (!(error instanceof VolunteerError)) return next(error);
    const user = await User.findById(req.user._id).select("volunteerStatus volunteerDecisionReason").lean();
    res.status(error.status).render("auth/volunteer-apply", {
      title: "Become a volunteer", error: error.message, values,
      volunteerStatus: user ? user.volunteerStatus : "NONE",
      decisionReason: user ? user.volunteerDecisionReason : ""
    });
  }
});

router.get("/volunteer/dashboard", requireAuth, volunteerOnly, async (req, res, next) => {
  try {
    const nearby = await getNearbyTasks({ volunteer: req.user, latitude: req.query.lat, longitude: req.query.lng });
    res.render("volunteer/dashboard", { title: "Volunteer dashboard", ...nearby, error: null, useLeaflet: true });
  } catch (error) {
    if (!(error instanceof VolunteerError)) return next(error);
    res.status(error.status).render("volunteer/dashboard", {
      title: "Volunteer dashboard", origin: null, tasks: [], maxDistanceMeters: 5000,
      error: error.message, useLeaflet: true
    });
  }
});

router.get("/api/volunteer/nearby", requireAuth, volunteerOnly, async (req, res, next) => {
  try {
    const nearby = await getNearbyTasks({ volunteer: req.user, latitude: req.query.lat, longitude: req.query.lng });
    res.json(nearby);
  } catch (error) { next(error); }
});

router.get("/volunteer/complaints/:id/check", requireAuth, volunteerOnly, async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).render("errors/404");
  try {
    const complaint = await loadTaskForCheck(req.params.id, req.user);
    const kind = complaint.status === "SUBMITTED" ? "INTAKE" : "FIXCHECK";
    res.render("volunteer/check", { title: kind === "INTAKE" ? "Complaint intake check" : "On-site fix check", complaint, kind, error: null, values: {}, failedChecks: [], useCamera: true, maxUploadMb: req.app.locals.maxUploadMb });
  } catch (error) { renderTaskError(error, res, next); }
});

router.post("/volunteer/complaints/:id/intake", requireAuth, volunteerOnly, parseVolunteerPhoto, verifyCsrf, async (req, res, next) => {
  const values = { result: req.body.result, note: req.body.note, duplicateCode: req.body.duplicateCode, ...photoValues(req.body) };
  try {
    const result = await submitIntakeCheck({
      complaintId: req.params.id,
      volunteer: req.user,
      result: String(req.body.result || ""),
      note: String(req.body.note || ""),
      duplicateCode: req.body.duplicateCode,
      photo: req.file,
      client: photoClient(req.body)
    });
    req.session.notice = `Your ${result.result.toLowerCase().replaceAll("_", " ")} intake check was recorded ${Math.round(result.distanceM)} metres from the complaint.`;
    res.redirect("/volunteer/dashboard");
  } catch (error) { renderCheckError(error, req, res, next, "INTAKE", values); }
});

router.post("/volunteer/complaints/:id/fixcheck", requireAuth, volunteerOnly, parseVolunteerPhoto, verifyCsrf, async (req, res, next) => {
  const values = { decision: req.body.decision, note: req.body.note, ...photoValues(req.body) };
  try {
    const result = await submitFixCheck({
      complaintId: req.params.id,
      volunteer: req.user,
      decision: String(req.body.decision || ""),
      note: String(req.body.note || ""),
      photo: req.file,
      client: photoClient(req.body)
    });
    req.session.notice = result.outcome === "CLOSE"
      ? `Your fix check confirmed the complaint in round ${result.round}.`
      : result.outcome === "DISPUTE"
        ? `Your not-fixed report for round ${result.round} was sent to the supervisor. `
        : `Your fix check was recorded for round ${result.round}.`;
    res.redirect("/volunteer/dashboard");
  } catch (error) { renderCheckError(error, req, res, next, "FIXCHECK", values); }
});

router.get("/volunteer/on-behalf", requireAuth, volunteerOnly, (req, res) => {
  res.render("complaints/new", {
    title: "Report for a resident",
    error: null,
    values: { onBehalf: true },
    categories: CATEGORIES,
    useMap: true,
    useCamera: true,
    maxUploadMb: req.app.locals.maxUploadMb,
    onBehalf: true
  });
});

async function loadTaskForCheck(id, volunteer) {
  const possible = await loadVolunteerComplaint(id, volunteer, "SUBMITTED").catch(async error => {
    if (!(error instanceof VolunteerError) || error.status !== 409) throw error;
    return loadVolunteerComplaint(id, volunteer, "RESOLVED_PENDING_VERIFICATION");
  });
  return possible;
}

function parseVolunteerPhoto(req, res, next) {
  uploadPhoto(req, res, error => {
    if (!error) return next();
    const message = error.code === "LIMIT_FILE_SIZE" ? `The photo must be ${req.app.locals.maxUploadMb} MB or smaller.` : error.message;
    res.status(400).render("errors/409", { message });
  });
}

function renderTaskError(error, res, next) {
  if (error instanceof VolunteerError) return res.status(error.status).render("errors/409", { message: error.message });
  next(error);
}

async function renderCheckError(error, req, res, next, kind, values) {
  if (!(error instanceof VolunteerError) && !error.status) return next(error);
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).render("errors/404");
  try {
    const complaint = await loadTaskForCheck(req.params.id, req.user);
    const currentKind = complaint.status === "SUBMITTED" ? "INTAKE" : "FIXCHECK";
    const failedChecks = (error.checks || []).filter(item => !item.passed);
    res.status(error.status || 400).render("volunteer/check", {
      title: currentKind === "INTAKE" ? "Complaint intake check" : "On-site fix check",
      complaint, kind: currentKind, error: error.message, failedChecks, values,
      useCamera: true, maxUploadMb: req.app.locals.maxUploadMb
    });
  } catch (loadError) { renderTaskError(loadError, res, next); }
}

function photoValues(body) {
  return {
    photoLatitude: body.photoLatitude,
    photoLongitude: body.photoLongitude,
    photoAccuracyM: body.photoAccuracyM,
    capturedAt: body.capturedAt,
    captureMethod: body.captureMethod
  };
}

function photoClient(body) {
  return {
    photoLat: body.photoLatitude,
    photoLng: body.photoLongitude,
    photoAccuracyM: body.photoAccuracyM,
    capturedAt: body.capturedAt,
    captureMethod: body.captureMethod
  };
}

module.exports = router;
