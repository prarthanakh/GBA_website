// FILE: tests/app.test.js
// ROLE: Checks application pages, health reporting and protected route behavior.
// USED BY: npm test.

const request = require("supertest");
const app = require("../app");

describe("application routes", () => {
  test("landing page renders", async () => {
    const response = await request(app).get("/");
    expect(response.status).toBe(200);
    expect(response.text).toContain("Academic prototype");
  });

  test("security headers include the portal CSP", async () => {
    const response = await request(app).get("/");
    expect(response.headers["content-security-policy"]).toContain("default-src 'self'");
    expect(response.headers["content-security-policy"]).toContain("https://unpkg.com");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["x-frame-options"]).toBeTruthy();
    expect(response.headers["permissions-policy"]).toContain("camera=(self)");
  });

  test("oversized JSON requests receive a safe 413 response", async () => {
    const response = await request(app).post("/missing").set("Accept", "application/json").send({ data: "x".repeat(40 * 1024) });
    expect(response.status).toBe(413);
    expect(response.body.error).toBe("The request could not be completed");
    expect(response.text).not.toContain("entity.too.large");
  });

  test("health endpoint reports the database is unavailable when disconnected", async () => {
    const response = await request(app).get("/health");
    expect(response.status).toBe(503);
    expect(response.body).toEqual(expect.objectContaining({ status: "unavailable", database: "disconnected" }));
    expect(response.headers["x-request-id"]).toBeTruthy();
  });

  test("unknown route returns 404 page", async () => {
    const response = await request(app).get("/missing");
    expect(response.status).toBe(404);
  });

  test.each([
    "/dashboard",
    "/citizen/complaints",
    "/complaints/new",
    "/admin/dashboard",
    "/admin/volunteers",
    "/volunteer/apply",
    "/volunteer/dashboard",
    "/supervisor/dashboard",
    "/photos/507f1f77bcf86cd799439011",
    "/notifications"
  ])("redirects signed-out visitors from protected route %s", async path => {
    const response = await request(app).get(path);
    expect(response.status).toBe(302);
    expect(response.headers.location).toBe("/login");
  });
});
