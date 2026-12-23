// FILE: routes/events.js
// ROLE: Streams authorized live application updates to browser sessions.

const express = require("express");
const { subscribe } = require("../services/realtimeService");

const router = express.Router();

router.get("/events", (req, res) => {
  res.status(200);
  res.set({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no"
  });
  res.flushHeaders?.();
  const unsubscribe = subscribe(res, req.user || null);
  res.on("close", unsubscribe);
});

module.exports = router;
