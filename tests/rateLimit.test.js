const { createRateLimit, clearRateLimits } = require("../middleware/rateLimit");

function makeResponse() {
  const response = { headers: {}, statusCode: 200, rendered: null };
  response.set = jest.fn((name, value) => {
    if (typeof name === "object") Object.assign(response.headers, name);
    else response.headers[name] = value;
    return response;
  });
  response.status = jest.fn(code => { response.statusCode = code; return response; });
  response.render = jest.fn(view => { response.rendered = view; return response; });
  return response;
}

describe("request rate limits", () => {
  beforeEach(clearRateLimits);

  test("allows requests within the limit and gives a friendly response when exceeded", () => {
    const limit = createRateLimit({ windowMs: 60000, max: 1 });
    const req = { ip: "127.0.0.1", accepts: jest.fn(() => "html") };
    const next = jest.fn();
    const first = makeResponse();
    limit(req, first, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(first.headers["RateLimit-Remaining"]).toBe("0");

    const blocked = makeResponse();
    limit(req, blocked, next);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.rendered).toBe("errors/429");
    expect(blocked.headers["Retry-After"]).toBeTruthy();
    expect(next).toHaveBeenCalledTimes(1);
  });
});
