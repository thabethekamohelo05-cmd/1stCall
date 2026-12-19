/* ===== helpers ===== */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
async function api(url, body) {
  const res = await fetch(
    url,
    body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong");
  return data;
}
function km(a, b) {
  const R = 6371, r = (x) => (x * Math.PI) / 180;
  const dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/* ===== state ===== */
const state = { step: 1, parcel: null, pay: null };
let profile = store.get("kokzin_profile", { name: "", email: "", phone: "" });
let settings = store.get("kokzin_settings", { shareLocation: true });
const views = { 1: $("#v1"), 2: $("#v2"), 3: $("#v3"), track: $("#vTrack") };
const stepsNav = $(".steps");
const statusEl = $("#status");
const say = (msg, cls = "") => { statusEl.textContent = msg; statusEl.className = "status " + cls; };

/* ===== steps ===== */
const reachable = (n) => n === 1 || (n === 2 && !!state.parcel) || (n === 3 && !!(state.parcel && state.pay));

function goStep(n, scroll = true) {
  if (!reachable(n)) return;
  state.step = n;
  Object.entries(views).forEach(([k, el]) => (el.hidden = String(k) !== String(n)));
  stepsNav.hidden = false;
  [1, 2, 3].forEach((i) => {
    const b = $("#st" + i);
    b.disabled = !reachable(i);
    b.classList.toggle("active", i === n);
    b.classList.toggle("done", i < n);
    b.setAttribute("aria-current", i === n ? "step" : "false");
  });
  if (scroll) window.scrollTo({ top: $("#flow").offsetTop - 70, behavior: "smooth" });
}
$$("[data-go]").forEach((b) => (b.onclick = () => goStep(+b.dataset.go)));

function renderSummary() {
  $("#selParcel").textContent = state.parcel || "Not selected";
  $("#selPay").textContent = state.pay || "Not selected";
  $("#cardNote").hidden = state.pay !== "Card";
  $("#toStep3").disabled = !state.pay;
  $("#requestBtn").textContent = state.pay === "Card" ? "Pay R30.00 securely" : "Request delivery";
}

function pick(selector, key, onPick) {
  $$(selector).forEach((b) => {
    b.onclick = () => {
      $$(selector).forEach((x) => { x.classList.remove("selected"); x.setAttribute("aria-pressed", "false"); });
      b.classList.add("selected");
      b.setAttribute("aria-pressed", "true");
      onPick(b.dataset[key]);
      renderSummary();
    };
  });
}
pick(".parcel", "type", (v) => { state.parcel = v; setTimeout(() => goStep(2), 350); });
pick(".payopt", "pay", (v) => { state.pay = v; $("#toStep3").disabled = false; });

/* ===== menu ===== */
const drawer = $("#drawer"), overlay = $("#overlay"), menuBtn = $("#menuBtn");
function setMenu(open) {
  drawer.classList.toggle("closed", !open);
  drawer.setAttribute("aria-hidden", String(!open));
  overlay.hidden = !open;
  menuBtn.setAttribute("aria-expanded", String(open));
  (open ? $("#closeBtn") : menuBtn).focus();
}
menuBtn.onclick = () => setMenu(true);
$("#closeBtn").onclick = () => setMenu(false);
overlay.onclick = () => setMenu(false);

const sheet = $("#sheet");
function closeSheet() { sheet.hidden = true; }
$("#sheetClose").onclick = closeSheet;
sheet.addEventListener("click", (e) => { if (e.target === sheet) closeSheet(); });
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (!sheet.hidden) closeSheet();
  else if (!drawer.classList.contains("closed")) setMenu(false);
});

