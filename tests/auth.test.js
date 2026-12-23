jest.mock("../models/User", () => ({
  User: { create: jest.fn(), findOne: jest.fn(), findById: jest.fn() },
  ROLES: ["CITIZEN", "ADMIN", "SUPERVISOR", "VOLUNTEER"]
}));
jest.mock("bcrypt", () => ({ hash: jest.fn(), compare: jest.fn() }));

const request = require("supertest");
const app = require("../app");
const { User } = require("../models/User");
const bcrypt = require("bcrypt");

function tokenFrom(response) {
  const match = response.text.match(/name="_csrf" value="([a-f0-9]+)"/);
  if (!match) throw new Error("CSRF token was not rendered");
  return match[1];
}

describe("citizen registration and login", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test("registration stores a bcrypt hash and always assigns the citizen role", async () => {
    const agent = request.agent(app);
    const form = await agent.get("/register");
    User.create.mockResolvedValue({ _id: "citizen-id", id: "citizen-id" });
    bcrypt.hash.mockResolvedValue("bcrypt-hash");

    const response = await agent.post("/register").type("form").send({
      _csrf: tokenFrom(form),
      name: "Demo Citizen",
      email: "demo@example.test",
      password: "DifferentDemoPassword123"
    });

    expect(response.status).toBe(302);
    expect(response.headers.location).toBe("/dashboard");
    expect(User.create).toHaveBeenCalledWith(expect.objectContaining({ role: "CITIZEN", passwordHash: "bcrypt-hash" }));
    expect(User.create.mock.calls[0][0]).not.toHaveProperty("password");
    expect(bcrypt.hash).toHaveBeenCalledWith("DifferentDemoPassword123", 12);
  });

  test("login regenerates the session and redirects after password verification", async () => {
    const agent = request.agent(app);
    const form = await agent.get("/login");
    User.findOne.mockReturnValue({ select: () => Promise.resolve({ id: "citizen-id", name: "Demo Citizen", role: "CITIZEN", isActive: true, passwordHash: "bcrypt-hash" }) });
    bcrypt.compare.mockResolvedValue(true);

    const response = await agent.post("/login").type("form").send({
      _csrf: tokenFrom(form),
      email: "demo@example.test",
      password: "DifferentDemoPassword123"
    });

    expect(response.status).toBe(302);
    expect(response.headers.location).toBe("/dashboard");
    expect(bcrypt.compare).toHaveBeenCalledWith("DifferentDemoPassword123", "bcrypt-hash");
  });

  test("registration rejects weak passwords before writing to the database", async () => {
    const agent = request.agent(app);
    const form = await agent.get("/register");

    const response = await agent.post("/register").type("form").send({
      _csrf: tokenFrom(form),
      name: "Demo Citizen",
      email: "demo@example.test",
      password: "short"
    });

    expect(response.status).toBe(400);
    expect(User.create).not.toHaveBeenCalled();
  });
});
