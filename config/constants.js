// FILE: config/constants.js
// ROLE: Keeps the portal's shared roles, statuses, categories and geographic rules in one place.
// USED BY: Models, services and routes.

const ROLES = Object.freeze(["CITIZEN", "VOLUNTEER", "ADMIN", "SUPERVISOR"]);
const STATUSES = Object.freeze([
  "SUBMITTED", "UNDER_REVIEW", "REJECTED", "ASSIGNED", "IN_PROGRESS",
  "RESOLVED_PENDING_VERIFICATION", "DISPUTED", "CLOSED_VERIFIED",
  "CLOSED_UNCONFIRMED", "REOPENED", "ESCALATED"
]);
const CATEGORIES = Object.freeze(["ROADS", "WASTE", "STREETLIGHT", "WATER", "DRAINAGE", "OTHER"]);
const REJECTION_CODES = Object.freeze([
  "DUPLICATE", "OUT_OF_AREA", "INSUFFICIENT_INFO", "NOT_CIVIC_ISSUE", "ALREADY_FIXED"
]);

// Approximate Bengaluru service boundary; final boundary data is outside this prototype's scope.
const GBA_BOUNDS = Object.freeze({ minLatitude: 12.70, maxLatitude: 13.30, minLongitude: 77.30, maxLongitude: 77.90 });
const EVIDENCE_THRESHOLDS = Object.freeze({ maxDistanceMeters: 100, maxPhotoAgeMinutes: 5, maxAccuracyMeters: 100, maxStoredBytes: 400 * 1024, photoReuseHamming: 3 });
const WORKFLOW_DAYS = Object.freeze({ autoClose: 7, assignedSla: 7, reminder: 4 });
const TRUST_LABELS = Object.freeze({
  citizen: "Confirmed by citizen",
  volunteer: "Confirmed on site by volunteer",
  citizenAndVolunteer: "Confirmed by citizen and volunteer",
  neighbours: "Confirmed by nearby residents",
  supervisor: "Closed after supervisor review",
  autoClosed: "Auto-closed, no response"
});

module.exports = {
  ROLES, STATUSES, CATEGORIES, REJECTION_CODES, GBA_BOUNDS,
  EVIDENCE_THRESHOLDS, WORKFLOW_DAYS, TRUST_LABELS
};
