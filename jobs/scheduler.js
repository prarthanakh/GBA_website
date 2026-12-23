const cron = require("node-cron");
const { runAutoCloseJob } = require("./autoClose");
const { retryFailedEmails } = require("../services/notificationService");

let started = false;

function startScheduledJobs() {
  if (started) return;
  started = true;

  const configuredSchedule = process.env.AUTO_CLOSE_CRON || "0 * * * *";
  const autoCloseSchedule = cron.validate(configuredSchedule) ? configuredSchedule : "0 * * * *";
  if (autoCloseSchedule !== configuredSchedule) console.error("Invalid AUTO_CLOSE_CRON; using hourly auto-close schedule.");

  cron.schedule(autoCloseSchedule, () => {
    runAutoCloseJob().then(result => {
      if (result.closed || result.recovered) console.log("Auto-close job completed:", result);
    }).catch(error => console.error("Auto-close job failed:", error.message));
  }, { noOverlap: true });

  cron.schedule("*/15 * * * *", () => {
    retryFailedEmails().then(count => {
      if (count) console.log(`Retried ${count} failed notification email(s).`);
    }).catch(error => console.error("Notification email retry failed:", error.message));
  }, { noOverlap: true });

  runAutoCloseJob().then(result => {
    if (result.closed || result.recovered) console.log("Startup auto-close job completed:", result);
  }).catch(error => console.error("Startup auto-close job failed:", error.message));
}

module.exports = { startScheduledJobs };