function openSheet(kind) {
  const title = $("#sheetTitle"), body = $("#sheetBody");
  if (kind === "account") {
    title.textContent = "My Account";
    body.innerHTML = `
      <form id="accForm" class="form">
        <label>Full name<input id="fName" type="text" autocomplete="name" value="${esc(profile.name)}" required></label>
        <label>Email (for your payment receipt)<input id="fEmail" type="email" autocomplete="email" value="${esc(profile.email)}"></label>
        <label>Phone<input id="fPhone" type="tel" autocomplete="tel" value="${esc(profile.phone)}"></label>
        <button class="btn primary" type="submit">Save details</button>
        <p class="hint">Saved on this device only. Full login with passwords comes next.</p>
      </form>`;
    $("#accForm").onsubmit = (e) => {
      e.preventDefault();
      profile = { name: $("#fName").value.trim(), email: $("#fEmail").value.trim(), phone: $("#fPhone").value.trim() };
      store.set("kokzin_profile", profile);
      closeSheet();
    };
  } else if (kind === "settings") {
    title.textContent = "Settings";
    body.innerHTML = `
      <div class="form">
        <label class="check"><input id="sLoc" type="checkbox" ${settings.shareLocation ? "checked" : ""}> Use my location as the drop-off point</label>
        <button id="sClear" class="btn ghost" type="button">Clear saved details</button>
      </div>`;
    $("#sLoc").onchange = (e) => { settings.shareLocation = e.target.checked; store.set("kokzin_settings", settings); };
    $("#sClear").onclick = () => {
      profile = { name: "", email: "", phone: "" };
      store.del("kokzin_profile"); store.del("kokzin_last");
      closeSheet();
    };
  } else {
    title.textContent = "No delivery yet";
    body.innerHTML = `<p class="hint">Request a delivery and you'll be able to follow your driver here.</p>`;
  }
  sheet.hidden = false;
  (sheet.querySelector("input, button") || $("#sheetClose")).focus();
}

const actions = {
  account: () => openSheet("account"),
  settings: () => openSheet("settings"),
  track: () => { const id = store.get("kokzin_last", null); id ? openTracking(id) : openSheet("none"); },
};
$$("#drawer [data-action]").forEach((b) => (b.onclick = () => { setMenu(false); actions[b.dataset.action](); }));

/* ===== request + card payment ===== */
function getLocation() {
  return new Promise((resolve) => {
    if (!settings.shareLocation || !navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 7000 }
    );
  });
}

async function startCardPayment(id) {
  const { action, fields } = await api(`/api/deliveries/${id}/pay`, {});
  const form = document.createElement("form");
  form.method = "POST";
  form.action = action;
  fields.forEach(([k, v]) => {
    const i = document.createElement("input");
    i.type = "hidden"; i.name = k; i.value = v;
    form.appendChild(i);
  });
  document.body.appendChild(form);
  form.submit();
}

$("#requestBtn").onclick = async () => {
  const btn = $("#requestBtn");
  btn.disabled = true;
  try {
    say("Getting your location…");
    const dropoff = await getLocation();
    say("Creating your delivery…");
    const d = await api("/api/deliveries", { parcel: state.parcel, payment: state.pay, customer: profile, dropoff });
    store.set("kokzin_last", d.id);
    if (d.payment === "Card") {
      say("Taking you to PayFast's secure payment page…", "ok");
      await startCardPayment(d.id);
      return;
    }
    say("");
    openTracking(d.id);
  } catch (e) {
    say(`Couldn't send your request. ${e.message}. Please try again.`, "err");
  } finally {
    btn.disabled = false;
  }
};

/* ===== tracking ===== */
const LABELS = {
  awaiting_payment: ["Waiting for payment", "Complete your card payment to find a driver."],
  searching: ["Finding your driver…", "Nearby drivers can see your request."],
  on_the_way: ["Driver on the way", "Follow your parcel live on the map."],
  delivered: ["Delivered", "Thanks for using KOKZIN!"],
};
const ORDER = ["awaiting_payment", "searching", "on_the_way", "delivered"];
let map = null, dropMarker = null, driverMarker = null, poll = null, trackId = null, userMoved = false, returnFlag = "";

const pin = (cls, html) => L.divIcon({ className: "", html: `<div class="pin ${cls}">${html}</div>`, iconSize: [40, 40], iconAnchor: [20, 20] });

function initMap() {
  if (map) { setTimeout(() => map.invalidateSize(), 100); return; }
  if (typeof L === "undefined") { $("#map").textContent = "Map unavailable (check your internet connection)."; return; }
  map = L.map("map").setView([-29, 24.7], 5);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap contributors" }).addTo(map);
  map.on("dragstart", () => (userMoved = true));
  setTimeout(() => map.invalidateSize(), 100);
}

function openTracking(id) {
  trackId = id;
  Object.values(views).forEach((v) => (v.hidden = true));
  views.track.hidden = false;
  stepsNav.hidden = true;
  initMap();
  clearInterval(poll);
  refreshTrack();
  poll = setInterval(refreshTrack, 3000);
  window.scrollTo({ top: $("#flow").offsetTop - 70, behavior: "smooth" });
}

