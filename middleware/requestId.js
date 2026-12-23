// FILE: middleware/requestId.js
// ROLE: Assigns a unique identifier to each request for safe error and support logging.
// USED BY: app.js and middleware/errorHandler.js.

const crypto = require("crypto");

function requestId(req, res, next) {
  req.requestId = crypto.randomUUID();
  res.setHeader("X-Request-Id", req.requestId);
  next();
}

module.exports = { requestId };
