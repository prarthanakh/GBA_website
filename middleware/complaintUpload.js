// FILE: middleware/complaintUpload.js
// ROLE: Reads one photo into memory and reports upload-size and file-type errors clearly.
// USED BY: routes/complaints.js and routes/admin.js.

const multer = require("multer");
const { env } = require("../config/env");

const maxMb = env.maxUploadMb;
const uploadPhoto = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maxMb * 1024 * 1024, files: 1 },
  fileFilter(req, file, callback) {
    const allowed = ["image/jpeg", "image/png", "image/webp"];
    if (!allowed.includes(file.mimetype)) return callback(new Error("Upload a JPEG, PNG or WebP photo."));
    callback(null, true);
  }
}).single("photo");

function handleComplaintUpload(req, res, next) {
  uploadPhoto(req, res, error => {
    if (!error) return next();
    const message = error.code === "LIMIT_FILE_SIZE"
      ? `The photo must be ${maxMb} MB or smaller.`
      : error.code === "LIMIT_UNEXPECTED_FILE" ? "Upload one photo only." : error.message;
    res.status(400).render("complaints/new", { title: "Report an issue", error: message, values: req.body || {}, categories: require("../models/Complaint").CATEGORIES, useMap: true, useCamera: true, maxUploadMb: req.app.locals.maxUploadMb });
  });
}

module.exports = { handleComplaintUpload, uploadPhoto, maxMb };
