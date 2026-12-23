const crypto = require("crypto");

function verifyCsrf(req, res, next) {
  const submitted = req.body && req.body._csrf;
  const expected = req.session && req.session.csrfToken;
  if (typeof submitted !== "string" || typeof expected !== "string" || submitted.length !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(submitted), Buffer.from(expected))) {
    return res.status(403).render("errors/403", { message: "Your form expired. Please go back and try again." });
  }
  next();
}

module.exports = { verifyCsrf };
