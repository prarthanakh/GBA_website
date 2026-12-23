// FILE: middleware/auth.js
// ROLE: Loads the session user and enforces signed-in and role-specific route access.
// USED BY: Protected routes.

const { User } = require("../models/User");

async function attachCurrentUser(req, res, next) {
  res.locals.currentUser = null;
  if (!req.session.userId) return next();
  try {
    const user = await User.findById(req.session.userId)
      .select("name email role isActive volunteerStatus volunteerDecisionReason phone volunteerArea")
      .lean();
    if (!user || !user.isActive) {
      req.session.destroy(() => {});
      return next();
    }
    req.user = user;
    res.locals.currentUser = user;
    next();
  } catch (error) {
    next(error);
  }
}

function requireAuth(req, res, next) {
  if (!req.user) return res.redirect("/login");
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.redirect("/login");
    if (!roles.includes(req.user.role)) return res.status(403).render("errors/403");
    next();
  };
}

module.exports = { attachCurrentUser, requireAuth, requireRole };
