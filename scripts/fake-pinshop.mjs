// A tiny in-memory stand-in for the pin shop API (see the contract), for testing the pages.
// Run: node scripts/fake-pinshop.mjs [port]   Not deployed. Nothing is kept on disk.
import http from "node:http";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const P = "/api/pinshop";
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const B32 = "abcdefghijklmnopqrstuvwxyz234567";

export function startFake(port = 0) {
  const orders = new Map();      // orderId -> order
  const byKey = new Map();       // statusKey hash -> orderId
  const shop = { keyHash: null, swish: null };
  const hits = new Map();        // rate limits: "kind|ip" -> [times]
  const limited = (kind, ip, max, ms) => {
    const k = kind + "|" + ip, now = Date.now(), list = (hits.get(k) || []).filter((t) => now - t < ms);
    list.push(now); hits.set(k, list); return list.length > max;
  };

  const send = (res, code, body, type = "application/json") => {
    res.writeHead(code, { "content-type": type });
    res.end(type === "application/json" ? JSON.stringify(body ?? {}) : body);
  };
  const refuse = (res, reason, code = 400) => send(res, code, { reason });
  const readBody = (req) => new Promise((ok, no) => {
    const chunks = []; let n = 0;
    req.on("data", (c) => { n += c.length; if (n > 12 * 1024 * 1024) { no(new Error("big")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { try { ok(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}); } catch (e) { no(e); } });
  });

  const status = (o) => {
    if (o.forgotten) return "This order is forgotten";
    if (o.declined) return `Marilyn can't make this one: ${o.declineReason || ""}`.trim();
    if (o.handed) return "Done: you have your pins";
    if (o.made && o.paid) return "Your pins are ready!";
    if (o.paid) return "Paid, thank you! Marilyn is making your pins";
    if (o.reported) return "You said you paid: Marilyn will check";
    if (o.confirmed) return `Marilyn said yes! Pay ${o.priceKr} kr with Swish`;
    return "Waiting for Marilyn to say yes";
  };
  const step = (o) => {
    if (o.handed) return "Done";
    if (o.declined) return "Said no";
    if (!o.confirmed) return "New: say yes or no";
    if (!o.paid && o.reported) return `${o.customer} says they paid ${o.priceKr} kr: check your Swish`;
    if (!o.paid) return `Waiting for them to pay ${o.priceKr} kr`;
    if (!o.made) return "Paid: make the pins";
    return "Made: hand them over";
  };
  const rank = (s) => (s.startsWith("New") ? 0 : s.startsWith("Waiting") ? 1 : s.includes("says they paid") ? 2 : s.startsWith("Paid") ? 3 : s.startsWith("Made") ? 4 : 9);
  const swishUrl = (o) => {
    if (!o.confirmed || o.paid || !shop.swish) return undefined;
    const digits = shop.swish.number.replace(/\D/g, "");
    return `https://app.swish.nu/1/p/sw/?sw=${digits}&amt=${o.priceKr}&cur=SEK&msg=pins%20${o.id}&src=qr`;
  };
  const pinUrls = (o, owner) => o.pins.map((_, i) => owner ? `${P}/owner/orders/${o.id}/pins/${i + 1}` : `${P}/orders/${o.statusKey}/pins/${i + 1}`);

  const ownerOk = (req, res, ip) => {
    const k = req.headers["x-owner-key"];
    if (shop.keyHash && k && sha(k) === shop.keyHash) return true;
    if (limited("wrongkey", ip, 10, 15 * 60 * 1000)) refuse(res, "Too many tries: wait a while", 429);
    else refuse(res, "Only Marilyn can do that", 403);
    return false;
  };

  const server = http.createServer(async (req, res) => {
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-headers", "content-type,x-owner-key");
    res.setHeader("access-control-allow-methods", "GET,POST,PUT,OPTIONS");
    if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
    const url = new URL(req.url, "http://x"), path = url.pathname, ip = req.socket.remoteAddress || "?";
    if (!path.startsWith(P + "/")) return refuse(res, "Not found", 404);
    const r = path.slice(P.length), m = req.method;
    let body = {};
    if (m === "POST" || m === "PUT") { try { body = await readBody(req); } catch { return refuse(res, "That didn't look right"); } }
    let g;
    try {
      // ---- owner ----
      if (m === "POST" && r === "/owner/claim") {
        if (shop.keyHash) return refuse(res, "This shop already has an owner", 409);
        const key = crypto.randomBytes(16).toString("base64url"); shop.keyHash = sha(key);
        return send(res, 201, { ownerKey: key });
      }
      if (r.startsWith("/owner/")) {
        if (!ownerOk(req, res, ip)) return;
        if (m === "PUT" && r === "/owner/swish") {
          const digits = String(body.number || "").replace(/\s/g, "");
          if (!/^\d{10}$/.test(digits)) return refuse(res, "That doesn't look like a Swish number");
          shop.swish = { number: digits, name: String(body.name || "") };
          return send(res, 200, {});
        }
        if (m === "GET" && r === "/owner/inbox") {
          const all = [...orders.values()].filter((o) => !o.forgotten).map((o) => ({
            orderId: o.id, customer: o.customer, pins: o.pins.length, note: o.note, priceKr: o.priceKr, step: step(o),
            pinUrls: pinUrls(o, true), submittedAt: o.submittedAt }));
          all.sort((a, b) => rank(a.step) - rank(b.step) || a.submittedAt.localeCompare(b.submittedAt));
          return send(res, 200, { rows: all, swishSet: !!shop.swish });
        }
        if (m === "GET" && r === "/owner/money") {
          let earnedKr = 0, owedKr = 0, pinsSold = 0;
          for (const o of orders.values()) { if (o.paid) { earnedKr += o.priceKr; pinsSold += o.pins.length; } else if (o.confirmed && !o.declined) owedKr += o.priceKr; }
          return send(res, 200, { earnedKr, owedKr, pinsSold });
        }
        if ((g = r.match(/^\/owner\/orders\/([^/]+)\/pins\/(\d+)$/)) && m === "GET") {
          const o = orders.get(g[1]), d = o && o.pins[+g[2] - 1];
          if (!d) return refuse(res, "Not found", 404);
          return send(res, 200, Buffer.from(d.split(",")[1], "base64"), "image/jpeg");
        }
        if (m === "POST" && r === "/owner/orders") {
          const id = newId(); orders.set(id, { id, customer: String(body.customer || ""), note: body.note || "", pins: new Array(+body.pins || 0).fill("data:image/jpeg;base64,"), submittedAt: new Date().toISOString() });
          return send(res, 201, { orderId: id });
        }
        if ((g = r.match(/^\/owner\/orders\/([^/]+)\/(confirm|decline|made|paid|handover)$/)) && m === "POST") {
          const o = orders.get(g[1]); if (!o) return refuse(res, "Not found", 404);
          switch (g[2]) {
            case "confirm": {
              if (!shop.swish) return refuse(res, "Set your Swish number first, so they can pay");
              const p = Number(body.priceKr); if (!(p >= 1 && p <= 2000) || !Number.isInteger(p)) return refuse(res, "Choose a price from 1 to 2000 kr");
              if (o.confirmed || o.declined) return refuse(res, "You already answered this order");
              o.confirmed = true; o.priceKr = p; break; }
            case "decline":
              if (o.confirmed || o.declined) return refuse(res, "You already answered this order");
              o.declined = true; o.declineReason = String(body.reason || ""); break;
            case "made": if (!o.confirmed) return refuse(res, "Say yes to the order first"); o.made = true; break;
            case "paid":
              if (!o.confirmed) return refuse(res, "Say yes to the order first");
              if (o.paid) return refuse(res, `${o.customer} has already paid`);
              o.paid = true; o.how = body.how === "cash" ? "cash" : "Swish"; break;
            case "handover": if (!o.made) return refuse(res, "Make the pins first"); o.handed = true; break;
          }
          return send(res, 200, {});
        }
        return refuse(res, "Not found", 404);
      }
      // ---- customer ----
      if (m === "POST" && r === "/orders") {
        const pins = body.pins, name = String(body.customer || "").trim();
        if (!Array.isArray(pins) || !pins.length) return refuse(res, "Pick at least one pin first");
        if (!name) return refuse(res, "Write your name so Marilyn knows who it's for");
        if (pins.length > 40) return refuse(res, "Up to 40 pins in one order");
        if (name.length > 40 || String(body.note || "").length > 300) return refuse(res, "That's a bit long");
        for (const p of pins) if (typeof p !== "string" || !/^data:image\/(jpeg|png);base64,/.test(p) || p.length * 0.75 > 600 * 1024) return refuse(res, "One of the pictures couldn't be read");
        if (limited("order", ip, 5, 3600 * 1000)) return refuse(res, "Lots of orders from here: try again in a while", 429);
        const id = newId(), statusKey = crypto.randomBytes(16).toString("base64url");
        orders.set(id, { id, customer: name, note: String(body.note || ""), pins, statusKey, submittedAt: new Date().toISOString() });
        byKey.set(sha(statusKey), id);
        return send(res, 201, { orderId: id, statusKey });
      }
      if ((g = r.match(/^\/orders\/([^/]+)(?:\/(paid)|\/pins\/(\d+))?$/))) {
        const o = orders.get(byKey.get(sha(g[1])));
        if (!o) return refuse(res, "Not found", 404);
        if (g[3] && m === "GET") {
          const d = o.pins[+g[3] - 1]; if (!d || o.forgotten) return refuse(res, "Not found", 404);
          return send(res, 200, Buffer.from(d.split(",")[1], "base64"), "image/jpeg");
        }
        if (g[2] && m === "POST") {
          if (!o.confirmed) return refuse(res, "Wait for Marilyn to say yes first");
          if (o.paid) return refuse(res, "Marilyn has already marked it paid");
          o.reported = true; return send(res, 200, {});
        }
        if (m === "GET" && !g[2] && !g[3]) {
          const out = { orderId: o.id, customer: o.forgotten ? "(forgotten)" : o.customer, pins: o.pins.length, status: status(o), priceKr: o.priceKr, swishUrl: swishUrl(o), declineReason: o.declineReason, pinUrls: o.forgotten ? [] : pinUrls(o, false) };
          return send(res, 200, out);
        }
      }
      return refuse(res, "Not found", 404);
    } catch (e) { return send(res, 500, { reason: "Something went wrong" }); }
  });
  function newId() { let id; do { id = "o-" + Array.from(crypto.randomBytes(4), (b) => B32[b % 32]).join("").slice(0, 4); } while (orders.has(id)); return id; }
  return new Promise((ok) => server.listen(port, () => ok({ server, port: server.address().port, orders, close: () => server.close() })));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const f = await startFake(Number(process.argv[2]) || 8787);
  console.log(`fake pin shop on http://localhost:${f.port}${P}  (POST ${P}/owner/claim for an owner key)`);
}
