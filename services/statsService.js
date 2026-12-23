// FILE: services/statsService.js
// ROLE: Calculates aggregate statistics shown on the public landing page.

const { Complaint } = require("../models/Complaint");

async function getPublicStats() {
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
  return { total, verified, open, averageDays: average.length ? Number(average[0].days.toFixed(1)) : 0 };
}

module.exports = { getPublicStats };
