// FILE: scripts/seed.js
// ROLE: Creates repeatable, clearly marked classroom demo accounts for each portal role.

require("dotenv").config();
const bcrypt = require("bcrypt");
const mongoose = require("mongoose");
const crypto = require("crypto");
const sharp = require("sharp");
const { connectDatabase } = require("../config/db");
const { User } = require("../models/User");
const { Complaint } = require("../models/Complaint");
const Photo = require("../models/Photo");
const StatusHistory = require("../models/StatusHistory");
const AuditLog = require("../models/AuditLog");

const demoAccounts = [
  { key: "CITIZEN", role: "CITIZEN", name: "Demo Citizen", email: "citizen@demo.gba.test", password: "Citizen@Demo2026", volunteerStatus: "NONE" },
  { key: "CITIZEN2", role: "CITIZEN", name: "Second Demo Citizen", email: "citizen2@demo.gba.test", password: "Citizen@Demo2026", volunteerStatus: "NONE" },
  { key: "VOLUNTEER", role: "VOLUNTEER", name: "Demo Volunteer", email: "volunteer@demo.gba.test", password:" Volunteer@Demo2026", volunteerStatus: "APPROVED" },
  { key: "VOLUNTEER2", role: "CITIZEN", name: "Volunteer Applicant", email: "volunteer2@demo.gba.test", password: "Volunteer@Demo2026", volunteerStatus: "PENDING" },
  { key: "ADMIN", role: "ADMIN", name: "Demo Admin", email: "admin@demo.gba.test", password: "Admin@Demo2026", volunteerStatus: "NONE" },
  { key: "ADMIN2", role: "ADMIN", name: "Second Demo Admin", email: "admin2@demo.gba.test", password: "Admin@Demo2026", volunteerStatus: "NONE" },
  { key: "SUPERVISOR", role: "SUPERVISOR", name: "Demo Supervisor", email: "supervisor@demo.gba.test", password: "Supervisor@Demo2026", volunteerStatus: "NONE" }
];

function configuredAccount(account, env) {
  return {
    ...account,
    name: env[`SEED_${account.key}_NAME`] || account.name,
    email: (env[`SEED_${account.key}_EMAIL`] || account.email).trim().toLowerCase(),
    password: env[`SEED_${account.key}_PASSWORD`] || account.password
  };
}

async function seedDemoAccounts(env = process.env) {
  if (env.SEED_DEMO !== "true") throw new Error("Set SEED_DEMO=true to create classroom demo accounts.");
  for (const rawAccount of demoAccounts) {
    const account = configuredAccount(rawAccount, env);
    if (env.NODE_ENV === "production" && account.password === rawAccount.password) {
      throw new Error(`Production seeding requires a custom SEED_${account.key}_PASSWORD.`);
    }
    if (!account.name.trim() || !account.email || account.password.length < 10 || Buffer.byteLength(account.password, "utf8") > 72) {
      throw new Error(`SEED_${account.key}_NAME, EMAIL and a 10–72 byte PASSWORD are required.`);
    }
    const existing = await User.findOne({ email: account.email }).select("isTestData").lean();
    if (existing && !existing.isTestData) {
      throw new Error(`Refusing to overwrite non-demo account ${account.email}. Choose a different SEED_${account.key}_EMAIL.`);
    }
    const passwordHash = await bcrypt.hash(account.password, 12);
    await User.findOneAndUpdate(
      { email: account.email },
      { $set: {
        name: account.name.trim(),
        passwordHash,
        role: account.role,
        volunteerStatus: account.volunteerStatus,
        isActive: true,
        isTestData: true,
        ...(account.volunteerStatus === "PENDING" ? { phone: "555-0102", volunteerArea: "Jayanagar", volunteerAppliedAt: new Date() } : {})
      } },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    );
    console.log(`Seeded demo ${account.role.toLowerCase()} account: ${account.email}`);
  }
  await seedSampleComplaints(env);
}

