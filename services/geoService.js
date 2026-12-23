// FILE: services/geoService.js
// ROLE: Validates Bengaluru coordinates and calculates distance and image-hash similarity.
// USED BY: services/photoService.js and map-related routes.

const { GBA_BOUNDS } = require("../config/constants");

function isValidCoordinate(lat, lng) {
  if (lat === null || lat === undefined || (typeof lat === "string" && !lat.trim()) ||
      lng === null || lng === undefined || (typeof lng === "string" && !lng.trim())) return false;
  return Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) &&
    Number(lat) >= -90 && Number(lat) <= 90 && Number(lng) >= -180 && Number(lng) <= 180;
}

function isInsideGbaArea(lat, lng) {
  const latitude = Number(lat);
  const longitude = Number(lng);
  return isValidCoordinate(latitude, longitude) &&
    latitude >= GBA_BOUNDS.minLatitude && latitude <= GBA_BOUNDS.maxLatitude &&
    longitude >= GBA_BOUNDS.minLongitude && longitude <= GBA_BOUNDS.maxLongitude;
}

function distanceMeters(first, second) {
  if (!first || !second || !isValidCoordinate(first.lat, first.lng) || !isValidCoordinate(second.lat, second.lng)) return null;
  const earthRadiusMeters = 6371000;
  const toRadians = degrees => degrees * Math.PI / 180;
  const lat1 = toRadians(Number(first.lat));
  const lat2 = toRadians(Number(second.lat));
  const deltaLat = lat2 - lat1;
  const deltaLng = toRadians(Number(second.lng) - Number(first.lng));
  const a = Math.sin(deltaLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) ** 2;
  return 2 * earthRadiusMeters * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function hammingDistance(firstHash, secondHash) {
  if (!/^[a-f\d]{16}$/i.test(firstHash || "") || !/^[a-f\d]{16}$/i.test(secondHash || "")) return null;
  let bits = BigInt(`0x${firstHash}`) ^ BigInt(`0x${secondHash}`);
  let count = 0;
  while (bits) {
    count += Number(bits & 1n);
    bits >>= 1n;
  }
  return count;
}

module.exports = { isValidCoordinate, isInsideGbaArea, distanceMeters, hammingDistance };
