const nodemailer = require("nodemailer");
const Notification = require("../models/Notification");
const { publish } = require("./realtimeService");

let transporter;

function mailConfiguration() {
  const { MAIL_HOST, MAIL_PORT, MAIL_USER, MAIL_PASS, MAIL_FROM } = process.env;
  if (!MAIL_HOST || !MAIL_PORT || !MAIL_USER || !MAIL_PASS || !MAIL_FROM) return null;
  const port = Number(MAIL_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host: MAIL_HOST, port, secure: port === 465, auth: { user: MAIL_USER, pass: MAIL_PASS }, from: MAIL_FROM };
}

function getTransport(config) {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: config.auth,
      connectionTimeout: 5000,
      greetingTimeout: 5000,
      socketTimeout: 10000
    });
  }
  return transporter;
}

async function sendNotificationEmail(notificationId) {
  try {
    const notification = await Notification.findById(notificationId).populate("userId", "email name").lean();
    if (!notification || notification.emailStatus === "SENT") return;
    const recipientId = notification.userId && notification.userId._id ? notification.userId._id : notification.userId;
    if (recipientId) publish("notification", { unreadCountChanged: true, complaintId: notification.complaintId }, { userIds: [recipientId] });
    const config = mailConfiguration();
    if (!config) {
      await Notification.updateOne({ _id: notification._id, emailStatus: { $ne: "SENT" } }, { $set: { emailStatus: "NOT_CONFIGURED" } });
      return;
    }
    if (!notification.userId || !notification.userId.email) {
      await Notification.updateOne({ _id: notification._id }, { $set: { emailStatus: "FAILED" } });
      console.error(`Email skipped for notification ${notification._id}: recipient has no email address.`);
      return;
    }

    const claim = await Notification.updateOne(
      { _id: notification._id, emailStatus: { $in: ["NOT_CONFIGURED", "PENDING", "FAILED", null] }, emailAttempts: { $in: [notification.emailAttempts || 0, null] } },
      { $set: { emailStatus: "PENDING", lastEmailAttemptAt: new Date() }, $inc: { emailAttempts: 1 } }
    );
    if (claim.modifiedCount !== 1) return;

    try {
      const baseUrl = String(process.env.BASE_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, "");
      const complaintPath = notification.complaintId ? `/complaints/${notification.complaintId}` : "/notifications";
      await getTransport(config).sendMail({
        from: config.from,
        to: notification.userId.email,
        subject: "GBA Civic Complaint System update",
        text: `${notification.message}\n\nView the update: ${baseUrl}${complaintPath}\n\nThis is an academic prototype, not an official GBA service.`,
        html: `<p>${escapeHtml(notification.message)}</p><p><a href="${escapeHtml(`${baseUrl}${complaintPath}`)}">View the update</a></p><p>This is an academic prototype, not an official GBA service.</p>`
      });
      await Notification.updateOne({ _id: notification._id, emailStatus: "PENDING" }, { $set: { emailStatus: "SENT" } });
    } catch (error) {
      await Notification.updateOne({ _id: notification._id, emailStatus: "PENDING" }, { $set: { emailStatus: "FAILED" } });
      console.error(`Email delivery failed for notification ${notification._id}: ${error.code || "SMTP error"}`);
    }
  } catch (error) {
    console.error(`Could not process email notification ${notificationId}: ${error.code || error.name || "database error"}`);
  }
}

async function retryFailedEmails() {
  if (!mailConfiguration()) return 0;
  const items = await Notification.find({ emailStatus: "FAILED", emailAttempts: { $lt: 5 } }).select("_id").sort({ lastEmailAttemptAt: 1 }).limit(50).lean();
  await Promise.all(items.map(item => sendNotificationEmail(item._id)));
  return items.length;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

module.exports = { sendNotificationEmail, retryFailedEmails, mailConfiguration };