const sampleCases = [
  { status: "SUBMITTED", path: ["SUBMITTED"], category: "ROADS", title: "Pothole near park entrance", area: "Cubbon Park", lat: 12.976, lng: 77.599 },
  { status: "SUBMITTED", path: ["SUBMITTED"], category: "WASTE", title: "Overflowing public bin", area: "Indiranagar", lat: 12.978, lng: 77.641 },
  { status: "UNDER_REVIEW", path: ["SUBMITTED", "UNDER_REVIEW"], category: "STREETLIGHT", title: "Streetlight not working", area: "Jayanagar", lat: 12.925, lng: 77.583 },
  { status: "ASSIGNED", path: ["SUBMITTED", "UNDER_REVIEW", "ASSIGNED"], category: "WATER", title: "Water leaking at junction", area: "Malleshwaram", lat: 13.006, lng: 77.568 },
  { status: "IN_PROGRESS", path: ["SUBMITTED", "UNDER_REVIEW", "ASSIGNED", "IN_PROGRESS"], category: "DRAINAGE", title: "Drain cover is damaged", area: "Whitefield", lat: 12.969, lng: 77.75 },
  { status: "RESOLVED_PENDING_VERIFICATION", path: ["SUBMITTED", "UNDER_REVIEW", "ASSIGNED", "IN_PROGRESS", "RESOLVED_PENDING_VERIFICATION"], category: "ROADS", title: "Road surface needs repair", area: "Koramangala", lat: 12.935, lng: 77.615 },
  { status: "RESOLVED_PENDING_VERIFICATION", path: ["SUBMITTED", "UNDER_REVIEW", "ASSIGNED", "IN_PROGRESS", "RESOLVED_PENDING_VERIFICATION"], category: "WASTE", title: "Waste left beside collection point", area: "Yelahanka", lat: 13.1, lng: 77.596, expired: true },
  { status: "DISPUTED", path: ["SUBMITTED", "UNDER_REVIEW", "ASSIGNED", "IN_PROGRESS", "RESOLVED_PENDING_VERIFICATION", "DISPUTED"], category: "WATER", title: "Water supply issue continues", area: "Rajajinagar", lat: 12.99, lng: 77.552 },
  { status: "REJECTED", path: ["SUBMITTED", "UNDER_REVIEW", "REJECTED"], category: "OTHER", title: "Request needs more details", area: "HSR Layout", lat: 12.912, lng: 77.638 },
  { status: "CLOSED_VERIFIED", path: ["SUBMITTED", "UNDER_REVIEW", "ASSIGNED", "IN_PROGRESS", "RESOLVED_PENDING_VERIFICATION", "CLOSED_VERIFIED"], category: "STREETLIGHT", title: "Dark stretch near bus stop", area: "Banashankari", lat: 12.925, lng: 77.565 },
  { status: "CLOSED_UNCONFIRMED", path: ["SUBMITTED", "UNDER_REVIEW", "ASSIGNED", "IN_PROGRESS", "RESOLVED_PENDING_VERIFICATION", "CLOSED_UNCONFIRMED"], category: "DRAINAGE", title: "Blocked storm water drain", area: "Jayanagar", lat: 12.918, lng: 77.582 },
  { status: "REOPENED", path: ["SUBMITTED", "UNDER_REVIEW", "ASSIGNED", "IN_PROGRESS", "RESOLVED_PENDING_VERIFICATION", "DISPUTED", "REOPENED"], category: "ROADS", title: "Repair needs another inspection", area: "Koramangala", lat: 12.941, lng: 77.62 }
];

