// FILE: tests/closureService.test.js
// ROLE: Verifies that a complaint closes only with an accepted independent fix check.

const { evaluateClosure } = require("../services/closureService");

describe("per-round complaint closure rule", () => {
  test("citizen confirmation closes with a citizen trust label", () => {
    expect(evaluateClosure(1, [{ verifierType: "CITIZEN", decision: "FIXED" }])).toEqual({
      outcome: "CLOSE", status: "CLOSED_VERIFIED", closureLabel: "CITIZEN_CONFIRMED", closureConfirmedBy: ["CITIZEN"]
    });
  });

  test("independent volunteer confirmation can close, and combined checks get a combined label", () => {
    expect(evaluateClosure({ resolutionRound: 1 }, [{ verifierType: "VOLUNTEER", decision: "FIXED" }]).closureLabel).toBe("VOLUNTEER_CONFIRMED");
    expect(evaluateClosure(1, [
      { verifierType: "CITIZEN", decision: "FIXED" },
      { verifierType: "VOLUNTEER", decision: "FIXED" }
    ])).toMatchObject({ closureLabel: "CITIZEN_AND_VOLUNTEER", closureConfirmedBy: ["CITIZEN", "VOLUNTEER"] });
  });

  test("requires two nearby residents when neither citizen nor volunteer confirms", () => {
    const oneNearby = [{ verifierType: "NEARBY_USER", decision: "FIXED" }];
    expect(evaluateClosure(1, oneNearby)).toMatchObject({ outcome: "WAITING", status: null });
    expect(evaluateClosure(1, [...oneNearby, { verifierType: "NEARBY_USER", decision: "FIXED" }]))
      .toMatchObject({ outcome: "CLOSE", closureLabel: "NEIGHBOURS_CONFIRMED" });
  });

  test("any not-fixed check disputes the first round and escalates later rounds", () => {
    const checks = [{ verifierType: "CITIZEN", decision: "FIXED" }, { verifierType: "VOLUNTEER", decision: "NOT_FIXED" }];
    expect(evaluateClosure(1, checks)).toMatchObject({ outcome: "DISPUTE", status: "DISPUTED" });
    expect(evaluateClosure(2, checks)).toMatchObject({ outcome: "DISPUTE", status: "ESCALATED" });
  });
});
