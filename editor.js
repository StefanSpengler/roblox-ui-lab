// The editor: pick a screen, click a piece, drag it, change it, save it back to its JSON file.
"use strict";
const L = window.UILab, $ = id => document.getElementById(id);
const DEVICES = [
  ["Computer", { w: 1280, h: 720, bar: 58 }], ["Full HD", { w: 1920, h: 1080, bar: 58 }],
  ["Phone", { w: 844, h: 390, bar: 58, safe: [47, 0, 47, 21], touch: true }], ["Tablet", { w: 1180, h: 820, bar: 58, safe: [0, 0, 0, 20], touch: true }],
];
const ICONS = {
  undo: "M4 8h9a5 5 0 0 1 0 10H8M4 8l4-4M4 8l4 4", redo: "M20 8h-9a5 5 0 0 0 0 10h5M20 8l-4-4M20 8l-4 4", plus: "M12 5v14M5 12h14", minus: "M5 12h14",
  eye: "M2 12s4-6.5 10-6.5S22 12 22 12s-4 6.5-10 6.5S2 12 2 12zM12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6z", shut: "M3 12c2 3 5 5 9 5s7-2 9-5M6 16l-2 2.5M12 17v3.5M18 16l2 2.5",
  open: "M9 6l6 6-6 6", down: "M6 9l6 6 6-6",
};
const S = { base: "", names: [], name: "", docs: {}, stamps: {}, saved: {}, past: [], next: [], sel: null, device: 0, state: null, zoom: 0, side: false, mode: "edit", folds: new WeakSet(), scrolls: {}, faults: null, rules: {}, kit: {} };
let boards = [], backdrop = null, drawing = false;

function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const k in props) {
    if (k.startsWith("on")) e.addEventListener(k.slice(2), props[k]);
    else if (k in e && k !== "list" && typeof props[k] !== "string") e[k] = props[k];
    else if (props[k] !== undefined) e.setAttribute(k, props[k]);
  }
  e.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
  return e;
}
const icon = name => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); const p = document.createElementNS(s.namespaceURI, "path"); p.setAttribute("d", ICONS[name]); s.append(p); return s; };
const put = (id, name, title, go) => { const b = $(id); b.append(icon(name)); b.title = title; b.setAttribute("aria-label", title); b.addEventListener("click", go); };
const ask = async (url, opt) => { const r = await fetch(url, opt), j = await r.json(); if (!r.ok) throw Object.assign(new Error(j.error || r.status), { code: r.status, body: j }); return j; };
const doc = () => S.docs[S.name];
const dirty = name => S.docs[name] && JSON.stringify(S.docs[name]) !== S.saved[name];
const num = v => Math.round(v * 100) / 100;

function say(text, ...buttons) { const n = $("notice"); n.replaceChildren(h("span", {}, text), ...buttons, h("button", { onclick: () => { n.hidden = true; } }, "Close")); n.hidden = false; }
const quiet = () => { $("notice").hidden = true; };

// ---------- screens and files ----------

const letterOf = name => { const m = name.match(/^(.*)\.([B-Z])$/); return m ? [m[1], m[2]] : [name, "A"]; };
async function listScreens() {
  S.names = await ask("/screens");
  const bases = [...new Set(S.names.map(n => letterOf(n)[0]))];
  $("screen").replaceChildren(...bases.map(b => h("option", { value: b }, b)));
  $("screen").value = S.base;
}
const family = () => S.names.filter(n => letterOf(n)[0] === S.base);

async function fetchDoc(name) {
  const got = await ask("/screen/" + encodeURIComponent(name));
  S.docs[name] = got.doc; S.stamps[name] = got.stamp; S.saved[name] = JSON.stringify(got.doc);
  const lost = await L.load(got.doc);
  if (lost.pictures.length) say(`${name}: ${lost.pictures.length === 1 ? "1 picture isn't" : lost.pictures.length + " pictures aren't"} on this PC, so a pink cross stands in.`);
}
async function openScreen(base, name) {
  S.base = base; quiet(); S.faults = null; S.state = null; S.scrolls = {};
  for (const n of family()) if (!S.docs[n]) await fetchDoc(n);
  S.name = name && S.docs[name] ? name : family()[0];
  S.past = []; S.next = []; S.sel = null;
  location.hash = encodeURIComponent(S.name);
  $("screen").value = base;
  everything();
}
async function save() {
  const name = S.name, text = JSON.stringify(doc());
  try {
    const got = await ask("/screen/" + encodeURIComponent(name), { method: "PUT", body: JSON.stringify({ doc: JSON.parse(text), stamp: S.stamps[name] }) });
    S.stamps[name] = got.stamp; S.saved[name] = text; quiet(); tops();
  } catch (e) {
    if (e.code === 409) changedOutside(name);
    else say("Not saved: " + e.message);
  }
}
function changedOutside(name) {
  say(`${name} was changed on disk while you had it open.`,
    h("button", { onclick: async () => { await fetchDoc(name); S.past = []; S.next = []; S.sel = null; quiet(); everything(); } }, "Load the new one"),
    h("button", { onclick: async () => { S.stamps[name] = (await ask("/stamp/" + encodeURIComponent(name))).stamp; quiet(); save(); } }, "Save mine over it"));
}
// A design file changed by another program shows up here by itself.
setInterval(async () => {
  if (!S.name || document.hidden) return;
  for (const name of family()) {
    try {
      const { stamp } = await ask("/stamp/" + encodeURIComponent(name));
      if (!stamp || stamp === S.stamps[name]) continue;
      if (dirty(name)) { if ($("notice").hidden) changedOutside(name); continue; }
      const spot = S.sel && name === S.name ? boxOf(S.sel) : null, path = spot && spot.path;
      await fetchDoc(name);
      if (name === S.name) { S.past = []; S.next = []; S.sel = path ? rawAt(path) : null; }
      everything();
    } catch { /* the server is gone or busy: try again next time */ }
  }
}, 1500);

