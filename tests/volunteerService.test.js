// FILE: tests/volunteerService.test.js
// ROLE: Checks volunteer eligibility, application validation and audited staff decisions.

jest.mock("../models/User", () => ({ User: { updateOne: jest.fn() } }));
jest.mock("../models/AuditLog", () => ({ create: jest.fn() }));
jest.mock("../models/Notification", () => ({ create: jest.fn() }));

const { User } = require("../models/User");
const AuditLog = require("../models/AuditLog");
const Notification = require("../models/Notification");
const { applyForVolunteer, decideVolunteerApplication } = require("../services/volunteerService");

describe("volunteer intake and decisions", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    User.updateOne.mockResolvedValue({ modifiedCount: 1 });
    AuditLog.create.mockResolvedValue({});
    Notification.create.mockResolvedValue({});
  });

  test("citizen application validates details and stores an optional home pin", async () => {
    await expect(applyForVolunteer({
      applicant: { _id: "507f1f77bcf86cd799439011", role: "CITIZEN" },
      phone: "9876543210",
      area: "Jayanagar",
      latitude: "12.93",
      longitude: "77.58",
      agrees: true
    })).resolves.toEqual({ volunteerStatus: "PENDING" });
    expect(User.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({ volunteerStatus: { $in: ["NONE", "REJECTED", null] } }),
      expect.objectContaining({ $set: expect.objectContaining({ volunteerStatus: "PENDING", volunteerHomeLocation: { type: "Point", coordinates: [77.58, 12.93] } }) })
    );
  });

  test("rejects application without guidelines agreement or with an out-of-area pin", async () => {
    const applicant = { _id: "507f1f77bcf86cd799439011", role: "CITIZEN" };
    await expect(applyForVolunteer({ applicant, phone: "9876543210", agrees: false })).rejects.toMatchObject({ status: 400 });
    await expect(applyForVolunteer({ applicant, phone: "9876543210", agrees: true, latitude: 12.4, longitude: 77.5 })).rejects.toMatchObject({ status: 400 });
    expect(User.updateOne).not.toHaveBeenCalled();
  });

  test("approval changes the account role and records audit and notification rows", async () => {
    await decideVolunteerApplication({
      applicantId: "507f1f77bcf86cd799439011",
      actor: { _id: "507f1f77bcf86cd799439012", role: "ADMIN" },
      decision: "APPROVE"
    });
    expect(User.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({ volunteerStatus: "PENDING", role: "CITIZEN" }),
      { $set: { volunteerStatus: "APPROVED", role: "VOLUNTEER", volunteerDecisionReason: null } }
    );
    expect(AuditLog.create).toHaveBeenCalledWith(expect.objectContaining({ action: "VOLUNTEER_APPLICATION_APPROVED" }));
    expect(Notification.create).toHaveBeenCalledWith(expect.objectContaining({ type: "VOLUNTEER_APPLICATION_APPROVED" }));
  });

  test("rejection requires a reason", async () => {
    await expect(decideVolunteerApplication({
      applicantId: "507f1f77bcf86cd799439011",
      actor: { _id: "507f1f77bcf86cd799439012", role: "SUPERVISOR" },
      decision: "REJECT",
      reason: "no"
    })).rejects.toMatchObject({ status: 400 });
    expect(User.updateOne).not.toHaveBeenCalled();
  });
});
