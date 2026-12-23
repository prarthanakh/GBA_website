const express = require("express");
const mongoose = require("mongoose");
const { requireAuth } = require("../middleware/auth");
const { verifyCsrf } = require("../middleware/csrf");
const Notification = require("../models/Notification");
const { publish } = require("../services/realtimeService");

const router = express.Router();

router.get("/notifications", requireAuth, async (req, res, next) => {
  try {
    const notifications = await Notification.find({ userId: req.user._id }).populate("complaintId", "complaintCode").sort({ createdAt: -1 }).limit(100).lean();
    res.render("notifications/list", { title: "Notifications", notifications });
  } catch (error) { next(error); }
});

router.post("/notifications/:id/read", requireAuth, verifyCsrf, async (req, res, next) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).render("errors/404");
  try {
    const updated = await Notification.updateOne({ _id: req.params.id, userId: req.user._id, readAt: null }, { $set: { readAt: new Date() } });
    if (updated.modifiedCount) publish("notification:read", { unreadCountChanged: true }, { userIds: [req.user._id] });
    res.redirect("/notifications");
  } catch (error) { next(error); }
});

module.exports = router;
