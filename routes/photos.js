// FILE: routes/photos.js
// ROLE: Serves a stored complaint photo only to people permitted to view its complaint.
// USED BY: app.js.

const express = require("express");
const mongoose = require("mongoose");
const { requireAuth } = require("../middleware/auth");
const { Complaint } = require("../models/Complaint");
const Photo = require("../models/Photo");

const router = express.Router();

router.get("/photos/:id", requireAuth, async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).render("errors/404");
    const photo = await Photo.findById(req.params.id).select("+data").lean();
    if (!photo || !photo.complaintId) return res.status(404).render("errors/404");

    const complaint = await Complaint.findById(photo.complaintId).select("citizenId").lean();
    if (!complaint) return res.status(404).render("errors/404");
    const isOwner = ["CITIZEN", "VOLUNTEER"].includes(req.user.role) && String(complaint.citizenId) === String(req.user._id);
    const isStaff = ["ADMIN", "SUPERVISOR"].includes(req.user.role);
    if (!isOwner && !isStaff) return res.status(403).render("errors/403");

    res.type(photo.contentType)
      .set("Cache-Control", "private, no-store")
      .set("X-Content-Type-Options", "nosniff")
      .send(photo.data);
  } catch (error) {
    next(error);
  }
});

module.exports = router;
