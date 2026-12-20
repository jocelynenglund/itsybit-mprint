// Marilyn's desk. The owner key comes in once as #k=..., is kept in localStorage and leaves the address bar.
// No business rules here: the shop says what each order's next step is, the buttons just send.
(() => {
  const $ = (id) => document.getElementById(id);
  const qs = new URLSearchParams(location.search);
  const API = qs.get("api") || "https://labsapi-hmeva5cfhdfkejhz.westeurope-01.azurewebsites.net/api/pinshop";
  const h = new URLSearchParams(location.hash.slice(1)).get("k");
  if (h) { try { localStorage.setItem("mprint-owner", h); } catch (e) {} history.replaceState(null, "", location.pathname + location.search); }
  let key = ""; try { key = localStorage.getItem("mprint-owner") || ""; } catch (e) {}
  const asUrl = (u) => new URL(u, API + "/").href;
  const blobs = new Map();   // pin url -> object url (pictures need the key, so they are fetched)
  let lastSig = "";

  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  async function call(method, path, body) {
    const r = await fetch(API + path, { method, headers: { "X-Owner-Key": key, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    let data = {}; try { data = await r.json(); } catch (e) {}
    return { ok: r.ok, code: r.status, body: data };
  }
  const say = (text, bad) => { const m = $("msg"); m.textContent = text || ""; m.className = bad ? "msg err" : "msg"; };

  async function pic(u) {
    const full = asUrl(u); if (blobs.has(full)) return blobs.get(full);
    try { const r = await fetch(full, { headers: { "X-Owner-Key": key } }); if (!r.ok) return null;
      const url = URL.createObjectURL(await r.blob()); blobs.set(full, url); return url; } catch (e) { return null; }
  }

  // Print: put this order's pins in mprint's own print queue (same site, same IndexedDB "mprint"/"q" as the
  // pin maker), then open the pin maker with them queued, where Make PDF and the home printer already work.
  // Each pin keeps one id per order, so tapping twice doesn't queue it twice.
  function queueDb() {
    return new Promise((ok, no) => { const q = indexedDB.open("mprint", 1);
      q.onupgradeneeded = () => q.result.createObjectStore("q", { keyPath: "id" }); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
  }
  async function printOrders(rows) {
    say(T("deskPrinting")); $("msg").scrollIntoView({ block: "center" });
    try {
      const items = [], now = Date.now();
      for (const r of rows) for (let i = 0; i < r.pinUrls.length; i++) {
        const res = await fetch(asUrl(r.pinUrls[i]), { headers: { "X-Owner-Key": key } }); if (!res.ok) throw new Error();
        items.push({ id: "order-" + r.orderId + "-" + i, blob: await res.blob(), added: now + items.length });
      }
      const d = await queueDb();
      await new Promise((ok, no) => { const t = d.transaction("q", "readwrite"), st = t.objectStore("q");
        items.forEach((it) => st.put(it)); t.oncomplete = ok; t.onerror = () => no(t.error); });
      d.close();
      location.href = "../?from=desk&n=" + items.length;
    } catch (e) { say(T("deskPrintFail"), true); }
  }
  const isPaid = (r) => r.step.startsWith("Paid") && (r.pinUrls || []).length > 0;

  async function act(path, body, fail) {
    const r = await call("POST", path, body);
    if (!r.ok) { say(r.body.reason ? T.api(r.body.reason) : T("didntWork"), true); return false; }
    say(""); await refresh(true); return true;
  }

  function card(r) {
    const c = el("article", "card" + (/^(Done|Said no)/.test(r.step) ? " done" : ""));
    c.dataset.order = r.orderId;
    c.append(el("h3", "", T("deskCardTitle", r.customer, r.pins)));
    c.append(el("p", "who", T("deskOrder", r.orderId, r.note)));
    const pins = el("div", "pins"); c.append(pins);
    (r.pinUrls || []).forEach(async (u, i) => { const src = await pic(u); if (!src) return; const im = el("img"); im.src = src; im.alt = T("pinN", i + 1); pins.append(im); });
    const s = r.step, open = !/^(Done|Said no)/.test(s);
    c.append(el("p", "step" + (open ? " act" : ""), T.api(s)));   // shown translated; actions below match the English text
    const row = el("div", "row"); const btn = (t, cls, fn) => { const b = el("button", "btn " + cls, t); b.onclick = async () => { b.disabled = true; await fn(); b.disabled = false; }; row.append(b); return b; };
    const base = "/owner/orders/" + encodeURIComponent(r.orderId);
    if (s.startsWith("New")) {
      const price = el("input"); price.type = "number"; price.min = 1; price.max = 2000; price.placeholder = T("priceKr"); price.setAttribute("aria-label", T("priceKr")); price.inputMode = "numeric";
      const why = el("input"); why.placeholder = T("whyNot"); why.setAttribute("aria-label", T("reasonNo"));
      const r1 = el("div", "row"), r2 = el("div", "row");
      const yes = el("button", "btn pri", T("sayYes")); yes.onclick = async () => { yes.disabled = true; await act(base + "/confirm", { priceKr: Number(price.value) }); yes.disabled = false; };
      const no = el("button", "btn", T("sayNo")); no.onclick = async () => { no.disabled = true; await act(base + "/decline", { reason: why.value }); no.disabled = false; };
      r1.append(price, yes); r2.append(why, no); c.append(r1, r2);
    } else if (s.startsWith("Waiting for them to pay") || s.includes("says they paid")) {
      btn(T("markPaidSwish"), "pri", () => act(base + "/paid", { how: "Swish" }));
      btn(T("markPaidCash"), "", () => act(base + "/paid", { how: "cash" }));
    } else if (isPaid(r)) {   // behind on orders: printing is the next thing to do, then mark them made
      btn("🖨 " + T("deskPrint"), "pri", () => printOrders([r]));
      btn(T("markMade"), "", () => act(base + "/made"));
    } else if (s.startsWith("Paid")) btn(T("markMade"), "pri", () => act(base + "/made"));
    else if (s.startsWith("Made")) btn(T("handOver"), "sun", () => act(base + "/handover"));
    if (open && !s.startsWith("New") && !isPaid(r) && (r.pinUrls || []).length) btn("🖨 " + T("deskPrint"), "", () => printOrders([r]));
    if (row.children.length) c.append(row);
    return c;
  }

  async function refresh(force) {
    const typing = document.activeElement && document.activeElement.closest && document.activeElement.closest("#list");
    if (typing && !force) return;
    try {
      const [inb, money] = await Promise.all([call("GET", "/owner/inbox"), call("GET", "/owner/money")]);
      if (inb.code === 403 || money.code === 403) {
        $("desk").hidden = true; $("gate").hidden = false;
        $("gate").textContent = T("gateAgain", T.api(inb.body.reason || "Only Marilyn can do that"));
        try { localStorage.removeItem("mprint-owner"); } catch (e) {} return;
      }
      if (!inb.ok || !money.ok) throw new Error();
      $("earned").textContent = money.body.earnedKr + " " + T("kr"); $("owed").textContent = money.body.owedKr + " " + T("kr"); $("sold").textContent = money.body.pinsSold;
      $("noswish").hidden = !!inb.body.swishSet;
      const sig = JSON.stringify(inb.body.rows);
      if (force || sig !== lastSig) {
        lastSig = sig; const list = $("list"); list.innerHTML = "";
        const rows = inb.body.rows || [];
        $("oh").textContent = rows.length ? T("orders") : T("noOrders");
        const paid = rows.filter(isPaid);
        if (paid.length > 1) {
          const n = paid.reduce((a, r) => a + r.pinUrls.length, 0);
          const all = el("button", "btn pri", "🖨 " + T("deskPrintAll", paid.length, n)); all.id = "printall";
          all.onclick = async () => { all.disabled = true; await printOrders(paid); all.disabled = false; };
          list.append(all);
        }
        rows.forEach((r) => list.append(card(r)));
      }
    } catch (e) { say(T("cantReachTrying"), true); }
  }

  $("ssave").onclick = async () => {
    const b = $("ssave"); b.disabled = true;
    const r = await call("PUT", "/owner/swish", { number: $("snum").value, name: $("sname").value });
    const m = $("smsg"); m.textContent = r.ok ? T("saved") : (r.body.reason ? T.api(r.body.reason) : T("didntWork")); m.className = r.ok ? "msg" : "msg err";
    b.disabled = false; if (r.ok) { $("snum").value = ""; refresh(true); }
  };

  if (!key) { $("gate").hidden = false; return; }
  // My own pins: what is already in the pin maker's print queue, and the ways to it
  try { sessionStorage.setItem("mprint-desk", location.pathname + location.search); } catch (e) {}
  async function showQueue() {
    let items = [];
    try { const d = await queueDb(); items = await new Promise((ok, no) => { const r = d.transaction("q").objectStore("q").getAll(); r.onsuccess = () => ok(r.result || []); r.onerror = () => no(r.error); }); d.close(); } catch (e) {}
    items.sort((a, b) => a.added - b.added);
    $("qinfo").textContent = items.length ? T("queueWaiting", items.length) : T("queueEmpty");
    const box = $("qpins"); box.replaceChildren();
    items.slice(0, 12).forEach((it, i) => { const im = el("img"); im.src = URL.createObjectURL(it.blob); im.alt = T("pinN", i + 1); box.append(im); });
    if (items.length > 12) box.append(el("span", "who", "+" + (items.length - 12)));
    const pq = $("printq"); pq.hidden = !items.length; pq.textContent = "🖨 " + T("printTheQueue", items.length);
    pq.href = "../?from=desk&n=" + items.length;
  }
  showQueue();
  addEventListener("pageshow", (e) => { if (e.persisted) showQueue(); });
  $("desk").hidden = false; refresh(true); setInterval(() => refresh(false), 30000);
})();
