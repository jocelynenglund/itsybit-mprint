// Print straight away: the queue goes to the phone's print dialog as real-size pages, no PDF file.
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
  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, locale: "en-US" });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const errors = []; ctx.on("page", (p) => p.on("pageerror", (e) => errors.push(e.message)));
  const shop = await ctx.newPage();
  await shop.goto(`${site}/${apiQ}`);
  await shop.waitForSelector("#stage canvas", { timeout: 60000 });
  await shop.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  assert.equal(await shop.isDisabled("#printnow"), true, "nothing queued: Print is off");
  await shop.click("#addq");
  await shop.waitForFunction(() => /Added \d+/.test(document.getElementById("msg").textContent), null, { timeout: 240000 });
  const n = Number(await shop.textContent("#qn"));
  assert.ok(n >= 2);
  await shop.click("#printnow");
  await shop.waitForFunction(() => window.__printed === 1, null, { timeout: 60000 });
  const cut = await shop.evaluate(() => document.querySelector(".ppin").style.width);
  assert.equal(await shop.locator("#printsheet .ppin").count(), n);
  assert.match(cut, /^\d+(\.\d+)?mm$/);
  await shop.emulateMedia({ media: "print" });
  const pdf = await shop.pdf({ preferCSSPageSize: true, printBackground: true });
  fs.writeFileSync(path.join(shots, "print-direct.pdf"), pdf);
  const pages = (pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) || []).length;
  const per = await shop.evaluate(() => document.querySelectorAll(".ppage")[0].querySelectorAll(".ppin").length);
  assert.equal(pages, Math.ceil(n / per), `pages ${pages} for ${n} pins at ${per} per page`);
  await shop.setViewportSize({ width: 794, height: 1123 });
  await shop.screenshot({ path: path.join(shots, "print-direct.png") });
  assert.deepEqual(errors, []);
  console.log(`ok: Print sends ${n} pins (${cut} cut) on ${pages} page(s) to the print dialog, no PDF file`);
} finally { await browser?.close(); staticServer.close(); fake.close(); }
