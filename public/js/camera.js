// FILE: public/js/camera.js
// ROLE: Captures a fresh geotagged photo, stamps it, embeds EXIF GPS and prepares its preview.
// USED BY: The reusable capture widget in report and resolution forms.

(() => {
  const widgets = document.querySelectorAll("[data-capture-widget]");
  if (!widgets.length) return;

  widgets.forEach(widget => setupCaptureWidget(widget));

  function setupCaptureWidget(widget) {
    const fileInput = widget.querySelector('input[type="file"]');
    const openButton = widget.querySelector("[data-camera-open]");
    const dialog = widget.querySelector("[data-camera-dialog]");
    const video = widget.querySelector("[data-camera-video]");
    const shutter = widget.querySelector("[data-camera-shutter]");
    const status = widget.querySelector("[data-camera-status]");
    const cameraMessage = widget.querySelector("[data-camera-message]");
    const previewPanel = widget.querySelector("[data-preview-panel]");
    const preview = widget.querySelector("[data-photo-preview]");
    const geotagText = widget.querySelector("[data-photo-geotag]");
    const retakeButton = widget.querySelector("[data-camera-retake]");
    const latInput = widget.querySelector("[data-photo-lat]");
    const lngInput = widget.querySelector("[data-photo-lng]");
    const accuracyInput = widget.querySelector("[data-photo-accuracy]");
    const capturedAtInput = widget.querySelector("[data-photo-captured-at]");
    const methodInput = widget.querySelector("[data-capture-method]");
    let stream = null;
    let previewUrl = null;

    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.piexif) {
      openButton.hidden = true;
      status.textContent = "In-app camera capture is unavailable here. Choose a photo with GPS metadata or allow location access for this upload.";
    }

    openButton.addEventListener("click", startCamera);
    widget.querySelectorAll("[data-camera-close]").forEach(button => button.addEventListener("click", stopCamera));
    shutter.addEventListener("click", capturePhoto);
    fileInput.addEventListener("change", () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      showPreview(file);
      methodInput.value = "";
      readPhotoGps(file).then(geo => {
        if (geo) {
          latInput.value = geo.lat.toFixed(6);
          lngInput.value = geo.lng.toFixed(6);
          accuracyInput.value = "";
          geotagText.textContent = `Photo GPS metadata: ${geo.lat.toFixed(6)}, ${geo.lng.toFixed(6)}.`;
          status.textContent = "Photo location found in its GPS metadata.";
          window.dispatchEvent(new CustomEvent("photo:location", { detail: geo }));
        } else if (!latInput.value) {
          status.textContent = "Photo selected. The server will read its GPS metadata or use a fresh device location.";
        }
      });
    });
    retakeButton.addEventListener("click", () => {
      clearPhoto();
      if (!openButton.hidden) startCamera();
      else fileInput.click();
    });
    window.addEventListener("pagehide", stopTracks);
    dialog.addEventListener("close", stopTracks);

    async function startCamera() {
      if (openButton.hidden) return;
      dialog.showModal();
      cameraMessage.textContent = "Starting the rear camera and checking location permission.";
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false
        });
        video.srcObject = stream;
        await video.play();
        try {
          const fix = await window.GBAGeo.getCurrentLocation();
          cameraMessage.textContent = `Camera ready. Location accuracy is about ${Math.round(fix.accuracyM)} m.`;
        } catch (error) {
          cameraMessage.textContent = error.message;
        }
      } catch (_error) {
        cameraMessage.textContent = "Camera access was unavailable or blocked. Close this window and choose a photo instead.";
      }
    }

    async function capturePhoto() {
      if (!video.videoWidth || !video.videoHeight) {
        cameraMessage.textContent = "Wait for the camera preview, or close the camera and choose a photo.";
        return;
      }
      shutter.disabled = true;
      try {
        const fix = await window.GBAGeo.getCurrentLocation();
        const now = new Date();
        const canvas = document.createElement("canvas");
        const scale = Math.min(1, 1600 / Math.max(video.videoWidth, video.videoHeight));
        canvas.width = Math.round(video.videoWidth * scale);
        canvas.height = Math.round(video.videoHeight * scale);
        const context = canvas.getContext("2d");
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        const bandHeight = Math.max(52, Math.round(canvas.height * 0.07));
        context.fillStyle = "rgba(0, 0, 0, 0.76)";
        context.fillRect(0, canvas.height - bandHeight, canvas.width, bandHeight);
        context.fillStyle = "#FFFFFF";
        context.font = `600 ${Math.max(14, Math.round(canvas.width / 70))}px Arial, sans-serif`;
        context.textBaseline = "middle";
        context.fillText(`Lat ${fix.lat.toFixed(6)}  Lng ${fix.lng.toFixed(6)}  ±${Math.round(fix.accuracyM)} m`, 12, canvas.height - bandHeight * 0.65);
        context.font = `${Math.max(13, Math.round(canvas.width / 85))}px Arial, sans-serif`;
        context.fillText(formatLocalDate(now), 12, canvas.height - bandHeight * 0.25);

        const sourceUrl = canvas.toDataURL("image/jpeg", 0.85);
        const stampedUrl = addExif(sourceUrl, fix, now);
        const response = await fetch(stampedUrl);
        const blob = await response.blob();
        const file = new File([blob], `gba-${now.getTime()}.jpg`, { type: "image/jpeg", lastModified: now.getTime() });
        const transfer = new DataTransfer();
        transfer.items.add(file);
        fileInput.files = transfer.files;
        latInput.value = fix.lat.toFixed(6);
        lngInput.value = fix.lng.toFixed(6);
        accuracyInput.value = Math.round(fix.accuracyM);
        capturedAtInput.value = now.toISOString();
        methodInput.value = "camera";
        showPreview(file);
        geotagText.textContent = `Captured at ${fix.lat.toFixed(6)}, ${fix.lng.toFixed(6)} with about ${Math.round(fix.accuracyM)} m accuracy.`;
        status.textContent = "Photo captured with a location stamp and GPS metadata.";
        window.dispatchEvent(new CustomEvent("photo:location", { detail: fix }));
        stopCamera();
      } catch (error) {
        cameraMessage.textContent = error.message || "The photo could not be stamped. Check location access and try again.";
      } finally {
        shutter.disabled = false;
      }
    }

    function addExif(dataUrl, fix, date) {
      const piexif = window.piexif;
      const gps = {};
      gps[piexif.GPSIFD.GPSVersionID] = [2, 3, 0, 0];
      gps[piexif.GPSIFD.GPSLatitudeRef] = fix.lat >= 0 ? "N" : "S";
      gps[piexif.GPSIFD.GPSLatitude] = piexif.GPSHelper.degToDmsRational(fix.lat);
      gps[piexif.GPSIFD.GPSLongitudeRef] = fix.lng >= 0 ? "E" : "W";
      gps[piexif.GPSIFD.GPSLongitude] = piexif.GPSHelper.degToDmsRational(fix.lng);
      const exif = {};
      exif[piexif.ExifIFD.DateTimeOriginal] = formatExifDate(date);
      return piexif.insert(piexif.dump({ "0th": {}, Exif: exif, GPS: gps, "1st": {}, thumbnail: null }), dataUrl);
    }

    function readPhotoGps(file) {
      if (file.type !== "image/jpeg" || !window.piexif) return Promise.resolve(null);
      return new Promise(resolve => {
        const reader = new FileReader();
        reader.onload = () => {
          try {
            const gps = window.piexif.load(reader.result).GPS;
            const latitude = dmsToDegrees(gps[window.piexif.GPSIFD.GPSLatitude]);
            const longitude = dmsToDegrees(gps[window.piexif.GPSIFD.GPSLongitude]);
            const lat = gps[window.piexif.GPSIFD.GPSLatitudeRef] === "S" ? -latitude : latitude;
            const lng = gps[window.piexif.GPSIFD.GPSLongitudeRef] === "W" ? -longitude : longitude;
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) return resolve(null);
            resolve({ lat, lng, accuracyM: null });
          } catch (_error) {
            resolve(null);
          }
        };
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(file);
      });
    }

    function showPreview(file) {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = URL.createObjectURL(file);
      preview.src = previewUrl;
      previewPanel.classList.remove("hidden");
    }

    function clearPhoto() {
      fileInput.value = "";
      preview.removeAttribute("src");
      previewPanel.classList.add("hidden");
      [latInput, lngInput, accuracyInput, capturedAtInput, methodInput].forEach(input => { input.value = ""; });
      geotagText.textContent = "Photo location details will be shown here.";
      status.textContent = "Location information is required. Use the camera or choose a photo with GPS metadata.";
    }

    function stopCamera() {
      stopTracks();
      if (dialog.open) dialog.close();
    }

    function stopTracks() {
      if (stream) stream.getTracks().forEach(track => track.stop());
      stream = null;
      if (video) video.srcObject = null;
    }
  }

  function formatExifDate(date) {
    const pad = number => String(number).padStart(2, "0");
    return `${date.getFullYear()}:${pad(date.getMonth() + 1)}:${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  function dmsToDegrees(values) {
    if (!Array.isArray(values) || values.length < 3) return NaN;
    const [degrees, minutes, seconds] = values.map(value => Array.isArray(value) ? Number(value[0]) / Number(value[1]) : Number(value));
    return degrees + minutes / 60 + seconds / 3600;
  }

  function formatLocalDate(date) {
    return date.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }) + " IST";
  }
})();
