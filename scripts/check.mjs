// The page's checks: every file it loads is here, its script parses, and nothing still
// asks for Claude (it runs on its own site now).
import fs from "node:fs";
const web = new URL("../src/web/", import.meta.url);
const html = fs.readFileSync(new URL("index.html", web), "utf8");
const fail = (m) => { console.error("FAIL:", m); process.exitCode = 1; };
for (const f of ["jspdf.umd.min.js", "ort.wasm.min.js", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm",
  "anime4x.model.js", "web.config", "slices/whats-new/whats-new.js", "slices/whats-new/slice.css"])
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
if (!process.exitCode) console.log("ok: page, scripts and files");