async function createSampleImage(area) {
  const safeArea = area.replace(/[<&>]/g, "");
  const svg = `<svg width="900" height="600" xmlns="http://www.w3.org/2000/svg"><rect width="900" height="600" fill="#dce4ec"/><path d="M0 420 L900 280 L900 600 L0 600Z" fill="#687789"/><rect x="54" y="50" width="792" height="126" rx="8" fill="#0A2A4D"/><text x="450" y="104" text-anchor="middle" font-family="sans-serif" font-size="34" fill="white">SAMPLE PHOTO · TEST DATA</text><text x="450" y="151" text-anchor="middle" font-family="sans-serif" font-size="26" fill="white">${safeArea}</text></svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 78 }).toBuffer();
}

async function seedSampleComplaints(env) {
  const accounts = await Promise.all(demoAccounts.map(async account => {
    const configured = configuredAccount(account, env);
    return User.findOne({ email: configured.email }).lean();
  }));
  const byEmail = new Map(accounts.filter(Boolean).map(account => [account.email, account]));
  const citizen = byEmail.get(configuredAccount(demoAccounts[0], env).email);
  const admin = byEmail.get(configuredAccount(demoAccounts[4], env).email);
  const supervisor = byEmail.get(configuredAccount(demoAccounts[6], env).email);
  if (!citizen || !admin || !supervisor) throw new Error("Demo citizen, admin and supervisor accounts are required for sample complaints.");

  for (let index = 0; index < sampleCases.length; index += 1) {
    const sample = sampleCases[index];
    const complaintCode = `GBA-DEMO-${String(index + 1).padStart(3, "0")}`;
    const image = await createSampleImage(sample.area);
    const sha256 = crypto.createHash("sha256").update(image).digest("hex");
    const photo = await Photo.findOneAndUpdate(
      { kind: "BEFORE", isTestData: true, "geo.lat": sample.lat, "geo.lng": sample.lng },
      { $setOnInsert: {
        kind: "BEFORE", uploadedBy: citizen._id, contentType: "image/jpeg", data: image,
        sizeBytes: image.length, width: 900, height: 600, sha256, dHash: "0123456789abcdef",
        geo: { lat: sample.lat, lng: sample.lng, accuracyM: 20 }, geoSource: null,
        capturedAt: new Date(), exifGps: false, isTestData: true
      } },
      { upsert: true, new: true, runValidators: true }
    );
    const hasAfterPhoto = sample.path.includes("RESOLVED_PENDING_VERIFICATION");
    const afterPhoto = hasAfterPhoto ? await Photo.findOneAndUpdate(
      { kind: "AFTER", isTestData: true, "geo.lat": sample.lat, "geo.lng": sample.lng },
      { $setOnInsert: {
        kind: "AFTER", uploadedBy: admin._id, contentType: "image/jpeg", data: image,
        sizeBytes: image.length, width: 900, height: 600, sha256, dHash: "0123456789abcdef",
        geo: { lat: sample.lat, lng: sample.lng, accuracyM: 20 }, geoSource: null,
        capturedAt: new Date(), exifGps: false, isTestData: true
      } },
      { upsert: true, new: true, runValidators: true }
    ) : null;
    const createdAt = new Date(Date.now() - (index + 1) * 3600000);
    const evidence = {
      photoId: photo._id,
      url: `/photos/${photo._id}`,
      uploadedBy: citizen._id,
      uploadedAt: createdAt,
      reportedCoordinates: [sample.lng, sample.lat],
      geoSource: null,
      accuracyM: 20,
      capturedAt: createdAt,
      imageHash: sha256,
      dHash: "0123456789abcdef",
      checks: ["image_type", "geotag_present", "camera_only", "near_complaint", "fresh_capture", "not_reused", "accuracy_ok"]
        .map(name => ({ name, passed: true, detail: "Generated test sample; not a real evidence check", checkedAt: createdAt }))
    };
    const feedbackDeadline = sample.expired ? new Date(Date.now() - 3600000) : new Date(Date.now() + 7 * 86400000);
    const closedAt = ["CLOSED_VERIFIED", "CLOSED_UNCONFIRMED"].includes(sample.status) ? createdAt : null;
    const complaint = await Complaint.findOneAndUpdate(
      { complaintCode },
      { $set: {
        complaintCode, citizenId: citizen._id, filedById: citizen._id, filedOnBehalf: false,
        category: sample.category, title: sample.title,
        description: `Seeded classroom test case for ${sample.category.toLowerCase()} work around ${sample.area}. This is generated demo data, not a real civic report.`,
        addressText: `${sample.area}, Bengaluru (approximate demo location)`,
        location: { type: "Point", coordinates: [sample.lng, sample.lat] }, locationAccuracyM: 20,
        geoSource: null, beforeImage: evidence,
        afterImage: afterPhoto ? { ...evidence, photoId: afterPhoto._id, url: `/photos/${afterPhoto._id}`, uploadedBy: admin._id, uploadedAt: createdAt } : null,
        assignedAdminId: sample.path.includes("ASSIGNED") ? admin._id : null,
        status: sample.status, rejectionReason: sample.status === "REJECTED" ? "This generated example needs more location details before it can be reviewed." : null,
        resolutionNote: sample.path.includes("RESOLVED_PENDING_VERIFICATION") ? "Generated sample resolution for workflow demonstration." : null,
        feedbackDeadline: sample.path.includes("RESOLVED_PENDING_VERIFICATION") ? feedbackDeadline : null,
        closedAt, closureLabel: sample.status === "CLOSED_VERIFIED" ? "Confirmed by citizen" : sample.status === "CLOSED_UNCONFIRMED" ? "Auto-closed, no response" : null,
        isTestData: true
      } },
      { upsert: true, new: true, runValidators: true }
    );
    await Photo.updateOne({ _id: photo._id, complaintId: null }, { $set: { complaintId: complaint._id } });
    if (afterPhoto) await Photo.updateOne({ _id: afterPhoto._id, complaintId: null }, { $set: { complaintId: complaint._id } });

    let fromStatus = null;
    for (let step = 0; step < sample.path.length; step += 1) {
      const toStatus = sample.path[step];
      const eventKey = `demo:${complaintCode}:history:${step}`;
      await StatusHistory.findOneAndUpdate({ eventKey }, { $setOnInsert: {
        complaintId: complaint._id, fromStatus, toStatus,
        changedBy: step === 0 ? citizen._id : admin._id,
        reason: step === 0 ? "Seeded classroom test report" : `Seeded demo workflow step: ${toStatus.replaceAll("_", " ").toLowerCase()}`,
        eventKey, isTestData: true
      } }, { upsert: true, new: true, runValidators: true });
      fromStatus = toStatus;
    }
    await AuditLog.findOneAndUpdate({ eventKey: `demo:${complaintCode}:audit` }, { $setOnInsert: {
      actorId: supervisor._id, actorRole: "SUPERVISOR", action: "DEMO_COMPLAINT_SEEDED",
      targetType: "COMPLAINT", targetId: complaint._id,
      details: { complaintCode, isGeneratedSample: true }, eventKey: `demo:${complaintCode}:audit`, isTestData: true
    } }, { upsert: true, new: true, runValidators: true });
    console.log(`Seeded sample complaint ${complaintCode}: ${sample.status}`);
  }
}

async function main() {
  try {
    await connectDatabase();
    await seedDemoAccounts();
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) main().catch(error => {
  console.error(`Demo seeding failed: ${error.message}`);
  process.exitCode = 1;
});

module.exports = { seedDemoAccounts, seedSampleComplaints, demoAccounts, sampleCases };
