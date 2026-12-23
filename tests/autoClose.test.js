jest.mock("../models/Complaint", () => ({ Complaint: { find: jest.fn(), updateOne: jest.fn() } }));
jest.mock("../models/StatusHistory", () => ({ updateOne: jest.fn() }));
jest.mock("../models/AuditLog", () => ({ updateOne: jest.fn() }));
jest.mock("../models/Notification", () => ({ updateOne: jest.fn(), findOne: jest.fn() }));
jest.mock("../services/notificationService", () => ({ sendNotificationEmail: jest.fn() }));

const { Complaint } = require("../models/Complaint");
const StatusHistory = require("../models/StatusHistory");
const AuditLog = require("../models/AuditLog");
const Notification = require("../models/Notification");
const { sendNotificationEmail } = require("../services/notificationService");
const { runAutoCloseJob, evidenceChecksPassed } = require("../jobs/autoClose");
const { feedbackWindowMs } = require("../services/adminWorkflowService");

const passingChecks = ["image_type", "geotag_present", "camera_only", "near_complaint", "fresh_capture", "not_reused", "accuracy_ok"]
  .map(name => ({ name, passed: true }));

function queryResult(value) {
  const query = {
    select: jest.fn(() => query),
    sort: jest.fn(() => query),
    limit: jest.fn(() => query),
    lean: jest.fn().mockResolvedValue(value)
  };
  return query;
}

describe("automatic complaint closure", () => {
  beforeEach(() => jest.clearAllMocks());

  test("only evidence with every required passing check is eligible", () => {
    expect(evidenceChecksPassed({ checks: passingChecks })).toBe(true);
    expect(evidenceChecksPassed({ checks: [...passingChecks, { name: "signature", passed: false }] })).toBe(false);
    expect(evidenceChecksPassed({ checks: [] })).toBe(false);
    expect(evidenceChecksPassed(null)).toBe(false);
  });

  test("closes a due eligible complaint and writes deduplicated side effects", async () => {
    const id = "507f1f77bcf86cd799439011";
    const complaint = {
      _id: id,
      complaintCode: "GBA-20261130-ABC123",
      citizenId: "507f191e810c19729de860ea",
      status: "RESOLVED_PENDING_VERIFICATION",
      feedbackDeadline: new Date("2026-11-29T00:00:00Z"),
      afterImage: { imageHash: "abc", checks: passingChecks }
    };
    Complaint.find.mockImplementationOnce(() => queryResult([complaint])).mockImplementationOnce(() => queryResult([]));
    Complaint.updateOne.mockResolvedValue({ modifiedCount: 1 });
    StatusHistory.updateOne.mockResolvedValue({ upsertedCount: 1 });
    AuditLog.updateOne.mockResolvedValue({ upsertedCount: 1 });
    Notification.updateOne.mockResolvedValue({ upsertedCount: 1 });
    const notificationQuery = { select: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue({ _id: "notification-id" }) };
    Notification.findOne.mockReturnValue(notificationQuery);
    sendNotificationEmail.mockResolvedValue(undefined);

    const result = await runAutoCloseJob(new Date("2026-11-30T00:00:00Z"));

    expect(result).toEqual({ closed: 1, recovered: 0 });
    expect(Complaint.updateOne.mock.calls[0][0]).toEqual(expect.objectContaining({ status: "RESOLVED_PENDING_VERIFICATION" }));
    expect(Complaint.updateOne.mock.calls[0][1].$set).toEqual(expect.objectContaining({ status: "CLOSED_UNCONFIRMED", closureLabel: "CITIZEN_UNCONFIRMED" }));
    expect(StatusHistory.updateOne.mock.calls[0][0]).toEqual({ eventKey: `auto-close:${id}` });
    expect(AuditLog.updateOne.mock.calls[0][0]).toEqual({ eventKey: `auto-close:${id}` });
    expect(Notification.updateOne.mock.calls[0][0]).toEqual({ dedupeKey: `auto-close:${id}` });
    expect(sendNotificationEmail).toHaveBeenCalledWith("notification-id");
  });

  test("does not close due cases when any evidence check failed", async () => {
    Complaint.find.mockImplementationOnce(() => queryResult([{
      _id: "507f1f77bcf86cd799439011",
      afterImage: { checks: [{ passed: true }, { passed: false }] }
    }])).mockImplementationOnce(() => queryResult([]));

    const result = await runAutoCloseJob(new Date());

    expect(result).toEqual({ closed: 0, recovered: 0 });
    expect(Complaint.updateOne).not.toHaveBeenCalled();
    expect(StatusHistory.updateOne).not.toHaveBeenCalled();
    expect(Notification.updateOne).not.toHaveBeenCalled();
  });

  test("does not auto-close legacy evidence that lacks the Phase 4 checks", async () => {
    Complaint.find.mockImplementationOnce(() => queryResult([{ _id: "old-case", afterImage: { checks: [{ name: "geotag_present", passed: true }] } }]))
      .mockImplementationOnce(() => queryResult([]));
    const result = await runAutoCloseJob(new Date());
    expect(result).toEqual({ closed: 0, recovered: 0 });
    expect(Complaint.updateOne).not.toHaveBeenCalled();
  });

  test("feedback deadline defaults to seven days and accepts a short demo window", () => {
    const original = process.env.FEEDBACK_WINDOW_DAYS;
    delete process.env.FEEDBACK_WINDOW_DAYS;
    expect(feedbackWindowMs()).toBe(7 * 24 * 60 * 60 * 1000);
    process.env.FEEDBACK_WINDOW_DAYS = "0.001";
    expect(feedbackWindowMs()).toBeCloseTo(0.001 * 24 * 60 * 60 * 1000);
    process.env.FEEDBACK_WINDOW_DAYS = "not-a-number";
    expect(feedbackWindowMs()).toBe(7 * 24 * 60 * 60 * 1000);
    if (original === undefined) delete process.env.FEEDBACK_WINDOW_DAYS;
    else process.env.FEEDBACK_WINDOW_DAYS = original;
  });
});
