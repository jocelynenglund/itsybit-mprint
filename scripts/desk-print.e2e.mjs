// Marilyn is behind: two paid orders, one tap on the desk queues all their pins for printing.
// Static server for src/web + the fake pin shop API. Run: node scripts/orders.e2e.mjs
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { startFake } from "./fake-pinshop.mjs";

const require = createRequire("/data/projects/areyouat/package.json");
const { chromium } = require("playwright");
const web = fileURLToPath(new URL("../src/web/", import.meta.url));
const shots = process.env.SHOTS || "/home/jawss/.claude/jobs/c2b44d10/tmp/pin-orders-shots";
fs.mkdirSync(shots, { recursive: true });
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".json": "application/json" };

const staticServer = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p.endsWith("/")) p += "index.html";
  const f = path.join(web, p);
  if (!f.startsWith(web) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end("nope"); }
  res.writeHead(200, { "content-type": types[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
});
await new Promise((ok) => staticServer.listen(0, ok));
const site = `http://localhost:${staticServer.address().port}`;
const fake = await startFake(0);
const api = `http://localhost:${fake.port}/api/pinshop`;
const apiQ = `?api=${encodeURIComponent(api)}`;

let browser;
try {
  const { ownerKey } = await (await fetch(api + "/owner/claim", { method: "POST" })).json();
  const px = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const own = (p, b) => fetch(api + p, { method: "POST", headers: { "X-Owner-Key": ownerKey, "content-type": "application/json" }, body: JSON.stringify(b || {}) });
  assert.equal((await fetch(api + "/owner/swish", { method: "PUT", headers: { "X-Owner-Key": ownerKey, "content-type": "application/json" }, body: JSON.stringify({ number: "0701234567", name: "Marilyn" }) })).status, 200);
  for (const [name, n] of [["Ella", 2], ["Leo", 3]]) {
    const { orderId } = await (await fetch(api + "/orders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ customer: name, pins: Array(n).fill(px) }) })).json();
    assert.equal((await own(`/owner/orders/${orderId}/confirm`, { priceKr: 10 * n })).status, 200);
    assert.equal((await own(`/owner/orders/${orderId}/paid`, { how: "cash" })).status, 200);
  }
  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, locale: "en-US" });
  const errors = []; ctx.on("page", (p) => p.on("pageerror", (e) => errors.push(e.message)));
  const desk = await ctx.newPage();
  await desk.goto(`${site}/desk/${apiQ}#k=${ownerKey}`);
  await desk.waitForSelector("#printall");
  assert.equal(await desk.textContent("#printall"), "🖨 Print all paid orders (2 orders, 5 pins)");
  // each paid order leads with Print, then Mark pins made
  const first = desk.locator("article.card").first().locator(".row button");
  assert.deepEqual(await first.allTextContents(), ["🖨 Print these pins", "Mark pins made"]);
  await desk.click("#printall");
  await desk.waitForFunction(() => /5 pins from your desk are in the queue/.test(document.getElementById("msg").textContent));
  assert.equal(await desk.textContent("#qn"), "5");
  await desk.screenshot({ path: path.join(shots, "desk-print-all.png") });
  // the pin maker offers the way back, and the desk shows what is waiting to print
  await desk.click("#backdesk");
  await desk.waitForFunction(() => /5 pins waiting to print/.test(document.getElementById("qinfo").textContent));
  assert.equal(await desk.textContent("#printq"), "🖨 Print the queue (5)");
  assert.equal(await desk.locator("#qpins img").count(), 5);
  await desk.screenshot({ path: path.join(shots, "desk-own-pins.png") });
  // making her own pins starts in the pin maker with a hint, and still leads back
  await desk.click("#makeown");
  await desk.waitForFunction(() => /Add your pictures/.test(document.getElementById("msg").textContent));
  assert.equal(await desk.locator("#backdesk").count(), 1);
  assert.deepEqual(errors, []);
  console.log("ok: print all paid orders queues 5 pins from 2 orders; Print leads on a paid order; desk shows the queue (5) with a way to print it and to make her own pins, and the maker leads back");
} finally { await browser?.close(); staticServer.close(); fake.close(); }
