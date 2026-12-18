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
    $("who").textContent = T("orderWho", o.orderId, T.api(o.customer), o.pins);
    const s = $("status"); s.textContent = T.api(o.status);   // display only: the tests below read the English text
    s.className = "status" + (/^(Marilyn said yes|Paid|Your pins|Done)/.test(o.status) ? " good" : "");
    const sig = JSON.stringify(o.pinUrls || []);
    if (sig !== shown) {
      shown = sig; const box = $("pins"); box.innerHTML = "";
      (o.pinUrls || []).forEach((u, i) => { const im = document.createElement("img"); im.src = asUrl(u); im.alt = T("pinN", i + 1); im.loading = "lazy"; box.appendChild(im); });
    }
    const sw = $("swish"); sw.hidden = !o.swishUrl; if (o.swishUrl) sw.href = o.swishUrl;
    $("paid").hidden = !o.swishUrl || /^You said you paid/.test(o.status);
  }

  async function load() {
    if (!key) { $("who").textContent = T("needLink"); return; }
    try {
      const r = await call("GET", "/orders/" + encodeURIComponent(key));
      if (r.code === 404) { $("who").textContent = T("cantFindOrder"); $("status").textContent = T("checkLink"); clearInterval(timer); return; }
      if (!r.ok) throw new Error(r.body.reason || "failed");
      draw(r.body);
    } catch (e) { say(T("cantReachTrying")); }
  }

  $("paid").onclick = async () => {
    const b = $("paid"); b.disabled = true; say("");
    try {
      const r = await call("POST", "/orders/" + encodeURIComponent(key) + "/paid");
      if (!r.ok) say(r.body.reason ? T.api(r.body.reason) : T("didntWork"), true); else say(T("thanksCheck"));
    } catch (e) { say(T("cantReachTry"), true); }
    b.disabled = false; load();
  };

  load(); timer = setInterval(load, 20000);
})();
