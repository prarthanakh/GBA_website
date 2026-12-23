jest.mock("../models/Complaint", () => ({ Complaint: { findOne: jest.fn(), updateOne: jest.fn() } }));
jest.mock("../models/StatusHistory", () => ({ create: jest.fn(), deleteOne: jest.fn() }));
jest.mock("../models/AuditLog", () => ({ create: jest.fn(), deleteOne: jest.fn() }));
jest.mock("../models/Notification", () => ({ create: jest.fn(), deleteOne: jest.fn() }));
jest.mock("../services/notificationService", () => ({ sendNotificationEmail: jest.fn().mockResolvedValue(undefined) }));
jest.mock("../services/photoService", () => ({ processAndStore: jest.fn() }));

const { Complaint } = require("../models/Complaint");
const StatusHistory = require("../models/StatusHistory");
const AuditLog = require("../models/AuditLog");
const Notification = require("../models/Notification");
const { sendNotificationEmail } = require("../services/notificationService");
const { processAndStore } = require("../services/photoService");
const { performAdminAction, rejectComplaint, resolveComplaint } = require("../services/adminWorkflowService");

function queryResult(value) {
  const query = { select: jest.fn(() => query), lean: jest.fn().mockResolvedValue(value) };
  return query;
}

describe("admin complaint workflow", () => {
  const admin = { _id: "507f1f77bcf86cd799439011", role: "ADMIN" };
  const citizenId = "507f191e810c19729de860ea";
  const complaintId = "507f191e810c19729de860eb";

  beforeEach(() => {
    jest.clearAllMocks();
    StatusHistory.create.mockResolvedValue({ _id: "history-id" });
    AuditLog.create.mockResolvedValue({ _id: "audit-id" });
    Notification.create.mockResolvedValue({ _id: "notification-id" });
    Complaint.updateOne.mockResolvedValue({ modifiedCount: 1 });
    processAndStore.mockResolvedValue({ evidence: { photoId: "photo-id", url: "/photos/photo-id", checks: [] } });
  });

  test("admin claims a submitted complaint for review and it is assigned to that admin", async () => {
    Complaint.findOne.mockReturnValue(queryResult({ _id: complaintId, status: "SUBMITTED", assignedAdminId: null, complaintCode: "GBA-1", citizenId }));

    await performAdminAction({ complaintId, actor: admin, action: "review" });

    expect(Complaint.updateOne.mock.calls[0][1].$set).toEqual({ status: "UNDER_REVIEW", assignedAdminId: admin._id });
    expect(StatusHistory.create).toHaveBeenCalledWith(expect.objectContaining({ fromStatus: "SUBMITTED", toStatus: "UNDER_REVIEW" }));
    expect(Notification.create).not.toHaveBeenCalled();
  });

  test("accepting a complaint notifies the citizen after the status change", async () => {
    Complaint.findOne.mockReturnValue(queryResult({ _id: complaintId, status: "UNDER_REVIEW", assignedAdminId: admin._id, complaintCode: "GBA-1", citizenId }));

    await performAdminAction({ complaintId, actor: admin, action: "assign" });

    expect(Complaint.updateOne.mock.calls[0][1].$set).toEqual({ status: "ASSIGNED" });
    expect(Notification.create).toHaveBeenCalledWith(expect.objectContaining({ userId: citizenId, type: "COMPLAINT_ACCEPTED" }));
    expect(sendNotificationEmail).toHaveBeenCalledWith("notification-id");
  });

  test("admin cannot invoke an unsupported close action", async () => {
    await expect(performAdminAction({ complaintId, actor: admin, action: "close" })).rejects.toMatchObject({ status: 400 });
    expect(Complaint.findOne).not.toHaveBeenCalled();
    expect(Complaint.updateOne).not.toHaveBeenCalled();
  });

  test("rejection requires a reviewing admin and records the reason", async () => {
    Complaint.findOne.mockReturnValue(queryResult({ _id: complaintId, status: "UNDER_REVIEW", assignedAdminId: admin._id, complaintCode: "GBA-1", citizenId }));

    await rejectComplaint({ complaintId, actor: admin, reason: "The location could not be verified." });

    expect(Complaint.updateOne.mock.calls[0][1].$set).toEqual({ status: "REJECTED", rejectionReason: "The location could not be verified." });
    expect(StatusHistory.create).toHaveBeenCalledWith(expect.objectContaining({ reason: "The location could not be verified." }));
    expect(Notification.create).toHaveBeenCalledWith(expect.objectContaining({ userId: citizenId, type: "COMPLAINT_REJECTED" }));
  });

  test("stores a checked after-photo and increments the resolution round", async () => {
    const complaint = { _id: complaintId, status: "IN_PROGRESS", assignedAdminId: admin._id, complaintCode: "GBA-1", citizenId, location: { type: "Point", coordinates: [77.59, 12.97] }, resolutionRound: 0 };
    Complaint.findOne.mockReturnValue(queryResult(complaint));
    const photo = { buffer: Buffer.from("photo"), mimetype: "image/jpeg" };

    await resolveComplaint({ complaintId, actor: admin, note: "The damaged section has been repaired.", photo });

    expect(processAndStore).toHaveBeenCalledWith(expect.objectContaining({ file: photo, kind: "AFTER", user: admin, complaint }));
    expect(Complaint.updateOne.mock.calls[0][1].$set.afterImage).toEqual(expect.objectContaining({ photoId: "photo-id", url: "/photos/photo-id" }));
    expect(Complaint.updateOne.mock.calls[0][1].$set.status).toBe("RESOLVED_PENDING_VERIFICATION");
    expect(Complaint.updateOne.mock.calls[0][1].$set.resolutionRound).toBe(1);
  });

  test("records blocked resolution attempts without changing the complaint", async () => {
    const complaint = { _id: complaintId, status: "IN_PROGRESS", assignedAdminId: admin._id, complaintCode: "GBA-1", citizenId };
    Complaint.findOne.mockReturnValue(queryResult(complaint));
    processAndStore.mockRejectedValue(Object.assign(new Error("Evidence check failed"), {
      status: 422, code: "PHOTO_CHECK_FAILED", checks: [{ name: "near_complaint", passed: false, detail: "Photo too far" }]
    }));
    const photo = { buffer: Buffer.from("photo"), mimetype: "image/jpeg" };

    await expect(resolveComplaint({ complaintId, actor: admin, note: "The road has been repaired.", photo }))
      .rejects.toMatchObject({ status: 422 });
    expect(Complaint.updateOne).not.toHaveBeenCalled();
    expect(AuditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      action: "RESOLVE_BLOCKED",
      details: expect.objectContaining({ failedChecks: [{ name: "near_complaint", detail: "Photo too far" }] })
    }));
  });
});
