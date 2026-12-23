// FILE: services/photoService.js
// ROLE: Validates, compresses, geotags and stores uploaded photos and prepares evidence checks.
// USED BY: services/complaintService.js and services/adminWorkflowService.js.

const crypto = require("crypto");
const exifr = require("exifr");
const sharp = require("sharp");
const Photo = require("../models/Photo");
const { env } = require("../config/env");
const { EVIDENCE_THRESHOLDS } = require("../config/constants");
const { isValidCoordinate, isInsideGbaArea, distanceMeters, hammingDistance } = require("./geoService");

const MAX_STORED_BYTES = EVIDENCE_THRESHOLDS.maxStoredBytes;

async function processAndStore({ file, kind, user, complaint = null, client = {}, requireGeotag = true }) {
  const imageType = getImageType(file);
  if (!imageType || file.mimetype !== imageType.mime) throw photoError(400, "Upload a valid JPEG, PNG or WebP image.", "IMAGE_TYPE_INVALID");
  if (file.size > env.maxUploadMb * 1024 * 1024) throw photoError(400, `The photo must be ${env.maxUploadMb} MB or smaller.`, "IMAGE_TOO_LARGE");
  if (!user || !user._id) throw photoError(400, "The photo uploader could not be verified.", "UPLOADER_MISSING");

  const [exifGps, exifData] = await readExif(file.buffer);
  const receivedAt = new Date();
  const clientGeo = clientCoordinates(client);
  const geo = chooseGeo(clientGeo, exifGps);
  if (requireGeotag && !geo) throw photoError(400, "Location data is missing. Use the camera or allow location access before uploading.", "GEOTAG_MISSING");
  if (kind === "AFTER" && !geo) throw photoError(400, "This photo has no location. Use the camera and allow location access before uploading.", "GEOTAG_MISSING");
  if (kind === "BEFORE" && geo && !isInsideGbaArea(geo.lat, geo.lng)) {
    throw photoError(400, "This location is outside the GBA area covered by the prototype.", "OUT_OF_AREA");
  }

  let compressed;
  try {
    compressed = await compressImage(file.buffer);
  } catch (_error) {
    throw photoError(400, "The selected file could not be read as a complete image. Choose another photo and try again.", "IMAGE_DECODE_FAILED");
  }
  if (compressed.data.length > MAX_STORED_BYTES) {
    throw photoError(400, "This image could not be reduced enough. Choose a smaller photo and try again.", "PROCESSED_IMAGE_TOO_LARGE");
  }
  const sha256 = crypto.createHash("sha256").update(compressed.data).digest("hex");
  const dHash = await differenceHash(compressed.data);
  const capturedAt = captureDate(client, exifData) || (kind === "AFTER" ? null : receivedAt);
  const checks = [
    check("image_type", true, `Validated ${imageType.mime} signature`, receivedAt),
    check("geotag_present", Boolean(geo), geo ? `Location recorded using ${geo.source}` : "No photo location was available", receivedAt)
  ];
  if (kind === "BEFORE") checks.push(check("inside_gba_area", Boolean(geo && isInsideGbaArea(geo.lat, geo.lng)), "Photo location is within the prototype service area", receivedAt));
  if (["AFTER", "INTAKE", "FIXCHECK"].includes(kind)) {
    checks.push(...await onSitePhotoChecks({ kind, geo, capturedAt, complaint, imageHash: sha256, dHash, now: receivedAt }));
    const failedChecks = checks.filter(item => !item.passed);
    if (failedChecks.length) {
      throw photoError(422, "The resolution photo did not pass the automatic evidence checks. Nothing was saved.", "PHOTO_CHECK_FAILED", checks);
    }
  }

  const photo = await Photo.create({
    complaintId: complaint ? complaint._id : null,
    kind,
    uploadedBy: user._id,
    contentType: "image/jpeg",
    data: compressed.data,
    sizeBytes: compressed.data.length,
    width: compressed.info.width,
    height: compressed.info.height,
    sha256,
    dHash,
    geo: geo ? { lat: geo.lat, lng: geo.lng, accuracyM: geo.accuracyM } : undefined,
    geoSource: geo ? geo.source : null,
    capturedAt,
    receivedAt,
    exifGps: Boolean(exifGps),
    demoMode: ["AFTER", "INTAKE", "FIXCHECK"].includes(kind) && env.photoChecks === "relaxed"
  });

  const complaintPoint = complaint && complaint.location && complaint.location.coordinates
    ? { lng: complaint.location.coordinates[0], lat: complaint.location.coordinates[1] }
    : null;
  const distanceFromComplaintM = geo && complaintPoint
    ? distanceMeters({ lat: geo.lat, lng: geo.lng }, complaintPoint)
    : null;
  return {
    photo,
    evidence: {
      photoId: photo._id,
      url: `/photos/${photo._id}`,
      uploadedBy: user._id,
      uploadedAt: receivedAt,
      reportedCoordinates: geo ? [geo.lng, geo.lat] : null,
      geoSource: geo ? geo.source : null,
      accuracyM: geo ? geo.accuracyM : null,
      capturedAt,
      distanceFromComplaintM,
      imageHash: sha256,
      dHash,
      demoMode: ["AFTER", "INTAKE", "FIXCHECK"].includes(kind) && env.photoChecks === "relaxed",
      checks
    }
  };
}

