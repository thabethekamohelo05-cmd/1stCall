const express = require("express");
const cors = require("cors");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: false })); // PayFast's payment notification posts form data
app.use(express.static(path.join(__dirname, "../client")));

const PORT = 3000;
const BASE = `http://localhost:${PORT}`;
const PUBLIC_URL = process.env.PUBLIC_URL || ""; // public https URL, so PayFast can reach /api/payfast/itn

// PayFast SANDBOX test merchant. Use your own live details later via environment variables.
const PF = {
  url: process.env.PF_URL || "https://sandbox.payfast.co.za/eng/process",
  merchantId: process.env.PF_MERCHANT_ID || "10000100",
  merchantKey: process.env.PF_MERCHANT_KEY || "46f0cd694581a",
  passphrase: process.env.PF_PASSPHRASE || "",
};
const IS_SANDBOX = PF.url.includes("sandbox");
const PRICE = 30; // flat "from" price for now
const PARCELS = ["Food", "Fragile Items", "Goods", "Heavy"];

/* ---------- tiny JSON "database" ---------- */
const DB = path.join(__dirname, "data.json");
const load = () => {
  try { return JSON.parse(fs.readFileSync(DB, "utf8")); } catch { return { deliveries: [] }; }
};
const save = (d) => fs.writeFileSync(DB, JSON.stringify(d, null, 2));
const find = (db, id) => db.deliveries.find((x) => String(x.id) === String(id));
const clean = (v, n = 80) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const validPoint = (p) =>
  p && typeof p.lat === "number" && typeof p.lng === "number" &&
  Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;

// what the customer is allowed to see (never the driver token)
const pub = (d) => ({
  id: d.id, parcel: d.parcel, payment: d.payment, price: d.price,
  status: d.status, paymentStatus: d.paymentStatus, dropoff: d.dropoff || null,
  driver: d.driver
    ? { name: d.driver.name, lat: d.driver.lat, lng: d.driver.lng, updatedAt: d.driver.updatedAt }
    : null,
});

const markPaid = (db, d) => {
  d.paymentStatus = "Paid";
  d.status = "searching";
  save(db);
};

/* ---------- customer ---------- */
app.post("/api/deliveries", (req, res) => {
  const { parcel, payment, customer = {}, dropoff } = req.body;
  if (!PARCELS.includes(parcel) || !["Cash", "Card"].includes(payment)) {
    return res.status(400).json({ error: "Invalid parcel or payment" });
  }
  const d = {
    id: crypto.randomBytes(4).toString("hex"),
    parcel, payment, price: PRICE,
    customer: { name: clean(customer.name), email: clean(customer.email, 120), phone: clean(customer.phone, 20) },
    dropoff: validPoint(dropoff) ? { lat: dropoff.lat, lng: dropoff.lng } : null,
    status: payment === "Card" ? "awaiting_payment" : "searching",
    paymentStatus: payment === "Card" ? "Unpaid" : "Cash on delivery",
    driver: null, driverToken: null,
    createdAt: new Date().toISOString(),
  };
  const db = load();
  db.deliveries.push(d);
  save(db);
  res.status(201).json(pub(d));
});

app.get("/api/deliveries/:id", (req, res) => {
  const d = find(load(), req.params.id);
  if (!d) return res.status(404).json({ error: "Delivery not found" });
  res.json(pub(d));
});

