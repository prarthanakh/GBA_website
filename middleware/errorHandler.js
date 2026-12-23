// FILE: middleware/errorHandler.js
// ROLE: Converts known application and database errors into safe, friendly responses.
// USED BY: app.js.

function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);

  const requestId = req.requestId || "unknown";
  const status = statusFor(error);
  const code = error.code ? ` code=${String(error.code).replace(/[^a-zA-Z0-9_.-]/g, "")}` : "";
  console.error(`[${requestId}] ${error.name || "Error"}${code}`);

  if (req.accepts("html")) {
    const view = status === 503 ? "errors/503" : status === 413 ? "errors/413" : status === 429 ? "errors/429" : status === 404 ? "errors/404" : status === 409 ? "errors/409" : status === 400 ? "errors/400" : "errors/500";
    return res.status(status).render(view, { requestId });
  }

  return res.status(status).json({ error: status === 503 ? "Service temporarily unavailable" : "The request could not be completed", requestId });
}

function statusFor(error) {
  if (error.status === 503 || error.name === "MongoNetworkError" || error.name === "MongoServerSelectionError") return 503;
  if (error.status === 413 || error.type === "entity.too.large") return 413;
  if (error.status === 429) return 429;
  if (error.status === 409 || error.code === 11000) return 409;
  if (error.type === "entity.parse.failed") return 400;
  if (error.status === 400 || error.name === "ValidationError" || error.name === "CastError" || error.name === "MulterError") return 400;
  if (Number.isInteger(error.status) && error.status >= 400 && error.status < 600) return error.status;
  return 500;
}

module.exports = { errorHandler, statusFor };
