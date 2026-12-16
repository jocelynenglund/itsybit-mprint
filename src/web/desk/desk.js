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

  async function act(path, body, fail) {
    const r = await call("POST", path, body);
    if (!r.ok) { say(r.body.reason || "That didn't work. Try again.", true); return false; }
    say(""); await refresh(true); return true;
  }

  function card(r) {
    const c = el("article", "card" + (/^(Done|Said no)/.test(r.step) ? " done" : ""));
    c.dataset.order = r.orderId;
    c.append(el("h3", "", `${r.customer} · ${r.pins} pin${r.pins === 1 ? "" : "s"}`));
    c.append(el("p", "who", `Order ${r.orderId}${r.note ? " · Note: " + r.note : ""}`));
    const pins = el("div", "pins"); c.append(pins);
    (r.pinUrls || []).forEach(async (u, i) => { const src = await pic(u); if (!src) return; const im = el("img"); im.src = src; im.alt = `Pin ${i + 1}`; pins.append(im); });
    const s = r.step, open = !/^(Done|Said no)/.test(s);
    c.append(el("p", "step" + (open ? " act" : ""), s));
    const row = el("div", "row"); const btn = (t, cls, fn) => { const b = el("button", "btn " + cls, t); b.onclick = async () => { b.disabled = true; await fn(); b.disabled = false; }; row.append(b); return b; };
    const base = "/owner/orders/" + encodeURIComponent(r.orderId);
    if (s.startsWith("New")) {
      const price = el("input"); price.type = "number"; price.min = 1; price.max = 2000; price.placeholder = "Price in kr"; price.setAttribute("aria-label", "Price in kr"); price.inputMode = "numeric";
      const why = el("input"); why.placeholder = "Why not? (they will read it)"; why.setAttribute("aria-label", "Reason for saying no");
      const r1 = el("div", "row"), r2 = el("div", "row");
      const yes = el("button", "btn pri", "Say yes"); yes.onclick = async () => { yes.disabled = true; await act(base + "/confirm", { priceKr: Number(price.value) }); yes.disabled = false; };
      const no = el("button", "btn", "Say no"); no.onclick = async () => { no.disabled = true; await act(base + "/decline", { reason: why.value }); no.disabled = false; };
      r1.append(price, yes); r2.append(why, no); c.append(r1, r2);
    } else if (s.startsWith("Waiting for them to pay") || s.includes("says they paid")) {
      btn("Mark paid: Swish", "pri", () => act(base + "/paid", { how: "Swish" }));
      btn("Mark paid: cash", "", () => act(base + "/paid", { how: "cash" }));
    } else if (s.startsWith("Paid")) btn("Mark pins made", "pri", () => act(base + "/made"));
    else if (s.startsWith("Made")) btn("Hand over", "sun", () => act(base + "/handover"));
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
        $("gate").textContent = (inb.body.reason || "Only Marilyn can do that") + ". Open your private desk link again.";
        try { localStorage.removeItem("mprint-owner"); } catch (e) {} return;
      }
      if (!inb.ok || !money.ok) throw new Error();
      $("earned").textContent = money.body.earnedKr + " kr"; $("owed").textContent = money.body.owedKr + " kr"; $("sold").textContent = money.body.pinsSold;
      $("noswish").hidden = !!inb.body.swishSet;
      const sig = JSON.stringify(inb.body.rows);
      if (force || sig !== lastSig) {
        lastSig = sig; const list = $("list"); list.innerHTML = "";
        const rows = inb.body.rows || [];
        $("oh").textContent = rows.length ? "Orders" : "No orders yet";
        rows.forEach((r) => list.append(card(r)));
      }
    } catch (e) { say("Can't reach the shop right now. Trying again soon.", true); }
  }

  $("ssave").onclick = async () => {
    const b = $("ssave"); b.disabled = true;
    const r = await call("PUT", "/owner/swish", { number: $("snum").value, name: $("sname").value });
    const m = $("smsg"); m.textContent = r.ok ? "Saved." : (r.body.reason || "That didn't work. Try again."); m.className = r.ok ? "msg" : "msg err";
    b.disabled = false; if (r.ok) { $("snum").value = ""; refresh(true); }
  };

  if (!key) { $("gate").hidden = false; return; }
  $("desk").hidden = false; refresh(true); setInterval(() => refresh(false), 30000);
})();