async function onSitePhotoChecks({ kind, geo, capturedAt, complaint, imageHash, dHash, now }) {
  const relaxed = env.photoChecks === "relaxed";
  const maxDistance = relaxed ? 50000 : env.photoMaxDistanceMeters;
  const maxAgeMinutes = relaxed ? 60 : env.photoMaxAgeMinutes;
  const relaxedDetail = "relaxed demo mode";
  const complaintCoordinates = complaint && complaint.location && complaint.location.coordinates;
  const complaintPoint = complaintCoordinates && complaintCoordinates.length === 2
    ? { lng: complaintCoordinates[0], lat: complaintCoordinates[1] }
    : null;
  const distance = geo && complaintPoint
    ? distanceMeters({ lat: geo.lat, lng: geo.lng }, complaintPoint)
    : null;
  const progressStartedAt = parseDate(complaint && (complaint.inProgressAt || complaint.updatedAt));
  const ageMinutes = capturedAt ? (now.getTime() - capturedAt.getTime()) / 60000 : null;
  const afterWorkStarted = kind !== "AFTER" || Boolean(progressStartedAt && capturedAt && capturedAt > progressStartedAt);
  const fresh = Number.isFinite(ageMinutes) && ageMinutes >= 0 && ageMinutes <= maxAgeMinutes && afterWorkStarted;
  const cameraOnly = relaxed || Boolean(geo && geo.source === "CAMERA_CAPTURE");
  const withinDistance = Number.isFinite(distance) && distance <= maxDistance;
  const accuracy = geo && geo.accuracyM;
  const accuracyOk = Number.isFinite(accuracy) && accuracy <= EVIDENCE_THRESHOLDS.maxAccuracyMeters;
  const reuse = await checkNotReused({ complaint, imageHash, dHash, now });
  const checks = [
    check("camera_only", cameraOnly, relaxed ? relaxedDetail : cameraOnly ? "Captured with the in-app camera" : "Use the in-app camera for the resolution photo", now),
    check("near_complaint", withinDistance, relaxed ? relaxedDetail : `Photo is ${formatDistance(distance)} from the complaint; limit is ${maxDistance} m`, now),
    check("fresh_capture", fresh, relaxed ? relaxedDetail : kind === "AFTER" ? `Photo must be at most ${maxAgeMinutes} minutes old and taken after work started` : `Photo must be at most ${maxAgeMinutes} minutes old`, now),
    check("not_reused", reuse.passed, reuse.detail, now),
    ...(kind === "AFTER" ? [check("accuracy_ok", accuracyOk, accuracyOk ? `Location accuracy is ${Math.round(accuracy)} m` : "Location accuracy is missing or exceeds 100 m; move to an open area", now)] : [])
  ];
  return checks;
}

