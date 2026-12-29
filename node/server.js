"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { AsyncLocalStorage } = require("async_hooks");
const { URL } = require("url");

const ROOT = __dirname;
const HOSTING = findHostingRoot();
const DATA_DIR = process.env.VERCEL ? path.join("/tmp", "conetres-node") : path.join(ROOT, "data");
const STORE_PATH = path.join(DATA_DIR, "store.json");
const PORT = Number(process.env.PORT || 8081);
const PROTOCOL = "conetres-node-v1";
const SESSION_SECRET = process.env.CONETRES_SESSION_SECRET || "conetres-local-session";
const requestContext = new AsyncLocalStorage();

function findHostingRoot() {
  const candidates = [
    path.join(ROOT, "..", "hosting"),
    path.join(process.cwd(), "hosting"),
    path.join(ROOT, "hosting")
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, "assets", "styles.css"))) return candidate;
  }
  return candidates[0];
}

function nowIso() {
  return new Date().toISOString();
}

function newId(prefix) {
  return (prefix || "") + crypto.randomBytes(16).toString("hex");
}

function ensureStore() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(STORE_PATH)) {
    const seed = JSON.parse(fs.readFileSync(path.join(HOSTING, "content", "seed.json"), "utf8"));
    const stamp = nowIso();
    const nodeId = "node-" + crypto.randomBytes(8).toString("hex");
    const store = {
      node_id: nodeId,
      resources: seed.map(function (row) {
        return Object.assign({}, row, {
          origin_node: nodeId,
          created_at: stamp,
          updated_at: stamp
        });
      }),
      contacts: [],
      profiles: {},
      peers: []
    };
    fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2));
  }
  return JSON.parse(fs.readFileSync(STORE_PATH, "utf8"));
}

function saveStore(store) {
  fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2));
}

