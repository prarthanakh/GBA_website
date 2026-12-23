// FILE: public/js/live.js
// ROLE: Applies safe live page updates, tracks the SSE connection and polls when needed.

(() => {
  const status = document.querySelector("[data-live-status]");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let source;
  let failures = 0;
  let pollTimer;
  let retryTimer;
  let lastEventId = 0;

  function setConnectionState(message, connected = false) {
    if (!status) return;
    status.textContent = message;
    status.classList.toggle("text-emerald-700", connected);
    status.classList.toggle("text-slate-500", !connected);
  }

  function highlight(element) {
    if (!element) return;
    element.classList.add("bg-amber-50");
    window.setTimeout(() => element.classList.remove("bg-amber-50"), reducedMotion ? 900 : 1600);
  }

  function updateStats(stats) {
    if (!stats) return;
    for (const [key, value] of Object.entries(stats)) {
      const target = document.querySelector(`[data-live-stat="${key}"]`);
      if (target) { target.textContent = value; highlight(target); }
    }
  }

  function updateUnread(notifications) {
    if (!notifications) return;
    const badge = document.querySelector("[data-live-unread-count]");
    if (!badge) return;
    const count = Number(notifications.unreadCount) || 0;
    badge.textContent = String(count);
    badge.hidden = count < 1;
    badge.setAttribute("aria-label", `${count} unread notification${count === 1 ? "" : "s"}`);
  }

  function makeText(tag, value, className) {
    const node = document.createElement(tag);
    node.textContent = value == null ? "" : String(value);
    if (className) node.className = className;
    return node;
  }

  function renderAdmin(admin) {
    if (!admin) return;
    for (const [key, value] of Object.entries(admin.counts || {})) {
      const target = document.querySelector(`[data-live-admin-count="${key}"]`);
      if (target) { target.textContent = String(value); highlight(target); }
    }
    const container = document.querySelector("[data-live-admin-rows]");
    if (!container) return;
    container.replaceChildren();
    container.className = admin.complaints.length
      ? "mt-3 overflow-hidden rounded-lg border border-slate-200 bg-white"
      : "mt-4 rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center text-slate-600";
    if (!admin.complaints.length) {
      container.textContent = "No complaints in this queue.";
      return;
    }
    const rows = document.createElement("div");
    rows.className = "divide-y divide-slate-200";
    for (const item of admin.complaints) {
      const article = document.createElement("article");
      article.className = "flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between";
      const info = document.createElement("div"); info.className = "min-w-0";
      info.append(makeText("p", `${item.complaintCode} · ${item.category}`, "text-xs font-semibold text-gba-700"));
      const title = makeText("a", item.title, "mt-1 block truncate font-semibold text-slate-900 hover:underline");
      title.href = `/complaints/${encodeURIComponent(item._id)}`; info.append(title);
      info.append(makeText("p", `Filed by ${item.citizenId ? item.citizenId.name : "Unknown citizen"} · ${new Date(item.createdAt).toLocaleString()}`, "mt-1 text-sm text-slate-600"));
      info.append(makeText("p", item.assignedAdminId ? `Assigned to ${item.assignedAdminId.name}` : "Unassigned", "mt-1 text-xs text-slate-500"));
      if (item.filedOnBehalf) info.append(makeText("p", "Assisted report for a resident", "mt-1 text-xs text-slate-600"));
      if (item.intakeVerified) info.append(makeText("span", "Volunteer intake verified", "mt-2 inline-block rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-xs font-semibold"));
      else if (item.intakeCheckCount) info.append(makeText("span", `${item.intakeCheckCount} volunteer intake check(s)`, "mt-2 inline-block rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs"));
      const actions = document.createElement("div"); actions.className = "flex items-center gap-3";
      actions.append(makeText("span", item.status.replaceAll("_", " "), "rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold"));
      const link = makeText("a", "Review", "secondary-button"); link.href = `/complaints/${encodeURIComponent(item._id)}`; actions.append(link);
      article.append(info, actions); rows.append(article);
    }
    container.append(rows);
    highlight(container);
  }

  function renderCitizen(citizen) {
    if (!citizen) return;
    const container = document.querySelector("[data-live-citizen-rows]");
    if (!container) return;
    container.replaceChildren();
    container.className = citizen.complaints.length ? "mt-6 space-y-3" : "mt-8 rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center";
    if (!citizen.complaints.length) {
      container.append(makeText("p", "No complaints yet", "font-medium"));
      const link = makeText("a", "Report your first issue", "primary-button mt-4"); link.href = "/complaints/new"; container.append(link);
      return;
    }
    for (const item of citizen.complaints) {
      const link = makeText("a", "", "block rounded-lg border border-slate-200 bg-white p-4 hover:border-gba-700");
      link.href = `/complaints/${encodeURIComponent(item._id)}`;
      const row = document.createElement("div"); row.className = "flex flex-wrap items-center justify-between gap-2";
      row.append(makeText("span", item.title, "font-semibold"));
      row.append(makeText("span", item.status.replaceAll("_", " "), "rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold"));
      link.append(row);
      link.append(makeText("p", `${item.complaintCode} · ${item.category} · ${new Date(item.createdAt).toLocaleDateString()}`, "mt-2 text-sm text-slate-600"));
      link.append(makeText("p", item.addressText, "mt-1 text-sm text-slate-600"));
      container.append(link);
    }
    highlight(container);
  }

  function renderSupervisor(supervisor) {
    if (!supervisor) return;
    for (const [key, value] of Object.entries(supervisor.counts || {})) {
      const target = document.querySelector(`[data-live-supervisor-count="${key}"]`);
      if (target) { target.textContent = String(value); highlight(target); }
    }
  }

  async function refresh() {
    const query = window.location.pathname === "/admin/dashboard" ? window.location.search : "";
    const response = await fetch(`/api/live/summary${query}`, { headers: { Accept: "application/json" }, cache: "no-store" });
    if (!response.ok) throw new Error("Live summary unavailable");
    const data = await response.json();
    updateStats(data.stats);
    updateUnread(data.notifications);
    renderAdmin(data.admin);
    renderCitizen(data.citizen);
    renderSupervisor(data.supervisor);
    const updated = document.querySelector("[data-live-updated]");
    if (updated) updated.textContent = `Updated ${new Date().toLocaleTimeString()}`;
  }

  function startPolling() {
    if (pollTimer) return;
    setConnectionState("Live updates unavailable · checking every 10 seconds");
    pollTimer = window.setInterval(() => refresh().catch(() => setConnectionState("Reconnecting…")), 10000);
    retryTimer = window.setInterval(connect, 30000);
  }

  function connect() {
    if (source) source.close();
    source = new EventSource("/events");
    source.onopen = () => {
      failures = 0;
      setConnectionState("Live", true);
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      if (retryTimer) { clearInterval(retryTimer); retryTimer = null; }
    };
    source.addEventListener("update", event => {
      try {
        const data = JSON.parse(event.data);
        if (data.id <= lastEventId) return;
        lastEventId = data.id;
        refresh().catch(() => setConnectionState("Reconnecting…"));
      } catch { /* Ignore malformed events and keep the connection open. */ }
    });
    source.onerror = () => {
      failures += 1;
      setConnectionState("Reconnecting…");
      if (failures >= 3) { source.close(); source = null; startPolling(); }
    };
  }

  refresh().catch(() => setConnectionState("Live data unavailable"));
  connect();
})();
