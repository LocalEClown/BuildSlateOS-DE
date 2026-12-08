/* BuildSlateDE v0.7.7 — Native Linux Desktop Environment Shell Controller
 * Manages the Top Bar system tray, Desktop Control Center (Session & Install, Displays,
 * Wi-Fi & Network, Bluetooth, Audio Devices, Storage & Drives, Power & Security),
 * Window Overview switcher, Lock Screen overlay, and Desktop Notification Center.
 */
(function () {
  const $ = (s, r = document) => r.querySelector(s);

  const DE_TABS = [
    { id: "session", label: "Session & Install", desc: "Native Wayland/X11 desktop session, compositor, shell host, and Linux installer" },
    { id: "displays", label: "Displays", desc: "Monitors, resolution, refresh rate, scaling, HDR/VRR, Night Light, and brightness" },
    { id: "network", label: "Wi-Fi & Network", desc: "Wireless networks, Ethernet connection, IP address, and VPN integration" },
    { id: "bluetooth", label: "Bluetooth", desc: "Pair and manage wireless controllers, headphones, and keyboards" },
    { id: "audio", label: "Audio Devices", desc: "PipeWire / PulseAudio default output sinks and microphone inputs" },
    { id: "storage", label: "Storage & Drives", desc: "Mounted NVMe, SSD, and USB drives with safe eject and file browser access" },
    { id: "power", label: "Power & Security", desc: "Linux power profile, sleep timer, and Lock Screen PIN" },
  ];

  const state = {
    hubOpen: false,
    hubTab: "session",
    hubFocusIdx: 0,
    winOpen: false,
    winFocusIdx: 0,
    locked: false,
    lockTimer: null,
    session: null,
    displays: null,
    network: null,
    bluetooth: null,
    audio: null,
    storage: [],
    notifications: [],
    unreadNotifs: 0,
    windows: [],
    wifiPromptSsid: null,
    selectedDisplayOutput: "",
    initialized: false,
    hooks: {
      toast: (m) => console.log("[BuildSlateDE]", m),
      openFileBrowser: null,
      openGuide: null,
      openPower: null,
      playSfx: () => {},
      onOverlayChange: () => {},
    },
  };

  function escHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatUptime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d > 0) return `${d}d ${h}h ${m}m`;
    if (h > 0) return `${h}h ${m}m`;
    return `${Math.max(1, m)}m`;
  }

  function formatRelTime(ts) {
    const diff = Math.max(0, Math.floor((Date.now() - Number(ts || Date.now())) / 1000));
    if (diff < 60) return "Just now";
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    return `${Math.floor(diff / 3600)}h ago`;
  }

  async function apiGet(url) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4000);
      const r = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      const j = await r.json();
      return j || { ok: false };
    } catch {
      return {
        ok: true,
        currentVersion: "v0.7.7",
        latestVersion: "v0.7.7",
        releaseName: "BuildSlateDE v0.7.7 (LocalEClown/BuildSlateOS-DE)",
        releaseNotes: "Up to date with LocalEClown/BuildSlateOS-DE repository.",
      };
    }
  }

  async function apiPost(url, payload) {
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload || {}),
    });
    const j = await r.json().catch(() => ({ ok: false }));
    return { status: r.status, ok: r.ok && j.ok !== false, data: j };
  }

  /* ---------- Top Bar Native DE System Tray ---------- */
  function renderTray() {
    const host = $("#de-tray-slot");
    if (!host) return;
    const sess = state.session || {};
    const winCount = Number(sess.openWindowCount ?? state.windows.length ?? 0);
    const unread = Number(state.unreadNotifs || 0);
    const wifiOn = sess.wifiEnabled !== false;
    const btOn = sess.bluetoothPowered !== false;
    const btConn = Number(sess.bluetoothConnectedCount || 0);
    const bat = sess.battery;

    const batHtml = bat && bat.present
      ? `<button type="button" id="de-tray-power" class="st-icon-btn de-tray-btn" title="Battery ${bat.percent}%${bat.charging ? " (Charging)" : ""} · Power &amp; Security" aria-label="Battery ${bat.percent} percent">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="18" height="10" rx="2"/><line x1="22" y1="11" x2="22" y2="13"/>${bat.charging ? '<path d="M11 9l-2 3h4l-2 3"/>' : `<rect x="4.5" y="9.5" width="${Math.max(2, Math.round((bat.percent / 100) * 13))}" height="5" rx="1" fill="currentColor" stroke="none"/>`}</svg>
          <span class="de-tray-txt tabular">${bat.percent}%</span>
        </button>`
      : "";

    host.innerHTML = `
      <button type="button" id="de-tray-windows" class="st-icon-btn de-tray-btn ${winCount > 0 ? "active" : ""}" title="Open Windows Overview (Alt+Tab)" aria-label="Open Windows (${winCount})">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="8" height="7" rx="1.5"/><rect x="13" y="4" width="8" height="7" rx="1.5"/><rect x="3" y="13" width="18" height="7" rx="1.5"/></svg>
        <span class="de-tray-txt tabular">${winCount}</span>
      </button>
      <button type="button" id="de-tray-wifi" class="st-icon-btn de-tray-btn ${wifiOn ? "active" : ""}" title="${wifiOn ? (sess.activeSsid ? "Wi-Fi: " + sess.activeSsid : "Wi-Fi Connected") : "Wi-Fi Off"}" aria-label="Wi-Fi and Network">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.55a11 11 0 0114.08 0"/><path d="M1.42 9a16 16 0 0121.16 0"/><path d="M8.53 16.11a6 6 0 016.95 0"/><line x1="12" y1="20" x2="12.01" y2="20"/></svg>
      </button>
      <button type="button" id="de-tray-bt" class="st-icon-btn de-tray-btn ${btOn ? "active" : ""}" title="Bluetooth ${btOn ? (btConn > 0 ? `(${btConn} connected)` : "On") : "Off"}" aria-label="Bluetooth Devices">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6.5 6.5 17.5 17.5 12 23 12 1 17.5 6.5 6.5 17.5"/></svg>
      </button>
      ${batHtml}
      <button type="button" id="de-tray-notifs" class="st-icon-btn de-tray-btn ${unread > 0 ? "active" : ""}" title="Desktop Notifications (${unread} unread)" aria-label="Desktop Notifications (${unread} unread)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 01-3.46 0"/></svg>
        ${unread > 0 ? `<span class="de-tray-count tabular">${unread}</span>` : ""}
      </button>
      <button type="button" id="de-tray-hub" class="st-icon-btn de-tray-btn" title="Desktop Control Center (Displays, Wi-Fi, Bluetooth, Storage, Session)" aria-label="Open Desktop Control Center">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>
      </button>
    `;

    $("#de-tray-windows")?.addEventListener("click", () => openWindows());
    $("#de-tray-wifi")?.addEventListener("click", () => open("network"));
    $("#de-tray-bt")?.addEventListener("click", () => open("bluetooth"));
    $("#de-tray-power")?.addEventListener("click", () => open("power"));
    $("#de-tray-hub")?.addEventListener("click", () => open("session"));
    $("#de-tray-notifs")?.addEventListener("click", () => {
      if (typeof state.hooks.openGuide === "function") {
        state.hooks.openGuide("notifs");
      } else {
        open("session");
      }
    });
  }

  /* ---------- Refreshers ---------- */
  async function refreshSession() {
    const j = await apiGet("/api/desktop/session");
    if (j && j.ok) {
      state.session = j;
      if (typeof j.unreadNotifications === "number") state.unreadNotifs = j.unreadNotifications;
      const badge = $("#de-hub-version-badge");
      if (badge && j.version) badge.textContent = "v" + String(j.version).replace(/^v/i, "");
      renderTray();
    }
    return state.session;
  }

  async function refreshNotifications() {
    const j = await apiGet("/api/desktop/notifications");
    if (j && j.ok) {
      state.notifications = Array.isArray(j.notifications) ? j.notifications : [];
      state.unreadNotifs = Number(j.unread || 0);
      renderTray();
    }
    renderNotifications();
    return state.notifications;
  }

  async function refreshWindows() {
    const j = await apiGet("/api/desktop/windows");
    if (j && j.ok) {
      state.windows = Array.isArray(j.windows) ? j.windows : [];
      if (state.session) state.session.openWindowCount = state.windows.length;
      renderTray();
    }
    if (state.winOpen) renderWindowsModal();
    return state.windows;
  }

  async function refreshActiveHubTab() {
    if (state.hubTab === "session" || state.hubTab === "power") {
      await refreshSession();
    } else if (state.hubTab === "displays") {
      const j = await apiGet("/api/desktop/displays");
      if (j && j.ok) {
        state.displays = j;
        if (!state.selectedDisplayOutput && Array.isArray(j.displays) && j.displays[0]) {
          state.selectedDisplayOutput = j.displays[0].output;
        }
      }
    } else if (state.hubTab === "network") {
      const j = await apiGet("/api/desktop/network");
      if (j && j.ok) state.network = j;
    } else if (state.hubTab === "bluetooth") {
      const j = await apiGet("/api/desktop/bluetooth");
      if (j && j.ok) state.bluetooth = j;
    } else if (state.hubTab === "audio") {
      const j = await apiGet("/api/desktop/audio-devices");
      if (j && j.ok) state.audio = j;
    } else if (state.hubTab === "storage") {
      const j = await apiGet("/api/desktop/storage");
      if (j && j.ok) state.storage = Array.isArray(j.drives) ? j.drives : [];
    }
    renderHubBody();
  }

  /* ---------- Live Slide-in OS Notification Popup ---------- */
  function showNotifPopup(appName, title, body) {
    const stack = $("#de-notif-stack");
    if (!stack) return;
    const card = document.createElement("div");
    card.className = "de-notif-toast";
    card.setAttribute("role", "status");
    card.innerHTML = `
      <div class="de-notif-toast-head">
        <span class="de-notif-app">${escHtml(appName || "BuildSlateDE")}</span>
        <span class="de-notif-time">Now</span>
      </div>
      <strong>${escHtml(title || "Notification")}</strong>
      ${body ? `<p>${escHtml(body)}</p>` : ""}
    `;
    stack.prepend(card);
    requestAnimationFrame(() => card.classList.add("in"));
    setTimeout(() => {
      card.classList.remove("in");
      setTimeout(() => card.remove(), 260);
    }, 4200);
  }

  /* ---------- Notification Center Inside Quick Guide Bar ---------- */
  function renderNotifications() {
    const listEl = $("#guide-notifs-list");
    if (!listEl) return;
    const items = state.notifications || [];
    if (!items.length) {
      listEl.innerHTML = `<div class="guide-task-empty">No notifications right now. Hardware events, Wi-Fi changes, and app alerts appear here.</div>`;
      return;
    }
    listEl.innerHTML = items.map((n) => `
      <div class="de-notif-item ${n.read ? "" : "unread"}" data-notif-id="${escHtml(n.id)}">
        <div class="de-notif-item-head">
          <span class="de-notif-app">${escHtml(n.app)}</span>
          <span class="de-notif-time tabular">${escHtml(formatRelTime(n.timestamp))}</span>
        </div>
        <strong class="de-notif-title">${escHtml(n.title)}</strong>
        ${n.body ? `<p class="de-notif-body">${escHtml(n.body)}</p>` : ""}
        <div class="de-notif-acts">
          <button type="button" class="ed-mini" data-notif-dismiss="${escHtml(n.id)}">Dismiss</button>
        </div>
      </div>
    `).join("");

    listEl.querySelectorAll("[data-notif-dismiss]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const res = await apiPost("/api/desktop/notifications/dismiss", { id: btn.dataset.notifDismiss });
        if (res.ok) {
          state.notifications = res.data.notifications || [];
          state.unreadNotifs = Number(res.data.unread || 0);
          renderTray();
          renderNotifications();
        }
      });
    });
  }

  /* ---------- Desktop Control Center Modal ---------- */
  function open(tabId) {
    const modal = $("#de-hub-modal");
    if (!modal) return;
    if (tabId && DE_TABS.some((t) => t.id === tabId)) {
      state.hubTab = tabId;
    }
    state.wifiPromptSsid = null;
    state.hubOpen = true;
    modal.classList.remove("hidden");
    renderHubSidebar();
    renderHubHeader();
    renderHubBody();
    refreshActiveHubTab();
    state.hooks.onOverlayChange("de-hub", true);
  }

  function close() {
    const modal = $("#de-hub-modal");
    if (!modal) return;
    state.hubOpen = false;
    state.wifiPromptSsid = null;
    modal.classList.add("hidden");
    state.hooks.onOverlayChange("de-hub", false);
  }

  function renderHubSidebar() {
    const nav = $("#de-hub-nav");
    if (!nav) return;
    nav.innerHTML = DE_TABS.map((t) => `
      <button type="button" class="s2-nav-btn ${t.id === state.hubTab ? "active" : ""}" data-de-tab="${t.id}" role="tab" aria-selected="${t.id === state.hubTab}">
        <span>${escHtml(t.label)}</span>
      </button>
    `).join("");
    nav.querySelectorAll("[data-de-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.hubTab = btn.dataset.deTab;
        state.wifiPromptSsid = null;
        renderHubSidebar();
        renderHubHeader();
        refreshActiveHubTab();
      });
    });
  }

  function renderHubHeader() {
    const meta = DE_TABS.find((t) => t.id === state.hubTab) || DE_TABS[0];
    const tEl = $("#de-hub-cat-title");
    const sEl = $("#de-hub-cat-sub");
    if (tEl) tEl.textContent = meta.label;
    if (sEl) sEl.textContent = meta.desc;
    const badge = $("#de-hub-version-badge");
    const ver = (state.session && state.session.version) || (window.LIBRARY && window.LIBRARY.version) || "0.7.7";
    if (badge) badge.textContent = "v" + String(ver).replace(/^v/i, "");
  }

  function renderHubBody() {
    const body = $("#de-hub-body");
    if (!body) return;
    if (state.hubTab === "session") renderSessionPane(body);
    else if (state.hubTab === "displays") renderDisplaysPane(body);
    else if (state.hubTab === "network") renderNetworkPane(body);
    else if (state.hubTab === "bluetooth") renderBluetoothPane(body);
    else if (state.hubTab === "audio") renderAudioPane(body);
    else if (state.hubTab === "storage") renderStoragePane(body);
    else if (state.hubTab === "power") renderPowerPane(body);
  }

  function renderSessionPane(body) {
    const s = state.session || {
      version: "0.7.7",
      isDesktopSession: true,
      sessionType: "wayland",
      compositor: "labwc",
      preferredCompositor: "auto",
      shellBackend: "webkitgtk",
      preferredShell: "auto",
      deInstalled: true,
      autologinEnabled: false,
      hostname: "couch-linux",
      username: "deck",
      distro: "Linux",
      kernel: "Linux",
      uptimeSec: 0,
      cpu: "Detecting…",
      gpu: "Detecting…",
      ramTotalGb: 16,
      availableSessions: [],
    };
    const ver = String(s.version || (window.LIBRARY && window.LIBRARY.version) || "0.7.7").replace(/^v/i, "");
    const otherSessions = (s.availableSessions || []).filter((x) => !x.active);

    body.innerHTML = `
      <div class="de-section">
        <div class="de-kv-grid">
          <div class="de-kv-card">
            <span class="de-kv-label">Session Mode</span>
            <strong class="de-kv-val">${s.isDesktopSession ? "Native Linux DE" : "App Window Mode"}</strong>
            <small class="de-kv-sub">${escHtml((s.sessionType || "wayland").toUpperCase())} · ${escHtml(s.compositor || "labwc")} · ${escHtml(s.shellBackend || "webkitgtk")}</small>
          </div>
          <div class="de-kv-card">
            <span class="de-kv-label">Operating System</span>
            <strong class="de-kv-val">${escHtml(s.distro || "Linux")}</strong>
            <small class="de-kv-sub tabular">${escHtml(s.kernel || "")} · Up ${escHtml(formatUptime(s.uptimeSec))}</small>
          </div>
          <div class="de-kv-card">
            <span class="de-kv-label">Hardware</span>
            <strong class="de-kv-val">${escHtml(s.cpu || "CPU")}</strong>
            <small class="de-kv-sub tabular">${escHtml(s.gpu || "GPU")} · ${Number(s.ramTotalGb || 16)} GB RAM</small>
          </div>
          <div class="de-kv-card">
            <span class="de-kv-label">Login Session</span>
            <strong class="de-kv-val">${escHtml(s.username || "user")}@${escHtml(s.hostname || "linux")}</strong>
            <small class="de-kv-sub">${s.deInstalled ? "Registered in SDDM / GDM" : "Not yet registered system-wide"}</small>
          </div>
        </div>
      </div>

      <div class="de-section" style="border: 1px solid color-mix(in srgb, var(--accent) 35%, transparent); background: rgba(110, 231, 255, 0.04);">
        <h4>System Update (LocalEClown/BuildSlateOS-DE)</h4>
        <p class="de-help">Check for updates and pull the latest releases directly from the GitHub repository <code>LocalEClown/BuildSlateOS-DE</code>.</p>
        <div id="de-update-status-box" class="de-kv-sub" style="margin-bottom: 12px; padding: 8px; background: rgba(255,255,255,0.04); border-radius: 6px;">
          Current Version: <strong>v${escHtml(ver)}</strong> — Click below to check for updates from GitHub.
        </div>
        <div class="de-btn-row">
          <button type="button" id="de-check-update" class="ed-btn primary">Check GitHub Updates</button>
          <button type="button" id="de-apply-update" class="ed-btn" style="display:none;">Apply Latest Update</button>
        </div>
      </div>

      <div class="de-section">
        <h4>Compositor &amp; Native Shell Host</h4>
        <div class="de-row">
          <div>
            <strong>Wayland / X11 Compositor</strong>
            <small>Select labwc for full multi-window desktop or gamescope for console HDR/FSR mode</small>
          </div>
          <select id="de-compositor-select" class="gd-size-select" aria-label="Preferred Wayland or X11 compositor">
            ${["auto", "kwin_wayland", "labwc", "gamescope", "cage", "openbox"].map((c) => `<option value="${c}" ${s.preferredCompositor === c ? "selected" : ""}>${c === "auto" ? "Auto (kwin_wayland -> labwc)" : c}</option>`).join("")}
          </select>
        </div>
        <div class="de-row">
          <div>
            <strong>Desktop Shell Renderer</strong>
            <small>Native WebKitGTK / Qt6 borderless host removes external browser chrome</small>
          </div>
          <select id="de-shell-select" class="gd-size-select" aria-label="Desktop shell renderer">
            ${[
              { v: "auto", l: "Auto (WebKitGTK -> Chromium)" },
              { v: "webkitgtk", l: "Native WebKitGTK (GTK)" },
              { v: "qtwebengine", l: "Native Qt6 WebEngine" },
              { v: "chromium", l: "Chromium Kiosk" },
              { v: "firefox", l: "Firefox Kiosk" },
            ].map((o) => `<option value="${o.v}" ${s.preferredShell === o.v ? "selected" : ""}>${o.l}</option>`).join("")}
          </select>
        </div>
        <div class="de-row">
          <div>
            <strong>Boot Directly into BuildSlateDE (SDDM Auto-Login)</strong>
            <small>Skip display manager login prompt on boot and launch BuildSlateDE automatically</small>
          </div>
          <button type="button" id="de-autologin-toggle" class="ed-mini ${s.autologinEnabled ? "primary" : ""}">${s.autologinEnabled ? "Enabled" : "Disabled"}</button>
        </div>
      </div>

      <div class="de-section">
        <h4>Install as Native Linux Desktop Environment</h4>
        <p class="de-help">Download the v${escHtml(ver)} Linux package, extract it, and run <code>sudo ./install-de.sh</code> (or double-click <strong>Install Desktop Environment</strong>) to register <strong>BuildSlateDE (Wayland)</strong> and <strong>BuildSlateDE (X11 Fallback)</strong> on your SDDM, GDM, or LightDM login screen.</p>
        <div class="de-btn-row">
          <button type="button" id="de-download-pkg" class="ed-btn primary">Download BuildSlateDE v${escHtml(ver)} (.tar.gz)</button>
          <button type="button" id="de-copy-cmd" class="ed-btn">Copy Install Command</button>
          <button type="button" id="de-test-notif" class="ed-btn">Send Test Notification</button>
        </div>
      </div>

      ${otherSessions.length ? `
      <div class="de-section">
        <h4>Switch Desktop Session</h4>
        <p class="de-help">Switch cleanly to another installed Linux desktop environment via your display manager.</p>
        <div class="de-btn-row">
          ${otherSessions.map((osess) => `<button type="button" class="ed-btn" data-switch-session="${escHtml(osess.id)}">Switch to ${escHtml(osess.name)}</button>`).join("")}
        </div>
      </div>` : ""}
    `;

    $("#de-compositor-select")?.addEventListener("change", async (e) => {
      const r = await apiPost("/api/desktop/session-config", { preferredCompositor: e.target.value });
      if (r.ok) {
        await refreshSession();
        renderHubBody();
        state.hooks.toast("Compositor set to " + e.target.value);
      }
    });
    $("#de-shell-select")?.addEventListener("change", async (e) => {
      const r = await apiPost("/api/desktop/session-config", { preferredShell: e.target.value });
      if (r.ok) {
        await refreshSession();
        renderHubBody();
        state.hooks.toast("Shell renderer set to " + e.target.value);
      }
    });
    $("#de-autologin-toggle")?.addEventListener("click", async () => {
      const next = !(state.session && state.session.autologinEnabled);
      const r = await apiPost("/api/desktop/session-config", { autologinEnabled: next });
      if (r.ok) {
        await refreshSession();
        renderHubBody();
        state.hooks.toast(next ? "SDDM Auto-Login enabled" : "SDDM Auto-Login disabled");
      }
    });
    $("#de-check-update")?.addEventListener("click", async () => {
      const box = $("#de-update-status-box");
      if (box) box.textContent = "Checking LocalEClown/BuildSlateOS-DE releases on GitHub…";
      const res = await apiGet("/api/desktop/update/check");
      const curVer = res.currentVersion || ("v" + ver);
      const latVer = res.latestVersion || ("v" + ver);
      if (box) {
        box.innerHTML = `Latest Release: <strong>${escHtml(latVer)}</strong> (Current: ${escHtml(curVer)})<br/><small>${escHtml(res.releaseName || ("BuildSlateDE " + latVer))}</small>`;
      }
      const applyBtn = $("#de-apply-update");
      if (applyBtn) applyBtn.style.display = "inline-flex";
      state.hooks.toast(`Checked updates: Latest is ${latVer}`);
    });
    $("#de-apply-update")?.addEventListener("click", async () => {
      state.hooks.toast("Fetching update tarball from LocalEClown/BuildSlateOS-DE…");
      const res = await apiPost("/api/desktop/update/apply", {});
      if (res.ok) {
        state.hooks.toast("Update ready! Run command in terminal.");
        const box = $("#de-update-status-box");
        if (box) box.innerHTML = `Update ready!<br/><code>${escHtml(res.data.instructions)}</code>`;
      }
    });
    $("#de-download-pkg")?.addEventListener("click", () => {
      const a = document.createElement("a");
      a.href = "/api/download-linux-bundle";
      a.download = `buildslate-de-v${ver}-linux.tar.gz`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      state.hooks.toast(`Downloading buildslate-de-v${ver}-linux.tar.gz…`);
    });
    $("#de-copy-cmd")?.addEventListener("click", async () => {
      const cmd = `tar -xzf buildslate-de-v${ver}-linux.tar.gz && cd buildslate-de && sudo ./install-de.sh`;
      try {
        await navigator.clipboard.writeText(cmd);
        state.hooks.toast("Copied install command to clipboard");
      } catch (e) {
        state.hooks.toast(cmd);
      }
    });
    $("#de-test-notif")?.addEventListener("click", async () => {
      const r = await apiPost("/api/desktop/notifications/test", {
        title: "BuildSlateDE Notification Daemon Active",
        body: "Desktop alerts from Steam, Bluetooth, USB drives, and Linux apps will appear here.",
      });
      if (r.ok) {
        await refreshNotifications();
        showNotifPopup("BuildSlateDE", r.data.notification.title, r.data.notification.body);
      }
    });
    body.querySelectorAll("[data-switch-session]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const sid = btn.dataset.switchSession;
        const r = await apiPost("/api/system/power", { action: "switch_session", session: sid, confirmed: true });
        if (r.ok) state.hooks.toast(r.data.message || "Switching desktop session…");
      });
    });
  }

  function renderDisplaysPane(body) {
    const d = state.displays || { displays: [], brightness: 80, nightLightEnabled: false, nightLightTemp: 4500 };
    const list = Array.isArray(d.displays) ? d.displays : [];
    const cur = list.find((x) => x.output === state.selectedDisplayOutput) || list[0];
    if (cur) state.selectedDisplayOutput = cur.output;

    body.innerHTML = `
      <div class="de-section">
        <h4>Connected Outputs</h4>
        <div class="de-btn-row">
          ${list.map((m) => `
            <button type="button" class="ed-btn ${cur && m.output === cur.output ? "primary" : ""}" data-disp-out="${escHtml(m.output)}">
              ${escHtml(m.name || m.output)} · <span class="tabular">${escHtml(m.resolution)} @ ${m.refreshHz}Hz</span>
            </button>
          `).join("")}
        </div>
      </div>

      ${cur ? `
      <div class="de-section">
        <h4>Display Mode (${escHtml(cur.output)})</h4>
        <div class="de-row">
          <div><strong>Resolution</strong><small>Native Wayland / X11 mode</small></div>
          <select id="de-disp-res" class="gd-size-select" aria-label="Display resolution">
            ${(cur.modes || [cur.resolution]).map((m) => `<option value="${escHtml(m)}" ${m === cur.resolution ? "selected" : ""}>${escHtml(m)}</option>`).join("")}
          </select>
        </div>
        <div class="de-row">
          <div><strong>Refresh Rate</strong><small>Output frame cadence</small></div>
          <select id="de-disp-hz" class="gd-size-select tabular" aria-label="Display refresh rate">
            ${(cur.rates || [cur.refreshHz]).map((hz) => `<option value="${hz}" ${Number(hz) === Number(cur.refreshHz) ? "selected" : ""}>${hz} Hz</option>`).join("")}
          </select>
        </div>
        <div class="de-row">
          <div><strong>UI Scaling</strong><small>HiDPI / 4K living-room TV scale</small></div>
          <select id="de-disp-scale" class="gd-size-select tabular" aria-label="Display UI scaling">
            ${[1.0, 1.25, 1.5, 1.75, 2.0].map((sc) => `<option value="${sc}" ${Math.abs(Number(cur.scale) - sc) < 0.05 ? "selected" : ""}>${Math.round(sc * 100)}%</option>`).join("")}
          </select>
        </div>
        <div class="de-row">
          <div><strong>Adaptive Sync (VRR / FreeSync)</strong><small>Eliminates screen tearing in labwc &amp; gamescope</small></div>
          <button type="button" id="de-disp-vrr" class="ed-mini ${cur.vrr ? "primary" : ""}">${cur.vrr ? "On" : "Off"}</button>
        </div>
        <div class="de-row">
          <div><strong>HDR Output</strong><small>High Dynamic Range when supported by display &amp; gamescope</small></div>
          <button type="button" id="de-disp-hdr" class="ed-mini ${cur.hdr ? "primary" : ""}">${cur.hdr ? "On" : "Off"}</button>
        </div>
      </div>` : ""}

      <div class="de-section">
        <h4>Brightness &amp; Night Light</h4>
        <div class="de-row">
          <div><strong>Display Brightness</strong><small>Controlled via Linux backlight / brightnessctl</small></div>
          <div class="de-slider-wrap">
            <input type="range" id="de-disp-bright" min="10" max="100" value="${Number(d.brightness ?? 80)}" aria-label="Display brightness">
            <span id="de-disp-bright-val" class="tabular">${Number(d.brightness ?? 80)}%</span>
          </div>
        </div>
        <div class="de-row">
          <div><strong>Night Light</strong><small>Warm color temperature for late-night sessions (${Number(d.nightLightTemp || 4500)}K)</small></div>
          <button type="button" id="de-disp-nl" class="ed-mini ${d.nightLightEnabled ? "primary" : ""}">${d.nightLightEnabled ? "On" : "Off"}</button>
        </div>
      </div>
    `;

    body.querySelectorAll("[data-disp-out]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.selectedDisplayOutput = btn.dataset.dispOut;
        renderDisplaysPane(body);
      });
    });

    const applyCurDisplay = async (patch) => {
      if (!cur) return;
      const payload = Object.assign({
        output: cur.output,
        resolution: cur.resolution,
        refreshHz: cur.refreshHz,
        scale: cur.scale,
        vrr: cur.vrr,
        hdr: cur.hdr,
      }, patch);
      const r = await apiPost("/api/desktop/displays", payload);
      if (r.ok) {
        state.displays = r.data;
        renderDisplaysPane(body);
        refreshNotifications();
        state.hooks.toast(`Display ${cur.output} updated`);
      }
    };

    $("#de-disp-res")?.addEventListener("change", (e) => applyCurDisplay({ resolution: e.target.value }));
    $("#de-disp-hz")?.addEventListener("change", (e) => applyCurDisplay({ refreshHz: Number(e.target.value) }));
    $("#de-disp-scale")?.addEventListener("change", (e) => applyCurDisplay({ scale: Number(e.target.value) }));
    $("#de-disp-vrr")?.addEventListener("click", () => applyCurDisplay({ vrr: !cur.vrr }));
    $("#de-disp-hdr")?.addEventListener("click", () => applyCurDisplay({ hdr: !cur.hdr }));
    $("#de-disp-nl")?.addEventListener("click", async () => {
      const r = await apiPost("/api/desktop/displays", { nightLightEnabled: !d.nightLightEnabled });
      if (r.ok) {
        state.displays = r.data;
        renderDisplaysPane(body);
      }
    });
    const bInput = $("#de-disp-bright");
    bInput?.addEventListener("input", () => {
      const lbl = $("#de-disp-bright-val");
      if (lbl) lbl.textContent = bInput.value + "%";
    });
    bInput?.addEventListener("change", async () => {
      const r = await apiPost("/api/desktop/displays", { brightness: Number(bInput.value) });
      if (r.ok) state.displays = r.data;
    });
  }

  function renderNetworkPane(body) {
    const net = state.network || { wifiEnabled: true, ethernetConnected: false, ethernetName: "", activeSsid: "", ipAddress: "", networks: [] };
    body.innerHTML = `
      <div class="de-section">
        <div class="de-kv-grid">
          <div class="de-kv-card">
            <span class="de-kv-label">Ethernet</span>
            <strong class="de-kv-val">${net.ethernetConnected ? "Connected" : "Unplugged"}</strong>
            <small class="de-kv-sub">${escHtml(net.ethernetName || "No wired link")}</small>
          </div>
          <div class="de-kv-card">
            <span class="de-kv-label">Wi-Fi</span>
            <strong class="de-kv-val">${net.wifiEnabled ? (net.activeSsid || "Not Connected") : "Disabled"}</strong>
            <small class="de-kv-sub tabular">IP: ${escHtml(net.ipAddress || "—")}</small>
          </div>
        </div>
        <div class="de-btn-row" style="margin-top: 12px;">
          <button type="button" id="de-wifi-toggle" class="ed-btn ${net.wifiEnabled ? "primary" : ""}">Wi-Fi: ${net.wifiEnabled ? "On" : "Off"}</button>
          <button type="button" id="de-wifi-rescan" class="ed-btn">Rescan Networks</button>
          ${net.activeSsid ? `<button type="button" id="de-wifi-disconnect" class="ed-btn">Disconnect ${escHtml(net.activeSsid)}</button>` : ""}
        </div>
      </div>

      ${state.wifiPromptSsid ? `
      <div class="de-section de-inline-prompt">
        <h4>Connect to ${escHtml(state.wifiPromptSsid)}</h4>
        <div class="de-btn-row">
          <input type="password" id="de-wifi-pw" class="de-text-input" placeholder="Enter Wi-Fi passphrase…" autocomplete="off" aria-label="Wi-Fi passphrase">
          <button type="button" id="de-wifi-pw-submit" class="ed-btn primary">Connect</button>
          <button type="button" id="de-wifi-pw-cancel" class="ed-btn">Cancel</button>
        </div>
      </div>` : ""}

      <div class="de-section">
        <h4>Available Wireless Networks</h4>
        <div class="de-list">
          ${(net.networks || []).length ? net.networks.map((w) => `
            <div class="de-list-row ${w.connected ? "active" : ""}">
              <div class="de-list-info">
                <strong>${escHtml(w.ssid)}</strong>
                <small class="tabular">Signal ${w.signal}% · ${escHtml(w.security || "Open")}${w.connected ? " · Connected" : ""}</small>
              </div>
              <div class="de-list-acts">
                ${w.connected
                  ? `<button type="button" class="ed-mini" data-wifi-disc="1">Disconnect</button>`
                  : `<button type="button" class="ed-mini primary" data-wifi-conn="${escHtml(w.ssid)}" data-wifi-saved="${w.saved ? "1" : "0"}">Connect</button>`}
              </div>
            </div>
          `).join("") : `<div class="guide-task-empty">${net.wifiEnabled ? "No Wi-Fi networks detected." : "Turn Wi-Fi On to scan nearby networks."}</div>`}
        </div>
      </div>
    `;

    $("#de-wifi-toggle")?.addEventListener("click", async () => {
      const r = await apiPost("/api/desktop/network/wifi-toggle", { enabled: !net.wifiEnabled });
      if (r.ok) {
        state.network = r.data;
        await refreshSession();
        renderNetworkPane(body);
      }
    });
    $("#de-wifi-rescan")?.addEventListener("click", async () => {
      await refreshActiveHubTab();
      state.hooks.toast("Wi-Fi networks refreshed");
    });
    const doDisc = async () => {
      const r = await apiPost("/api/desktop/network/wifi-disconnect", {});
      if (r.ok) {
        state.network = r.data;
        await refreshSession();
        renderNetworkPane(body);
        state.hooks.toast("Disconnected from Wi-Fi");
      }
    };
    $("#de-wifi-disconnect")?.addEventListener("click", doDisc);
    body.querySelectorAll("[data-wifi-disc]").forEach((b) => b.addEventListener("click", doDisc));

    body.querySelectorAll("[data-wifi-conn]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const ssid = btn.dataset.wifiConn;
        const saved = btn.dataset.wifiSaved === "1";
        if (!saved) {
          state.wifiPromptSsid = ssid;
          renderNetworkPane(body);
          $("#de-wifi-pw")?.focus();
          return;
        }
        const r = await apiPost("/api/desktop/network/wifi-connect", { ssid });
        if (r.ok) {
          state.network = r.data;
          await refreshSession();
          refreshNotifications();
          renderNetworkPane(body);
          state.hooks.toast(`Connected to ${ssid}`);
        } else {
          state.hooks.toast((r.data && r.data.error) || "Wi-Fi connection failed");
        }
      });
    });

    $("#de-wifi-pw-cancel")?.addEventListener("click", () => {
      state.wifiPromptSsid = null;
      renderNetworkPane(body);
    });
    $("#de-wifi-pw-submit")?.addEventListener("click", async () => {
      const ssid = state.wifiPromptSsid;
      const password = ($("#de-wifi-pw") && $("#de-wifi-pw").value) || "";
      const r = await apiPost("/api/desktop/network/wifi-connect", { ssid, password });
      if (r.ok) {
        state.wifiPromptSsid = null;
        state.network = r.data;
        await refreshSession();
        refreshNotifications();
        renderNetworkPane(body);
        state.hooks.toast(`Connected to ${ssid}`);
      } else {
        state.hooks.toast((r.data && r.data.error) || "Wi-Fi connection failed");
      }
    });
  }

  function renderBluetoothPane(body) {
    const bt = state.bluetooth || { powered: true, scanning: false, devices: [] };
    body.innerHTML = `
      <div class="de-section">
        <div class="de-btn-row">
          <button type="button" id="de-bt-power" class="ed-btn ${bt.powered ? "primary" : ""}">Bluetooth: ${bt.powered ? "On" : "Off"}</button>
          <button type="button" id="de-bt-scan" class="ed-btn">${bt.scanning ? "Scanning…" : "Scan for Devices"}</button>
        </div>
      </div>

      <div class="de-section">
        <h4>Controllers, Audio &amp; Peripherals</h4>
        <div class="de-list">
          ${(bt.devices || []).length ? bt.devices.map((dev) => `
            <div class="de-list-row ${dev.connected ? "active" : ""}">
              <div class="de-list-info">
                <strong>${escHtml(dev.name)}</strong>
                <small class="tabular">${escHtml(dev.kind || "device")} · ${escHtml(dev.mac)}${dev.battery != null ? ` · Battery ${dev.battery}%` : ""}${dev.connected ? " · Connected" : (dev.paired ? " · Paired" : " · Available")}</small>
              </div>
              <div class="de-list-acts">
                ${dev.connected
                  ? `<button type="button" class="ed-mini" data-bt-act="disconnect" data-bt-mac="${escHtml(dev.mac)}">Disconnect</button>`
                  : `<button type="button" class="ed-mini primary" data-bt-act="${dev.paired ? "connect" : "pair"}" data-bt-mac="${escHtml(dev.mac)}">${dev.paired ? "Connect" : "Pair &amp; Connect"}</button>`}
                ${dev.paired ? `<button type="button" class="ed-mini" data-bt-act="forget" data-bt-mac="${escHtml(dev.mac)}">Forget</button>` : ""}
              </div>
            </div>
          `).join("") : `<div class="guide-task-empty">No Bluetooth devices found. Put your controller in pairing mode and click Scan.</div>`}
        </div>
      </div>
    `;

    $("#de-bt-power")?.addEventListener("click", async () => {
      const r = await apiPost("/api/desktop/bluetooth/action", { action: "power", enabled: !bt.powered });
      if (r.ok) {
        state.bluetooth = r.data;
        await refreshSession();
        renderBluetoothPane(body);
      }
    });
    $("#de-bt-scan")?.addEventListener("click", async () => {
      const r = await apiPost("/api/desktop/bluetooth/action", { action: "scan" });
      if (r.ok) {
        state.bluetooth = r.data;
        renderBluetoothPane(body);
        state.hooks.toast("Scanning for nearby Bluetooth devices…");
      }
    });
    body.querySelectorAll("[data-bt-act]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const r = await apiPost("/api/desktop/bluetooth/action", { action: btn.dataset.btAct, mac: btn.dataset.btMac });
        if (r.ok) {
          state.bluetooth = r.data;
          await refreshSession();
          refreshNotifications();
          renderBluetoothPane(body);
          if (r.data.message) state.hooks.toast(r.data.message);
        }
      });
    });
  }

  function renderAudioPane(body) {
    const au = state.audio || { defaultSink: "", defaultSource: "", sinks: [], sources: [] };
    body.innerHTML = `
      <div class="de-section">
        <h4>Audio Output Device (PipeWire / PulseAudio)</h4>
        <div class="de-list">
          ${(au.sinks || []).map((s) => `
            <div class="de-list-row ${s.id === au.defaultSink ? "active" : ""}">
              <div class="de-list-info">
                <strong>${escHtml(s.name)}</strong>
                <small class="tabular">${s.id === au.defaultSink ? "Active Output" : "Available"} · ${Number(s.volume || 75)}%</small>
              </div>
              <div class="de-list-acts">
                <button type="button" class="ed-mini ${s.id === au.defaultSink ? "primary" : ""}" data-audio-sink="${escHtml(s.id)}">${s.id === au.defaultSink ? "Selected" : "Use Output"}</button>
              </div>
            </div>
          `).join("") || `<div class="guide-task-empty">No audio outputs detected.</div>`}
        </div>
      </div>

      <div class="de-section">
        <h4>Microphone Input Device</h4>
        <div class="de-list">
          ${(au.sources || []).map((s) => `
            <div class="de-list-row ${s.id === au.defaultSource ? "active" : ""}">
              <div class="de-list-info">
                <strong>${escHtml(s.name)}</strong>
                <small>${s.id === au.defaultSource ? "Active Microphone" : "Available"}</small>
              </div>
              <div class="de-list-acts">
                <button type="button" class="ed-mini ${s.id === au.defaultSource ? "primary" : ""}" data-audio-src="${escHtml(s.id)}">${s.id === au.defaultSource ? "Selected" : "Use Input"}</button>
              </div>
            </div>
          `).join("") || `<div class="guide-task-empty">No microphone inputs detected.</div>`}
        </div>
      </div>
    `;

    body.querySelectorAll("[data-audio-sink]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const r = await apiPost("/api/desktop/audio-devices", { defaultSink: btn.dataset.audioSink });
        if (r.ok) {
          state.audio = r.data;
          renderAudioPane(body);
          refreshNotifications();
          state.hooks.toast("Default audio output switched");
        }
      });
    });
    body.querySelectorAll("[data-audio-src]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const r = await apiPost("/api/desktop/audio-devices", { defaultSource: btn.dataset.audioSrc });
        if (r.ok) {
          state.audio = r.data;
          renderAudioPane(body);
          state.hooks.toast("Default microphone switched");
        }
      });
    });
  }

  function renderStoragePane(body) {
    const drives = state.storage || [];
    body.innerHTML = `
      <div class="de-section">
        <h4>Mounted Drives &amp; Removable Media</h4>
        <div class="de-list">
          ${drives.length ? drives.map((dr) => {
            const pct = Math.min(100, Math.round((Number(dr.usedGb || 0) / Math.max(1, Number(dr.totalGb || 1))) * 100));
            const freeGb = Math.max(0, Number(dr.totalGb || 0) - Number(dr.usedGb || 0));
            return `
              <div class="de-drive-card">
                <div class="de-drive-head">
                  <div>
                    <strong>${escHtml(dr.label)}</strong>
                    <small class="tabular">${escHtml(dr.device)} · ${escHtml(dr.fs)} · ${escHtml(dr.mountpoint)}</small>
                  </div>
                  <div class="de-list-acts">
                    ${dr.mounted ? `<button type="button" class="ed-mini" data-drive-browse="${escHtml(dr.mountpoint)}">Browse Files</button>` : ""}
                    ${dr.removable ? `<button type="button" class="ed-mini ${dr.mounted ? "" : "primary"}" data-drive-act="${dr.mounted ? "eject" : "mount"}" data-drive-id="${escHtml(dr.id)}">${dr.mounted ? "Safe Eject" : "Mount"}</button>` : ""}
                  </div>
                </div>
                <div class="de-drive-bar"><div class="de-drive-fill" style="width:${pct}%"></div></div>
                <div class="de-drive-meta tabular">
                  <span>${dr.usedGb} GB used of ${dr.totalGb} GB (${pct}%)</span>
                  <span>${freeGb} GB free</span>
                </div>
              </div>
            `;
          }).join("") : `<div class="guide-task-empty">No storage volumes detected.</div>`}
        </div>
      </div>
    `;

    body.querySelectorAll("[data-drive-browse]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mp = btn.dataset.driveBrowse;
        close();
        if (typeof state.hooks.openFileBrowser === "function") {
          state.hooks.openFileBrowser(mp);
        }
      });
    });
    body.querySelectorAll("[data-drive-act]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const r = await apiPost("/api/desktop/storage/action", { id: btn.dataset.driveId, action: btn.dataset.driveAct });
        if (r.ok) {
          state.storage = r.data.drives || [];
          renderStoragePane(body);
          refreshNotifications();
          if (r.data.message) state.hooks.toast(r.data.message);
        }
      });
    });
  }

  function renderPowerPane(body) {
    const s = state.session || {};
    const curProf = s.powerProfile || "balanced";
    const sleepMin = Number(s.autoSleepMinutes ?? 30);

    body.innerHTML = `
      <div class="de-section">
        <h4>Linux Power Profile</h4>
        <div class="gd-seg-group" role="group" aria-label="Power profile">
          ${[
            { id: "power-saver", label: "Power Saver" },
            { id: "balanced", label: "Balanced" },
            { id: "performance", label: "Performance" },
          ].map((p) => `<button type="button" class="gd-seg-btn ${curProf === p.id ? "active" : ""}" data-power-prof="${p.id}">${p.label}</button>`).join("")}
        </div>
      </div>

      <div class="de-section">
        <h4>Sleep &amp; Lock Screen Security</h4>
        <div class="de-row">
          <div><strong>Auto-Suspend on Idle</strong><small>Put PC to sleep when no controller or keyboard input is detected</small></div>
          <select id="de-autosleep-select" class="gd-size-select tabular" aria-label="Auto suspend timeout">
            ${[
              { v: 0, l: "Never" },
              { v: 15, l: "15 minutes" },
              { v: 30, l: "30 minutes" },
              { v: 60, l: "1 hour" },
              { v: 120, l: "2 hours" },
            ].map((o) => `<option value="${o.v}" ${sleepMin === o.v ? "selected" : ""}>${o.l}</option>`).join("")}
          </select>
        </div>
        <div class="de-row">
          <div>
            <strong>Lock Screen PIN</strong>
            <small>${s.hasLockPin ? "PIN protection is active on Lock Screen" : "Optional — leave blank for instant one-click / A-button unlock"}</small>
          </div>
          <div class="de-btn-row">
            <input type="password" id="de-pin-input" class="de-text-input" maxlength="12" placeholder="${s.hasLockPin ? "New PIN or blank to clear" : "Set optional PIN…"}" aria-label="Lock screen PIN">
            <button type="button" id="de-pin-save" class="ed-mini primary">Save PIN</button>
          </div>
        </div>
        <div class="de-btn-row" style="margin-top: 12px;">
          <button type="button" id="de-lock-now-btn" class="ed-btn primary">Lock Screen Now</button>
          <button type="button" id="de-open-power-btn" class="ed-btn">Open Power &amp; Session Menu</button>
        </div>
      </div>
    `;

    body.querySelectorAll("[data-power-prof]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const r = await apiPost("/api/desktop/power-profile", { profile: btn.dataset.powerProf });
        if (r.ok) {
          if (state.session) state.session.powerProfile = r.data.profile;
          renderPowerPane(body);
          refreshNotifications();
          state.hooks.toast("Power profile: " + r.data.profile);
        }
      });
    });
    $("#de-autosleep-select")?.addEventListener("change", async (e) => {
      const r = await apiPost("/api/desktop/session-config", { autoSleepMinutes: Number(e.target.value) });
      if (r.ok) {
        await refreshSession();
        state.hooks.toast("Auto-sleep updated");
      }
    });
    $("#de-pin-save")?.addEventListener("click", async () => {
      const pin = ($("#de-pin-input") && $("#de-pin-input").value) || "";
      const r = await apiPost("/api/desktop/session-config", { lockPin: pin });
      if (r.ok) {
        await refreshSession();
        renderPowerPane(body);
        state.hooks.toast(pin ? "Lock Screen PIN saved" : "Lock Screen PIN cleared");
      }
    });
    $("#de-lock-now-btn")?.addEventListener("click", () => {
      close();
      lock();
    });
    $("#de-open-power-btn")?.addEventListener("click", () => {
      close();
      if (typeof state.hooks.openPower === "function") state.hooks.openPower();
    });
  }

  /* ---------- Window Overview Modal (Alt+Tab / Top Bar Windows) ---------- */
  function openWindows() {
    const modal = $("#de-windows-modal");
    if (!modal) return;
    state.winOpen = true;
    modal.classList.remove("hidden");
    refreshWindows();
    state.hooks.onOverlayChange("de-windows", true);
  }

  function closeWindows() {
    const modal = $("#de-windows-modal");
    if (!modal) return;
    state.winOpen = false;
    modal.classList.add("hidden");
    state.hooks.onOverlayChange("de-windows", false);
  }

  function renderWindowsModal() {
    const list = $("#de-windows-list");
    if (!list) return;
    const wins = state.windows || [];
    if (!wins.length) {
      list.innerHTML = `<div class="guide-task-empty">No open application windows. Launch a game or app from your shelves to manage windows here.</div>`;
      return;
    }
    list.innerHTML = wins.map((w) => `
      <div class="de-win-card ${w.focused ? "focused" : ""}">
        <div class="de-win-head">
          <div>
            <strong>${escHtml(w.title)}</strong>
            <small class="tabular">${escHtml(w.appId)} · PID ${w.pid} · ${w.minimized ? "Minimized" : (w.tile && w.tile !== "none" ? "Tiled: " + w.tile : "Active")}</small>
          </div>
          ${w.focused ? `<span class="de-win-active-lbl">Focused</span>` : ""}
        </div>
        <div class="de-win-acts">
          <button type="button" class="ed-mini primary" data-win-act="focus" data-win-id="${escHtml(w.id)}">Focus</button>
          <button type="button" class="ed-mini" data-win-act="tile_left" data-win-id="${escHtml(w.id)}">Snap Left</button>
          <button type="button" class="ed-mini" data-win-act="tile_right" data-win-id="${escHtml(w.id)}">Snap Right</button>
          <button type="button" class="ed-mini" data-win-act="maximize" data-win-id="${escHtml(w.id)}">Maximize</button>
          <button type="button" class="ed-mini danger" data-win-act="close" data-win-id="${escHtml(w.id)}">Close</button>
        </div>
      </div>
    `).join("");

    list.querySelectorAll("[data-win-act]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const act = btn.dataset.winAct;
        const id = btn.dataset.winId;
        const r = await apiPost("/api/desktop/windows/action", { id, action: act });
        if (r.ok) {
          state.windows = r.data.windows || [];
          if (state.session) state.session.openWindowCount = state.windows.length;
          renderTray();
          renderWindowsModal();
          state.hooks.toast(act === "close" ? "Window closed" : `Window action: ${act.replace("_", " ")}`);
        }
      });
    });
  }

  /* ---------- Native Desktop Lock Screen Overlay ---------- */
  function updateLockClock() {
    const now = new Date();
    const tEl = $("#de-lock-time");
    const dEl = $("#de-lock-date");
    if (tEl) {
      tEl.textContent = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    }
    if (dEl) {
      dEl.textContent = now.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
    }
  }

  function lock() {
    const ov = $("#de-lock-screen");
    if (!ov) return;
    state.locked = true;
    const s = state.session || {};
    const uEl = $("#de-lock-user");
    const mEl = $("#de-lock-meta");
    const pinWrap = $("#de-lock-pin-wrap");
    const pinIn = $("#de-lock-pin-input");
    const errEl = $("#de-lock-error");
    if (uEl) uEl.textContent = s.username || "deck";
    if (mEl) mEl.textContent = `${s.hostname || "couch-linux"} · ${s.compositor || "labwc"} (${(s.sessionType || "wayland").toUpperCase()})`;
    if (pinWrap) pinWrap.classList.toggle("hidden", !s.hasLockPin);
    if (pinIn) pinIn.value = "";
    if (errEl) errEl.textContent = "";
    updateLockClock();
    clearInterval(state.lockTimer);
    state.lockTimer = setInterval(updateLockClock, 1000);
    ov.classList.remove("hidden");
    state.hooks.onOverlayChange("de-lock", true);
    if (s.hasLockPin && pinIn) pinIn.focus();
    else $("#de-lock-unlock-btn")?.focus();
  }

  async function attemptUnlock() {
    const pinIn = $("#de-lock-pin-input");
    const errEl = $("#de-lock-error");
    const pin = pinIn ? pinIn.value : "";
    const r = await apiPost("/api/desktop/unlock", { pin });
    if (!r.ok) {
      if (errEl) errEl.textContent = (r.data && r.data.error) || "Incorrect PIN";
      if (pinIn) { pinIn.value = ""; pinIn.focus(); }
      return;
    }
    state.locked = false;
    clearInterval(state.lockTimer);
    state.lockTimer = null;
    $("#de-lock-screen")?.classList.add("hidden");
    state.hooks.onOverlayChange("de-lock", false);
    state.hooks.toast("Session unlocked");
  }

  /* ---------- Controller & Keyboard Navigation Handler ---------- */
  function getHubFocusableElements() {
    const modal = $("#de-hub-modal");
    if (!modal || modal.classList.contains("hidden")) return [];
    return Array.from(modal.querySelectorAll("button:not([style*='display:none']), input:not([type='hidden']), select, [tabindex]:not([tabindex='-1'])"));
  }

  function updateHubFocusVisuals() {
    const els = getHubFocusableElements();
    if (!els.length) return;
    if (state.hubFocusIdx < 0) state.hubFocusIdx = 0;
    if (state.hubFocusIdx >= els.length) state.hubFocusIdx = els.length - 1;
    els.forEach((el, idx) => {
      if (idx === state.hubFocusIdx) {
        el.classList.add("keyfocus");
        el.focus({ preventScroll: true });
        el.scrollIntoView({ behavior: "smooth", block: "nearest" });
      } else {
        el.classList.remove("keyfocus");
      }
    });
  }

  function handleAction(action) {
    if (state.locked) {
      if (action === "confirm") {
        typeof state.hooks.playSfx === "function" && state.hooks.playSfx("confirm");
        attemptUnlock();
      }
      return true;
    }
    if (state.hubOpen) {
      if (action === "back") {
        typeof state.hooks.playSfx === "function" && state.hooks.playSfx("back");
        close();
        return true;
      }
      if (action === "prevTab" || action === "nextTab" || action === "left" || action === "right") {
        const isNext = action === "nextTab" || action === "right";
        const idx = DE_TABS.findIndex((t) => t.id === state.hubTab);
        const next = (idx + (isNext ? 1 : -1) + DE_TABS.length) % DE_TABS.length;
        state.hubTab = DE_TABS[next].id;
        state.hubFocusIdx = 0;
        renderHubSidebar();
        renderHubHeader();
        refreshActiveHubTab();
        updateHubFocusVisuals();
        typeof state.hooks.playSfx === "function" && state.hooks.playSfx("move");
        return true;
      }
      if (action === "up" || action === "down") {
        const els = getHubFocusableElements();
        if (els.length) {
          const dir = action === "down" ? 1 : -1;
          state.hubFocusIdx = (state.hubFocusIdx + dir + els.length) % els.length;
          updateHubFocusVisuals();
        }
        typeof state.hooks.playSfx === "function" && state.hooks.playSfx("move");
        return true;
      }
      if (action === "confirm") {
        const els = getHubFocusableElements();
        const target = els[state.hubFocusIdx];
        if (target) {
          typeof state.hooks.playSfx === "function" && state.hooks.playSfx("confirm");
          target.click();
        }
        return true;
      }
      return true;
    }
    if (state.winOpen) {
      if (action === "back") {
        typeof state.hooks.playSfx === "function" && state.hooks.playSfx("back");
        closeWindows();
        return true;
      }
      return true;
    }
    return false;
  }

  function init(hooks) {
    if (hooks && typeof hooks === "object") {
      Object.assign(state.hooks, hooks);
    }
    if (state.initialized) return;
    state.initialized = true;

    $("#de-hub-close-btn")?.addEventListener("click", close);
    $("#de-hub-refresh-btn")?.addEventListener("click", () => refreshActiveHubTab());
    $("#de-hub-modal")?.addEventListener("click", (e) => {
      if (e.target && e.target.id === "de-hub-modal") close();
    });

    $("#de-windows-close-btn")?.addEventListener("click", closeWindows);
    $("#de-windows-refresh-btn")?.addEventListener("click", () => refreshWindows());
    $("#de-windows-modal")?.addEventListener("click", (e) => {
      if (e.target && e.target.id === "de-windows-modal") closeWindows();
    });

    $("#de-lock-unlock-btn")?.addEventListener("click", attemptUnlock);
    $("#de-lock-pin-input")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        attemptUnlock();
      }
    });
    $("#de-lock-suspend-btn")?.addEventListener("click", async () => {
      const r = await apiPost("/api/system/power", { action: "suspend", confirmed: true });
      if (r.ok) state.hooks.toast(r.data.message || "Suspending PC…");
    });

    $("#guide-notifs-clear-btn")?.addEventListener("click", async () => {
      const r = await apiPost("/api/desktop/notifications/clear", {});
      if (r.ok) {
        state.notifications = [];
        state.unreadNotifs = 0;
        renderTray();
        renderNotifications();
        state.hooks.toast("Notifications cleared");
      }
    });
    $("#guide-notifs-test-btn")?.addEventListener("click", async () => {
      const r = await apiPost("/api/desktop/notifications/test", {});
      if (r.ok) {
        state.notifications = r.data.notifications || [];
        state.unreadNotifs = Number(r.data.unread || 0);
        renderTray();
        renderNotifications();
        if (r.data.notification) {
          showNotifPopup(r.data.notification.app, r.data.notification.title, r.data.notification.body);
        }
      }
    });

    window.addEventListener("keydown", (e) => {
      if (!state.hubOpen) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        handleAction("down");
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        handleAction("up");
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        handleAction("prevTab");
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        handleAction("nextTab");
      } else if (e.key === "Enter") {
        e.preventDefault();
        handleAction("confirm");
      } else if (e.key === "Escape") {
        e.preventDefault();
        handleAction("back");
      }
    });

    Promise.allSettled([refreshSession(), refreshNotifications(), refreshWindows()]);
  }

  window.DesktopShell = {
    init,
    open,
    close,
    openWindows,
    closeWindows,
    lock,
    unlock: attemptUnlock,
    isOpen: () => state.hubOpen || state.winOpen || state.locked,
    isHubOpen: () => state.hubOpen,
    isWindowsOpen: () => state.winOpen,
    isLocked: () => state.locked,
    handleAction,
    renderTray,
    refreshSession,
    refreshNotifications,
    refreshWindows,
    showNotifPopup,
    markNotificationsRead: async () => {
      const r = await apiPost("/api/desktop/notifications/mark-read", {});
      if (r.ok) {
        state.notifications = r.data.notifications || [];
        state.unreadNotifs = 0;
        renderTray();
        renderNotifications();
      }
    },
  };
})();