async function checkNotReused({ complaint, imageHash, dHash, now }) {
  const since = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000);
  const recentPhotos = await Photo.find({ receivedAt: { $gte: since } }).select("sha256 dHash").lean();
  const exactSeen = await Photo.exists({ sha256: imageHash });
  const before = complaint && complaint.beforeImage || {};
  const oldHashes = [before.dHash, ...(recentPhotos || []).map(photo => photo.dHash)].filter(Boolean);
  const tooSimilar = oldHashes.some(hash => {
    const distance = hammingDistance(dHash, hash);
    return distance !== null && distance <= env.photoReuseHamming;
  });
  const exactBefore = before.imageHash === imageHash;
  const passed = !exactSeen && !exactBefore && !tooSimilar;
  return {
    passed,
    detail: passed
      ? `Photo is distinct from earlier evidence (dHash threshold ${env.photoReuseHamming})`
      : "This photo matches or looks too much like the complaint photo or another recent upload"
  };
}

function formatDistance(distance) {
  return Number.isFinite(distance) ? `${Math.round(distance)} m` : "unknown distance";
}

function getImageType(file) {
  if (!file || !Buffer.isBuffer(file.buffer)) return null;
  const signatures = [
    { mime: "image/jpeg", bytes: [0xff, 0xd8, 0xff] },
    { mime: "image/png", bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
    { mime: "image/webp", bytes: [0x52, 0x49, 0x46, 0x46], webp: true }
  ];
  return signatures.find(type => type.bytes.every((byte, index) => file.buffer[index] === byte) &&
    (!type.webp || file.buffer.toString("ascii", 8, 12) === "WEBP")) || null;
}

async function readExif(buffer) {
  try {
    const gps = await exifr.gps(buffer);
    const data = await exifr.parse(buffer, ["DateTimeOriginal"]);
    const validGps = gps && isValidCoordinate(gps.latitude, gps.longitude)
      ? { lat: Number(gps.latitude), lng: Number(gps.longitude) }
      : null;
    return [validGps, data || {}];
  } catch (_error) {
    return [null, {}];
  }
}

function clientCoordinates(client) {
  const rawLat = client.photoLat ?? client.lat;
  const rawLng = client.photoLng ?? client.lng;
  if (!isValidCoordinate(rawLat, rawLng)) return null;
  const lat = Number(rawLat);
  const lng = Number(rawLng);
  const rawAccuracy = client.photoAccuracyM ?? client.accuracyM;
  const accuracy = Number(rawAccuracy);
  return {
    lat, lng,
    accuracyM: rawAccuracy !== undefined && rawAccuracy !== null && !(typeof rawAccuracy === "string" && !rawAccuracy.trim()) && Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : null,
    capturedAt: parseDate(client.capturedAt),
    method: client.captureMethod || client.method || ""
  };
}

function chooseGeo(client, exif) {
  if (client && client.method === "camera") {
    return { lat: client.lat, lng: client.lng, accuracyM: client.accuracyM, source: "CAMERA_CAPTURE" };
  }
  if (exif) return { ...exif, accuracyM: null, source: "EXIF" };
  if (client) return { lat: client.lat, lng: client.lng, accuracyM: client.accuracyM, source: "DEVICE_AT_UPLOAD" };
  return null;
}

function captureDate(client, exifData) {
  if (client && client.method === "camera" && client.capturedAt) return parseDate(client.capturedAt);
  return parseDate(exifData.DateTimeOriginal) || parseDate(client && client.capturedAt);
}

function parseDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

async function compressImage(buffer) {
  let width = 1600;
  let quality = 80;
  let result;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    result = await sharp(buffer)
      .rotate()
      .resize(width, width, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    if (result.data.length <= MAX_STORED_BYTES) return result;
    if (quality > 60) quality -= 10;
    else width = Math.floor(width * 0.8);
  }
  return result;
}

async function differenceHash(buffer) {
  const { data } = await sharp(buffer).greyscale().resize(9, 8, { fit: "fill" }).raw().toBuffer({ resolveWithObject: true });
  let hash = 0n;
  for (let row = 0; row < 8; row += 1) {
    for (let column = 0; column < 8; column += 1) {
      if (data[row * 9 + column] > data[row * 9 + column + 1]) hash |= 1n << BigInt(row * 8 + column);
    }
  }
  return hash.toString(16).padStart(16, "0");
}

function check(name, passed, detail, checkedAt) {
  return { name, passed, detail, checkedAt };
}

function photoError(status, message, code, checks = []) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  error.checks = checks;
  return error;
}

module.exports = { processAndStore, getImageType, differenceHash, onSitePhotoChecks, checkNotReused, MAX_STORED_BYTES };
