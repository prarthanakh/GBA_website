// FILE: public/js/volunteer-dashboard.js
// ROLE: Finds nearby volunteer tasks by GPS and displays their locations on a Leaflet map.

(() => {
  const locationButton = document.querySelector("[data-volunteer-location]");
  const locationStatus = document.querySelector("[data-volunteer-location-status]");
  if (locationButton) {
    locationButton.addEventListener("click", () => {
      if (!navigator.geolocation) {
        locationStatus.textContent = "Location is not available in this browser. Add a home pin to your volunteer profile.";
        return;
      }
      locationButton.disabled = true;
      locationStatus.textContent = "Getting your current location…";
      navigator.geolocation.getCurrentPosition(position => {
        const params = new URLSearchParams({ lat: position.coords.latitude, lng: position.coords.longitude });
        window.location.assign(`/volunteer/dashboard?${params.toString()}`);
      }, error => {
        locationButton.disabled = false;
        locationStatus.textContent = error.code === 1
          ? "Location permission was denied. Allow access or use your saved home pin."
          : "Could not get your location. Try again or use your saved home pin.";
      }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
    });
  }

  const mapElement = document.getElementById("volunteer-map");
  if (!mapElement || !window.L) return;
  const center = [Number(mapElement.dataset.originLat), Number(mapElement.dataset.originLng)];
  const map = L.map(mapElement).setView(center, 13);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "© OpenStreetMap contributors"
  }).addTo(map);
  L.circleMarker(center, { radius: 8, color: "#123F73", fillOpacity: 0.8 }).addTo(map).bindPopup("Your search location");
  let tasks = [];
  try { tasks = JSON.parse(mapElement.dataset.tasks || "[]"); } catch (_error) { tasks = []; }
  const points = [center];
  tasks.forEach(task => {
    const point = [Number(task.lat), Number(task.lng)];
    if (!Number.isFinite(point[0]) || !Number.isFinite(point[1])) return;
    const marker = L.circleMarker(point, {
      radius: 7,
      color: task.type === "INTAKE" ? "#1B6B3A" : "#C2570C",
      fillOpacity: 0.9
    }).addTo(map);
    const popup = document.createElement("span");
    popup.textContent = `${task.code} · ${task.type === "INTAKE" ? "Intake check" : "Fix check"}`;
    marker.bindPopup(popup);
    points.push(point);
  });
  if (points.length > 1) map.fitBounds(points, { padding: [20, 20], maxZoom: 15 });
})();
