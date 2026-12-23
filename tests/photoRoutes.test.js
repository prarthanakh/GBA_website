// FILE: tests/photoRoutes.test.js
// ROLE: Verifies that report forms render and stored photo bytes remain complaint-private.
// USED BY: npm test.

jest.mock("../models/User", () => ({
  User: { findById: jest.fn(), findOne: jest.fn(), create: jest.fn() },
  ROLES: ["CITIZEN", "VOLUNTEER", "ADMIN", "SUPERVISOR"]
}));
jest.mock("../models/Complaint", () => ({
  Complaint: { findById: jest.fn(), countDocuments: jest.fn(), aggregate: jest.fn() },
  CATEGORIES: ["ROADS", "WASTE", "STREETLIGHT", "WATER", "DRAINAGE", "OTHER"],
  STATUSES: ["SUBMITTED", "IN_PROGRESS"]
}));
jest.mock("../models/Photo", () => ({ findById: jest.fn() }));
jest.mock("bcrypt", () => ({ hash: jest.fn(), compare: jest.fn() }));

const request = require("supertest");
const app = require("../app");
const { User } = require("../models/User");
const { Complaint } = require("../models/Complaint");
const Photo = require("../models/Photo");
const bcrypt = require("bcrypt");

const ownerId = "507f1f77bcf86cd799439011";
const otherId = "507f191e810c19729de860ea";

function query(value) {
  return { select: jest.fn(() => ({ lean: jest.fn().mockResolvedValue(value) })) };
}

function csrfFrom(response) {
  const match = response.text.match(/name="_csrf" value="([a-f0-9]+)"/);
  if (!match) throw new Error("CSRF token was not rendered");
  return match[1];
}

async function signIn(email, id, role = "CITIZEN") {
  const account = { _id: id, id, name: "Portal Tester", email, role, isActive: true, passwordHash: "hash" };
  User.findById.mockImplementation(foundId => query(String(foundId) === ownerId ? { ...account, _id: ownerId, id: ownerId } : { ...account, _id: otherId, id: otherId }));
  User.findOne.mockReturnValue({ select: jest.fn().mockResolvedValue(account) });
  bcrypt.compare.mockResolvedValue(true);
  const agent = request.agent(app);
  const loginPage = await agent.get("/login");
  const response = await agent.post("/login").type("form").send({ _csrf: csrfFrom(loginPage), email, password: "valid-test-password" });
  expect(response.status).toBe(302);
  return agent;
}

describe("photo upload and private photo routes", () => {
  beforeEach(() => jest.clearAllMocks());

  test("renders the four-step report with camera, location and map controls", async () => {
    const agent = await signIn("owner@example.test", ownerId);
    const response = await agent.get("/complaints/new");

    expect(response.status).toBe(200);
    expect(response.text).toContain("Step 1 of 4: Photo");
    expect(response.text).toContain("Take photo with camera");
    expect(response.text).toContain("Use my current location");
    expect(response.text).toContain("photoLatitude");
    expect(response.text).toContain("/js/camera.js");
  });

  test("serves MongoDB photo bytes to the complaint owner only", async () => {
    const agent = await signIn("owner@example.test", ownerId);
    const image = Buffer.from([0xff, 0xd8, 0xff, 0x00]);
    Photo.findById.mockReturnValue(query({ _id: "507f1f77bcf86cd799439012", complaintId: "507f1f77bcf86cd799439013", contentType: "image/jpeg", data: image }));
    Complaint.findById.mockReturnValue(query({ citizenId: ownerId }));

    const response = await agent.get("/photos/507f1f77bcf86cd799439012");

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("image/jpeg");
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(Buffer.from(response.body)).toEqual(image);
  });

  test("denies another citizen access to a complaint photo", async () => {
    const agent = await signIn("other@example.test", otherId);
    Photo.findById.mockReturnValue(query({ _id: "507f1f77bcf86cd799439012", complaintId: "507f1f77bcf86cd799439013", contentType: "image/jpeg", data: Buffer.from([0xff, 0xd8, 0xff]) }));
    Complaint.findById.mockReturnValue(query({ citizenId: ownerId }));

    const response = await agent.get("/photos/507f1f77bcf86cd799439012");

    expect(response.status).toBe(403);
    expect(response.text).toContain("Access denied");
  });
});
