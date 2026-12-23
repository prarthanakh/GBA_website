// FILE: tests/photoService.test.js
// ROLE: Verifies photo signatures, geotag decisions, image processing and Mongo photo records.
// USED BY: npm test.

jest.mock("../models/Photo", () => ({ create: jest.fn(), find: jest.fn(), exists: jest.fn() }));

const sharp = require("sharp");
const piexif = require("piexifjs");
const Photo = require("../models/Photo");
const { processAndStore, differenceHash, MAX_STORED_BYTES } = require("../services/photoService");

const citizen = { _id: "507f1f77bcf86cd799439011", role: "CITIZEN" };

async function jpegBuffer() {
  return sharp({ create: { width: 320, height: 240, channels: 3, background: "#56789a" } }).jpeg().toBuffer();
}

function uploaded(buffer) {
  return { buffer, size: buffer.length, mimetype: "image/jpeg" };
}

describe("photo processing and storage", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Photo.create.mockImplementation(async record => ({ _id: "photo-id", ...record }));
    Photo.find.mockReturnValue({ select: () => ({ lean: () => Promise.resolve([]) }) });
    Photo.exists.mockResolvedValue(null);
  });

  test("compresses and stores a camera photo with its geotag and evidence checks", async () => {
    const buffer = await jpegBuffer();
    const capturedAt = new Date().toISOString();
    const result = await processAndStore({
      file: uploaded(buffer),
      kind: "BEFORE",
      user: citizen,
      client: { photoLat: 12.9716, photoLng: 77.5946, photoAccuracyM: 12, capturedAt, captureMethod: "camera" }
    });

    const saved = Photo.create.mock.calls[0][0];
    expect(saved.kind).toBe("BEFORE");
    expect(saved.contentType).toBe("image/jpeg");
    expect(saved.sizeBytes).toBeLessThanOrEqual(MAX_STORED_BYTES);
    expect(saved.geoSource).toBe("CAMERA_CAPTURE");
    expect(saved.geo).toEqual({ lat: 12.9716, lng: 77.5946, accuracyM: 12 });
    expect(saved.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(saved.dHash).toMatch(/^[a-f0-9]{16}$/);
    expect(result.evidence.photoId).toBe("photo-id");
    expect(result.evidence.url).toBe("/photos/photo-id");
    expect(result.evidence.checks.every(item => item.passed)).toBe(true);
  });

  test("uses GPS metadata from a photo when device capture fields are absent", async () => {
    const buffer = await jpegBuffer();
    const gps = {};
    gps[piexif.GPSIFD.GPSVersionID] = [2, 3, 0, 0];
    gps[piexif.GPSIFD.GPSLatitudeRef] = "N";
    gps[piexif.GPSIFD.GPSLatitude] = piexif.GPSHelper.degToDmsRational(12.9716);
    gps[piexif.GPSIFD.GPSLongitudeRef] = "E";
    gps[piexif.GPSIFD.GPSLongitude] = piexif.GPSHelper.degToDmsRational(77.5946);
    const dataUrl = `data:image/jpeg;base64,${buffer.toString("base64")}`;
    const exifUrl = piexif.insert(piexif.dump({ "0th": {}, Exif: {}, GPS: gps, "1st": {}, thumbnail: null }), dataUrl);
    const exifBuffer = Buffer.from(exifUrl.split(",")[1], "base64");

    await processAndStore({ file: uploaded(exifBuffer), kind: "BEFORE", user: citizen });

    expect(Photo.create.mock.calls[0][0].geoSource).toBe("EXIF");
    expect(Photo.create.mock.calls[0][0].exifGps).toBe(true);
  });

  test("refuses a photo without any geotag and an out-of-area photo", async () => {
    const buffer = await jpegBuffer();
    await expect(processAndStore({ file: uploaded(buffer), kind: "BEFORE", user: citizen }))
      .rejects.toMatchObject({ status: 400, code: "GEOTAG_MISSING" });
    await expect(processAndStore({
      file: uploaded(buffer), kind: "BEFORE", user: citizen,
      client: { photoLat: 12.4, photoLng: 77.59, captureMethod: "device" }
    })).rejects.toMatchObject({ status: 400, code: "OUT_OF_AREA" });
    expect(Photo.create).not.toHaveBeenCalled();
  });

  test("rejects MIME and file signatures that do not match", async () => {
    await expect(processAndStore({
      file: { buffer: Buffer.from("not an image"), size: 12, mimetype: "image/jpeg" },
      kind: "BEFORE", user: citizen
    })).rejects.toMatchObject({ status: 400, code: "IMAGE_TYPE_INVALID" });
    expect(Photo.create).not.toHaveBeenCalled();
  });

  test("creates a stable 16-character perceptual hash", async () => {
    const hash = await differenceHash(await jpegBuffer());
    expect(hash).toMatch(/^[a-f0-9]{16}$/);
  });

  test("accepts a fresh, nearby, accurate camera after-photo and saves every check", async () => {
    const buffer = await jpegBuffer();
    const now = new Date();
    const result = await processAndStore({
      file: uploaded(buffer), kind: "AFTER", user: { _id: "admin-id", role: "ADMIN" },
      complaint: {
        _id: "complaint-id",
        location: { coordinates: [77.5946, 12.9716] },
        inProgressAt: new Date(now.getTime() - 120000),
        beforeImage: { imageHash: "b".repeat(64), dHash: "ffffffffffffffff" }
      },
      client: {
        photoLat: 12.9716, photoLng: 77.5946, photoAccuracyM: 20,
        capturedAt: now.toISOString(), captureMethod: "camera"
      }
    });
    const saved = Photo.create.mock.calls[0][0];
    expect(result.evidence.checks.map(item => item.name)).toEqual(expect.arrayContaining([
      "camera_only", "near_complaint", "fresh_capture", "not_reused", "accuracy_ok"
    ]));
    expect(result.evidence.checks.every(item => item.passed)).toBe(true);
    expect(saved.kind).toBe("AFTER");
  });

  test("blocks a distant after-photo with 422 and does not store it", async () => {
    const now = new Date();
    await expect(processAndStore({
      file: uploaded(await jpegBuffer()), kind: "AFTER", user: { _id: "admin-id", role: "ADMIN" },
      complaint: { location: { coordinates: [77.5946, 12.9716] }, inProgressAt: new Date(now.getTime() - 60000), beforeImage: {} },
      client: { photoLat: 12.99, photoLng: 77.59, photoAccuracyM: 20, capturedAt: now.toISOString(), captureMethod: "camera" }
    })).rejects.toMatchObject({ status: 422, code: "PHOTO_CHECK_FAILED", checks: expect.arrayContaining([expect.objectContaining({ name: "near_complaint", passed: false })]) });
    expect(Photo.create).not.toHaveBeenCalled();
  });

  test("blocks after-photos captured before work started or with no accuracy", async () => {
    const now = new Date();
    const complaint = {
      location: { coordinates: [77.5946, 12.9716] },
      inProgressAt: new Date(now.getTime() - 1000),
      beforeImage: {}
    };
    await expect(processAndStore({
      file: uploaded(await jpegBuffer()), kind: "AFTER", user: { _id: "admin-id", role: "ADMIN" }, complaint,
      client: { photoLat: 12.9716, photoLng: 77.5946, photoAccuracyM: "", capturedAt: new Date(now.getTime() - 5000).toISOString(), captureMethod: "camera" }
    })).rejects.toMatchObject({ status: 422, checks: expect.arrayContaining([expect.objectContaining({ name: "fresh_capture", passed: false }), expect.objectContaining({ name: "accuracy_ok", passed: false })]) });
    expect(Photo.create).not.toHaveBeenCalled();
  });

  test("blocks a repeated SHA image even when capture metadata is fresh", async () => {
    const now = new Date();
    Photo.exists.mockResolvedValue({ _id: "earlier-photo" });
    await expect(processAndStore({
      file: uploaded(await jpegBuffer()), kind: "AFTER", user: { _id: "admin-id", role: "ADMIN" },
      complaint: {
        location: { coordinates: [77.5946, 12.9716] },
        inProgressAt: new Date(now.getTime() - 60000),
        beforeImage: { imageHash: "c".repeat(64), dHash: "ffffffffffffffff" }
      },
      client: { photoLat: 12.9716, photoLng: 77.5946, photoAccuracyM: 10, capturedAt: now.toISOString(), captureMethod: "camera" }
    })).rejects.toMatchObject({ status: 422, checks: expect.arrayContaining([expect.objectContaining({ name: "not_reused", passed: false })]) });
    expect(Photo.create).not.toHaveBeenCalled();
  });
});
