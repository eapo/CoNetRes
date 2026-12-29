(function () {
  var STATE_KEY = "conetres-state-v1";
  var OUTBOX_KEY = "conetres-outbox-v1";
  var drawer = document.getElementById("drawer");
  var menuBtn = document.getElementById("menu-btn");
  var closeMenu = document.getElementById("close-menu");
  var netChip = document.getElementById("net-chip");
  var pendingCount = document.getElementById("pending-count");

  function readJson(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (err) {
      return fallback;
    }
  }

  function writeJson(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
  }

  function outbox() {
    return readJson(OUTBOX_KEY, []);
  }

  function setOutbox(items) {
    writeJson(OUTBOX_KEY, items);
    renderChrome();
  }

  function renderChrome() {
    if (!netChip || !pendingCount) return;
    var online = navigator.onLine;
    netChip.textContent = online ? "Online" : "Offline";
    netChip.className = online ? "chip" : "chip offline";
    pendingCount.textContent = outbox().length + " pending";
  }

  function csrf() {
    var meta = document.querySelector('meta[name="csrf"]');
    return meta ? meta.getAttribute("content") : "";
  }

  function saveState(state) {
    writeJson(STATE_KEY, state);
  }

  function loadState() {
    return readJson(STATE_KEY, null);
  }

  function fetchState() {
    return fetch("api/state.php", { credentials: "same-origin", cache: "no-store" })
      .then(function (res) { return res.json(); })
      .then(function (state) {
        saveState(state);
        return state;
      });
  }

  function syncOutbox() {
    var items = outbox();
    if (!navigator.onLine || !items.length) {
      return fetchState().catch(function () { return loadState(); });
    }
    return fetch("api/sync.php", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ csrf: csrf() || (loadState() || {}).csrf, mutations: items })
    }).then(function (res) { return res.json(); })
      .then(function (result) {
        if (result && result.ok) {
          setOutbox([]);
          return fetchState();
        }
        return loadState();
      });
  }

  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function hashRoute() {
    var hash = (location.hash || "#home").replace(/^#/, "");
    var parts = hash.split("/");
    return { page: parts[0] || "home", id: parts[1] || "" };
  }

  function resourceList(state, kind) {
    return (state.resources || []).filter(function (item) { return item.kind === kind; });
  }

  function renderOffline() {
    var screen = document.getElementById("screen");
    var state = loadState();
    if (!screen) return;
    if (!state) {
      screen.innerHTML = '<p class="notice">Offline, and this phone has no saved community map yet. Reconnect once to download it.</p>';
      return;
    }
    var route = hashRoute();
    var html = '<p class="notice">Offline mode. New entries stay on this phone and sync when the network returns.</p>';
    if (route.page === "home") {
      html += '<section class="hero"><div class="logo" aria-hidden="true"></div><h1>Community Network Resource Mapping</h1>';
      html += '<p class="lead">Map what a neighborhood can offer and what it needs during a pandemic, local crisis, or preparedness season.</p>';
      html += '<div class="actions"><a class="primary" href="#form">Add an offer or need</a><a href="#list">Browse community resources</a><a href="#profile">Open anonymous profile</a></div></section>';
    } else if (route.page === "list") {
      var kind = route.id === "needed" ? "needed" : "available";
      html += '<div class="list-toggle"><a class="' + (kind === "available" ? "active" : "") + '" href="#list">Available</a><a class="' + (kind === "needed" ? "active" : "") + '" href="#list/needed">Needed</a></div>';
      resourceList(state, kind).forEach(function (item) {
        html += '<a class="resource" href="#detail/' + escapeHtml(item.id) + '"><span class="dot ' + item.kind + '">' + (item.kind === "available" ? "A" : "N") + '</span><span><strong>' + escapeHtml(item.title) + '</strong><span>' + escapeHtml(item.category) + " · " + escapeHtml(item.location) + "</span></span></a>";
      });
      outbox().forEach(function (item) {
        if (item.type === "resource" && item.kind === kind) {
          html += '<a class="resource" href="#list"><span class="dot pending">' + (item.kind === "available" ? "A" : "N") + '</span><span><strong>' + escapeHtml(item.title) + '</strong><span>pending sync</span></span></a>';
        }
      });
    } else if (route.page === "detail") {
      var found = null;
      (state.resources || []).forEach(function (item) { if (item.id === route.id) found = item; });
      if (!found) html += '<p class="empty">Resource not found in the saved map.</p>';
      else {
        html += "<h2>" + escapeHtml(found.title) + "</h2><p>" + escapeHtml(found.detail) + "</p>";
        html += '<p class="meta">' + escapeHtml(found.location) + "</p>";
        html += '<div class="actions"><button class="primary" type="button" id="offline-contact" data-id="' + escapeHtml(found.id) + '">Request contact</button><a href="#list">Back to list</a></div>';
      }
    } else if (route.page === "form") {
      html += '<form id="offline-form" class="stack">';
      html += '<label>Offer or need<select class="field" name="kind"><option value="available">I can offer a resource</option><option value="needed">I need a resource</option></select></label>';
      html += '<label>What is it?<input class="field" name="title" required></label>';
      html += '<label>Category<select class="field" name="category"><option>Supplies</option><option>Care</option><option>Shelter</option><option>Transport</option><option>Skills</option><option>Information</option><option>Support</option><option>Infrastructure</option></select></label>';
      html += '<label>Where?<input class="field" name="location" required></label>';
      html += '<label>Details<textarea name="detail" required></textarea></label>';
      html += '<label class="check"><input type="checkbox" name="terms" required> I accept the terms for anonymous data collection</label>';
      html += '<button class="primary" type="submit">Save on this phone</button></form>';
    } else if (route.page === "profile") {
      var profile = state.profile || {};
      html += "<h2>" + escapeHtml(profile.name || "Anonymous neighbor") + "</h2>";
      html += '<p class="meta">' + escapeHtml(profile.status || "") + "</p>";
      html += '<div class="actions"><a href="#list">My resources and needs</a><a href="#contacts">Contact requests</a></div>';
    } else if (route.page === "contacts") {
      html += "<h2>Contact requests</h2>";
      (state.contacts || []).forEach(function (item) {
        html += '<div class="contact-card"><span class="dot available">C</span><div><strong>' + escapeHtml(item.title) + '</strong><span class="meta">' + escapeHtml(item.status) + "</span></div></div>";
      });
      outbox().forEach(function (item) {
        if (item.type === "contact") {
          html += '<div class="contact-card"><span class="dot pending">C</span><div><strong>Pending contact</strong><span class="meta">pending sync</span></div></div>';
        }
      });
    }
    screen.innerHTML = html;
  }

  function queueMutation(mutation) {
    var items = outbox();
    items.push(mutation);
    setOutbox(items);
  }

  function newId() {
    var bytes = new Uint8Array(16);
    if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(bytes);
    else for (var i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    return Array.prototype.map.call(bytes, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
  }

  if (menuBtn) menuBtn.addEventListener("click", function () { drawer.hidden = false; });
  if (closeMenu) closeMenu.addEventListener("click", function () { drawer.hidden = true; });
  if (drawer) drawer.addEventListener("click", function (event) { if (event.target === drawer) drawer.hidden = true; });

  document.addEventListener("submit", function (event) {
    if (event.target && event.target.id === "offline-form") {
      event.preventDefault();
      var form = event.target;
      if (!form.terms.checked) return;
      queueMutation({
        type: "resource",
        id: newId(),
        kind: form.kind.value,
        title: form.title.value,
        category: form.category.value,
        location: form.location.value,
        detail: form.detail.value,
        updated_at: new Date().toISOString()
      });
      location.hash = "#list" + (form.kind.value === "needed" ? "/needed" : "");
      renderOffline();
    }
  });

  document.addEventListener("click", function (event) {
    var target = event.target;
    if (target && target.id === "offline-contact") {
      queueMutation({
        type: "contact",
        id: newId(),
        resource_id: target.getAttribute("data-id"),
        updated_at: new Date().toISOString()
      });
      location.hash = "#contacts";
      renderOffline();
    }
  });

  function enterOffline() {
    renderChrome();
    if (!location.pathname.match(/offline\.html$/)) {
      location.replace("offline.html#home");
      return;
    }
    renderOffline();
  }

  window.addEventListener("offline", enterOffline);
  window.addEventListener("online", function () {
    renderChrome();
    syncOutbox().then(function () {
      if (location.pathname.match(/offline\.html$/)) location.replace("index.php");
      else location.reload();
    }).catch(function () { renderChrome(); });
  });
  window.addEventListener("hashchange", function () {
    if (!navigator.onLine || location.pathname.match(/offline\.html$/)) renderOffline();
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(function () {});
  }

  renderChrome();
  if (!navigator.onLine) enterOffline();
  else syncOutbox().catch(function () {});
})();
