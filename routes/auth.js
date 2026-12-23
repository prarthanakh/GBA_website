// FILE: routes/auth.js
// ROLE: Handles citizen registration, login, logout and role-specific dashboard routing.
// USED BY: app.js.

const express = require("express");
const bcrypt = require("bcrypt");
const crypto = require("crypto");
const { User } = require("../models/User");
const { verifyCsrf } = require("../middleware/csrf");
const { loginRateLimit } = require("../middleware/loginRateLimit");
const { requireAuth } = require("../middleware/auth");
const Notification = require("../models/Notification");

const router = express.Router();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BCRYPT_COST = 12;

router.get("/register", (req, res) => {
  if (req.user) return res.redirect("/dashboard");
  res.render("auth/register", { title: "Create account", error: null, values: {} });
});

router.post("/register", verifyCsrf, async (req, res, next) => {
  const values = { name: String(req.body.name || "").trim(), email: String(req.body.email || "").trim().toLowerCase() };
  const password = String(req.body.password || "");
  const passwordBytes = Buffer.byteLength(password, "utf8");
  if (values.name.length < 2 || values.name.length > 80 || !EMAIL_RE.test(values.email) || values.email.length > 254 || password.length < 10 || passwordBytes > 72) {
    return res.status(400).render("auth/register", { title: "Create account", error: "Enter a valid name and email, and a password of at least 10 characters and no more than 72 bytes.", values });
  }
  try {
    const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
    const user = await User.create({ ...values, passwordHash, role: "CITIZEN" });
    await regenerateSession(req);
    req.session.userId = user.id;
    req.session.csrfToken = crypto.randomBytes(32).toString("hex");
    req.session.notice = "Your citizen account is ready.";
    res.redirect("/dashboard");
  } catch (error) {
    if (error.code === 11000) return res.status(409).render("auth/register", { title: "Create account", error: "An account with that email already exists.", values });
    if (error.name === "ValidationError") return res.status(400).render("auth/register", { title: "Create account", error: "Please check the submitted details.", values });
    next(error);
  }
});

router.get("/login", (req, res) => {
  if (req.user) return res.redirect("/dashboard");
  res.render("auth/login", { title: "Sign in", error: null });
});

router.post("/login", verifyCsrf, loginRateLimit, async (req, res, next) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  try {
    const user = EMAIL_RE.test(email) ? await User.findOne({ email }).select("+passwordHash") : null;
    const valid = user && user.isActive && await bcrypt.compare(password, user.passwordHash);
    if (!valid) return res.status(401).render("auth/login", { title: "Sign in", error: "Email or password is incorrect." });
    await regenerateSession(req);
    req.session.userId = user.id;
    req.session.csrfToken = crypto.randomBytes(32).toString("hex");
    req.session.notice = `Welcome back, ${user.name}.`;
    res.redirect("/dashboard");
  } catch (error) {
    next(error);
  }
});

router.post("/logout", requireAuth, verifyCsrf, (req, res, next) => {
  req.session.destroy((error) => {
    if (error) return next(error);
    res.clearCookie("gba.sid", { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" });
    res.redirect("/");
  });
});

router.get("/dashboard", requireAuth, async (req, res, next) => {
  const destinations = {
    VOLUNTEER: "/volunteer/dashboard",
    ADMIN: "/admin/dashboard",
    SUPERVISOR: "/supervisor/dashboard"
  };
  const destination = destinations[req.user.role];
  if (destination) return res.redirect(destination);
  try {
    const unreadNotifications = await Notification.countDocuments({ userId: req.user._id, readAt: null });
    res.render("auth/dashboard", { title: "Dashboard", unreadNotifications });
  } catch (error) { next(error); }
});

function regenerateSession(req) {
  return new Promise((resolve, reject) => req.session.regenerate((error) => error ? reject(error) : resolve()));
}

module.exports = router;
