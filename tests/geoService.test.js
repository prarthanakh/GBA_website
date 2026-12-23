// FILE: tests/geoService.test.js
// ROLE: Verifies coordinate bounds, geographic distance and photo-hash comparison helpers.
// USED BY: npm test.

const { isValidCoordinate, isInsideGbaArea, distanceMeters, hammingDistance } = require("../services/geoService");

describe("geographic and image-hash helpers", () => {
  test("accepts real coordinates and rejects empty or impossible values", () => {
    expect(isValidCoordinate(12.97, 77.59)).toBe(true);
    expect(isValidCoordinate("", "")).toBe(false);
    expect(isValidCoordinate("   ", "77.59")).toBe(false);
    expect(isValidCoordinate(null, null)).toBe(false);
    expect(isValidCoordinate(91, 77.59)).toBe(false);
  });

  test("checks the blueprint's approximate GBA service box", () => {
    expect(isInsideGbaArea(12.9716, 77.5946)).toBe(true);
    expect(isInsideGbaArea(12.5, 77.5946)).toBe(false);
  });

  test("calculates distances and compares 64-bit difference hashes", () => {
    expect(distanceMeters({ lat: 12.97, lng: 77.59 }, { lat: 12.97, lng: 77.59 })).toBe(0);
    expect(distanceMeters({ lat: 12.97, lng: 77.59 }, null)).toBeNull();
    expect(hammingDistance("0000000000000000", "0000000000000003")).toBe(2);
    expect(hammingDistance("invalid", "0000000000000000")).toBeNull();
  });
});
