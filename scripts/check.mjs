// The page's checks: every file it loads is here, its script parses, and nothing still
// asks for Claude (it runs on its own site now).
import fs from "node:fs";
const web = new URL("../src/web/", import.meta.url);
const html = fs.readFileSync(new URL("index.html", web), "utf8");
const fail = (m) => { console.error("FAIL:", m); process.exitCode = 1; };
for (const f of ["jspdf.umd.min.js", "ort.wasm.min.js", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm",
  "anime4x.model.js", "web.config", "i18n.js", "logo.svg", "icon.svg", "apple-touch-icon.png", "slices/whats-new/whats-new.js", "slices/whats-new/slice.css"])
  if (!fs.existsSync(new URL(f, web))) fail(`missing ${f}`);
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
if (!scripts.length) fail("no inline script");
for (const s of scripts) { try { new Function(s); } catch (e) { fail(`script doesn't parse: ${e.message}`); } }
if (/claude\.use|window\.claude/.test(html)) fail("still asks for Claude's host");
if (!/a\.download=name/.test(html)) fail("no browser download for the PDF");
if (!html.includes("http://192.168.1.108:8631/pins")) fail("no link to the home pin printer");

// ---- pin shop pages: order (customer) and desk (Marilyn) ----
const API = "https://labsapi-hmeva5cfhdfkejhz.westeurope-01.azurewebsites.net/api/pinshop";
if (!html.includes(API)) fail("mprint page: API base is not the labsapi URL");
for (const [dir, js] of [["order", "order.js"], ["desk", "desk.js"]]) {
  for (const f of [`${dir}/index.html`, `${dir}/${js}`]) if (!fs.existsSync(new URL(f, web))) fail(`missing ${f}`);
  if (!fs.existsSync(new URL(`${dir}/${js}`, web))) continue;
  const code = fs.readFileSync(new URL(`${dir}/${js}`, web), "utf8");
  try { new Function(code); } catch (e) { fail(`${dir}/${js} doesn't parse: ${e.message}`); }
  if (!code.includes(API)) fail(`${dir}/${js}: API base is not the labsapi URL`);
  const page = fs.readFileSync(new URL(`${dir}/index.html`, web), "utf8");
  if (!page.includes(js)) fail(`${dir}/index.html doesn't load ${js}`);
  // visible copy: page text outside style/script, plus the strings in the script
  const text = page.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/g, "") + code.replace(/\/\/.*$/gm, "");
  if (/\u2014|\u2013/.test(text)) fail(`${dir}: an em or en dash in the copy`);
}
const mine = html.slice(html.indexOf("Order from Marilyn"));
if (/\u2014/.test(mine.replace(/<style[\s\S]*?<\/style>/g, "").split("/* ---------- settings")[0].replace(/\/\*[\s\S]*?\*\//g, ""))) fail("mprint page: em dash near the order form");

// ---- Swedish and English: one dictionary (src/web/i18n.js), every page loads it, every key used exists in both ----
{
  const src = fs.readFileSync(new URL("i18n.js", web), "utf8");
  try { new Function(src); } catch (e) { fail(`i18n.js doesn't parse: ${e.message}`); }
  const win = {}; const ls = {};
  const doc = { documentElement: {}, body: { querySelector: () => null, appendChild() {}, classList: { add() {} } }, head: { appendChild() {} }, createElement: () => ({ style: {}, dataset: {}, setAttribute() {}, appendChild() {} }), querySelectorAll: () => [], querySelector: () => null, addEventListener() {} };
  try { new Function("window", "document", "navigator", "localStorage", src)(win, doc, { language: "sv-SE" }, { getItem: () => null, setItem() {} }); } catch (e) { fail(`i18n.js doesn't run: ${e.message}`); }
  const T = win.T;
  if (!T || typeof T !== "function") fail("i18n.js doesn't define window.T");
  else {
    if (T.lang !== "sv") fail("a Swedish browser should get Swedish");
    const { en, sv } = T.dict;
    for (const k of Object.keys(en)) if (!(k in sv)) fail(`i18n key "${k}" is missing in Swedish`);
    for (const k of Object.keys(sv)) if (!(k in en)) fail(`i18n key "${k}" is missing in English`);
    for (const k of Object.keys(en)) if (typeof en[k] !== typeof sv[k]) fail(`i18n key "${k}" is a function in one language only`);
    if (/\u2014/.test(JSON.stringify(Object.values(sv).map(String)))) fail("an em dash in the Swedish copy");
    if (T.api("Marilyn said yes! Pay 45 kr with Swish") !== "Marilyn sa ja! Betala 45 kr med Swish") fail("T.api: Swish status");
    if (T.api("Something nobody has translated") !== "Something nobody has translated") fail("T.api should fall back to English");
    const used = new Set();
    const pages = [["index.html", ["whats-new"]], ["order/index.html"], ["desk/index.html"]];
    const files = ["index.html", "order/index.html", "order/order.js", "desk/index.html", "desk/desk.js", "slices/whats-new/whats-new.js"];
    for (const f of files) {
      const t = fs.readFileSync(new URL(f, web), "utf8");
      for (const m of t.matchAll(/\bT\(\s*["'`]([\w]+)["'`]/g)) used.add(m[1]);
      for (const m of t.matchAll(/data-i18n(?:-html)?="([\w]+)"/g)) used.add(m[1]);
      for (const m of t.matchAll(/data-i18n-attr="([^"]+)"/g)) for (const p of m[1].split(";")) used.add(p.split(":")[1].trim());
    }
    for (const k of used) if (!(k in en) || !(k in sv)) fail(`i18n key "${k}" is used in a page but missing from the dictionary`);
    for (const f of ["index.html", "order/index.html", "desk/index.html"]) {
      const t = fs.readFileSync(new URL(f, web), "utf8");
      if (!/<script src="(\.\.\/)?i18n\.js"><\/script>/.test(t)) fail(`${f} doesn't load i18n.js`);
      if (f !== "index.html" && !t.includes('src="../i18n.js"')) fail(`${f} should load ../i18n.js`);
    }
    // the desk picks actions from the English step text: it must not read the translated text
    const desk = fs.readFileSync(new URL("desk/desk.js", web), "utf8");
    if (!/const s = r\.step,/.test(desk) || /T\.api\(s\)\)?\.startsWith/.test(desk)) fail("desk.js must match actions on the English step text");
  }
}
if (!process.exitCode) console.log("ok: page, scripts and files");
