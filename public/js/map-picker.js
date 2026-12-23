// FILE: public/js/map-picker.js
// ROLE: Lets the reporter set a draggable complaint pin with a GPS accuracy circle.
// USED BY: views/complaints/new.ejs.

(() => {
  const section = document.querySelector("[data-map-picker]");
  if (!section) return;

  const latitude = section.querySelector("#latitude");
  const longitude = section.querySelector("#longitude");
  const accuracy = section.querySelector("[data-location-accuracy]");
  const status = section.querySelector("[data-location-status]");
  const locateButton = section.querySelector("[data-use-current-location]");
  const mapElement = section.querySelector("#complaint-map");
  let map = null;
  let marker = null;
  let accuracyCircle = null;

  function displayStatus(message) {
    status.textContent = message;
  }

  function setPin(lat, lng, accuracyM = null, fromDevice = false) {
    latitude.value = Number(lat).toFixed(6);
    longitude.value = Number(lng).toFixed(6);
    if (accuracyM !== null && Number.isFinite(Number(accuracyM))) accuracy.value = Math.round(Number(accuracyM));
    if (map) {
      const point = [Number(lat), Number(lng)];
      if (marker) marker.setLatLng(point);
      else marker = window.L.marker(point, { draggable: true }).addTo(map);
      map.setView(point, 17);
      if (accuracyCircle) accuracyCircle.remove();
      if (accuracyM !== null && Number.isFinite(Number(accuracyM))) {
        accuracyCircle = window.L.circle(point, { radius: Number(accuracyM), color: "#123F73", fillOpacity: 0.12 }).addTo(map);
      }
    }
    if (fromDevice) {
      const photoLat = document.querySelector("[data-photo-lat]");
      const photoLng = document.querySelector("[data-photo-lng]");
      const photoAccuracy = document.querySelector("[data-photo-accuracy]");
      const captureMethod = document.querySelector("[data-capture-method]");
      if (photoLat && !photoLat.value) {
        photoLat.value = Number(lat).toFixed(6);
        photoLng.value = Number(lng).toFixed(6);
        photoAccuracy.value = Math.round(Number(accuracyM));
        captureMethod.value = "device";
      }
    }
  }

  if (window.L && mapElement) {
    const initialLat = Number(latitude.value) || 12.9716;
    const initialLng = Number(longitude.value) || 77.5946;
    map = window.L.map(mapElement).setView([initialLat, initialLng], latitude.value && longitude.value ? 16 : 12);
    window.reportMap = map;
    window.L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "&copy; OpenStreetMap contributors"
    }).addTo(map);
    marker = window.L.marker([initialLat, initialLng], { draggable: true }).addTo(map);
    if (latitude.value && longitude.value) setPin(initialLat, initialLng);
    map.on("click", event => {
      setPin(event.latlng.lat, event.latlng.lng);
      displayStatus("Map pin updated. Use my current location to add a device location reading.");
    });
    marker.on("dragend", event => {
      const position = event.target.getLatLng();
      latitude.value = position.lat.toFixed(6);
      longitude.value = position.lng.toFixed(6);
      displayStatus("Map pin updated. Photo location and issue location are stored separately.");
    });
  } else {
    displayStatus("Map tiles could not load. Enter the coordinates below; photo location still needs GPS or photo metadata.");
  }

  function useCurrentLocation() {
    if (!navigator.geolocation || !window.isSecureContext) {
      displayStatus(window.GBAGeo.locationError());
      return;
    }
    locateButton.disabled = true;
    displayStatus("Getting a high-accuracy location. You can adjust the pin on the map.");
    let bestPosition = null;
    let watchId = null;
    const startedAt = Date.now();
    const timeoutId = window.setTimeout(() => finish(), 20000);

    function finish(errorMessage) {
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      window.clearTimeout(timeoutId);
      locateButton.disabled = false;
      if (bestPosition) {
        setPin(bestPosition.lat, bestPosition.lng, bestPosition.accuracyM, true);
        displayStatus(`Location set with about ${Math.round(bestPosition.accuracyM)} m accuracy.`);
      } else if (errorMessage) {
        displayStatus(errorMessage);
      } else {
        displayStatus("No location fix arrived. Enter coordinates or try again in an open area.");
      }
    }

    watchId = navigator.geolocation.watchPosition(position => {
      bestPosition = {
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        accuracyM: position.coords.accuracy
      };
      setPin(bestPosition.lat, bestPosition.lng, bestPosition.accuracyM, true);
      if (bestPosition.accuracyM <= 30 || Date.now() - startedAt >= 20000) finish();
    }, error => finish(window.GBAGeo.locationError(error)), { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  }

  locateButton.addEventListener("click", useCurrentLocation);
  window.addEventListener("photo:location", event => {
    const point = event.detail;
    setPin(point.lat, point.lng, point.accuracyM, false);
    displayStatus("The map pin was set to the photo's captured location. You can adjust it if needed.");
  });
})();
