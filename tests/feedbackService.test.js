jest.mock("../models/Complaint", () => ({ Complaint: { findOne: jest.fn(), updateOne: jest.fn() } }));
jest.mock("../models/Verification", () => ({ create: jest.fn(), find: jest.fn() }));
jest.mock("../models/StatusHistory", () => ({ create: jest.fn() }));
jest.mock("../models/AuditLog", () => ({ create: jest.fn() }));
jest.mock("../models/Notification", () => ({ insertMany: jest.fn() }));
jest.mock("../models/User", () => ({ User: { find: jest.fn() } }));
jest.mock("../services/notificationService", () => ({ sendNotificationEmail: jest.fn().mockResolvedValue(undefined) }));

const { Complaint } = require("../models/Complaint");
const Verification = require("../models/Verification");
const StatusHistory = require("../models/StatusHistory");
const AuditLog = require("../models/AuditLog");
const Notification = require("../models/Notification");
const { User } = require("../models/User");
const { submitCitizenFeedback } = require("../services/feedbackService");

function complaintQuery(value) {
  const query = { select: jest.fn(() => query), lean: jest.fn().mockResolvedValue(value) };
  return query;
}

describe("citizen resolution feedback", () => {
  const citizenId = "507f191e810c19729de860ea";
  const adminId = "507f1f77bcf86cd799439011";
  const complaint = {
    _id: "507f191e810c19729de860eb",
    status: "RESOLVED_PENDING_VERIFICATION",
    resolutionRound: 1,
    citizenId,
    assignedAdminId: adminId,
    complaintCode: "GBA-20261130-ABC123"
  };

  beforeEach(() => {
    jest.clearAllMocks();
    Complaint.findOne.mockReturnValue(complaintQuery(complaint));
    Complaint.updateOne.mockResolvedValue({ modifiedCount: 1 });
    Verification.create.mockResolvedValue({ _id: "verification-id" });
    Verification.find.mockReturnValue({ lean: () => Promise.resolve([{ verifierType: "CITIZEN", decision: "FIXED", round: 1 }]) });
    StatusHistory.create.mockResolvedValue({ _id: "history-id" });
    AuditLog.create.mockResolvedValue({ _id: "audit-id" });
    Notification.insertMany.mockResolvedValue([{ _id: "notification-id" }]);
    User.find.mockReturnValue({ select: () => ({ lean: () => Promise.resolve([{ _id: "supervisor-id" }]) }) });
  });

  test("citizen confirmation closes as verified with a recorded basis", async () => {
    const result = await submitCitizenFeedback({ complaintId: complaint._id, citizen: { _id: citizenId, role: "CITIZEN" }, decision: "FIXED", note: "Looks good" });

    expect(result.toStatus).toBe("CLOSED_VERIFIED");
    expect(Verification.create).toHaveBeenCalledWith(expect.objectContaining({ decision: "FIXED", verifierType: "CITIZEN" }));
    expect(Complaint.updateOne.mock.calls[0][1].$set).toEqual(expect.objectContaining({ status: "CLOSED_VERIFIED", closureLabel: "CITIZEN_CONFIRMED" }));
    expect(AuditLog.create).toHaveBeenCalledWith(expect.objectContaining({ action: "CITIZEN_CONFIRMED_FIXED" }));
  });

  test("not-fixed feedback disputes the complaint and alerts active supervisors", async () => {
    Verification.find.mockReturnValue({ lean: () => Promise.resolve([{ verifierType: "CITIZEN", decision: "NOT_FIXED", round: 1 }]) });
    const result = await submitCitizenFeedback({ complaintId: complaint._id, citizen: { _id: citizenId, role: "CITIZEN" }, decision: "NOT_FIXED", note: "The pothole is still there" });

    expect(result.toStatus).toBe("DISPUTED");
    expect(Complaint.updateOne.mock.calls[0][1].$set).toEqual(expect.objectContaining({ status: "DISPUTED", closureLabel: null }));
    expect(User.find).toHaveBeenCalledWith({ role: "SUPERVISOR", isActive: true });
    expect(Notification.insertMany).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ userId: adminId, type: "COMPLAINT_DISPUTED" }),
      expect.objectContaining({ userId: "supervisor-id", type: "COMPLAINT_DISPUTED" })
    ]));
  });

  test("records feedback in round two after a reopen and re-resolution", async () => {
    Complaint.findOne.mockReturnValue(complaintQuery({ ...complaint, resolutionRound: 2 }));
    const result = await submitCitizenFeedback({ complaintId: complaint._id, citizen: { _id: citizenId, role: "CITIZEN" }, decision: "FIXED", note: "Repair checked again" });
    expect(result).toMatchObject({ round: 2, toStatus: "CLOSED_VERIFIED" });
    expect(Verification.create).toHaveBeenCalledWith(expect.objectContaining({ round: 2, decision: "FIXED" }));
    expect(Complaint.updateOne.mock.calls[0][0]).toEqual(expect.objectContaining({ resolutionRound: 2 }));
    expect(StatusHistory.create).toHaveBeenCalledWith(expect.objectContaining({ round: 2 }));
  });

  test("feedback is rejected when the complaint is not waiting for this citizen", async () => {
    Complaint.findOne.mockReturnValue(complaintQuery(null));

    await expect(submitCitizenFeedback({ complaintId: complaint._id, citizen: { _id: "another-citizen", role: "CITIZEN" }, decision: "FIXED", note: "" }))
      .rejects.toMatchObject({ status: 409 });
    expect(Verification.create).not.toHaveBeenCalled();
    expect(Complaint.updateOne).not.toHaveBeenCalled();
  });

  test("keeps the append-only verification when the complaint update loses a race", async () => {
    Complaint.updateOne.mockResolvedValue({ modifiedCount: 0 });

    const result = await submitCitizenFeedback({ complaintId: complaint._id, citizen: { _id: citizenId, role: "CITIZEN" }, decision: "FIXED", note: "" });
    expect(result.outcome).toBe("RECORDED");
    expect(Verification.create).toHaveBeenCalledWith(expect.objectContaining({ round: 1 }));
    expect(AuditLog.create).toHaveBeenCalledWith(expect.objectContaining({ details: expect.objectContaining({ statusChanged: false }) }));
    expect(StatusHistory.create).not.toHaveBeenCalled();
  });
});