function categories() {
  return ["Supplies", "Care", "Shelter", "Transport", "Skills", "Information", "Support", "Infrastructure"];
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function parseCookies(header) {
  const out = {};
  String(header || "").split(";").forEach(function (part) {
    const idx = part.indexOf("=");
    if (idx === -1) return;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  });
  return out;
}

function readBody(req) {
  return new Promise(function (resolve, reject) {
    const chunks = [];
    let size = 0;
    req.on("data", function (chunk) {
      size += chunk.length;
      if (size > 500000) {
        reject(new Error("too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", function () { resolve(Buffer.concat(chunks).toString("utf8")); });
    req.on("error", reject);
  });
}

function signSession(session) {
  const body = Buffer.from(JSON.stringify(session)).toString("base64url");
  const mac = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
  return body + "." + mac;
}

function readSession(value) {
  if (!value || value.indexOf(".") === -1) return null;
  const parts = value.split(".");
  const body = parts[0];
  const mac = parts[1];
  const expected = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
  const macBuf = Buffer.from(mac);
  const expectedBuf = Buffer.from(expected);
  if (macBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(macBuf, expectedBuf)) return null;
  try {
    const session = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!session || typeof session.csrf !== "string") return null;
    return session;
  } catch (err) {
    return null;
  }
}

function cookieList(headers) {
  const list = [];
  const existing = headers && headers["Set-Cookie"];
  if (Array.isArray(existing)) list.push.apply(list, existing);
  else if (existing) list.push(existing);
  const ctx = requestContext.getStore();
  if (ctx && ctx.session) {
    list.push("cnr_sess=" + signSession(ctx.session) + "; Path=/; HttpOnly; SameSite=Lax");
  }
  return list;
}

function send(res, status, body, headers) {
  const next = Object.assign({ "Cache-Control": "no-store" }, headers || {});
  const cookies = cookieList(next);
  if (cookies.length) next["Set-Cookie"] = cookies;
  res.writeHead(status, next);
  res.end(body);
}

function sendJson(res, status, payload) {
  send(res, status, JSON.stringify(payload), { "Content-Type": "application/json; charset=utf-8" });
}

function redirect(res, location, cookies) {
  const headers = { Location: location };
  if (cookies && cookies.length) headers["Set-Cookie"] = cookies;
  send(res, 302, "", headers);
}

function publicResource(row) {
  return {
    id: String(row.id),
    kind: row.kind === "needed" ? "needed" : "available",
    title: String(row.title),
    category: String(row.category),
    location: String(row.location),
    detail: String(row.detail),
    owner_id: String(row.owner_id),
    origin_node: String(row.origin_node || ""),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at)
  };
}

function cleanRemote(row) {
  if (!row || typeof row !== "object") return null;
  const clean = publicResource(row);
  if (!clean.id || !clean.title || !clean.category || !clean.location || !clean.detail) return null;
  if (clean.id.length > 80 || clean.title.length > 160 || clean.detail.length > 2000) return null;
  return clean;
}

function mergeRemote(store, resources) {
  let accepted = 0;
  let kept = 0;
  (resources || []).slice(0, 200).forEach(function (row) {
    const clean = cleanRemote(row);
    if (!clean) return;
    const index = store.resources.findIndex(function (item) { return item.id === clean.id; });
    if (index === -1) {
      store.resources.unshift(clean);
      accepted += 1;
      return;
    }
    if (store.resources[index].updated_at >= clean.updated_at) {
      kept += 1;
      return;
    }
    store.resources[index] = Object.assign({}, store.resources[index], clean);
    accepted += 1;
  });
  return { accepted: accepted, kept: kept };
}

function ensureProfile(store, ownerId) {
  if (!store.profiles[ownerId]) {
    store.profiles[ownerId] = {
      owner_id: ownerId,
      name: "Anonymous neighbor",
      skills: "",
      location: "",
      status: "Preparing at home",
      updated_at: nowIso()
    };
  }
  return store.profiles[ownerId];
}

function getSession(req, resCookies) {
  const cookies = parseCookies(req.headers.cookie);
  let owner = cookies.cnr_id;
  if (!/^[a-f0-9]{32}$/.test(owner || "")) {
    owner = newId();
    resCookies.push("cnr_id=" + owner + "; Path=/; SameSite=Lax; Max-Age=34560000");
  }
  const session = readSession(cookies.cnr_sess) || { csrf: newId(), draft: null };
  const ctx = requestContext.getStore();
  if (ctx) ctx.session = session;
  return { owner: owner, session: session, cookies: cookies };
}

function mime(file) {
  if (file.endsWith(".css")) return "text/css; charset=utf-8";
  if (file.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (file.endsWith(".html")) return "text/html; charset=utf-8";
  if (file.endsWith(".webmanifest")) return "application/manifest+json";
  if (file.endsWith(".png")) return "image/png";
  if (file.endsWith(".ico")) return "image/x-icon";
  if (file.endsWith(".svg")) return "image/svg+xml";
  return "application/octet-stream";
}

function serveStatic(res, urlPath) {
  const safe = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, "");
  const file = path.join(HOSTING, safe);
  if (!file.startsWith(HOSTING) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    send(res, 404, "Not found", { "Content-Type": "text/plain" });
    return;
  }
  send(res, 200, fs.readFileSync(file), { "Content-Type": mime(file) });
}

function layout(title, csrf, body) {
  return "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
    "<meta name=\"csrf\" content=\"" + escapeHtml(csrf) + "\"><title>" + escapeHtml(title) + "</title>" +
    "<link rel=\"icon\" href=\"favicon.ico\"><link rel=\"manifest\" href=\"manifest.webmanifest\"><link rel=\"stylesheet\" href=\"assets/styles.css\"></head><body>" +
    "<div class=\"page\"><div class=\"phone\"><header class=\"topbar\">" +
    "<a class=\"icon-btn\" href=\"/\" aria-label=\"Home\"><span class=\"logo\" aria-hidden=\"true\"></span></a>" +
    "<nav class=\"tabs\"><a href=\"/\">CNRM</a><span>|</span><a href=\"/?p=form\">FORM</a><span>|</span><a href=\"/?p=list\">MAP</a></nav>" +
    "<button class=\"icon-btn menu-btn\" id=\"menu-btn\" type=\"button\" aria-label=\"Open menu\">☰</button></header>" +
    "<div class=\"status-row\"><span class=\"chip\" id=\"net-chip\">Online</span><span class=\"chip muted\" id=\"pending-count\">0 pending</span></div>" +
    "<main id=\"screen\">" + body + "</main></div></div>" +
    "<aside class=\"drawer\" id=\"drawer\" hidden><div class=\"drawer-card\"><h2>Menu</h2>" +
    "<a href=\"/\">Home</a><a href=\"/?p=form\">Add offer or need</a><a href=\"/?p=list\">Resource list</a>" +
    "<a href=\"/?p=profile\">Anonymous profile</a><a href=\"/?p=contacts\">Contact requests</a><a href=\"/?p=peers\">Peer nodes</a>" +
    "<button type=\"button\" id=\"close-menu\">Close</button></div></aside>" +
    "<script src=\"assets/app.js\"></script></body></html>";
}

function resourceButton(item, ownerId) {
  const mine = item.owner_id === ownerId ? " · yours" : "";
  const remote = item.origin_node ? "" : "";
  return "<a class=\"resource\" href=\"/?p=detail&id=" + encodeURIComponent(item.id) + "\"><span class=\"dot " + escapeHtml(item.kind) + "\">" +
    (item.kind === "available" ? "A" : "N") + "</span><span><strong>" + escapeHtml(item.title) + "</strong><span>" +
    escapeHtml(item.category) + " · " + escapeHtml(item.location) + mine + remote + "</span></span></a>";
}

function pageHtml(store, session, owner, query) {
  const page = query.get("p") || "home";
  const profile = ensureProfile(store, owner);
  if (page === "home") {
    return layout("CoNetRes", session.csrf,
      "<section class=\"hero\"><div class=\"logo\" aria-hidden=\"true\"></div><h1>Community Network Resource Mapping</h1>" +
      "<p class=\"lead\">Map what a neighborhood can offer and what it needs during a pandemic, local crisis, or preparedness season.</p>" +
      "<div class=\"actions\"><a class=\"primary\" href=\"/?p=form\">Add an offer or need</a><a href=\"/?p=list\">Browse community resources</a>" +
      "<a href=\"/?p=profile\">Open anonymous profile</a></div></section>");
  }
  if (page === "form") {
    const draft = session.draft || { step: 0, kind: "", title: "", category: "", location: "", detail: "", terms: false };
    const questions = ["Offer or need?", "What is it?", "Category?", "Where?", "Details?", "Terms"];
    let html = "<p class=\"step-label\">Step " + (draft.step + 1) + " of 6</p><h2 class=\"question\">" + questions[draft.step] + "</h2>";
    if (session.formError) {
      html += "<p class=\"notice\">" + escapeHtml(session.formError) + "</p>";
      session.formError = "";
    }
    html += "<form method=\"post\" action=\"/?p=form\"><input type=\"hidden\" name=\"csrf\" value=\"" + escapeHtml(session.csrf) + "\">";
    if (draft.step === 0) {
      html += "<div class=\"choice\"><button type=\"submit\" name=\"kind\" value=\"available\">I can offer a resource</button><button type=\"submit\" name=\"kind\" value=\"needed\">I need a resource</button></div><input type=\"hidden\" name=\"action\" value=\"form-next\">";
    } else if (draft.step === 1) {
      html += "<input class=\"field\" name=\"title\" value=\"" + escapeHtml(draft.title) + "\" required>";
    } else if (draft.step === 2) {
      html += "<div class=\"choice\">";
      categories().forEach(function (category) {
        html += "<button type=\"submit\" name=\"category\" value=\"" + category + "\">" + category + "</button>";
      });
      html += "</div><input type=\"hidden\" name=\"action\" value=\"form-next\">";
    } else if (draft.step === 3) {
      html += "<input class=\"field\" name=\"location\" value=\"" + escapeHtml(draft.location) + "\" required>";
    } else if (draft.step === 4) {
      html += "<textarea name=\"detail\" required>" + escapeHtml(draft.detail) + "</textarea>";
    } else {
      html += "<div class=\"terms\">" + escapeHtml(fs.readFileSync(path.join(HOSTING, "content", "terms.md"), "utf8")).replace(/\n/g, "<br>") + "</div>";
      html += "<label class=\"check\"><input type=\"checkbox\" name=\"terms\" value=\"1\"> I accept the terms for anonymous data collection</label>";
    }
    if (draft.step !== 0 && draft.step !== 2) {
      html += "<div class=\"nav-row\"><button type=\"submit\" name=\"action\" value=\"form-back\" formnovalidate>&lt;&lt;</button><button type=\"submit\" name=\"action\" value=\"" + (draft.step === 5 ? "form-send" : "form-next") + "\">" + (draft.step === 5 ? "Send" : "&gt;&gt;") + "</button></div>";
    }
    html += "</form>";
    return layout("CoNetRes", session.csrf, html);
  }
  if (page === "list") {
    const kind = query.get("kind") === "needed" ? "needed" : "available";
    const category = query.get("category") || "all";
    const q = (query.get("q") || "").toLowerCase();
    const items = store.resources.filter(function (item) {
      if (item.kind !== kind) return false;
      if (category !== "all" && item.category !== category) return false;
      const hay = (item.title + " " + item.detail + " " + item.location + " " + item.category).toLowerCase();
      return !q || hay.indexOf(q) !== -1;
    });
    let html = "<div class=\"list-toggle\"><a class=\"" + (kind === "available" ? "active" : "") + "\" href=\"/?p=list&kind=available\">Available</a><a class=\"" + (kind === "needed" ? "active" : "") + "\" href=\"/?p=list&kind=needed\">Needed</a></div>";
    html += "<form class=\"filters\" method=\"get\" action=\"/\"><input type=\"hidden\" name=\"p\" value=\"list\"><input type=\"hidden\" name=\"kind\" value=\"" + kind + "\"><select name=\"category\"><option value=\"all\">All types</option>";
    categories().forEach(function (cat) {
      html += "<option" + (category === cat ? " selected" : "") + ">" + cat + "</option>";
    });
    html += "</select><input class=\"field\" name=\"q\" value=\"" + escapeHtml(query.get("q") || "") + "\" placeholder=\"Search\"></form>";
    if (!items.length) html += "<p class=\"empty\">No matching resources.</p>";
    items.forEach(function (item) { html += resourceButton(item, owner); });
    return layout("CoNetRes", session.csrf, html);
  }
  if (page === "detail") {
    const item = store.resources.find(function (row) { return row.id === query.get("id"); });
    if (!item) return layout("CoNetRes", session.csrf, "<p class=\"empty\">Resource not found.</p>");
    let html = "<p class=\"meta\">" + (item.kind === "available" ? "Available" : "Needed") + " · " + escapeHtml(item.category) + "</p>";
    html += "<h2>" + escapeHtml(item.title) + "</h2><p>" + escapeHtml(item.detail) + "</p><p class=\"meta\">" + escapeHtml(item.location) + "</p><div class=\"actions\">";
    if (item.owner_id !== owner) {
      html += "<form method=\"post\" action=\"/?p=detail&id=" + encodeURIComponent(item.id) + "\"><input type=\"hidden\" name=\"csrf\" value=\"" + escapeHtml(session.csrf) + "\"><input type=\"hidden\" name=\"action\" value=\"contact\"><input type=\"hidden\" name=\"resource_id\" value=\"" + escapeHtml(item.id) + "\"><button class=\"primary\" type=\"submit\">Request contact</button></form>";
    }
    html += "<a href=\"/?p=list&kind=" + item.kind + "\">Back to list</a></div>";
    return layout("CoNetRes", session.csrf, html);
  }
  if (page === "profile") {
    const mine = store.resources.filter(function (item) { return item.owner_id === owner; }).length;
    let html = "<p class=\"step-label\">Anonymous mode</p><h2>" + escapeHtml(profile.name) + "</h2><div class=\"menu-list\">";
    html += "<div class=\"profile-row\"><span class=\"dot available\">I</span><span><strong>I am</strong><span>" + escapeHtml(profile.status) + "</span></span></div>";
    html += "<a class=\"profile-row\" href=\"/?p=list\"><span class=\"dot needed\">R</span><span><strong>My resources and needs</strong><span>" + mine + " saved on this host</span></span><span class=\"chev\">›</span></a></div>";
    html += "<form class=\"stack\" method=\"post\" action=\"/?p=profile\"><input type=\"hidden\" name=\"csrf\" value=\"" + escapeHtml(session.csrf) + "\"><input type=\"hidden\" name=\"action\" value=\"profile\">";
    html += "<label>Display label<input class=\"field\" name=\"name\" value=\"" + escapeHtml(profile.name) + "\"></label>";
    html += "<label>Skills<input class=\"field\" name=\"skills\" value=\"" + escapeHtml(profile.skills) + "\"></label>";
    html += "<label>Location<input class=\"field\" name=\"location\" value=\"" + escapeHtml(profile.location) + "\"></label>";
    html += "<label>Current situation<input class=\"field\" name=\"status\" value=\"" + escapeHtml(profile.status) + "\"></label>";
    html += "<button class=\"primary\" type=\"submit\">Save profile</button></form>";
    return layout("CoNetRes", session.csrf, html);
  }
  if (page === "contacts") {
    let html = "<h2>Contact requests</h2>";
    const rows = store.contacts.filter(function (row) {
      const resource = store.resources.find(function (item) { return item.id === row.resource_id; });
      return row.from_id === owner || (resource && resource.owner_id === owner);
    });
    if (!rows.length) html += "<p class=\"empty\">No requests yet.</p>";
    rows.forEach(function (row) {
      const resource = store.resources.find(function (item) { return item.id === row.resource_id; }) || { title: "Resource" };
      html += "<div class=\"contact-card\"><span class=\"dot pending\">C</span><div><strong>" + escapeHtml(resource.title) + "</strong><span class=\"meta\">Waiting for a reply</span></div></div>";
    });
    return layout("CoNetRes", session.csrf, html);
  }
  if (page === "peers") {
    let html = "<h2>Peer nodes</h2><p class=\"lead\">Sync this map with another CoNetRes node. A PHP shared host and a Node host use the same protocol.</p>";
    html += "<p class=\"meta\">This node: " + escapeHtml(store.node_id) + "</p>";
    (session.peerReport || []).forEach(function (line) { html += "<p class=\"notice\">" + escapeHtml(line) + "</p>"; });
    session.peerReport = [];
    if (!store.peers.length) html += "<p class=\"empty\">No peer nodes yet.</p>";
    store.peers.forEach(function (peer) { html += "<p class=\"meta\">Peer: " + escapeHtml(peer) + "</p>"; });
    html += "<form class=\"stack\" method=\"post\" action=\"/?p=peers\"><input type=\"hidden\" name=\"csrf\" value=\"" + escapeHtml(session.csrf) + "\"><input type=\"hidden\" name=\"action\" value=\"peer-add\"><label>Peer address<input class=\"field\" name=\"peer\" placeholder=\"http://127.0.0.1:8080\"></label><button type=\"submit\">Add peer</button></form>";
    html += "<form class=\"stack\" method=\"post\" action=\"/?p=peers\"><input type=\"hidden\" name=\"csrf\" value=\"" + escapeHtml(session.csrf) + "\"><input type=\"hidden\" name=\"action\" value=\"peer-sync\"><button class=\"primary\" type=\"submit\">Sync peers</button></form>";
    return layout("CoNetRes", session.csrf, html);
  }
  if (page === "thanks") {
    const kind = query.get("kind") === "needed" ? "needed" : "available";
    return layout("CoNetRes", session.csrf, "<h2>Saved on this host</h2><p class=\"lead\">Your entry is in the community map.</p><div class=\"actions\"><a class=\"primary\" href=\"/?p=list&kind=" + kind + "\">See the list</a><a href=\"/\">Home</a></div>");
  }
  return layout("CoNetRes", session.csrf, "<p class=\"empty\">Page not found.</p>");
}

function parseForm(body) {
  const out = {};
  new URLSearchParams(body).forEach(function (value, key) { out[key] = value; });
  return out;
}

async function fetchJson(url, method, payload) {
  const options = { method: method || "GET", headers: { Accept: "application/json" } };
  if (payload) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(payload);
  }
  const res = await fetch(url, options);
  const data = await res.json();
  return data;
}

async function syncPeers(store) {
  const report = [];
  for (const peer of store.peers) {
    let pulled = null;
    for (const suffix of ["/api/resources.php", "/api/resources"]) {
      try {
        const data = await fetchJson(peer + suffix);
        if (data && data.protocol === PROTOCOL && Array.isArray(data.resources)) {
          pulled = data;
          break;
        }
      } catch (err) {}
    }
    if (!pulled) {
      report.push(peer + " could not be read");
      continue;
    }
    const incoming = mergeRemote(store, pulled.resources);
    let pushed = null;
    const payload = { protocol: PROTOCOL, node_id: store.node_id, resources: store.resources.map(publicResource) };
    for (const suffix of ["/api/exchange.php", "/api/exchange"]) {
      try {
        const data = await fetchJson(peer + suffix, "POST", payload);
        if (data && data.protocol === PROTOCOL) {
          pushed = data;
          break;
        }
      } catch (err) {}
    }
    if (pushed && Array.isArray(pushed.resources)) mergeRemote(store, pushed.resources);
    report.push(peer + " synced, received " + incoming.accepted);
  }
  saveStore(store);
  return report;
}

function peerBase(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return url.replace(/\/$/, "");
  } catch (err) {
    return null;
  }
}

async function handler(req, res) {
  return requestContext.run({ session: null }, async function () {
  try {
    const url = new URL(req.url, "http://127.0.0.1");
    const store = ensureStore();
    const cookies = [];
    const auth = getSession(req, cookies);

    if (req.method === "GET" && (url.pathname === "/api/node" || url.pathname === "/api/node.php")) {
      sendJson(res, 200, { protocol: PROTOCOL, runtime: "node", node_id: store.node_id, name: "CoNetRes", resources_url: "api/resources.php", exchange_url: "api/exchange.php" });
      return;
    }
    if (req.method === "GET" && (url.pathname === "/api/resources" || url.pathname === "/api/resources.php")) {
      sendJson(res, 200, { protocol: PROTOCOL, runtime: "node", node_id: store.node_id, exported_at: nowIso(), resources: store.resources.map(publicResource) });
      return;
    }
    if (req.method === "POST" && (url.pathname === "/api/exchange" || url.pathname === "/api/exchange.php")) {
      const input = JSON.parse(await readBody(req) || "{}");
      if (!input || input.protocol !== PROTOCOL || !Array.isArray(input.resources)) {
        sendJson(res, 400, { error: "Invalid exchange" });
        return;
      }
      const result = mergeRemote(store, input.resources);
      saveStore(store);
      sendJson(res, 200, { protocol: PROTOCOL, runtime: "node", node_id: store.node_id, accepted: result.accepted, kept: result.kept, resources: store.resources.map(publicResource) });
      return;
    }
    if (req.method === "GET" && (url.pathname === "/api/state" || url.pathname === "/api/state.php")) {
      const profile = ensureProfile(store, auth.owner);
      saveStore(store);
      sendJson(res, 200, { csrf: auth.session.csrf, owner_id: auth.owner, server_time: nowIso(), profile: profile, resources: store.resources, contacts: store.contacts });
      return;
    }
    if (req.method === "POST" && (url.pathname === "/api/sync" || url.pathname === "/api/sync.php")) {
      const input = JSON.parse(await readBody(req) || "{}");
      if (input.csrf !== auth.session.csrf) {
        sendJson(res, 400, { error: "Invalid token" });
        return;
      }
      (input.mutations || []).forEach(function (mutation) {
        if (!mutation || mutation.type !== "resource") return;
        const clean = cleanRemote(Object.assign({}, mutation, { owner_id: auth.owner, origin_node: store.node_id, created_at: mutation.updated_at || nowIso() }));
        if (!clean) return;
        const existing = store.resources.find(function (item) { return item.id === clean.id; });
        if (existing && existing.owner_id !== auth.owner) return;
        if (existing && existing.updated_at > clean.updated_at) return;
        if (existing) Object.assign(existing, clean);
        else store.resources.unshift(clean);
      });
      saveStore(store);
      sendJson(res, 200, { ok: true, accepted: [], server_time: nowIso(), profile: ensureProfile(store, auth.owner), resources: store.resources });
      return;
    }

    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.php")) {
      const html = pageHtml(store, auth.session, auth.owner, url.searchParams);
      saveStore(store);
      send(res, 200, html, { "Content-Type": "text/html; charset=utf-8", "Set-Cookie": cookies });
      return;
    }

    if (req.method === "POST" && (url.pathname === "/" || url.pathname === "/index.php")) {
      const form = parseForm(await readBody(req));
      if (form.csrf !== auth.session.csrf) {
        send(res, 400, "The form token expired.", { "Content-Type": "text/plain", "Set-Cookie": cookies });
        return;
      }
      const action = form.action || "";
      if (action === "form-next" || action === "form-back" || action === "form-send") {
        const draft = auth.session.draft || { step: 0, kind: "", title: "", category: "", location: "", detail: "", terms: false };
        const keys = ["kind", "title", "category", "location", "detail", "terms"];
        if (draft.step < 5) draft[keys[draft.step]] = String(form[keys[draft.step]] || "").trim();
        else draft.terms = form.terms === "1";
        if (action === "form-back") {
          draft.step = Math.max(0, draft.step - 1);
          auth.session.draft = draft;
          redirect(res, "/?p=form", cookies);
          return;
        }
        const valid = draft.step === 5 ? draft.terms : draft[keys[draft.step]] !== "";
        if (!valid) {
          auth.session.formError = "Please complete this step.";
          auth.session.draft = draft;
          redirect(res, "/?p=form", cookies);
          return;
        }
        if (action === "form-send" || draft.step === 5) {
          const stamp = nowIso();
          store.resources.unshift({
            id: newId(),
            kind: draft.kind === "needed" ? "needed" : "available",
            title: draft.title,
            category: draft.category,
            location: draft.location,
            detail: draft.detail,
            owner_id: auth.owner,
            origin_node: store.node_id,
            created_at: stamp,
            updated_at: stamp
          });
          auth.session.draft = null;
          saveStore(store);
          redirect(res, "/?p=thanks&kind=" + encodeURIComponent(draft.kind), cookies);
          return;
        }
        draft.step += 1;
        auth.session.draft = draft;
        redirect(res, "/?p=form", cookies);
        return;
      }
      if (action === "contact") {
        store.contacts.unshift({ id: newId(), resource_id: form.resource_id, from_id: auth.owner, status: "pending", created_at: nowIso(), updated_at: nowIso() });
        saveStore(store);
        redirect(res, "/?p=contacts", cookies);
        return;
      }
      if (action === "profile") {
        const profile = ensureProfile(store, auth.owner);
        profile.name = String(form.name || "").trim() || "Anonymous neighbor";
        profile.skills = String(form.skills || "").trim();
        profile.location = String(form.location || "").trim();
        profile.status = String(form.status || "").trim() || "Preparing at home";
        profile.updated_at = nowIso();
        saveStore(store);
        redirect(res, "/?p=profile", cookies);
        return;
      }
      if (action === "peer-add") {
        const base = peerBase(String(form.peer || ""));
        if (base && store.peers.indexOf(base) === -1) store.peers.push(base);
        saveStore(store);
        redirect(res, "/?p=peers", cookies);
        return;
      }
      if (action === "peer-sync") {
        auth.session.peerReport = await syncPeers(store);
        redirect(res, "/?p=peers", cookies);
        return;
      }
      redirect(res, "/", cookies);
      return;
    }

    if (req.method === "GET") {
      serveStatic(res, url.pathname === "/offline.html" ? "/offline.html" : url.pathname);
      return;
    }
    send(res, 404, "Not found", { "Content-Type": "text/plain" });
  } catch (err) {
    send(res, 500, "Server error", { "Content-Type": "text/plain" });
  }
  });
}

module.exports = handler;

if (require.main === module) {
  const host = process.env.HOST || "127.0.0.1";
  http.createServer(handler).listen(PORT, host, function () {
    ensureStore();
    console.log("CoNetRes Node host on http://" + host + ":" + PORT);
  });
}
