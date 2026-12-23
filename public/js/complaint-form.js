// FILE: public/js/complaint-form.js
// ROLE: Controls the four report steps, validates each panel and prepares a safe review summary.
// USED BY: views/complaints/new.ejs.

(() => {
  const form = document.getElementById("complaint-form");
  if (!form) return;

  const panels = [...form.querySelectorAll("[data-step-panel]")];
  const progress = form.querySelector("[data-step-progress]");
  const progressLabel = form.querySelector("[data-step-label]");
  const progressFill = form.querySelector("[data-step-progress-fill]");
  const counter = form.querySelector("[data-step-counter]");
  const back = form.querySelector("[data-step-back]");
  const next = form.querySelector("[data-step-next]");
  const submit = form.querySelector("[data-submit-report]");
  const summary = form.querySelector("[data-review-summary]");
  const steps = ["Photo", "Location", "Details", "Review and submit"];
  let currentStep = 1;
  let submitting = false;

  function showStep(number) {
    currentStep = number;
    panels.forEach(panel => { panel.hidden = Number(panel.dataset.stepPanel) !== number; });
    progress.setAttribute("aria-valuenow", String(number));
    progressLabel.textContent = `Step ${number} of 4: ${steps[number - 1]}`;
    progressFill.style.width = `${number * 25}%`;
    counter.textContent = `Step ${number} of 4`;
    back.disabled = number === 1;
    next.classList.toggle("hidden", number === 4);
    submit.classList.toggle("hidden", number !== 4);
    if (number === 2 && window.reportMap) window.setTimeout(() => window.reportMap.invalidateSize(), 100);
    const heading = panels[number - 1].querySelector("h2");
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  }

  function validateStep(number) {
    const panel = panels[number - 1];
    const controls = [...panel.querySelectorAll("input, select, textarea")].filter(control => control.willValidate && control.required);
    const invalid = controls.find(control => !control.checkValidity());
    if (invalid) {
      invalid.reportValidity();
      invalid.focus();
      return false;
    }
    if (number === 1 && !form.querySelector('[data-capture-widget] input[type="file"]').files.length) {
      const status = form.querySelector("[data-camera-status]");
      status.textContent = "Choose a photo of the issue before continuing.";
      form.querySelector('[data-capture-widget] input[type="file"]').focus();
      return false;
    }
    if (number === 2 && !validGbaPin()) {
      const status = form.querySelector("[data-location-status]");
      status.textContent = "Choose a location inside the GBA area covered by this prototype.";
      form.querySelector("#latitude").focus();
      return false;
    }
    return true;
  }

  function validGbaPin() {
    const lat = Number(form.querySelector("#latitude").value);
    const lng = Number(form.querySelector("#longitude").value);
    return Number.isFinite(lat) && Number.isFinite(lng) && lat >= 12.70 && lat <= 13.30 && lng >= 77.30 && lng <= 77.90;
  }

  function buildSummary() {
    const values = [
      ["Photo", form.querySelector('[data-capture-widget] input[type="file"]').files[0]?.name || "Selected"],
      ["Location", `${form.querySelector("#latitude").value}, ${form.querySelector("#longitude").value}`],
      ["Category", form.querySelector("#category").selectedOptions[0]?.textContent || ""],
      ["Title", form.querySelector("#title").value],
      ["Description", form.querySelector("#description").value],
      ["Address", form.querySelector("#addressText").value]
    ];
    summary.replaceChildren();
    values.forEach(([label, value]) => {
      const row = document.createElement("div");
      row.className = "grid gap-1 p-3 sm:grid-cols-[10rem_1fr] sm:gap-4";
      const term = document.createElement("dt");
      term.className = "font-semibold text-navy-900";
      term.textContent = label;
      const detail = document.createElement("dd");
      detail.className = "m-0 whitespace-pre-wrap break-words";
      detail.textContent = value;
      row.append(term, detail);
      summary.append(row);
    });
  }

  back.addEventListener("click", () => showStep(Math.max(1, currentStep - 1)));
  next.addEventListener("click", () => {
    if (!validateStep(currentStep)) return;
    if (currentStep === 3) buildSummary();
    showStep(Math.min(4, currentStep + 1));
  });

  form.addEventListener("submit", async event => {
    if (submitting) return;
    event.preventDefault();
    for (let step = 1; step <= 3; step += 1) {
      if (!validateStep(step)) {
        showStep(step);
        return;
      }
    }

    const photoLat = form.querySelector("[data-photo-lat]");
    if (!photoLat.value && window.GBAGeo) {
      try {
        const fix = await window.GBAGeo.getCurrentLocation();
        form.querySelector("[data-photo-lng]").value = fix.lng.toFixed(6);
        photoLat.value = fix.lat.toFixed(6);
        form.querySelector("[data-photo-accuracy]").value = Math.round(fix.accuracyM);
        form.querySelector("[data-capture-method]").value = "device";
      } catch (_error) {
        // The server may still find GPS metadata in the selected photo.
      }
    }

    submitting = true;
    submit.disabled = true;
    submit.textContent = "Submitting…";
    form.submit();
  });

  showStep(1);
})();
