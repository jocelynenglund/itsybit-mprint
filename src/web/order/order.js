// My order page: shows one order by its private link, polls every 20 s.
(() => {
  const $ = (id) => document.getElementById(id);
  const qs = new URLSearchParams(location.search);
  const API = qs.get("api") || "https://labsapi-hmeva5cfhdfkejhz.westeurope-01.azurewebsites.net/api/pinshop";
  const key = qs.get("k");
  const asUrl = (u) => new URL(u, API + "/").href;
  let timer = null, shown = "";

  async function call(method, path) {
    const r = await fetch(API + path, { method });
    let body = {}; try { body = await r.json(); } catch (e) {}
    return { ok: r.ok, code: r.status, body };
  }
  function say(text, bad) { const m = $("msg"); m.textContent = text || ""; m.className = bad ? "msg err" : "msg"; }

  function draw(o) {
    $("who").textContent = `Order ${o.orderId} for ${o.customer} · ${o.pins} pin${o.pins === 1 ? "" : "s"}`;
    const s = $("status"); s.textContent = o.status;
    s.className = "status" + (/^(Marilyn said yes|Paid|Your pins|Done)/.test(o.status) ? " good" : "");
    const sig = JSON.stringify(o.pinUrls || []);
    if (sig !== shown) {
      shown = sig; const box = $("pins"); box.innerHTML = "";
      (o.pinUrls || []).forEach((u, i) => { const im = document.createElement("img"); im.src = asUrl(u); im.alt = `Pin ${i + 1}`; im.loading = "lazy"; box.appendChild(im); });
    }
    const sw = $("swish"); sw.hidden = !o.swishUrl; if (o.swishUrl) sw.href = o.swishUrl;
    $("paid").hidden = !o.swishUrl || /^You said you paid/.test(o.status);
  }

  async function load() {
    if (!key) { $("who").textContent = "This page needs the link Mprint gave you after you sent your order."; return; }
    try {
      const r = await call("GET", "/orders/" + encodeURIComponent(key));
      if (r.code === 404) { $("who").textContent = "We can't find this order."; $("status").textContent = "Check that the whole link was copied."; clearInterval(timer); return; }
      if (!r.ok) throw new Error(r.body.reason || "failed");
      draw(r.body);
    } catch (e) { say("Can't reach the shop right now. Trying again soon."); }
  }

  $("paid").onclick = async () => {
    const b = $("paid"); b.disabled = true; say("");
    try {
      const r = await call("POST", "/orders/" + encodeURIComponent(key) + "/paid");
      if (!r.ok) say(r.body.reason || "That didn't work. Try again.", true); else say("Thank you! Marilyn will check.");
    } catch (e) { say("Can't reach the shop right now. Try again.", true); }
    b.disabled = false; load();
  };

  load(); timer = setInterval(load, 20000);
})();
