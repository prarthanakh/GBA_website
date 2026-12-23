const { requireAuth, requireRole } = require("../middleware/auth");
const { verifyCsrf } = require("../middleware/csrf");

function responseMock() {
  const res = { statusCode: 200, body: null, redirectTo: null };
  res.status = jest.fn(code => { res.statusCode = code; return res; });
  res.render = jest.fn((view, locals) => { res.body = { view, locals }; return res; });
  res.redirect = jest.fn(path => { res.redirectTo = path; return res; });
  return res;
}

describe("authentication and request security middleware", () => {
  test("requireAuth redirects anonymous requests and passes signed-in users", () => {
    const next = jest.fn();
    const anonymous = responseMock();
    requireAuth({}, anonymous, next);
    expect(anonymous.redirectTo).toBe("/login");
    expect(next).not.toHaveBeenCalled();

    const authenticated = responseMock();
    requireAuth({ user: { role: "CITIZEN" } }, authenticated, next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  test("requireRole denies the wrong role and allows the correct role", () => {
    const guard = requireRole("SUPERVISOR");
    const next = jest.fn();
    const forbidden = responseMock();
    guard({ user: { role: "ADMIN" } }, forbidden, next);
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.body.view).toBe("errors/403");
    expect(next).not.toHaveBeenCalled();

    const allowed = responseMock();
    guard({ user: { role: "SUPERVISOR" } }, allowed, next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  test("CSRF validation passes a matching token and rejects a missing or incorrect token", () => {
    const next = jest.fn();
    const valid = responseMock();
    verifyCsrf({ body: { _csrf: "safe-token" }, session: { csrfToken: "safe-token" } }, valid, next);
    expect(next).toHaveBeenCalledTimes(1);

    const invalid = responseMock();
    verifyCsrf({ body: { _csrf: "bad-token" }, session: { csrfToken: "safe-token" } }, invalid, next);
    expect(invalid.statusCode).toBe(403);
    expect(invalid.body.view).toBe("errors/403");
  });
});
