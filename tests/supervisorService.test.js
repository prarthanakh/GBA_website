jest.mock("../models/Complaint", () => ({ Complaint: { findOne: jest.fn(), updateOne: jest.fn(), countDocuments: jest.fn() } }));
jest.mock("../models/User", () => ({ User: { findOne: jest.fn(), create: jest.fn(), countDocuments: jest.fn(), updateOne: jest.fn() } }));
jest.mock("../models/StatusHistory", () => ({ create: jest.fn(), deleteOne: jest.fn() }));
jest.mock("../models/AuditLog", () => ({ create: jest.fn(), deleteOne: jest.fn() }));
jest.mock("../models/Notification", () => ({ insertMany: jest.fn(), create: jest.fn(), deleteOne: jest.fn(), deleteMany: jest.fn() }));
jest.mock("../services/notificationService", () => ({ sendNotificationEmail: jest.fn().mockResolvedValue(undefined) }));
jest.mock("../jobs/autoClose", () => ({ runAutoCloseJob: jest.fn().mockResolvedValue({ closed: 2, recovered: 1 }) }));

const { Complaint } = require("../models/Complaint");
const StatusHistory = require("../models/StatusHistory");
const AuditLog = require("../models/AuditLog");
const Notification = require("../models/Notification");
const { decideDispute, reverseRejection, runDemoAutoClose } = require("../services/supervisorService");
const { runAutoCloseJob } = require("../jobs/autoClose");

function queryResult(value) {
  const query = { select: jest.fn(() => query), lean: jest.fn().mockResolvedValue(value) };
  return query;
}

describe("supervisor complaint decisions", () => {
  const supervisor = { _id: "507f1f77bcf86cd799439012", role: "SUPERVISOR" };
  const complaint = {
    _id: "507f191e810c19729de860eb",
    status: "DISPUTED",
    citizenId: "507f191e810c19729de860ea",
    assignedAdminId: "507f1f77bcf86cd799439011",
    complaintCode: "GBA-1"
  };

  beforeEach(() => {
    jest.clearAllMocks();
    StatusHistory.create.mockResolvedValue({ _id: "history-id" });
    AuditLog.create.mockResolvedValue({ _id: "audit-id" });
    Notification.insertMany.mockResolvedValue([{ _id: "notification-id" }]);
    Complaint.updateOne.mockResolvedValue({ modifiedCount: 1 });
  });

  test("closing a dispute uses CLOSED_UNCONFIRMED and saves the supervisor's reason", async () => {
    Complaint.findOne.mockReturnValue(queryResult(complaint));

    await decideDispute({ complaintId: complaint._id, supervisor, decision: "CLOSE", reason: "Evidence was reviewed and the repair cannot be confirmed." });

    expect(Complaint.updateOne.mock.calls[0][1].$set).toEqual(expect.objectContaining({ status: "CLOSED_UNCONFIRMED", closureLabel: "SUPERVISOR_REVIEWED" }));
    expect(StatusHistory.create).toHaveBeenCalledWith(expect.objectContaining({ toStatus: "CLOSED_UNCONFIRMED", reason: "Evidence was reviewed and the repair cannot be confirmed." }));
    expect(AuditLog.create).toHaveBeenCalledWith(expect.objectContaining({ action: "SUPERVISOR_CLOSE_COMPLAINT" }));
  });

  test("reopening a rejection preserves the old history and records an audit event", async () => {
    Complaint.findOne.mockReturnValue(queryResult({ ...complaint, status: "REJECTED" }));

    await reverseRejection({ complaintId: complaint._id, supervisor, reason: "The supplied address matches the photo location." });

    expect(Complaint.updateOne.mock.calls[0][1].$set).toEqual(expect.objectContaining({ status: "REOPENED", rejectionReason: null }));
    expect(StatusHistory.create).toHaveBeenCalledWith(expect.objectContaining({ fromStatus: "REJECTED", toStatus: "REOPENED" }));
    expect(AuditLog.create).toHaveBeenCalledWith(expect.objectContaining({ action: "SUPERVISOR_REVERSED_REJECTION" }));
  });

  test("demo auto-close records its run and processed counts", async () => {
    const previousDemoMode = process.env.DEMO_MODE;
    process.env.DEMO_MODE = "true";

    await runDemoAutoClose({ supervisor });

    expect(runAutoCloseJob).toHaveBeenCalledTimes(1);
    expect(AuditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      actorId: supervisor._id,
      action: "DEMO_JOB_RUN",
      targetType: "JOB",
      details: { job: "AUTO_CLOSE", closed: 2, recovered: 1 }
    }));
    if (previousDemoMode === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = previousDemoMode;
  });

  test("demo auto-close cannot run when demo mode is disabled", async () => {
    const previousDemoMode = process.env.DEMO_MODE;
    delete process.env.DEMO_MODE;

    await expect(runDemoAutoClose({ supervisor })).rejects.toMatchObject({ status: 404 });
    expect(runAutoCloseJob).not.toHaveBeenCalled();
    if (previousDemoMode === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = previousDemoMode;
  });
});
