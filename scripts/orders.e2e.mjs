// End to end: a customer orders, Marilyn answers at her desk, the customer pays, Marilyn finishes.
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
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".wasm": "application/wasm", ".json": "application/json" };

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
  // Marilyn's key, as Harry would claim it after deploy
  const claim = await fetch(api + "/owner/claim", { method: "POST" });
  assert.equal(claim.status, 201);
  const { ownerKey } = await claim.json();
  assert.equal((await fetch(api + "/owner/claim", { method: "POST" })).status, 409);

  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2, locale: "en-US" });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const errors = [];
  ctx.on("page", (p) => p.on("pageerror", (e) => errors.push(e.message)));

  // ---- customer: queue two pins, order as Ella ----
  const shop = await ctx.newPage();
  await shop.goto(`${site}/${apiQ}`);
  await shop.waitForSelector("#stage canvas", { timeout: 60000 });
  await shop.click("#none");
  const box = await shop.locator("#stage canvas").boundingBox();
  for (const [cx, cy] of [[110, 110], [290, 110]]) await shop.mouse.click(box.x + (cx / 760) * box.width, box.y + (cy / 590) * box.height);
  await shop.click("#addq");
  await shop.waitForFunction(() => /Added 2/.test(document.getElementById("msg").textContent), null, { timeout: 240000 });
  assert.equal(await shop.textContent("#qn"), "2");
  assert.equal(await shop.locator("#orderBtn").isEnabled(), true);
  await shop.click("#orderBtn");
  assert.match(await shop.textContent("#orderBox"), /Marilyn sees your first name, your note and these pins\. They're deleted 30 days after you get your pins\./);
  await shop.click("#osend");
  await shop.waitForSelector("#omsg:has-text('Write your name so Marilyn knows who it')");   // refusal shown as-is
  await shop.fill("#oname", "Ella");
  await shop.fill("#onote", "Blue ones please");
  await shop.click("#osend");
  await shop.waitForSelector("#odone:not([hidden])");
  const link = await shop.inputValue("#olink");
  assert.match(link, /\/order\/\?k=[\w-]+/);
  assert.equal(await shop.textContent("#qn"), "2", "sending keeps the queue");
  const stored = JSON.parse(await shop.evaluate(() => localStorage.getItem("mprint-orders")));
  assert.equal(stored.length, 1);
  assert.ok(stored[0].orderId.startsWith("o-") && stored[0].statusKey);
  assert.equal(await shop.locator("#olist a").count(), 1);
  // tap targets
  assert.equal(await shop.locator("#osend").isVisible(), false, "the form hides once the order is sent");
  assert.equal(await shop.inputValue("#onote"), "", "the note is cleared");
  for (const sel of ["#orderBtn", "#oagain", "#ocopy", "#oopen"]) assert.ok((await shop.locator(sel).boundingBox()).height >= 44, sel + " is under 44 px");

  const order = await ctx.newPage();
  await order.goto(link);
  await order.waitForSelector("#status:has-text('Waiting for Marilyn to say yes')");
  assert.equal(await order.locator("#pins img").count(), 2);
  await order.waitForFunction(() => [...document.querySelectorAll("#pins img")].every((i) => i.naturalWidth > 0));
  assert.equal(await order.locator("#swish").isVisible(), false);

  // ---- Marilyn: desk with #k= ----
  const desk = await ctx.newPage();
  await desk.goto(`${site}/desk/${apiQ}#k=${ownerKey}`);
  await desk.waitForSelector("article.card");
  assert.equal(await desk.evaluate(() => location.hash), "", "key leaves the address bar");
  assert.equal(await desk.evaluate(() => localStorage.getItem("mprint-owner")), ownerKey);
  await desk.waitForFunction(() => [...document.querySelectorAll(".pins img")].length === 2 && [...document.querySelectorAll(".pins img")].every((i) => i.naturalWidth > 0));
  assert.match(await desk.textContent("article.card"), /Ella/);
  assert.match(await desk.textContent("article.card"), /New: say yes or no/);
  // refusal: no Swish yet
  await desk.fill("article.card input[type=number]", "45");
  await desk.getByRole("button", { name: "Say yes" }).click();
  await desk.waitForSelector("#msg:has-text('Set your Swish number first, so they can pay')");
  await desk.fill("#snum", "123");
  await desk.click("#ssave");
  await desk.waitForSelector("#smsg:has-text(\"That doesn't look like a Swish number\")");
  await desk.fill("#snum", "070 123 45 67");
  await desk.fill("#sname", "Marilyn");
  await desk.click("#ssave");
  await desk.waitForSelector("#smsg:has-text('Saved.')");
  await desk.fill("article.card input[type=number]", "45");
  await desk.getByRole("button", { name: "Say yes" }).click();
  await desk.waitForSelector("article.card:has-text('Waiting for them to pay 45 kr')");

  // ---- customer pays ----
  await order.reload();
  await order.waitForSelector("#status:has-text('Marilyn said yes! Pay 45 kr with Swish')");
  const href = await order.getAttribute("#swish", "href");
  assert.equal(href, `https://app.swish.nu/1/p/sw/?sw=0701234567&amt=45&cur=SEK&msg=pins%20${stored[0].orderId}&src=qr`);
  assert.equal(await order.locator("#swish").innerText(), "Pay with Swish");
  for (const sel of ["#swish", "#paid"]) assert.ok((await order.locator(sel).boundingBox()).height >= 44);
  await order.screenshot({ path: path.join(shots, "order-pay.png"), fullPage: true });
  await order.click("#paid");
  await order.waitForSelector("#status:has-text('You said you paid: Marilyn will check')");

  // ---- Marilyn checks Swish, marks paid, made, handed over ----
  await desk.reload();
  await desk.waitForSelector("article.card:has-text('Ella says they paid 45 kr: check your Swish')");
  await desk.screenshot({ path: path.join(shots, "desk-check-swish.png"), fullPage: true });
  await desk.getByRole("button", { name: "Mark paid: Swish" }).click();
  await desk.waitForSelector("article.card:has-text('Paid: make the pins')");
  // Print from the desk: the order's pins land in the pin maker's queue; tapping twice still adds them once.
  const queued = async () => { await desk.waitForFunction(() => /2 pins from your desk are in the queue/.test(document.getElementById("msg").textContent)); return Number(await desk.textContent("#qn")); };
  await desk.getByRole("button", { name: /Print these pins/ }).click();
  const first = await queued();
  await desk.goBack();
  await desk.getByRole("button", { name: /Print these pins/ }).click();
  assert.equal(await queued(), first, "a second tap must not queue the order's pins again");
  await desk.screenshot({ path: path.join(shots, "desk-print-queued.png"), fullPage: false });
  await desk.goBack();
  await desk.waitForSelector("article.card:has-text('Paid: make the pins')");
  await desk.getByRole("button", { name: "Mark pins made" }).click();
  await desk.waitForSelector("article.card:has-text('Made: hand them over')");
  await desk.getByRole("button", { name: "Hand over" }).click();
  await desk.waitForSelector("article.card:has-text('Done')");
  await desk.waitForFunction(() => document.getElementById("earned").textContent === "45 kr");
  assert.equal(await desk.textContent("#sold"), "2");
  await desk.screenshot({ path: path.join(shots, "desk-done.png"), fullPage: true });

  await order.reload();
  await order.waitForSelector("#status:has-text('Done: you have your pins')");
  await order.screenshot({ path: path.join(shots, "order-done.png"), fullPage: true });

  // a wrong key is refused and the page says so
  const bad = await ctx.newPage();
  await bad.goto(`${site}/desk/${apiQ}#k=wrong`);
  await bad.waitForSelector("#gate:not([hidden])");
  assert.match(await bad.textContent("#gate"), /Only Marilyn can do that/);


  // ---- the same journey in Swedish (browser language sv-SE) ----
  const jpeg = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=";
  const sctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, locale: "sv-SE" });
  await sctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  sctx.on("page", (p) => p.on("pageerror", (e) => errors.push(e.message)));
  const mk = await fetch(api + "/orders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ customer: "Sixten", pins: [jpeg] }) });
  assert.equal(mk.status, 201);
  const sOrder = await mk.json();

  const svShop = await sctx.newPage();
  await svShop.goto(`${site}/${apiQ}`);
  await svShop.waitForSelector("#stage canvas", { timeout: 60000 });
  assert.equal(await svShop.evaluate(() => document.documentElement.lang), "sv");
  assert.equal(await svShop.textContent("#orderBtn"), "Beställ från Marilyn");
  assert.equal(await svShop.textContent("#make"), "Gör PDF");
  assert.match(await svShop.textContent("#qinfo"), /En full sida rymmer \d+\./);
  assert.match(await svShop.textContent("body"), /Utskriftskö/);
  assert.match(await svShop.textContent("#orderBox"), /Ditt förnamn/);
  assert.match(await svShop.textContent("#orderBox"), /Skicka min beställning/);
  assert.equal(await svShop.title(), "Mprint");
  for (const b of await svShop.locator(".langtog button").all()) assert.ok((await b.boundingBox()).height >= 44 && (await b.boundingBox()).width >= 44, "toggle tap target");
  await svShop.locator(".langtog button[data-lang=en]").click();
  await svShop.waitForFunction(() => document.getElementById("orderBtn").textContent === "Order from Marilyn");
  assert.equal(await svShop.evaluate(() => localStorage.getItem("mprint-lang")), "en");
  assert.equal(await svShop.evaluate(() => document.documentElement.lang), "en");
  await svShop.locator(".langtog button[data-lang=sv]").click();
  await svShop.waitForFunction(() => document.getElementById("orderBtn").textContent === "Beställ från Marilyn");

  const svOrder = await sctx.newPage();
  const svLink = `${site}/order/${apiQ}&k=${sOrder.statusKey}`;
  await svOrder.goto(svLink);
  await svOrder.waitForSelector("#status:has-text('Väntar på att Marilyn ska säga ja')");
  assert.match(await svOrder.textContent("#who"), /Beställning o-.* åt Sixten · 1 pin/);
  assert.match(await svOrder.textContent("body"), /Gör fler pins/);

  const svDesk = await sctx.newPage();
  await svDesk.goto(`${site}/desk/${apiQ}#k=${ownerKey}`);
  await svDesk.waitForSelector("article.card");
  assert.match(await svDesk.textContent("article.card"), /Ny: säg ja eller nej/);
  assert.match(await svDesk.textContent("body"), /Butikens pengar/);
  await svDesk.fill("article.card input[type=number]", "30");
  await svDesk.getByRole("button", { name: "Säg ja" }).click();
  await svDesk.waitForSelector("article.card:has-text('Väntar på att de betalar 30 kr')");
  await svOrder.reload();
  await svOrder.waitForSelector("#status:has-text('Marilyn sa ja! Betala 30 kr med Swish')");
  assert.equal(await svOrder.locator("#swish").innerText(), "Betala med Swish");
  await svOrder.click("#paid");
  await svOrder.waitForSelector("#status:has-text('Du sa att du har betalat: Marilyn kollar')");
  await svDesk.reload();
  await svDesk.waitForSelector("article.card:has-text('Sixten säger att hen har betalat 30 kr: kolla din Swish')");
  await svDesk.getByRole("button", { name: "Markera betalt: Swish" }).click();
  await svDesk.waitForSelector("article.card:has-text('Betalt: gör pinsen')");
  await svDesk.getByRole("button", { name: "Markera pins som gjorda" }).click();
  await svDesk.waitForSelector("article.card:has-text('Gjorda: lämna över dem')");
  await svDesk.getByRole("button", { name: "Lämna över" }).click();
  await svDesk.waitForSelector("article.card:has-text('Klart')");
  await svOrder.reload();
  await svOrder.waitForSelector("#status:has-text('Klart: du har fått dina pins')");
  // a refusal is translated too, and a wrong key
  const svBad = await sctx.newPage();
  await svBad.goto(`${site}/desk/${apiQ}#k=wrong`);
  await svBad.waitForSelector("#gate:not([hidden])");
  assert.match(await svBad.textContent("#gate"), /Bara Marilyn kan göra det/);
  await svDesk.fill("#snum", "123");
  await svDesk.click("#ssave");
  await svDesk.waitForSelector("#smsg:has-text('Det ser inte ut som ett Swish-nummer')");

  assert.deepEqual(errors, []);
  console.log("ok: order, yes, pay, check, paid, made, handed over (English and Swedish); earned 45 kr; screenshots in " + shots);
} finally {
  if (browser) await browser.close();
  fake.close(); staticServer.close();
}
process.exit(process.exitCode || 0);