async function newVariant() {
  const used = family().map(n => letterOf(n)[1]), letter = "BCDEFGHIJKLMNOPQRSTUVWXYZ".split("").find(l => !used.includes(l));
  if (!letter) return;
  const name = `${S.base}.${letter}`;
  try {
    const got = await ask("/screen/" + encodeURIComponent(name), { method: "PUT", body: JSON.stringify({ doc: { ...doc(), name } }) });
    await listScreens(); await fetchDoc(name); S.stamps[name] = got.stamp; S.name = name; S.past = []; S.next = []; S.sel = null; everything();
  } catch (e) { say("No new variant: " + e.message); }
}

// ---------- changing things ----------

let burst = null; // typing or dragging is one undo step, not one per move
function change(fn, group) {
  const before = JSON.stringify(doc());
  if (!(group && burst === group)) { S.past.push([S.name, before]); if (S.past.length > 80) S.past.shift(); S.next = []; }
  burst = group || null;
  fn(); redraw(); tops();
}
function step(from, to) {
  const last = from.pop(); if (!last) return;
  const path = S.sel && boxOf(S.sel) && boxOf(S.sel).path;
  to.push([last[0], JSON.stringify(S.docs[last[0]])]);
  S.docs[last[0]] = JSON.parse(last[1]); S.name = last[0]; burst = null;
  S.sel = path ? rawAt(path) : null; everything();
}
const undo = () => step(S.past, S.next), redo = () => step(S.next, S.past);
function rawAt(path) { let n = doc().root; for (const i of path.split("/").slice(1)) { n = (n.children || [])[+i]; if (!n) return null; } return n; }
const set = (n, k, v) => { n.props = n.props || {}; const base = L.classes[n.class] && L.classes[n.class].defaults[k]; if (JSON.stringify(v) === JSON.stringify(base)) delete n.props[k]; else n.props[k] = v; };
const twinOf = b => b && b.parent && b.parent.kids.find(k => k.n.name === b.n.name + "Shadow"); // the black copy behind the house's outlined text
const board = () => boards.find(b => b.name === S.name && !b.old);
const boxOf = raw => { const b = board(); return b && b.top ? Object.values(b.top.byPath).find(x => x.raw === raw) : null; };

const settle = (v, per, was) => { // keep a number in the unit it was made in: shares stay shares, pixels stay pixels
  const [scale, offset] = was, simple = [0, .5, 1].includes(scale);
  if (offset === 0 && scale !== 0 && (!simple || per.grow) && per.ref > 0) return [Math.round(v / per.ref * 1e5) / 1e5, 0];
  return [scale, Math.round((v - scale * per.ref) / per.s * 100) / 100];
};
// Writes Position and Size so the box ends up exactly at x, y, w, h.
function setRect(b, x, y, w, hh, sized) {
  const n = b.raw, p = b.parent, own = b.scale ? L.prop(b.scale, "Scale") : 1, s = b.s / own;
  const [ix, iy, iw, ih] = p && p.inner ? inside(p) : room();
  const P = L.prop(n, "Position"), Z = L.prop(n, "Size"), A = L.prop(n, "AnchorPoint"), how = L.prop(n, "SizeConstraint");
  if (sized) {
    const rw = how === "RelativeYY" ? ih : iw, rh = how === "RelativeXX" ? iw : ih;
    const a = settle(w / own, { ref: rw, s, grow: true }, [Z[0], Z[1]]), c = settle(hh / own, { ref: rh, s, grow: true }, [Z[2], Z[3]]);
    set(n, "Size", [...a, ...c]);
  }
  if (p && (p.list || p.grid)) return;
  const a = settle(x + A[0] * w - ix, { ref: iw, s }, [P[0], P[1]]), c = settle(y - (b.drop || 0) + A[1] * hh - iy, { ref: ih, s }, [P[2], P[3]]);
  set(n, "Position", [...a, ...c]);
}
const inside = p => p.canvas ? [p.x - p.canvas.x, p.y - p.canvas.y, Math.max(p.canvas.vw, 1), Math.max(p.canvas.vh, 1)] : p.inner;
const room = () => { const t = board().top; return t.inner || [0, 0, DEVICES[S.device][1].w, DEVICES[S.device][1].h]; };
function move(b, dx, dy, group) {
  if (b.parent && (b.parent.list || b.parent.grid)) return;
  const twin = twinOf(b);
  change(() => { setRect(b, b.x + dx, b.y + dy, b.w, b.h); if (twin) setRect(twin, twin.x + dx, twin.y + dy, twin.w, twin.h); }, group);
}
function remove() {
  const b = boxOf(S.sel); if (!b || !b.path) return;
  const cut = b.path.lastIndexOf("/"), up = rawAt(b.path.slice(0, cut)), gone = [b.raw, twinOf(b) && twinOf(b).raw];
  change(() => { up.children = up.children.filter(k => !gone.includes(k)); S.sel = b.parent && b.parent.path ? b.parent.raw : null; });
  everything();
}
function duplicate() {
  const b = boxOf(S.sel); if (!b || !b.path) return;
  const up = rawAt(b.path.slice(0, b.path.lastIndexOf("/")));
  change(() => { const copy = JSON.parse(JSON.stringify(b.raw)); up.children.splice(up.children.indexOf(b.raw) + 1, 0, copy); S.sel = copy; });
  const made = boxOf(S.sel); if (made && !(made.parent.list || made.parent.grid)) move(made, 16 * made.s, 16 * made.s, "copy");
  everything();
}
async function addPiece(name, color) {
  const b = S.sel && boxOf(S.sel); let host = b;
  while (host && !(["Frame", "ScrollingFrame", "CanvasGroup"].includes(host.n.class))) host = host.parent;
  try {
    const node = await ask("/expand", { method: "POST", body: JSON.stringify({ use: name, ...(color ? { color } : {}) }) });
    if (name !== "Dim" && name !== "Row") node.props.Position = [.5, 0, .5, 0], node.props.AnchorPoint = [.5, .5];
    const into = host ? host.raw : doc().root;
    change(() => { (into.children = into.children || []).push(node); S.sel = node; });
    await L.load(doc()); everything();
  } catch (e) { say("Not added: " + e.message); }
}