/* ---------- card payment (PayFast) ---------- */
const pfEncode = (v) =>
  encodeURIComponent(String(v).trim())
    .replace(/[!'()*~]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase())
    .replace(/%20/g, "+");

const pfSign = (pairs, keepEmpty = false) => {
  let s = pairs
    .filter(([, v]) => keepEmpty || (v !== "" && v != null))
    .map(([k, v]) => `${k}=${pfEncode(v ?? "")}`)
    .join("&");
  if (PF.passphrase) s += `&passphrase=${pfEncode(PF.passphrase)}`;
  return crypto.createHash("md5").update(s).digest("hex");
};

app.post("/api/deliveries/:id/pay", (req, res) => {
  const d = find(load(), req.params.id);
  if (!d || d.payment !== "Card") return res.status(404).json({ error: "No card payment due" });
  if (d.paymentStatus === "Paid") return res.status(409).json({ error: "Already paid" });
  const [first, ...rest] = (d.customer?.name || "KOKZIN Customer").split(" ");
  const fields = [
    ["merchant_id", PF.merchantId],
    ["merchant_key", PF.merchantKey],
    ["return_url", `${BASE}/payment/return?id=${d.id}`],
    ["cancel_url", `${BASE}/payment/cancel?id=${d.id}`],
    ...(PUBLIC_URL ? [["notify_url", `${PUBLIC_URL}/api/payfast/itn`]] : []),
    ["name_first", first],
    ["name_last", rest.join(" ")],
    ["email_address", d.customer?.email || ""],
    ["m_payment_id", d.id],
    ["amount", d.price.toFixed(2)],
    ["item_name", `KOKZIN delivery - ${d.parcel}`],
  ].filter(([, v]) => v !== "");
  fields.push(["signature", pfSign(fields)]);
  res.json({ action: PF.url, fields });
});

app.get("/payment/return", (req, res) => {
  const db = load();
  const d = find(db, req.query.id);
  // SANDBOX ONLY: PayFast can't reach localhost to confirm, so we trust the return so you can test.
  // For live, remove this and rely on the ITN below.
  if (d && IS_SANDBOX && !PUBLIC_URL && d.status === "awaiting_payment") markPaid(db, d);
  res.redirect(`/?track=${encodeURIComponent(req.query.id || "")}&paid=1`);
});
app.get("/payment/cancel", (req, res) =>
  res.redirect(`/?track=${encodeURIComponent(req.query.id || "")}&cancelled=1`)
);

// PayFast server-to-server confirmation. Needs a public URL (set PUBLIC_URL).
// Before going live also verify PayFast's IP ranges and confirm with PayFast's validate endpoint.
app.post("/api/payfast/itn", (req, res) => {
  res.sendStatus(200);
  const data = req.body;
  const db = load();
  const d = find(db, data.m_payment_id);
  if (!d) return;
  const pairs = Object.entries(data).filter(([k]) => k !== "signature");
  const okSig = pfSign(pairs, true) === data.signature;
  const okAmt = Math.abs(parseFloat(data.amount_gross) - d.price) < 0.01;
  if (okSig && okAmt && data.payment_status === "COMPLETE" && d.status === "awaiting_payment") markPaid(db, d);
});

/* ---------- driver ---------- */
app.get("/api/jobs", (req, res) => {
  const jobs = load().deliveries
    .filter((d) => d.status === "searching")
    .map((d) => ({ id: d.id, parcel: d.parcel, payment: d.payment, price: d.price, dropoff: d.dropoff || null }));
  res.json(jobs);
});

app.post("/api/deliveries/:id/accept", (req, res) => {
  const db = load();
  const d = find(db, req.params.id);
  if (!d) return res.status(404).json({ error: "Delivery not found" });
  if (d.status !== "searching") return res.status(409).json({ error: "That job is no longer available" });
  d.status = "on_the_way";
  d.driverToken = crypto.randomBytes(16).toString("hex");
  d.driver = { name: clean(req.body.name, 40) || "Your driver", lat: null, lng: null, updatedAt: null };
  save(db);
  res.json({ token: d.driverToken, delivery: pub(d) });
});

app.post("/api/deliveries/:id/location", (req, res) => {
  const db = load();
  const d = find(db, req.params.id);
  if (!d || !d.driverToken || d.driverToken !== req.body.token) return res.status(403).json({ error: "Not allowed" });
  if (!validPoint(req.body)) return res.status(400).json({ error: "Bad location" });
  Object.assign(d.driver, { lat: req.body.lat, lng: req.body.lng, updatedAt: new Date().toISOString() });
  save(db);
  res.json({ ok: true });
});

app.post("/api/deliveries/:id/deliver", (req, res) => {
  const db = load();
  const d = find(db, req.params.id);
  if (!d || !d.driverToken || d.driverToken !== req.body.token) return res.status(403).json({ error: "Not allowed" });
  d.status = "delivered";
  if (d.payment === "Cash") d.paymentStatus = "Cash collected";
  save(db);
  res.json(pub(d));
});

app.listen(PORT, () => console.log(`Server on ${BASE}`));