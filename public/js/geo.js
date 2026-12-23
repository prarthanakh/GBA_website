// FILE: public/js/geo.js
// ROLE: Requests a fresh device location and turns browser errors into clear instructions.
// USED BY: public/js/map-picker.js and public/js/camera.js.

(() => {
  function locationError(error) {
    if (!window.isSecureContext) return "Location access requires localhost or a secure HTTPS website.";
    if (!error) return "Your location could not be read. Enter the coordinates or try again.";
    if (error.code === 1) return "Location permission was blocked. Allow location access in your browser settings.";
    if (error.code === 2) return "Your current location is unavailable. Move to an open area and try again.";
    if (error.code === 3) return "Location took too long. Check that device location is enabled and try again.";
    return "Your location could not be read. Enter the coordinates or try again.";
  }

  function getCurrentLocation() {
    return new Promise((resolve, reject) => {
      if (!window.isSecureContext) return reject(new Error(locationError()));
      if (!navigator.geolocation) return reject(new Error("This browser does not provide location access."));
      navigator.geolocation.getCurrentPosition(
        position => resolve({
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracyM: position.coords.accuracy,
          timestamp: position.timestamp
        }),
        error => reject(new Error(locationError(error))),
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
      );
    });
  }

  window.GBAGeo = { getCurrentLocation, locationError };
})();