// ---------- drawing ----------

function shown() { return S.side ? [...family().map(name => ({ name })), ...(dirty(S.name) ? [{ name: S.name, old: true }] : [])] : [{ name: S.name }]; }
function fitZoom() {
  const d = DEVICES[S.device][1], n = shown().length, st = $("stage"), cols = n === 1 ? 1 : 2, rows = Math.ceil(n / cols);
  return Math.max(.1, Math.min((st.clientWidth - 64 - (cols - 1) * 24) / cols / d.w, (st.clientHeight - 64 - rows * 27 - (rows - 1) * 24) / rows / d.h, 2));
}
const zoom = () => S.zoom || fitZoom();

function makeBoards() {
  boards = shown().map(b => {
    const c = h("canvas"), over = h("div", { class: "over" }), hold = h("div", { class: "hold" }, c, over);
    const [, letter] = letterOf(b.name);
    const el = h("div", { class: "board" + (b.name === S.name && !b.old ? " now" : "") }, S.side ? h("h2", {}, b.old ? "Saved" : `Variant ${letter}`) : null, hold);
    const it = { ...b, el, c, over, hold };
    if (!b.old) { hold.addEventListener("pointerdown", e => press(e, it)); hold.addEventListener("pointermove", e => hover(e, it)); hold.addEventListener("pointerleave", () => { near = null; marks(); }); hold.addEventListener("dblclick", () => { const t = document.querySelector("#right textarea"); if (t && S.mode === "edit") { t.focus(); t.select(); } }); }
    hold.addEventListener("wheel", e => wheel(e, it), { passive: false });
    return it;
  });
  $("boards").classList.toggle("wide", S.side);
  $("boards").replaceChildren(...boards.map(b => b.el));
}
function redraw() { if (!drawing) { drawing = true; requestAnimationFrame(() => { drawing = false; drawAll(); }); } else return; }
function drawAll(only) {
  const d = DEVICES[S.device][1], z = zoom(), k = z * devicePixelRatio;
  for (const b of boards) {
    if (only && b !== only) continue;
    const it = b.old ? JSON.parse(S.saved[b.name]) : S.docs[b.name];
    b.top = L.layout(it, d, S.state, S.scrolls);
    b.c.width = Math.round(d.w * k); b.c.height = Math.round(d.h * k); b.c.style.width = d.w * z + "px"; b.c.style.height = d.h * z + "px";
    const x = b.c.getContext("2d");
    if (backdrop) { const q = Math.max(b.c.width / backdrop.width, b.c.height / backdrop.height); x.imageSmoothingQuality = "high"; x.drawImage(backdrop, (b.c.width - backdrop.width * q) / 2, (b.c.height - backdrop.height * q) / 2, backdrop.width * q, backdrop.height * q); }
    x.setTransform(k, 0, 0, k, 0, 0); L.draw(x, b.top);
  }
  marks();
}
let near = null, guides = [], faultBox = null;
function marks() {
  const z = zoom();
  for (const b of boards) {
    const out = [];
    const at = (o, cls) => { const e = h("div", { class: "box " + cls }); Object.assign(e.style, { left: o.x * z + "px", top: o.y * z + "px", width: o.w * z + "px", height: o.h * z + "px" }); return e; };
    if (b === board() && S.mode === "edit") {
      if (near && near.raw !== S.sel) out.push(at(near, "near"));
      const s = S.sel && boxOf(S.sel);
      if (s) {
        const e = at(s, "");
        for (const [u, v, cur] of [[0, 0, "nwse"], [.5, 0, "ns"], [1, 0, "nesw"], [0, .5, "ew"], [1, .5, "ew"], [0, 1, "nesw"], [.5, 1, "ns"], [1, 1, "nwse"]]) {
          const g = h("div", { class: "grip" }); Object.assign(g.style, { left: u * 100 + "%", top: v * 100 + "%", cursor: cur + "-resize" });
          g.addEventListener("pointerdown", ev => resize(ev, u, v)); e.append(g);
        }
        const tag = h("div", { class: "size" }, `${Math.round(s.w)} x ${Math.round(s.h)}`); tag.style.left = "50%"; tag.style.top = "100%"; e.append(tag); out.push(e);
      }
      for (const g of guides) { const e = h("div", { class: "guide" }); Object.assign(e.style, g.v ? { left: g.at * z + "px", top: 0, width: "1px", height: "100%" } : { top: g.at * z + "px", left: 0, height: "1px", width: "100%" }); out.push(e); }
    }
    if (faultBox && b === board()) out.push(at(faultBox, "fault"));
    b.over.replaceChildren(...out);
  }
}

// ---------- mouse ----------

