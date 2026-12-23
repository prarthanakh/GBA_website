// FILE: services/closureService.js
// ROLE: Applies the independent confirmation rule for each complaint resolution round.

function evaluateClosure(round, checks = []) {
  const resolutionRound = Number(typeof round === "object" ? round.resolutionRound : round) || 1;
  if (checks.some(check => check.decision === "NOT_FIXED")) {
    return {
      outcome: "DISPUTE",
      status: resolutionRound >= 2 ? "ESCALATED" : "DISPUTED",
      closureLabel: null,
      closureConfirmedBy: []
    };
  }

  const fixed = checks.filter(check => check.decision === "FIXED");
  const types = [...new Set(fixed.map(check => check.verifierType))];
  const citizenOk = types.includes("CITIZEN");
  const volunteerOk = types.includes("VOLUNTEER");
  const nearbyCount = fixed.filter(check => check.verifierType === "NEARBY_USER").length;
  if (!citizenOk && !volunteerOk && nearbyCount < 2) {
    return { outcome: "WAITING", status: null, closureLabel: null, closureConfirmedBy: [] };
  }

  let closureLabel = "NEIGHBOURS_CONFIRMED";
  if (citizenOk && volunteerOk) closureLabel = "CITIZEN_AND_VOLUNTEER";
  else if (citizenOk) closureLabel = "CITIZEN_CONFIRMED";
  else if (volunteerOk) closureLabel = "VOLUNTEER_CONFIRMED";
  return {
    outcome: "CLOSE",
    status: "CLOSED_VERIFIED",
    closureLabel,
    closureConfirmedBy: types
  };
}

module.exports = { evaluateClosure };