async function refreshTrack() {
  try {
    const d = await api(`/api/deliveries/${trackId}`);
    renderTrack(d);
    if (d.status === "delivered") clearInterval(poll);
  } catch {
    $("#trackTitle").textContent = "Delivery not found";
    $("#trackSub").textContent = "Check the link or start a new delivery.";
    clearInterval(poll);
  }
}

function renderTrack(d) {
  const [title, sub] = LABELS[d.status] || ["Delivery", ""];
  $("#trackTitle").textContent = title;
  $("#trackSub").textContent = sub;
  $("#trackId").textContent = "#" + d.id;
  $("#trackPay").textContent = d.paymentStatus || "";
  const idx = ORDER.indexOf(d.status);
  $$("#timeline li").forEach((li, i) => {
    li.classList.toggle("done", i < idx || d.status === "delivered");
    li.classList.toggle("active", i === idx && d.status !== "delivered");
  });
  $("#payRetry").hidden = d.status !== "awaiting_payment";

  const note = $("#trackNote");
  if (d.status === "awaiting_payment" && returnFlag === "cancelled") { note.textContent = "Payment wasn't completed. You can try again below."; note.hidden = false; }
  else if (d.status === "awaiting_payment" && returnFlag === "paid") { note.textContent = "Thanks! We're confirming your payment with PayFast…"; note.hidden = false; }
  else note.hidden = true;

  const dr = d.driver, hasDriver = dr && dr.lat != null;
  $("#driverName").textContent = dr ? dr.name : "Waiting for a driver";
  const dist = hasDriver && d.dropoff ? km(dr, d.dropoff) : null;
  $("#driverDist").textContent =
    d.status === "delivered" ? "Arrived" :
    dist != null ? (dist < 1 ? `${Math.round(dist * 1000)} m away` : `${dist.toFixed(1)} km away`) :
    dr ? "Locating your driver…" : "";

  if (!map) return;
  const pts = [];
  if (d.dropoff) {
    const ll = [d.dropoff.lat, d.dropoff.lng];
    dropMarker ? dropMarker.setLatLng(ll) : (dropMarker = L.marker(ll, { icon: pin("drop", "📍") }).addTo(map));
    pts.push(ll);
  }
  if (hasDriver) {
    const ll = [dr.lat, dr.lng];
    driverMarker ? driverMarker.setLatLng(ll) : (driverMarker = L.marker(ll, { icon: pin("driver", "🛵") }).addTo(map));
    pts.push(ll);
  }
  if (pts.length && !userMoved) map.fitBounds(pts, { padding: [50, 50], maxZoom: 16 });
}

$("#payRetry").onclick = async () => {
  try { await startCardPayment(trackId); } catch (e) { $("#trackNote").textContent = e.message; $("#trackNote").hidden = false; }
};
$("#copyLink").onclick = async () => {
  const link = `${location.origin}/?track=${trackId}`;
  try { await navigator.clipboard.writeText(link); $("#copyMsg").textContent = "Link copied ✓"; }
  catch { $("#copyMsg").textContent = link; }
};
$("#newBtn").onclick = () => {
  clearInterval(poll);
  if (map) {
    if (dropMarker) map.removeLayer(dropMarker);
    if (driverMarker) map.removeLayer(driverMarker);
    map.setView([-29, 24.7], 5);
  }
  dropMarker = driverMarker = null; userMoved = false; returnFlag = "";
  state.parcel = state.pay = null;
  $$(".card").forEach((c) => { c.classList.remove("selected"); c.setAttribute("aria-pressed", "false"); });
  $("#copyMsg").textContent = "";
  history.replaceState(null, "", "/");
  renderSummary(); say("");
  goStep(1);
};

/* ===== start ===== */
renderSummary();
const q = new URLSearchParams(location.search);
const tid = q.get("track");
if (tid) {
  returnFlag = q.get("cancelled") ? "cancelled" : q.get("paid") ? "paid" : "";
  store.set("kokzin_last", tid);
  history.replaceState(null, "", "/?track=" + encodeURIComponent(tid));
  openTracking(tid);
} else {
  goStep(1, false);
}