const spot = (e, b) => { const r = b.c.getBoundingClientRect(); return [(e.clientX - r.left) / zoom(), (e.clientY - r.top) / zoom()]; };
function hit(b, x, y) { // the topmost thing that can be seen there
  const walk = k => {
    if (!k.visible) return null;
    const over = x >= k.x && y >= k.y && x <= k.x + k.w && y <= k.y + k.h;
    if (!over && k.parent && L.isClip(k)) return null;
    for (const c of L.inOrder(k.kids).reverse()) { const f = walk(c); if (f) return f; }
    if (!over || !k.path || /Shadow$/.test(k.n.name)) return null;
    const seen = L.prop(k.n, "BackgroundTransparency") < .97 || (L.IMAGE.has(k.n.class) && L.prop(k.n, "Image")) || k.text && k.text.lines.some(l => l.bits.length) || L.BUTTON.has(k.n.class) || k.n.class === "ViewportFrame";
    const dim = k.w >= DEVICES[S.device][1].w && k.h >= DEVICES[S.device][1].h;
    return seen && !dim ? k : null;
  };
  return walk(b.top);
}
function hover(e, b) { if (dragging || S.mode !== "edit" || b.name !== S.name) return; const f = hit(b, ...spot(e, b)); if (f !== near) { near = f; marks(); } }
let dragging = false;
function press(e, b) {
  if (e.button !== 0) return;
  const other = b.name !== S.name;
  if (other) { S.name = b.name; S.sel = null; boards.forEach(k => k.el.classList.toggle("now", k === b)); }
  const [x, y] = spot(e, b), f = hit(b, x, y);
  if (S.mode === "try") {
    for (let k = f; k; k = k.parent) if (k.raw.goto) { S.state = k.raw.goto; everything(); return; }
    return;
  }
  const kept = S.sel && boxOf(S.sel), stay = kept && f && (function up(k) { return k && (k === kept || up(k.parent)); })(f.parent) && x >= kept.x && y >= kept.y && x <= kept.x + kept.w && y <= kept.y + kept.h;
  let t = stay ? kept : f, moved = false;
  if (!stay) { S.sel = f ? f.raw : null; }
  if (other || !stay) { tree(); panel(); tops(); }
  marks(); $("stage").focus({ preventScroll: true });
  if (!t) return;
  const from = { x: t.x, y: t.y }, name = "drag" + Math.random(), listed = t.parent && (t.parent.list || t.parent.grid);
  const go = ev => {
    const [u, v] = spot(ev, b); let dx = u - x, dy = v - y;
    if (!moved && Math.hypot(dx, dy) * zoom() < 4) return;
    moved = dragging = true;
    const now = boxOf(S.sel); if (!now) return;
    if (listed) { reorder(now, u, v, name); return; }
    if (ev.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
    [dx, dy] = ev.altKey ? [dx, dy] : snap(now, from.x + dx, from.y + dy).map((q, i) => q - (i ? from.y : from.x));
    move(now, from.x + dx - now.x, from.y + dy - now.y, name); drawNow();
  };
  drag(go, () => {
    guides = [];
    if (!moved && stay) { S.sel = f.raw; tree(); } // a plain click inside the selected piece goes one deeper
    panel(); marks();
  });
}
const drawNow = () => { drawAll(board()); };
function drag(go, done) {
  const end = () => { removeEventListener("pointermove", go); removeEventListener("pointerup", end); removeEventListener("pointercancel", end); dragging = false; burst = null; done(); };
  addEventListener("pointermove", go); addEventListener("pointerup", end); addEventListener("pointercancel", end);
}
function snap(b, x, y) {
  const near = 5 / zoom(), twin = twinOf(b), mates = (b.parent ? b.parent.kids : []).filter(k => k !== b && k !== twin && k.visible && k.w > 1);
  const [ix, iy, iw, ih] = b.parent && b.parent.inner ? b.parent.inner : room();
  guides = [];
  const one = (v, size, spots, vertical) => {
    let best = null;
    for (const q of spots) for (const part of [0, .5, 1]) { const d = q - (v + size * part); if (Math.abs(d) < near && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, at: q }; }
    if (best) guides.push({ v: vertical, at: best.at }); return best ? v + best.d : v;
  };
  return [one(x, b.w, [ix, ix + iw / 2, ix + iw, ...mates.flatMap(k => [k.x, k.x + k.w / 2, k.x + k.w])], true), one(y, b.h, [iy, iy + ih / 2, iy + ih, ...mates.flatMap(k => [k.y, k.y + k.h / 2, k.y + k.h])], false)];
}
function reorder(b, u, v, group) { // in a list the order decides the place, so dragging swaps the order
  const kids = b.parent.kids.filter(k => k.visible), other = kids.find(k => k !== b && u >= k.x && u <= k.x + k.w && v >= k.y && v <= k.y + k.h);
  if (!other) return;
  const row = kids.map((k, i) => [k, i]).sort((p, q) => L.prop(p[0].n, "LayoutOrder") - L.prop(q[0].n, "LayoutOrder") || p[1] - q[1]).map(k => k[0]);
  const to = row.indexOf(other); row.splice(row.indexOf(b), 1); row.splice(to, 0, b);
  change(() => row.forEach((k, i) => set(k.raw, "LayoutOrder", i + 1)), group); drawNow();
}
function resize(e, u, v) {
  e.stopPropagation(); e.preventDefault();
  const b = board(), t = boxOf(S.sel), [x, y] = spot(e, b), from = { x: t.x, y: t.y, w: t.w, h: t.h }, name = "size" + Math.random();
  drag(ev => {
    dragging = true;
    const [p, q] = spot(ev, b); let dx = p - x, dy = q - y, { x: X, y: Y, w: W, h: H } = from;
    if (u === 1) W += dx; if (u === 0) { W -= dx; X += dx; }
    if (v === 1) H += dy; if (v === 0) { H -= dy; Y += dy; }
    if (ev.shiftKey && u !== .5 && v !== .5) { const k = Math.max(W / from.w, H / from.h); if (u === 0) X = from.x + from.w - from.w * k; if (v === 0) Y = from.y + from.h - from.h * k; W = from.w * k; H = from.h * k; }
    const now = boxOf(S.sel); change(() => setRect(now, X, Y, Math.max(4, W), Math.max(4, H), true), name); drawNow();
  }, panel);
}
function wheel(e, b) {
  if (e.ctrlKey) { e.preventDefault(); setZoom(zoom() * (e.deltaY < 0 ? 1.12 : 1 / 1.12)); return; }
  const [x, y] = spot(e, b); let k = hit(b, x, y);
  while (k && !(k.canvas && k.canvas.h > k.canvas.vh + 1)) k = k.parent;
  if (!k) return;
  e.preventDefault(); S.scrolls[k.path] = [k.canvas.x, Math.max(0, Math.min(k.canvas.h - k.canvas.vh, k.canvas.y + e.deltaY / zoom()))]; redraw();
}
function setZoom(z) { S.zoom = z ? Math.max(.1, Math.min(6, z)) : 0; redraw(); }

// ---------- left side ----------

function tree() {
  const top = board() && board().top; if (!top) return;
  const find = $("find").value.trim().toLowerCase(), rows = [], open = new Set();
  for (let b = S.sel && boxOf(S.sel); b; b = b.parent) open.add(b);
  const add = (b, deep) => {
    const kids = b.kids, match = !find || b.n.name.toLowerCase().includes(find) || (b.text && b.text.lines.some(l => l.bits.some(t => t.t.toLowerCase().includes(find))));
    const folded = !find && kids.length > 0 && !open.has(b) && (deep > 1 ? !S.folds.has(b.raw) : S.folds.has(b.raw));
    if (match && b.path !== "") {
      const e = h("div", { class: `node${b.raw === S.sel ? " on" : ""}${b.visible ? "" : " off"}`, role: "treeitem", "aria-selected": String(b.raw === S.sel) },
        kids.length && !find ? h("button", { class: "fold", "aria-label": folded ? "Open" : "Fold", onclick: () => { S.folds.has(b.raw) ? S.folds.delete(b.raw) : S.folds.add(b.raw); tree(); } }, icon(folded ? "open" : "down")) : h("span", { class: "fold" }),
        h("button", { class: "label", onclick: () => pickRaw(b.raw), title: `${b.label} (${b.n.class})` }, b.n.name, h("span", { class: "kind" }, L.TEXT.has(b.n.class) && b.text ? `"${b.text.lines.map(l => l.bits.map(t => t.t).join("")).join(" ").slice(0, 24)}"` : "")),
        h("button", { class: "eye", "aria-label": b.visible ? `Hide ${b.n.name} here` : `Show ${b.n.name} here`, title: b.visible ? "Hide it here (the game isn't changed)" : "Show it here (the game isn't changed)", onclick: () => eye(b) }, icon(b.visible ? "eye" : "shut")));
      e.style.paddingLeft = Math.min(deep, 9) * 12 - 8 + "px"; rows.push(e);
    }
    if (!folded) kids.forEach(k => add(k, deep + 1));
  };
  add(top, 0);
  const keep = $("tree").scrollTop; $("tree").replaceChildren(...rows); $("tree").scrollTop = keep;
  const on = $("tree").querySelector(".on"); if (on) on.scrollIntoView({ block: "nearest" });
}
function pickRaw(raw) { S.sel = raw; faultBox = null; everything(false); }
function eye(b) {
  change(() => {
    const d = doc(), drop = (k, v) => { if (d[k]) { d[k] = d[k].filter(x => x !== v); if (!d[k].length) delete d[k]; } };
    if (b.visible) { drop("show", b.label); if (L.prop(b.raw, "Visible") !== false) (d.hide = d.hide || []).push(b.label); }
    else { drop("hide", b.label); if (L.prop(b.raw, "Visible") === false) (d.show = d.show || []).push(b.label); }
  });
  everything(false);
}
function pieces() {
  $("pieces").replaceChildren(...Object.entries(S.kit).map(([name, k]) => {
    const colors = k.options && k.options.color && !Array.isArray(k.options.color) ? h("select", { "aria-label": `${name} colour` }, Object.keys(k.options.color).map(c => h("option", {}, c))) : null;
    return h("div", { class: "piece", title: k.about }, h("b", {}, name), colors, h("button", { "aria-label": `Add ${name}`, onclick: () => addPiece(name, colors && colors.value) }, "Add"));
  }));
}

// ---------- right side ----------

function field(label, value, go, opt = {}) {
  const id = "f" + Math.random().toString(36).slice(2), group = id;
  const i = h("input", { id, type: "number", step: String(opt.step || 1), value: String(num(value)), "aria-label": opt.aria || label });
  i.addEventListener("input", () => { if (i.value !== "" && isFinite(+i.value)) change(() => go(+i.value), group); });
  i.addEventListener("change", () => { burst = null; });
  return h("span", { class: "unit" }, h("span", {}, label), i);
}
const row = (label, ...what) => h("div", { class: "row" }, h("span", {}, label), ...what);
function color(value, go, label) {
  const id = "c" + Math.random(), a = h("input", { type: "color", value, "aria-label": label }), t = h("input", { type: "text", value, maxLength: 7, "aria-label": label + " code" });
  a.addEventListener("input", () => { t.value = a.value; change(() => go(a.value), id); });
  t.addEventListener("input", () => { if (/^#[0-9a-f]{6}$/i.test(t.value)) { a.value = t.value; change(() => go(t.value.toLowerCase()), id); } });
  [a, t].forEach(e => e.addEventListener("change", () => { burst = null; }));
  return h("span", { class: "color" }, a, t);
}
function choice(value, all, go, label) { const s = h("select", { "aria-label": label }, all.map(([v, t]) => h("option", { value: v }, t))); s.value = value; s.addEventListener("change", () => { change(() => go(s.value)); panel(); }); return s; }
function tick(label, on, go) { const i = h("input", { type: "checkbox" }); i.checked = on; i.addEventListener("change", () => { change(() => go(i.checked)); panel(); }); return h("label", { class: "tick" }, i, label); }
const percent = (label, v, go) => { const id = "p" + Math.random(), i = h("input", { type: "range", min: "0", max: "100", value: String(Math.round((1 - v) * 100)), "aria-label": label }); const t = h("span", {}, i.value + "%"); t.style.width = "38px"; i.addEventListener("input", () => { t.textContent = i.value + "%"; change(() => go(Math.round((1 - i.value / 100) * 1000) / 1000), id); }); i.addEventListener("change", () => { burst = null; }); return h("span", { class: "unit" }, i, t); };

function panel() {
  const box = S.sel && boxOf(S.sel), out = [];
  if (!box) { $("right").replaceChildren(h("p", { class: "none" }, "Click something in the design to change it.")); return; }
  const n = box.raw, g = k => L.prop(n, k), now = () => boxOf(n), isText = L.TEXT.has(n.class), isImage = L.IMAGE.has(n.class), twin = () => { const t = twinOf(now()); return t && t.raw; };
  const both = (k, v) => { set(n, k, v); const t = twin(); if (t) set(t, k, v); };
  const listed = box.parent && (box.parent.list || box.parent.grid), [px, py] = box.parent && box.parent.w !== undefined ? [box.parent.x, box.parent.y] : [0, 0];

  const nameIn = h("input", { value: n.name, "aria-label": "Name" }); nameIn.addEventListener("change", () => { if (nameIn.value.trim()) { change(() => { n.name = nameIn.value.trim(); }); tree(); } });
  out.push(h("section", {}, h("h2", {}, n.class), nameIn, h("p", { class: "path" }, box.label),
    h("div", { class: "acts" }, h("button", { onclick: duplicate, title: "Ctrl+D" }, "Duplicate"), h("button", { onclick: remove, title: "Delete" }, "Delete"), box.parent && box.parent.path ? h("button", { onclick: () => pickRaw(box.parent.raw), title: "Escape" }, "Select parent") : null)));

  const nine = h("div", { class: "nine", role: "group", "aria-label": "Anchor" });
  for (const y of [0, .5, 1]) for (const x of [0, .5, 1]) nine.append(h("button", { "aria-label": `Anchor ${["top", "middle", "bottom"][y * 2]} ${["left", "centre", "right"][x * 2]}`, "aria-pressed": String(g("AnchorPoint")[0] === x && g("AnchorPoint")[1] === y), onclick: () => { const b = now(), r = [b.x, b.y, b.w, b.h]; change(() => { set(n, "AnchorPoint", [x, y]); setRect(b, ...r); }); panel(); } }));
  out.push(h("section", {}, h("h2", {}, "Position and size"),
    listed ? h("p", { class: "path" }, "Its list places it. Drag it to change the order.") : h("div", { class: "two" }, field("X", box.x - px, v => { const b = now(); setRect(b, px + v, b.y, b.w, b.h); }), field("Y", box.y - py, v => { const b = now(); setRect(b, b.x, py + v, b.w, b.h); })),
    h("div", { class: "two", style: "margin-top:8px" }, field("W", box.w, v => { const b = now(); setRect(b, b.x, b.y, v, b.h, true); }), field("H", box.h, v => { const b = now(); setRect(b, b.x, b.y, b.w, v, true); })),
    row("Anchor", nine), row("Turn", field("°", g("Rotation"), v => both("Rotation", v), { aria: "Rotation" })), row("Layer", field("Z", g("ZIndex"), v => set(n, "ZIndex", v), { aria: "ZIndex" })),
    tick("Starts hidden in the game", g("Visible") === false, v => set(n, "Visible", !v))));

  if (isText) {
    const t = h("textarea", { rows: "2", "aria-label": "Text" }), id = "t" + Math.random(); t.value = g("Text"); t.addEventListener("input", () => change(() => both("Text", t.value), id)); t.addEventListener("change", () => { burst = null; tree(); });
    const face = g("FontFace").split(" "), weights = ["Regular", "Medium", "SemiBold", "Bold", "ExtraBold", "Heavy"];
    out.push(h("section", {}, h("h2", {}, "Text"), t,
      tick("Grow to fill the box", g("TextScaled"), v => both("TextScaled", v)),
      g("TextScaled") ? null : row("Size", field("px", g("TextSize"), v => both("TextSize", v), { aria: "Text size" })),
      row("Colour", color(g("TextColor3"), v => set(n, "TextColor3", v), "Text colour")),
      row("Weight", choice(face[1] || "Regular", weights.map(w => [w, w]), v => { both("FontFace", face[0] + " " + v); L.load(doc()).then(redraw); }, "Weight")),
      row("Align", choice(g("TextXAlignment"), [["Left", "Left"], ["Center", "Centre"], ["Right", "Right"]], v => both("TextXAlignment", v), "Align"))));
  }
  if (isImage) out.push(h("section", {}, h("h2", {}, "Picture"),
    row("Picture", h("button", { onclick: () => chooseArt(n) }, g("Image") ? "Change" : "Choose")), h("p", { class: "path" }, g("Image") || "None"),
    row("Tint", color(g("ImageColor3"), v => set(n, "ImageColor3", v), "Tint")), row("Strength", percent("Picture strength", g("ImageTransparency"), v => set(n, "ImageTransparency", v))),
    row("Fit", choice(g("ScaleType"), [["Stretch", "Stretch"], ["Fit", "Fit inside"], ["Crop", "Fill and crop"], ["Slice", "Keep corners"], ["Tile", "Repeat"]], v => set(n, "ScaleType", v), "Fit"))));

  const corner = (n.children || []).find(c => c.class === "UICorner"), grad = (n.children || []).find(c => c.class === "UIGradient");
  const makeCorner = v => { let c = (n.children || []).find(k => k.class === "UICorner"); if (!c) (n.children = n.children || []).push(c = { class: "UICorner", name: "UICorner" }); c.props = { CornerRadius: [0, num(v / now().s)] }; };
  const r = L.radii(box);
  const fill = h("section", {}, h("h2", {}, "Fill"), row("Colour", color(g("BackgroundColor3"), v => set(n, "BackgroundColor3", v), "Fill colour")), row("Strength", percent("Fill strength", g("BackgroundTransparency"), v => set(n, "BackgroundTransparency", v))), row("Corners", field("px", r ? r[0] : 0, makeCorner, { aria: "Corner size" })));
  if (grad) {
    const stops = L.prop(grad, "Color"), last = stops.length - 1, paint = (i, v) => { const c = stops.map(k => [...k]); c[i][1] = v; stops[i][1] = v; set(grad, "Color", c); };
    fill.append(h("p", { class: "path" }, `The colour above is multiplied by this ${stops.length}-colour fade.`), row("Fade from", color(stops[0][1], v => paint(0, v), "Fade from")), row("Fade to", color(stops[last][1], v => paint(last, v), "Fade to")), row("Direction", field("°", L.prop(grad, "Rotation"), v => set(grad, "Rotation", v), { aria: "Fade direction" })));
  }
  out.push(fill);

  const strokes = (n.children || []).filter(c => c.class === "UIStroke");
  if (strokes.length) out.push(h("section", {}, h("h2", {}, strokes.length > 1 ? "Outlines" : "Outline"), strokes.map(s => {
    const share = L.prop(s, "StrokeSizingMode") === "ScaledSize";
    return [row("Colour", color(L.prop(s, "Color"), v => set(s, "Color", v), "Outline colour")), row("Thickness", field(share ? "%" : "px", L.prop(s, "Thickness") * (share ? 100 : 1), v => set(s, "Thickness", share ? v / 100 : v), { step: share ? .5 : 1, aria: "Outline thickness" }))];
  }).flat()));
  else out.push(h("section", {}, h("h2", {}, "Outline"), h("button", { onclick: () => { change(() => (n.children = n.children || []).push({ class: "UIStroke", name: "UIStroke", props: isText ? { StrokeSizingMode: "ScaledSize", Thickness: .1 } : { ApplyStrokeMode: "Border", Thickness: 3 } })); panel(); } }, "Add an outline")));

  const list = (n.children || []).find(c => c.class === "UIListLayout"), grid = (n.children || []).find(c => c.class === "UIGridLayout");
  if (list) { const P = L.prop(list, "Padding"), full = L.prop(list, "FillDirection") === "Horizontal" ? box.inner[2] : box.inner[3]; out.push(h("section", {}, h("h2", {}, "Its list"), row("Gap", field("px", P[0] * full + P[1] * box.s, v => set(list, "Padding", [0, num(v / box.s)]), { aria: "List gap" })), row("Runs", choice(L.prop(list, "FillDirection"), [["Vertical", "Down"], ["Horizontal", "Across"]], v => set(list, "FillDirection", v), "List direction")))); }
  if (grid) { const P = L.prop(grid, "CellPadding"), C = L.prop(grid, "CellSize"); out.push(h("section", {}, h("h2", {}, "Its grid"), row("Gap", field("px", P[0] * box.inner[2] + P[1] * box.s, v => set(grid, "CellPadding", [0, num(v / box.s), 0, num(v / box.s)]), { aria: "Grid gap" })), h("div", { class: "two", style: "margin-top:8px" }, field("W", C[0] * box.inner[2] + C[1] * box.s, v => set(grid, "CellSize", [0, num(v / box.s), L.prop(grid, "CellSize")[2], L.prop(grid, "CellSize")[3]]), { aria: "Cell width" }), field("H", C[2] * box.inner[3] + C[3] * box.s, v => set(grid, "CellSize", [L.prop(grid, "CellSize")[0], L.prop(grid, "CellSize")[1], 0, num(v / box.s)]), { aria: "Cell height" })))); }

  const more = h("details", {}, h("summary", {}, "Everything it sets"));
  for (const part of [n, ...(n.children || []).filter(c => c.class.startsWith("UI"))]) for (const k in part.props || {}) {
    const i = h("input", { value: JSON.stringify(part.props[k]), "aria-label": `${part.name} ${k}` }), wrong = h("p", { class: "wrong", hidden: true });
    i.addEventListener("change", () => { try { const v = JSON.parse(i.value), was = part.props[k]; if (typeof v !== typeof was || Array.isArray(v) !== Array.isArray(was)) throw new Error("that isn't the same kind of value"); wrong.hidden = true; change(() => set(part, k, v)); L.load(doc()).then(redraw); } catch (e) { wrong.textContent = `${k} not changed: ${e.message}`; wrong.hidden = false; } });
    more.append(h("div", { class: "row" }, h("span", { title: k }, part === n ? k : `${part.class.slice(2)} ${k}`), i), wrong);
  }
  out.push(h("section", {}, more));
  const open = document.querySelector("#right details[open]"), keep = $("right").scrollTop;
  $("right").replaceChildren(...out); if (open) $("right").querySelector("details").open = true; $("right").scrollTop = keep;
}

let artList = null;
async function chooseArt(n) {
  artList = artList || await ask("/art");
  const fill = () => { const f = $("artFind").value.toLowerCase(); $("artGrid").replaceChildren(...artList.filter(a => a.toLowerCase().includes(f)).slice(0, 300).map(a => h("button", { title: a, onclick: async () => { change(() => set(n, "Image", a)); $("art").close(); await L.load(doc()); redraw(); panel(); } }, h("img", { src: "/thumb?uri=" + encodeURIComponent(a), loading: "lazy", alt: "" }), h("span", {}, a.split("/").pop().replace(/\.png$/, ""))))); };
  $("artFind").oninput = fill; fill(); $("art").showModal(); $("artFind").focus();
}

// ---------- faults ----------

async function runCheck() {
  const d = DEVICES[S.device][1], top = L.layout(doc(), d, S.state, S.scrolls);
  S.faults = window.check(doc(), top, d, S.rules, null, { under: (c, W, H) => { if (backdrop) c.drawImage(backdrop, 0, 0, W, H); } }); faults();
}
function faults() {
  const box = $("faults"); box.hidden = !S.faults; if (!S.faults) { faultBox = null; marks(); redraw(); return; }
  const bad = S.faults.filter(f => f.level === "fault").length;
  box.replaceChildren(h("header", {}, h("b", {}, S.faults.length ? `${bad} faults, ${S.faults.length - bad} to look at (${DEVICES[S.device][0].toLowerCase()})` : `No faults (${DEVICES[S.device][0].toLowerCase()})`), h("button", { onclick: runCheck }, "Check again"), h("button", { onclick: () => { S.faults = null; faults(); } }, "Close")),
    ...S.faults.map(f => h("button", { class: "fault", onclick: () => { const b = Object.values(board().top.byPath).find(b => b.label === f.path); faultBox = { x: f.box[0], y: f.box[1], w: f.box[2], h: f.box[3] }; if (b) { S.sel = b.raw; } everything(false); } }, h("span", { class: f.level === "fault" ? "bad" : "look" }, f.level === "fault" ? "Fault" : "Look at"), h("span", { title: f.path }, f.path), h("span", { title: f.msg }, f.msg))));
  redraw();
}

// ---------- the bar ----------

function seg(id, list, on, go) { $(id).replaceChildren(...list.map(([v, t, title]) => h("button", { "aria-pressed": String(v === on), title, onclick: () => go(v) }, t))); }
function tops() {
  seg("variants", family().map(n => [n, letterOf(n)[1] + (dirty(n) ? " *" : ""), `Variant ${letterOf(n)[1]}`]), S.name, n => { S.name = n; S.sel = null; S.faults = null; location.hash = encodeURIComponent(n); everything(); });
  seg("devices", DEVICES.map(([t, d], i) => [i, t, `${d.w} x ${d.h}`]), S.device, i => { S.device = i; S.scrolls = {}; if (S.faults) S.faults = null; everything(); });
  const states = Object.keys(doc().states || {}); $("stateBox").hidden = !states.length;
  $("state").replaceChildren(h("option", { value: "" }, "As saved"), ...states.map(s => h("option", { value: s }, s))); $("state").value = S.state || "";
  $("undo").disabled = !S.past.length; $("redo").disabled = !S.next.length; $("save").disabled = !dirty(S.name); $("save").textContent = dirty(S.name) ? "Save" : "Saved";
  $("side").setAttribute("aria-pressed", String(S.side)); $("modeEdit").setAttribute("aria-pressed", String(S.mode === "edit")); $("modeTry").setAttribute("aria-pressed", String(S.mode === "try"));
  document.title = `${dirty(S.name) ? "* " : ""}${S.name}, UI lab`;
}
function everything(rebuild = true) { if (rebuild) makeBoards(); drawAll(); tops(); tree(); panel(); if (rebuild) { const f = $("faults"); f.hidden = !S.faults; } }

const typing = e => /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) && e.target.type !== "checkbox" && e.target.type !== "range";
addEventListener("keydown", e => {
  const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if ($("art").open) return;
  if (ctrl && k === "s") { e.preventDefault(); if (dirty(S.name)) save(); return; }
  if (typing(e)) return;
  if (ctrl && k === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (ctrl && k === "y") { e.preventDefault(); redo(); return; }
  if (ctrl && k === "d") { e.preventDefault(); duplicate(); return; }
  if (ctrl) return;
  if (k === "0") return setZoom(0);
  const b = S.sel && boxOf(S.sel); if (!b) return;
  if (k === "escape") { if (b.parent && b.parent.path) pickRaw(b.parent.raw); else pickRaw(null); }
  if (k === "delete" || k === "backspace") { e.preventDefault(); remove(); }
  const way = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[k];
  if (way && !e.target.closest("[role=tablist], .seg")) { e.preventDefault(); const far = (e.shiftKey ? 10 : 1); move(b, way[0] * far, way[1] * far, "nudge"); drawAll(); panel(); }
});
addEventListener("beforeunload", e => { if (S.names.some(dirty)) e.preventDefault(); });
addEventListener("resize", () => { if (!S.zoom) redraw(); });

put("undo", "undo", "Undo (Ctrl+Z)", undo); put("redo", "redo", "Redo (Ctrl+Y)", redo);
put("zoomOut", "minus", "Zoom out", () => setZoom(zoom() / 1.25)); put("zoomIn", "plus", "Zoom in", () => setZoom(zoom() * 1.25));
$("zoomFit").onclick = () => setZoom(0); $("save").onclick = save; $("checkNow").onclick = runCheck; $("addVariant").onclick = newVariant;
$("side").onclick = () => { S.side = !S.side; S.zoom = 0; everything(); };
$("modeEdit").onclick = () => { S.mode = "edit"; tops(); marks(); }; $("modeTry").onclick = () => { S.mode = "try"; near = null; tops(); marks(); };
$("screen").onchange = e => openScreen(e.target.value); $("state").onchange = e => { S.state = e.target.value || null; everything(); };
$("find").oninput = tree;
const tab = pieces => { $("tabLayers").setAttribute("aria-selected", String(!pieces)); $("tabPieces").setAttribute("aria-selected", String(pieces)); $("tree").hidden = $("find").hidden = pieces; $("pieces").hidden = !pieces; };
$("tabLayers").onclick = () => tab(false); $("tabPieces").onclick = () => tab(true);

(async () => {
  try {
    await L.classes_(); S.rules = await ask("/rules"); S.kit = await ask("/kit"); pieces();
    backdrop = await createImageBitmap(await (await fetch("/backdrop?kind=blur")).blob());
    await listScreens();
    if (!S.names.length) return say("No screens yet. Make one with: python ui.py new MyWindow");
    const want = decodeURIComponent(location.hash.slice(1)), name = S.names.includes(want) ? want : S.names[0];
    await openScreen(letterOf(name)[0], name);
    window.editorReady = true;
  } catch (e) { say("The lab didn't start: " + e.message); }
})();
