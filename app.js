// FILE: app.js
// ROLE: Configures the Express application, shared middleware, routes and safe error pages.
// USED BY: server.js and application tests.

const path = require("path");
const express = require("express");
const session = require("express-session");
const crypto = require("crypto");
const { env } = require("./config/env");
const { databaseReadiness } = require("./config/db");
const { MongoSessionStore } = require("./config/mongoSessionStore");
const { requestId } = require("./middleware/requestId");
const { errorHandler } = require("./middleware/errorHandler");
const { Complaint } = require("./models/Complaint");
const photoRoutes = require("./routes/photos");
const authRoutes = require("./routes/auth");
const complaintRoutes = require("./routes/complaints");
const adminRoutes = require("./routes/admin");
const notificationRoutes = require("./routes/notifications");
const supervisorRoutes = require("./routes/supervisor");
const volunteerRoutes = require("./routes/volunteer");
const eventsRoutes = require("./routes/events");
const apiRoutes = require("./routes/api");
const { attachCurrentUser } = require("./middleware/auth");
const security = require("./middleware/security");
const { createRateLimit } = require("./middleware/rateLimit");

const app = express();
app.set("trust proxy", 1);
app.use(requestId);
app.use(security);
app.use((req, res, next) => {
  res.locals.currentPath = req.path;
  res.locals.demoMode = process.env.DEMO_MODE === "true";
  next();
});
app.locals.escapeHtml = require("ejs").escapeXML;

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.locals.maxUploadMb = env.maxUploadMb;

const developmentSessionTtlMs = 30 * 24 * 60 * 60 * 1000;
const productionSessionTtlMs = 8 * 60 * 60 * 1000;
const sessionTtlMs = env.nodeEnv === "production" ? productionSessionTtlMs : developmentSessionTtlMs;
const sessionStore = env.nodeEnv === "test"
  ? new session.MemoryStore()
  : new MongoSessionStore({ ttlMs: sessionTtlMs });

app.use(session({
  name: "gba.sid",
  secret: env.sessionSecret,
  store: sessionStore,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: env.nodeEnv === "production",
    sameSite: "lax",
    maxAge: sessionTtlMs
  }
}));
app.use((req, res, next) => {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString("hex");
  res.locals.csrfToken = req.session.csrfToken;
  res.locals.notice = req.session.notice || null;
  delete req.session.notice;
  next();
});
app.use(attachCurrentUser);
app.use((req, res, next) => {
  res.locals.currentUser = req.user || null;
  next();
});

app.use(express.urlencoded({ extended: false, limit: "32kb", parameterLimit: 50 }));
app.use(express.json({ limit: "32kb", strict: true }));
const writeRateLimit = createRateLimit({ windowMs: 15 * 60 * 1000, max: 120, key: req => `${req.ip}:writes` });
app.use((req, res, next) => req.method === "POST" ? writeRateLimit(req, res, next) : next());
app.use(express.static(path.join(__dirname, "public")));
app.use(photoRoutes);
app.use(eventsRoutes);
app.use(apiRoutes);

app.get("/", async (req, res) => {
  const stats = { total: null, verified: null, open: null, averageDays: null };
  if (databaseReadiness().connected) {
    try {
      const excludedStatuses = ["CLOSED_VERIFIED", "CLOSED_UNCONFIRMED", "REJECTED"];
      const [total, verified, open, average] = await Promise.all([
        Complaint.countDocuments({}),
        Complaint.countDocuments({ status: "CLOSED_VERIFIED" }),
        Complaint.countDocuments({ status: { $nin: excludedStatuses } }),
        Complaint.aggregate([
          { $match: { closedAt: { $ne: null }, createdAt: { $ne: null } } },
          { $group: { _id: null, days: { $avg: { $divide: [{ $subtract: ["$closedAt", "$createdAt"] }, 86400000] } } } }
        ])
      ]);
      stats.total = total;
      stats.verified = verified;
      stats.open = open;
      stats.averageDays = average.length ? Number(average[0].days.toFixed(1)) : 0;
    } catch (error) {
      console.warn(`[${req.requestId}] Public landing statistics are temporarily unavailable: ${error.message}`);
    }
  }
  res.render("landing", { stats });
});

app.use(authRoutes);
app.use(adminRoutes);
app.use(notificationRoutes);
app.use(supervisorRoutes);
app.use(volunteerRoutes);
app.use(complaintRoutes);

app.get("/health", (req, res) => {
  const database = databaseReadiness();
  const status = database.connected ? 200 : 503;
  res.status(status).json({ status: database.connected ? "ok" : "unavailable", database: database.state, requestId: req.requestId });
});

app.use((req, res) => {
  res.status(404).render("errors/404");
});

app.use((err, req, res, next) => {
  errorHandler(err, req, res, next);
});

module.exports = app;
