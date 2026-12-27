// Lays out and draws Roblox UI on a canvas, from the plain JSON in screens/.
// Layout numbers are checked against Studio's own (ui.py verify), so change rules here only with that at hand.
(() => {
"use strict";
let CLASSES = {}, FONTS = {};
const pictures = new Map(); // uri -> {bmp, w, h} (w, h are the original size, which slices and rects are given in)
const missing = new Set();
const GUI = new Set(["Frame", "CanvasGroup", "ScrollingFrame", "ImageLabel", "ImageButton", "TextLabel", "TextButton", "TextBox", "ViewportFrame"]);
const TEXT = new Set(["TextLabel", "TextButton", "TextBox"]);
const IMAGE = new Set(["ImageLabel", "ImageButton"]);
const BUTTON = new Set(["TextButton", "ImageButton"]);

const prop = (n, k) => {
  const v = n.props && n.props[k];
  return v !== undefined ? v : CLASSES[n.class] && CLASSES[n.class].defaults[k];
};
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
const rgb = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const css = (c, a = 1) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`;
const times = (a, b) => [a[0] * b[0] / 255, a[1] * b[1] / 255, a[2] * b[2] / 255];
const canvas = (w, h) => { const c = document.createElement("canvas"); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; };

// ---------- the tree ----------

function build(root, doc, state) {
  const show = new Set(doc.show || []), hide = new Set(doc.hide || []), set = {};
  const st = state && doc.states && doc.states[state];
  if (st) {
    (st.show || []).forEach(p => { show.add(p); hide.delete(p); });
    (st.hide || []).forEach(p => { hide.add(p); show.delete(p); });
    Object.assign(set, st.set || {});
  }
  const byPath = {};
  function make(raw, parent, index, label) {
    let n = raw;
    if (label !== "" && set[label]) n = { ...raw, props: { ...raw.props, ...set[label] } };
    const b = { n, raw, parent, path: index, label, kids: [], strokes: [], shadows: [], x: 0, y: 0, w: 0, h: 0, s: 1 };
    b.visible = hide.has(label) ? false : show.has(label) || prop(n, "Visible") !== false;
    byPath[index] = b;
    const seen = {};
    function take(list, prefix, name) {
      (list || []).forEach((c, i) => {
        const p = prefix + "/" + i;
        seen[c.name] = (seen[c.name] || 0) + 1;
        const l = (name ? name + "/" : "") + c.name + (seen[c.name] > 1 ? `[${seen[c.name]}]` : "");
        if (GUI.has(c.class)) b.kids.push(make(c, b, p, l));
        else if (c.class === "Folder") take(c.children, p, l);
        else mod(b, c);
      });
    }
    take(n.children, index, label);
    return b;
  }
  const top = make(root, null, "", "");
  top.byPath = byPath;
  return top;
}

function mod(b, c) {
  switch (c.class) {
    case "UIStroke": if (prop(c, "Enabled")) b.strokes.push(c); break;
    case "UIShadow": if (prop(c, "Enabled")) b.shadows.push(c); break;
    case "UIGradient": if (prop(c, "Enabled") !== false) b.gradient = c; break;
    case "UICorner": b.corner = c; break;
    case "UIScale": b.scale = c; break;
    case "UIPadding": b.pad = c; break;
    case "UIListLayout": b.list = c; break;
    case "UIGridLayout": b.grid = c; break;
    case "UIAspectRatioConstraint": b.aspect = c; break;
    case "UISizeConstraint": b.limits = c; break;
    case "UITextSizeConstraint": b.textLimits = c; break;
    case "UIFlexItem": b.flex = c; break;
  }
}

// ---------- layout ----------

const udim = (u, ref, s) => u[0] * ref + u[1] * s;

function padding(b, w, h, s) {
  if (!b.pad) return { l: 0, t: 0, r: 0, b: 0 };
  return {
    l: udim(prop(b.pad, "PaddingLeft"), w, s), r: udim(prop(b.pad, "PaddingRight"), w, s),
    t: udim(prop(b.pad, "PaddingTop"), h, s), b: udim(prop(b.pad, "PaddingBottom"), h, s),
  };
}

function aspect(c, w, h) {
  if (!c) return [w, h];
  const r = prop(c, "AspectRatio");
  if (!(r > 0)) return [w, h];
  if (prop(c, "AspectType") === "ScaleWithParentSize")
    return prop(c, "DominantAxis") === "Height" ? [h * r, h] : [w, w / r];
  return w / Math.max(h, 1e-6) > r ? [h * r, h] : [w, w / r];
}

// The size of a box inside a space of rw x rh, where one offset pixel is s real ones.
function measure(b, rw, rh, s, forced) {
  const n = b.n, S = prop(n, "Size"), how = prop(n, "SizeConstraint");
  const own = b.scale ? prop(b.scale, "Scale") : 1;
  let w, h;
  if (forced) [w, h] = forced;
  else {
    w = S[0] * (how === "RelativeYY" ? rh : rw) + S[1] * s;
    h = S[2] * (how === "RelativeXX" ? rw : rh) + S[3] * s;
  }
  const auto = prop(n, "AutomaticSize");
  const limit = () => {
    if (!b.limits) return;
    const lo = prop(b.limits, "MinSize"), hi = prop(b.limits, "MaxSize");
    w = clamp(w, lo[0] * s, Math.max(lo[0], hi[0]) * s); h = clamp(h, lo[1] * s, Math.max(lo[1], hi[1]) * s);
  };
  limit();
  if (auto && auto !== "None") {
    const [cw, ch] = content(b, w, h, s, auto);
    if (auto !== "Y") w = Math.max(w, cw);
    if (auto !== "X") h = Math.max(h, ch);
    limit();
  }
  [w, h] = aspect(b.aspect, w, h);
  return [Math.max(0, w * own), Math.max(0, h * own), s * own];
}

// How much room the inside of a box asks for.
function content(b, w, h, s, auto) {
  const p = padding(b, w, h, s);
  const iw = w - p.l - p.r, ih = h - p.t - p.b;
  let cw = 0, ch = 0;
  if (TEXT.has(b.n.class) && String(prop(b.n, "Text")) !== "") {
    const t = layText(b, auto === "Y" ? iw : (b.limits ? prop(b.limits, "MaxSize")[0] * s - p.l - p.r : 1e7), auto === "X" ? ih : 1e7, s);
    cw = Math.ceil(t.w); ch = t.h;
  }
  const spots = arrange(b, 0, 0, iw, ih, s);
  for (const k of spots.items) { cw = Math.max(cw, k.x + k.w); ch = Math.max(ch, k.y + k.h); }
  if (spots.size) { cw = Math.max(cw, spots.size[0]); ch = Math.max(ch, spots.size[1]); }
  return [cw + p.l + p.r, ch + p.t + p.b];
}

function sorted(kids, layout) {
  const by = prop(layout, "SortOrder");
  return kids.map((k, i) => [k, i]).sort((a, b) => by === "Name"
    ? (a[0].n.name < b[0].n.name ? -1 : a[0].n.name > b[0].n.name ? 1 : a[1] - b[1])
    : prop(a[0].n, "LayoutOrder") - prop(b[0].n, "LayoutOrder") || a[1] - b[1]).map(k => k[0]);
}

const lead = { Left: 0, Top: 0, Center: .5, Right: 1, Bottom: 1 };

// Places the children in the space x, y, w, h. Gives their spots without writing them down.
function arrange(b, x, y, w, h, s) {
  const items = [];
  const put = (k, kx, ky, kw, kh, ks) => items.push({ k, x: kx, y: ky, w: kw, h: kh, s: ks });
  if (b.grid) return { items, size: gridUp(b, x, y, w, h, s, put) };
  if (b.list) return { items, size: listUp(b, x, y, w, h, s, put) };
  for (const k of b.kids) {
    const [kw, kh, ks] = measure(k, w, h, s);
    const P = prop(k.n, "Position"), A = prop(k.n, "AnchorPoint");
    put(k, x + P[0] * w + P[1] * s - A[0] * kw, y + P[2] * h + P[3] * s - A[1] * kh, kw, kh, ks);
  }
  if (items.some(i => !i.k.visible)) items.seen = items.filter(i => i.k.visible);
  return { items: items, size: null };
}

function gridUp(b, x, y, w, h, s, put) {
  const g = b.grid, C = prop(g, "CellSize"), P = prop(g, "CellPadding");
  let cw = C[0] * w + C[1] * s, ch = C[2] * h + C[3] * s;
  const shape = (g.children || []).find(c => c.class === "UIAspectRatioConstraint");
  [cw, ch] = aspect(shape, cw, ch);
  const px = P[0] * w + P[1] * s, py = P[2] * h + P[3] * s;
  const kids = sorted(b.kids.filter(k => k.visible), g), across = prop(g, "FillDirection") !== "Vertical";
  const most = prop(g, "FillDirectionMaxCells") || Infinity;
  const fit = across ? Math.floor((w + px + .01) / (cw + px)) : Math.floor((h + py + .01) / (ch + py));
  const line = Math.max(1, Math.min(fit, most));
  const lines = Math.ceil(kids.length / line);
  const cols = across ? Math.min(line, kids.length) : lines, rows = across ? lines : Math.min(line, kids.length);
  const tw = cols * cw + Math.max(0, cols - 1) * px, th = rows * ch + Math.max(0, rows - 1) * py;
  const ox = x + (w - tw) * lead[prop(g, "HorizontalAlignment")], oy = y + (h - th) * lead[prop(g, "VerticalAlignment")];
  const corner = prop(g, "StartCorner") || "TopLeft";
  kids.forEach((k, i) => {
    let c = across ? i % line : Math.floor(i / line), r = across ? Math.floor(i / line) : i % line;
    if (corner.includes("Right")) c = cols - 1 - c;
    if (corner.includes("Bottom")) r = rows - 1 - r;
    const [kw, kh, ks] = measure(k, w, h, s, [cw, ch]);
    put(k, ox + c * (cw + px), oy + r * (ch + py), kw, kh, ks);
  });
  return [tw, th];
}

function listUp(b, x, y, w, h, s, put) {
  const l = b.list, down = prop(l, "FillDirection") !== "Horizontal";
  const kids = sorted(b.kids.filter(k => k.visible), l);
  const main = down ? h : w, cross = down ? w : h;
  const gap = udim(prop(l, "Padding"), main, s);
  let all = kids.map(k => { const [kw, kh, ks] = measure(k, w, h, s); return { k, kw, kh, ks }; });
  const M = i => down ? i.kh : i.kw, X = i => down ? i.kw : i.kh;
  let lines = [all];
  if (prop(l, "Wraps")) {
    lines = []; let row = [], used = 0;
    for (const i of all) {
      if (row.length && used + gap + M(i) > main + .01) { lines.push(row); row = []; used = 0; }
      used += (row.length ? gap : 0) + M(i); row.push(i);
    }
    if (row.length || !lines.length) lines.push(row);
  }
  const flexed = prop(l, down ? "VerticalFlex" : "HorizontalFlex") || "None";
  const crossFlex = prop(l, down ? "HorizontalFlex" : "VerticalFlex") || "None";
  const hAlign = lead[prop(l, "HorizontalAlignment")], vAlign = lead[prop(l, "VerticalAlignment")];
  const mainLead = down ? vAlign : hAlign, crossLead = down ? hAlign : vAlign;
  const sizes = lines.map(r => r.reduce((a, i) => Math.max(a, X(i)), 0));
  const crossGap = lines.length > 1 ? udim(prop(l, "Padding"), cross, s) : 0;
  const crossTotal = sizes.reduce((a, v) => a + v, 0) + crossGap * (lines.length - 1);
  let c = (lines.length > 1 ? (cross - crossTotal) * crossLead : 0), longest = 0;
  lines.forEach((row, at) => {
    let total = row.reduce((a, i) => a + M(i), 0) + gap * Math.max(0, row.length - 1), g = gap, start;
    const free = main - total;
    const grow = row.map(i => { const f = i.k.flex, m = f && prop(f, "FlexMode"); return m === "Fill" || m === "Grow" ? 1 : m === "Custom" ? prop(f, "GrowRatio") : !f && flexed === "Fill" ? 1 : 0; });
    const share = grow.reduce((a, v) => a + v, 0);
    if (share > 0) {
      row.forEach((i, j) => {
        if (!grow[j]) return;
        const size = Math.max(0, M(i) + free * grow[j] / share);
        const [kw, kh, ks] = measure(i.k, w, h, s, down ? [i.kw, size] : [size, i.kh]);
        Object.assign(i, { kw, kh, ks });
      });
      total = main; start = 0;
    } else if (free > 0 && flexed === "SpaceBetween" && row.length > 1) { g = gap + free / (row.length - 1); start = 0; }
    else if (free > 0 && flexed === "SpaceEvenly") { const e = free / (row.length + 1); g = gap + e; start = e; }
    else if (free > 0 && flexed === "SpaceAround") { const e = free / row.length; g = gap + e; start = e / 2; }
    else start = free * mainLead;
    const room = lines.length > 1 ? sizes[at] : cross;
    let m = start;
    for (const i of row) {
      if (crossFlex === "Fill") { const [kw, kh, ks] = measure(i.k, w, h, s, down ? [room, i.kh] : [i.kw, room]); Object.assign(i, { kw, kh, ks }); }
      const o = c + (room - X(i)) * crossLead;
      put(i.k, x + (down ? o : m), y + (down ? m : o), i.kw, i.kh, i.ks);
      m += M(i) + g;
    }
    longest = Math.max(longest, total);
    c += room + crossGap;
  });
  return down ? [crossTotal, longest] : [longest, crossTotal];
}

function place(b, x, y, w, h, s) {
  Object.assign(b, { x, y, w, h, s });
  const p = padding(b, w, h, s);
  let ix = x + p.l, iy = y + p.t, iw = w - p.l - p.r, ih = h - p.t - p.b;
  if (TEXT.has(b.n.class)) b.text = layText(b, iw, ih, s);
  b.inner = [ix, iy, iw, ih];
  if (b.n.class === "ScrollingFrame") {
    const C = prop(b.n, "CanvasSize"), auto = prop(b.n, "AutomaticCanvasSize"), bar = prop(b.n, "ScrollBarThickness");
    const goes = prop(b.n, "ScrollingDirection");
    let vw = w, vh = h, cw, ch;
    const vi = prop(b.n, "VerticalScrollBarInset"), hi = prop(b.n, "HorizontalScrollBarInset");
    if (vi === "Always") vw -= bar;
    if (hi === "Always") vh -= bar;
    for (let pass = 0; pass < 2; pass++) {
      cw = C[0] * w + C[1] * s; ch = C[2] * h + C[3] * s;
      if (auto && auto !== "None") {
        const [aw, ah] = content(b, Math.max(vw, cw), Math.max(vh, ch), s, auto);
        if (auto !== "Y") cw = Math.max(cw, aw);
        if (auto !== "X") ch = Math.max(ch, ah);
      }
      if (pass) break;
      if (vi === "ScrollBar" && ch > vh + .5 && goes !== "X") vw = w - bar;
      if (hi === "ScrollBar" && cw > vw + .5 && goes !== "Y") vh = h - bar;
    }
    const base = [Math.max(vw, auto === "X" || auto === "XY" ? 0 : cw), Math.max(vh, auto === "Y" || auto === "XY" ? 0 : ch)];
    cw = Math.max(cw, vw); ch = Math.max(ch, vh);
    const at = b.scroll || prop(b.n, "CanvasPosition") || [0, 0];
    b.canvas = { w: cw, h: ch, vw, vh, x: clamp(at[0], 0, cw - vw), y: clamp(at[1], 0, ch - vh) };
    const q = padding(b, base[0], base[1], s);
    ix = x + q.l - b.canvas.x; iy = y + q.t - b.canvas.y;
    // The way it grows by itself, the inside is measured before the padding comes off.
    iw = base[0] - (auto === "X" || auto === "XY" ? 0 : q.l + q.r); ih = base[1] - (auto === "Y" || auto === "XY" ? 0 : q.t + q.b);
  }
  const spots = arrange(b, ix, iy, iw, ih, s);
  // A list or grid skips what's hidden, but what's hidden still has a size.
  for (const i of spots.items) place(i.k, i.x, i.y, i.w, i.h, i.s);
  if (b.list || b.grid) for (const k of b.kids) if (!k.visible) {
    const [kw, kh, ks] = measure(k, iw, ih, s, b.grid && [udim(prop(b.grid, "CellSize").slice(0, 2), iw, s), udim(prop(b.grid, "CellSize").slice(2), ih, s)]);
    place(k, ix, iy, kw, kh, ks);
  }
}

// The room a ScreenGui gets: the top bar (and a phone's notch) is taken off when the screen asks for that.
function room(root, device) {
  const how = prop(root, "ScreenInsets") || "CoreUISafeInsets", safe = device.safe || [0, 0, 0, 0], bar = device.bar || 0;
  if (root.class !== "ScreenGui" || how === "None" || device.plain) return [0, 0, device.w, device.h];
  const l = safe[0], r = safe[2], b = safe[3], t = how === "DeviceSafeInsets" ? safe[1] : Math.max(bar, safe[1]);
  return [l, t, device.w - l - r, device.h - t - b];
}

function layout(doc, device, state, scrolls) {
  const top = build(doc.root, doc, state);
  if (scrolls) for (const p in scrolls) if (top.byPath[p]) top.byPath[p].scroll = scrolls[p];
  const [x, y, w, h] = room(doc.root, device);
  // Stands in for the script that sizes a window to the screen: {piece, design: [w, h], margin, top, min, max, phone: {top, share}}.
  // On a phone, share makes it that much of the screen wide, and as tall as what's left.
  const f = doc.fit, fitted = f && !device.plain && Object.values(top.byPath).find(b => b.label === f.piece);
  if (fitted) {
    const small = Math.min(device.w, device.h) < 500 && f.phone ? f.phone : null, margin = f.margin || 0, over = (small || f).top || 0;
    const left = device.h - over - margin, [dw, dh] = f.design;
    const k = small && small.share ? clamp(device.w * small.share / dw, f.min || .1, 1) : clamp(Math.min(left / dh, (device.w - 2 * margin) / dw), f.min || .1, f.max || 1);
    // A PhoneHeight attribute gives a piece this height on a phone, so a thumb can hit it once the window is scaled down.
    if (small) for (const b of Object.values(top.byPath)) {
      const tall = (b.n.attributes || {}).PhoneHeight, was = tall && prop(b.n, "Size");
      if (was) b.n = { ...b.n, props: { ...b.n.props, Size: [was[0], was[1], was[2], tall] } };
    }
    fitted.scale = { class: "UIScale", name: "fit", props: { Scale: k } };
    fitted.drop = (over - (f.top || 0)) / 2; // the saved place is the one for a computer
    const P = prop(fitted.n, "Position"), Z = prop(fitted.n, "Size");
    fitted.n = { ...fitted.n, props: { ...fitted.n.props, Position: [P[0], P[1], P[2], P[3] + fitted.drop], Size: small && small.share ? [0, dw, 0, Math.min(dh, left / k)] : Z } };
  }
  if (GUI.has(doc.root.class)) {
    const holder = { n: { class: "Folder", name: "", props: {} }, kids: [top], strokes: [], shadows: [], x, y, w, h, s: 1, visible: true, path: null, label: "" };
    for (const i of arrange(holder, x, y, w, h, 1).items) place(i.k, i.x, i.y, i.w, i.h, i.s);
    top.parent = null;
  } else place(top, x, y, w, h, top.scale ? prop(top.scale, "Scale") : 1);
  top.global = prop(doc.root, "ZIndexBehavior") === "Global" && doc.root.class === "ScreenGui";
  return top;
}

// ---------- text ----------

const widths = new Map();
let ruler;
// Roblox draws a size S font as if its line were S + 1 pixels tall (measured with TextService, 2026-12-22).
const emOf = (face, size) => { const f = FONTS[face] || { up: .968, down: .251 }; return (Math.floor(size + 1e-4) + 1) / (f.up + f.down); };
function unit(face, text) {
  const key = face + "\n" + text;
  let w = widths.get(key);
  if (w === undefined) {
    if (!ruler) { ruler = canvas(1, 1).getContext("2d"); }
    ruler.font = `1000px "${face}"`; ruler.fontKerning = "normal"; ruler.textRendering = "geometricPrecision";
    w = ruler.measureText(text).width / 1000;
    if (widths.size > 40000) widths.clear();
    widths.set(key, w);
  }
  return w;
}

const entity = { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" };
const words = ["Thin", "ExtraLight", "Light", "Regular", "Medium", "SemiBold", "Bold", "ExtraBold", "Heavy"];
function boldOf(face) { return face.replace(/ (Thin|ExtraLight|Light|Regular|Medium|SemiBold)\b/, " Bold"); }

// Turns <b>rich</b> text into runs that each have one look.
function runsOf(b) {
  const n = b.n, plain = prop(n, "FontFace"), hint = n.class === "TextBox" && prop(n, "Text") === "";
  const text = String(hint ? prop(n, "PlaceholderText") || "" : prop(n, "Text"));
  const base = { face: plain, color: prop(n, hint ? "PlaceholderColor3" : "TextColor3"), k: 1 };
  if (!prop(n, "RichText") || hint) return [{ ...base, t: text }];
  const out = [], stack = [base];
  const re = /<(\/?)([a-zA-Z]+)((?:\s+[\w-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|&(\w+);|([^<&]+|.)/gs;
  let m;
  while ((m = re.exec(text))) {
    const now = stack[stack.length - 1];
    if (m[6] !== undefined) { out.push({ ...now, t: m[6] }); continue; }
    if (m[5]) { out.push({ ...now, t: entity[m[5]] || m[0] }); continue; }
    const tag = m[2].toLowerCase();
    if (tag === "br") { out.push({ ...now, t: "\n" }); continue; }
    if (m[1]) { if (stack.length > 1) stack.pop(); continue; }
    const a = {}; m[3].replace(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g, (_, k, v, u) => { a[k.toLowerCase()] = v !== undefined ? v : u; });
    const next = { ...now };
    if (tag === "b") next.face = boldOf(now.face);
    if (tag === "i") next.italic = true;
    if (tag === "u") next.under = true;
    if (tag === "s") next.strike = true;
    if (tag === "uppercase" || tag === "uc") next.upper = true;
    if (tag === "font") {
      if (a.color) { const c = a.color.match(/rgb\((\d+)\s*,\s*(\d+)\s*,\s*(\d+)\)/i); next.color = c ? "#" + c.slice(1).map(v => (+v).toString(16).padStart(2, "0")).join("") : a.color; }
      if (a.size) next.size = +a.size;
      if (a.transparency) next.clear = +a.transparency;
      if (a.weight) { const w = words.find(q => q.toLowerCase() === a.weight.toLowerCase()) || words[Math.round(+a.weight / 100) - 1]; if (w) next.face = now.face.split(" ")[0] + " " + w; }
      if (a.family) { const f = a.family.match(/([^/]+)\.json/); if (f) next.face = f[1] + " " + now.face.split(" ").slice(1).join(" "); }
      if (a.face) next.face = a.face + " Regular";
    }
    if (tag === "stroke") next.stroke = { color: (a.color || "#000000"), thickness: +(a.thickness || 1), transparency: +(a.transparency || 0) };
    if (!m[4]) stack.push(next);
  }
  return out;
}

// Breaks runs into lines for one text size. Gives null when only a broken word would fit and strict is asked.
function breakLines(runs, size, wide, wrap, strict, k) {
  const lines = []; let line = { bits: [], w: 0, size: 0 };
  const end = () => { // trailing spaces don't count
    lines.push(line); line = { bits: [], w: 0, size: 0 };
  };
  const add = (r, t, w, sz) => {
    const last = line.bits[line.bits.length - 1];
    if (last && last.r === r) { last.t += t; const nw = unit(r.face, last.t) * last.em; line.w += nw - last.w; last.w = nw; }
    else { line.bits.push({ r, t, w, em: emOf(r.face, sz), size: sz }); line.w += w; }
    line.size = Math.max(line.size, sz);
  };
  for (const r of runs) {
    const sz = r.size ? r.size * k : size, em = emOf(r.face, sz);
    const text = r.upper ? r.t.toUpperCase() : r.t;
    for (const part of text.split(/(\n|[ \t]+)/)) {
      if (part === "") continue;
      if (part === "\n") { line.size = line.size || sz; end(); continue; }
      const w = unit(r.face, part) * em;
      const space = /^[ \t]+$/.test(part);
      if (wrap && !space && line.w + w > wide + .02 && line.w > 0) {
        while (line.bits.length && /^[ \t]*$/.test(line.bits[line.bits.length - 1].t)) line.w -= line.bits.pop().w;
        const last = line.bits[line.bits.length - 1];
        if (last) { const t = last.t.replace(/[ \t]+$/, ""); const nw = unit(last.r.face, t) * last.em; line.w += nw - last.w; last.t = t; last.w = nw; end(); }
      }
      if (wrap && !space && w > wide + .02) {
        if (strict) return null;
        for (const ch of part) {
          const cw = unit(r.face, ch) * em;
          if (line.w + cw > wide + .02 && line.w > 0) end();
          add(r, ch, cw, sz);
        }
        continue;
      }
      if (wrap && space && line.w === 0 && lines.length) continue;
      add(r, part, w, sz);
    }
  }
  line.size = line.size || size;
  lines.push(line);
  return lines;
}

function layText(b, w, h, s) {
  const n = b.n, runs = runsOf(b), scaled = prop(n, "TextScaled"), wrap = scaled || prop(n, "TextWrapped");
  const lh = prop(n, "LineHeight") || 1;
  const tall = ls => ls.reduce((a, l) => a + Math.floor(l.size + 1e-4) * lh, 0);
  let size = prop(n, "TextSize") * s, lines;
  if (scaled) {
    let lo = 1, hi = 100;
    if (b.textLimits) { lo = Math.max(1, Math.floor(prop(b.textLimits, "MinTextSize") * s)); hi = Math.min(100, Math.floor(prop(b.textLimits, "MaxTextSize") * s)); }
    let best = null;
    let a = lo, z = Math.min(hi, Math.max(lo, Math.floor(h + 1e-3)));
    while (a <= z) {
      const mid = (a + z) >> 1, ls = breakLines(runs, mid, w, true, true, s);
      if (ls && tall(ls) <= h + .01 && ls.every(l => l.w <= w + .02)) { best = [mid, ls]; a = mid + 1; } else z = mid - 1;
    }
    size = best ? best[0] : lo;
    lines = best ? best[1] : breakLines(runs, lo, w, true, false, s);
  } else lines = breakLines(runs, size, w, wrap, false, s);
  const full = { w: Math.max(0, ...lines.map(l => l.w)), h: tall(lines) };
  let cut = false;
  const drop = prop(n, "TextTruncate");
  if (drop && drop !== "None" && !scaled) {
    const fit = Math.max(1, wrap ? Math.floor((h + .01) / (Math.floor(size) * lh)) : lines.length);
    if (lines.length > fit) { lines = lines.slice(0, fit); cut = true; lines[fit - 1] = shorten(lines[fit - 1], w, true); }
    lines = lines.map(l => { if (l.w > w + .5) { cut = true; return shorten(l, w, false); } return l; });
  }
  return { lines, size, lh, w: full.w, h: full.h, cut, scaled, wrap, tall: tall(lines), shown: Math.max(0, ...lines.map(l => l.w)) };
}

function shorten(line, w, force) {
  const bits = line.bits.map(x => ({ ...x }));
  const total = () => bits.reduce((a, x) => a + x.w, 0);
  while (bits.length) {
    const last = bits[bits.length - 1];
    const t = last.t.replace(/…$/, "");
    last.t = t + "…"; last.w = unit(last.r.face, last.t) * last.em;
    if (total() <= w + .5 && (!force || true)) break;
    if (t.length <= 1) { bits.pop(); continue; }
    last.t = t.slice(0, -1).replace(/\s+$/, "") + "…"; last.w = unit(last.r.face, last.t) * last.em;
    if (total() <= w + .5) break;
  }
  return { bits, w: total(), size: line.size };
}

// ---------- paint ----------

function radii(b) {
  if (!b.corner) return null;
  const m = Math.min(b.w, b.h), c = b.corner, all = c.props && c.props.CornerRadius;
  const r = ["TopLeftRadius", "TopRightRadius", "BottomRightRadius", "BottomLeftRadius"].map(k => {
    const u = (c.props && c.props[k]) || all || prop(c, k);
    return clamp(u[0] * m + u[1] * b.s, 0, m / 2);
  });
  return r.some(v => v > .01) ? r : null;
}
function rectPath(c, x, y, w, h, r) {
  if (!r) { c.rect(x, y, w, h); return; }
  const f = Math.min(1, w / Math.max(r[0] + r[1], r[3] + r[2], 1e-6), h / Math.max(r[0] + r[3], r[1] + r[2], 1e-6));
  c.roundRect(x, y, w, h, r.map(v => Math.max(0, v * f)));
}

function sample(seq, t, mix) {
  if (t <= seq[0][0]) return seq[0][1];
  for (let i = 1; i < seq.length; i++) if (t <= seq[i][0]) {
    const [a, u] = seq[i - 1], [z, v] = seq[i];
    return z === a ? v : mix(u, v, (t - a) / (z - a));
  }
  return seq[seq.length - 1][1];
}
const mixN = (a, b, t) => a + (b - a) * t;
// Roblox blends the colours of a fade as light, not as numbers (measured on the admin tiles), which keeps the middle brighter.
const toLight = v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
const fromLight = v => 255 * (v <= .0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - .055);
function stops(g) {
  const C = prop(g, "Color").map(([t, v]) => [t, rgb(v)]), T = prop(g, "Transparency");
  const at = new Set([...C.map(k => k[0]), ...T.map(k => k[0])]);
  for (let i = 1; i < C.length; i++) if (String(C[i][1]) !== String(C[i - 1][1])) for (let k = 1; k < 10; k++) at.add(C[i - 1][0] + (C[i][0] - C[i - 1][0]) * k / 10);
  return [...at].sort((a, b) => a - b).map(t => [t, sample(C, t, (a, b, k) => a.map((v, i) => fromLight(mixN(toLight(v), toLight(b[i]), k)))), 1 - sample(T, t, mixN)]);
}
function gradient(c, g, x, y, w, h, base, alpha) {
  const a = prop(g, "Rotation") * Math.PI / 180, o = prop(g, "Offset");
  const cx = x + w / 2 + o[0] * w, cy = y + h / 2 + o[1] * h, dx = Math.cos(a), dy = Math.sin(a);
  // Measured on the Shop's rainbow header: the fade ends where its line leaves the box, not at the far corners like in CSS.
  const half = Math.min(w / Math.max(Math.abs(dx), 1e-6), h / Math.max(Math.abs(dy), 1e-6)) / 2 || .5;
  const f = prop(g, "GradientType") === "Radial" ? c.createRadialGradient(cx, cy, 0, cx, cy, Math.max(w, h) / 2)
    : c.createLinearGradient(cx - dx * half, cy - dy * half, cx + dx * half, cy + dy * half);
  for (const [t, col, op] of stops(g)) f.addColorStop(clamp(t, 0, 1), css(times(col, base), op * alpha));
  return f;
}
const paintOf = (c, g, x, y, w, h, base, alpha) => g ? gradient(c, g, x, y, w, h, base, alpha) : css(base, alpha);

// Multiplies every pixel by a colour (or a painted gradient the same size).
function multiply(from, w, h, color, paint) {
  const out = canvas(w, h), c = out.getContext("2d", { willReadFrequently: true });
  c.imageSmoothingQuality = "high"; c.drawImage(from, 0, 0, w, h);
  const d = c.getImageData(0, 0, out.width, out.height), p = d.data;
  let g = null;
  if (paint) {
    const m = canvas(w, h).getContext("2d", { willReadFrequently: true });
    m.fillStyle = paint(m); m.fillRect(0, 0, w, h); g = m.getImageData(0, 0, out.width, out.height).data;
  }
  const [r, q, b] = color.map(v => v / 255);
  for (let i = 0; i < p.length; i += 4) {
    if (!p[i + 3]) continue;
    p[i] *= r; p[i + 1] *= q; p[i + 2] *= b;
    if (g) { p[i] *= g[i] / 255; p[i + 1] *= g[i + 1] / 255; p[i + 2] *= g[i + 2] / 255; p[i + 3] *= g[i + 3] / 255; }
  }
  c.putImageData(d, 0, 0);
  return out;
}
const tinted = new Map();
function tint(uri, color) {
  const pic = pictures.get(uri);
  if (!pic) return null;
  if (color === "#ffffff") return pic;
  const key = uri + color;
  if (!tinted.has(key)) tinted.set(key, { ...pic, bmp: multiply(pic.bmp, pic.bmp.width, pic.bmp.height, rgb(color)) });
  return tinted.get(key);
}

function halves(src, sw, sh, dw, dh) { // Shrinking a lot in one go sparkles, so go down by halves first.
  let img = src;
  while (img.width > dw * 2.2 && img.height > dh * 2.2 && img.width > 4 && img.height > 4) {
    const next = canvas(img.width / 2, img.height / 2), c = next.getContext("2d");
    c.imageSmoothingQuality = "high"; c.drawImage(img, 0, 0, next.width, next.height); img = next;
  }
  return img;
}
const tiles = new Map();

function picture(c, b, uri, look) {
  const n = b.n, pic = tint(uri, look);
  const alpha = 1 - prop(n, "ImageTransparency");
  if (!pic) {
    // A picture that isn't here is drawn as a crossed box, so it can't be mistaken for part of the design.
    c.save(); c.globalAlpha *= .6; c.strokeStyle = "#ff3df2"; c.lineWidth = 1; c.beginPath();
    c.rect(b.x + .5, b.y + .5, b.w - 1, b.h - 1); c.moveTo(b.x, b.y); c.lineTo(b.x + b.w, b.y + b.h); c.moveTo(b.x + b.w, b.y); c.lineTo(b.x, b.y + b.h); c.stroke(); c.restore();
    return;
  }
  const RS = prop(n, "ImageRectSize"), RO = prop(n, "ImageRectOffset"), f = pic.bmp.width / pic.w;
  const whole = !(RS[0] && RS[1]);
  const src = whole ? [0, 0, pic.w, pic.h] : [Math.min(RO[0], RO[0] + RS[0]), Math.min(RO[1], RO[1] + RS[1]), Math.abs(RS[0]), Math.abs(RS[1])];
  const how = prop(n, "ScaleType"), r = radii(b);
  c.save();
  c.globalAlpha *= alpha;
  c.imageSmoothingEnabled = prop(n, "ResampleMode") !== "Pixelated"; c.imageSmoothingQuality = "high";
  if (r) { c.beginPath(); rectPath(c, b.x, b.y, b.w, b.h, r); c.clip(); }
  if (!whole && (RS[0] < 0 || RS[1] < 0)) { // a negative cut-out draws the picture mirrored
    c.translate(b.x + b.w / 2, b.y + b.h / 2); c.scale(RS[0] < 0 ? -1 : 1, RS[1] < 0 ? -1 : 1); c.translate(-b.x - b.w / 2, -b.y - b.h / 2);
  }
  const blit = (sx, sy, sw, sh, dx, dy, dw, dh) => { if (sw > 0 && sh > 0 && dw > 0 && dh > 0) c.drawImage(pic.bmp, sx * f, sy * f, sw * f, sh * f, dx, dy, dw, dh); };
  if (how === "Slice") {
    const S = prop(n, "SliceCenter"), k = prop(n, "SliceScale") * b.s;
    let l = S[0], t = S[1], rr = src[2] - S[2], bb = src[3] - S[3];
    const fx = Math.min(1, b.w / Math.max((l + rr) * k, 1e-6)), fy = Math.min(1, b.h / Math.max((t + bb) * k, 1e-6)), ff = Math.min(fx, fy);
    const xs = [b.x, b.x + l * k * ff, b.x + b.w - rr * k * ff, b.x + b.w], ys = [b.y, b.y + t * k * ff, b.y + b.h - bb * k * ff, b.y + b.h];
    // Whole pixels at the joins, or a hairline shows between the pieces.
    const m = c.getTransform(), snap = (v, o, z) => (Math.round(v * z + o) - o) / z;
    xs[1] = snap(xs[1], m.e, m.a || 1); xs[2] = snap(xs[2], m.e, m.a || 1); ys[1] = snap(ys[1], m.f, m.d || 1); ys[2] = snap(ys[2], m.f, m.d || 1);
    const u = [0, l, S[2], src[2]], v = [0, t, S[3], src[3]];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
      blit(src[0] + u[i], src[1] + v[j], u[i + 1] - u[i], v[j + 1] - v[j], xs[i], ys[j], xs[i + 1] - xs[i], ys[j + 1] - ys[j]);
  } else if (how === "Tile") {
    const T = prop(n, "TileSize"), tw = T[0] * b.w + T[1] * b.s, th = T[2] * b.h + T[3] * b.s, m = c.getTransform();
    const zw = Math.max(1, Math.round(tw * Math.abs(m.a || 1))), zh = Math.max(1, Math.round(th * Math.abs(m.d || 1)));
    const key = [uri, look, zw, zh, src].join();
    if (!tiles.has(key)) {
      if (tiles.size > 300) tiles.clear();
      let cut = pic.bmp;
      if (!whole) { cut = canvas(src[2] * f, src[3] * f); cut.getContext("2d").drawImage(pic.bmp, -src[0] * f, -src[1] * f); }
      const small = halves(cut, 0, 0, zw, zh), t = canvas(zw, zh), k = t.getContext("2d");
      k.imageSmoothingQuality = "high"; k.drawImage(small, 0, 0, zw, zh); tiles.set(key, t);
    }
    const p = c.createPattern(tiles.get(key), "repeat");
    p.setTransform(new DOMMatrix([tw / zw, 0, 0, th / zh, b.x, b.y]));
    c.fillStyle = p; c.fillRect(b.x, b.y, b.w, b.h);
  } else {
    let [dx, dy, dw, dh] = [b.x, b.y, b.w, b.h], [sx, sy, sw, sh] = src;
    if (how === "Fit") { const k = Math.min(b.w / sw, b.h / sh); dw = sw * k; dh = sh * k; dx += (b.w - dw) / 2; dy += (b.h - dh) / 2; }
    if (how === "Crop") { const k = Math.max(b.w / sw, b.h / sh), nw = b.w / k, nh = b.h / k; sx += (sw - nw) / 2; sy += (sh - nh) / 2; sw = nw; sh = nh; }
    blit(sx, sy, sw, sh, dx, dy, dw, dh);
  }
  c.restore();
}

// Draws fn on its own sheet the size of the box, so one effect can cover all of it.
function sheet(c, x, y, w, h, fn) {
  const m = c.getTransform(), turned = Math.abs(m.b) > 1e-6 || Math.abs(m.c) > 1e-6;
  const main = c.canvas;
  let X = 0, Y = 0, W = main.width, H = main.height;
  if (!turned) {
    X = clamp(Math.floor(x * m.a + m.e) - 1, 0, W); Y = clamp(Math.floor(y * m.d + m.f) - 1, 0, H);
    W = clamp(Math.ceil((x + w) * m.a + m.e) + 1, X, W) - X; H = clamp(Math.ceil((y + h) * m.d + m.f) + 1, Y, H) - Y;
  }
  if (W < 1 || H < 1) return null;
  const s = canvas(W, H), k = s.getContext("2d");
  k.setTransform(m.a, m.b, m.c, m.d, m.e - X, m.f - Y);
  fn(k);
  return { s, X, Y };
}
function stamp(c, t) { if (!t) return; c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.drawImage(t.s, t.X, t.Y); c.restore(); }

function shade(t, g, b, c) { // a gradient over something already drawn
  if (!t) return;
  const m = c.getTransform();
  t.s = multiply(t.s, t.s.width, t.s.height, [255, 255, 255], k => { k.setTransform(m.a, m.b, m.c, m.d, m.e - t.X, m.f - t.Y); const f = gradient(k, g, b.x, b.y, b.w, b.h, [255, 255, 255], 1); k.setTransform(1, 0, 0, 1, 0, 0);
    // The gradient was made in the box's own space, so put that space back for the fill.
    k.setTransform(m.a, m.b, m.c, m.d, m.e - t.X, m.f - t.Y); k.fillStyle = f; k.fillRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8); k.setTransform(1, 0, 0, 1, 0, 0); return "rgba(0,0,0,0)"; });
}

const thick = (st, b, text) => prop(st, "StrokeSizingMode") === "ScaledSize"
  ? prop(st, "Thickness") * (text ? b.text.size : Math.min(b.w, b.h)) : prop(st, "Thickness") * b.s;
const strokeGradient = st => (st.children || []).find(k => k.class === "UIGradient" && prop(k, "Enabled") !== false);

function border(c, b, st, solid) {
  const T = thick(st, b, false), alpha = 1 - prop(st, "Transparency");
  if (T <= 0 || alpha <= 0 || b.w <= 0 || b.h <= 0) return;
  const o = prop(st, "BorderOffset") || [0, 0], more = o[0] * Math.min(b.w, b.h) + o[1] * b.s;
  const where = prop(st, "BorderStrokePosition") || "Outer";
  const inn = more + (where === "Inner" ? -T : where === "Center" ? -T / 2 : 0), out = inn + T;
  const r = radii(b), round = prop(st, "LineJoinMode") === "Round";
  const grow = d => (r || (round ? [0, 0, 0, 0] : null)) && (r || [0, 0, 0, 0]).map(v => v > 0 || round ? Math.max(0, v + d) : 0);
  const lap = solid && where === "Outer" ? .6 : 0; // tucked under the fill, so no light seam between them
  c.save();
  c.beginPath();
  rectPath(c, b.x - out, b.y - out, b.w + 2 * out, b.h + 2 * out, grow(out));
  const iw = b.w + 2 * (inn - lap), ih = b.h + 2 * (inn - lap);
  if (iw > 0 && ih > 0) rectPath(c, b.x - inn + lap, b.y - inn + lap, iw, ih, r && r.map(v => Math.max(0, v + inn - lap)));
  c.fillStyle = paintOf(c, strokeGradient(st), b.x - out, b.y - out, b.w + 2 * out, b.h + 2 * out, rgb(prop(st, "Color")), alpha);
  c.fill("evenodd");
  c.restore();
}

function shadow(c, b, sh) {
  const o = prop(sh, "Offset"), sp = prop(sh, "Spread"), blur = udim(prop(sh, "BlurRadius"), Math.min(b.w, b.h), b.s);
  const gx = sp[0] * b.w + sp[1] * b.s, gy = sp[2] * b.h + sp[3] * b.s, r = radii(b);
  c.save(); if (blur > 0) c.filter = `blur(${blur / 2 * Math.abs(c.getTransform().a)}px)`;
  c.fillStyle = css(rgb(prop(sh, "Color")), 1 - prop(sh, "Transparency")); c.beginPath();
  rectPath(c, b.x + o[0] * b.w + o[1] * b.s - gx / 2, b.y + o[2] * b.h + o[3] * b.s - gy / 2, b.w + gx, b.h + gy, r); c.fill(); c.restore();
}

function letters(c, b) {
  const t = b.text, n = b.n;
  if (!t || !t.lines.some(l => l.bits.length)) return;
  const [x, y, w, h] = b.inner, ax = prop(n, "TextXAlignment"), ay = prop(n, "TextYAlignment");
  const clear = prop(n, "TextTransparency"), old = prop(n, "TextStrokeTransparency");
  let lines = t.lines, room = t.tall;
  if (t.wrap && !t.scaled) { // wrapped lines that don't fit are not drawn at all
    let sum = 0, keep = 0;
    for (const l of lines) { sum += Math.floor(l.size) * t.lh; if (sum > h + 1 && keep) break; keep++; }
    if (keep < lines.length) { lines = lines.slice(0, keep); room = lines.reduce((a, l) => a + Math.floor(l.size) * t.lh, 0); }
  }
  let top = ay === "Top" ? y : ay === "Bottom" ? y + h - room : y + (h - room) / 2;
  const runs = [];
  for (const l of lines) {
    const S = Math.floor(l.size + 1e-4), lineH = S * t.lh;
    let at = ax === "Left" ? x : ax === "Right" ? x + w - Math.round(l.w) : x + (w - Math.round(l.w)) / 2;
    const f = FONTS[l.bits[0] ? l.bits[0].r.face : prop(n, "FontFace")] || { up: .968, down: .251 };
    // Roblox puts text on whole pixels (found by lining pictures up with Studio's, 2026-12-22).
    const near = v => Math.floor(v + .5 + 1e-3), snap = b.turned ? v => v : near;
    at = snap(at);
    const base = snap(top + (lineH - S) / 2) + near((S + 1) * f.up / (f.up + f.down));
    for (const bit of l.bits) { runs.push([bit, at, base]); at += bit.w; }
    top += lineH;
  }
  b.ink = { x: ax === "Left" ? x : ax === "Right" ? x + w - t.shown : x + (w - t.shown) / 2, y: top - room, w: t.shown, h: room };
  const font = bit => { c.font = `${bit.r.italic ? "italic " : ""}${bit.em}px "${bit.r.face}"`; };
  c.save(); c.textBaseline = "alphabetic"; c.fontKerning = "normal"; c.textRendering = "geometricPrecision";
  const outline = (T, color, join) => {
    c.lineWidth = T * 2; c.lineJoin = join; c.miterLimit = 3; c.strokeStyle = color;
    for (const [bit, px, py] of runs) { font(bit); c.strokeText(bit.t, px, py); }
  };
  for (const st of b.strokes) {
    if (prop(st, "ApplyStrokeMode") === "Border") continue;
    const T = thick(st, b, true), alpha = 1 - prop(st, "Transparency");
    if (T > 0 && alpha > 0) outline(T, paintOf(c, strokeGradient(st), b.x, b.y, b.w, b.h, rgb(prop(st, "Color")), alpha), prop(st, "LineJoinMode").toLowerCase());
  }
  if (old < 1) outline(1, css(rgb(prop(n, "TextStrokeColor3")), 1 - old), "round");
  for (const [bit, px, py] of runs) if (bit.r.stroke) { font(bit); c.lineWidth = bit.r.stroke.thickness * 2 * b.s; c.lineJoin = "round"; c.strokeStyle = css(rgb(bit.r.stroke.color), 1 - bit.r.stroke.transparency); c.strokeText(bit.t, px, py); }
  if (clear < 1) for (const [bit, px, py] of runs) {
    font(bit);
    c.fillStyle = paintOf(c, b.gradient, b.x, b.y, b.w, b.h, rgb(bit.r.color), (1 - clear) * (1 - (bit.r.clear || 0)));
    c.fillText(bit.t, px, py);
    if (bit.r.under) c.fillRect(px, py + bit.em * .1, bit.w, Math.max(1, bit.em * .07));
    if (bit.r.strike) c.fillRect(px, py - bit.em * .28, bit.w, Math.max(1, bit.em * .07));
  }
  c.restore();
}

// Roblox draws every upright box on whole pixels.
function onPixels(c, b) {
  const m = c.getTransform();
  if (Math.abs(m.b) > 1e-6) return b;
  const X = v => (Math.floor(v * m.a + m.e + .5 + 1e-3) - m.e) / m.a, Y = v => (Math.floor(v * m.d + m.f + .5 + 1e-3) - m.f) / m.d;
  const q = Object.create(b); q.x = X(b.x); q.y = Y(b.y); q.w = X(b.x + b.w) - q.x; q.h = Y(b.y + b.h) - q.y;
  return q;
}

function body(c, real, opt) {
  const b = onPixels(c, real);
  const n = b.n, seen = 1 - prop(n, "BackgroundTransparency"), r = radii(b);
  for (const sh of b.shadows) shadow(c, b, sh);
  const isText = TEXT.has(n.class);
  const edges = b.strokes.filter(st => !isText || prop(st, "ApplyStrokeMode") === "Border").sort((a, z) => prop(a, "ZIndex") - prop(z, "ZIndex"));
  const solid = seen >= .999 && !(b.gradient && prop(b.gradient, "Transparency").some(k => k[1] > 0));
  if (solid) for (const st of edges) border(c, b, st, true);
  const line = prop(n, "BorderSizePixel");
  if (line > 0 && seen > 0) { c.fillStyle = css(rgb(prop(n, "BorderColor3")), seen); c.beginPath(); c.rect(b.x - line, b.y - line, b.w + 2 * line, b.h + 2 * line); c.rect(b.x, b.y, b.w, b.h); c.fill("evenodd"); }
  if (seen > 0 && b.w > 0 && b.h > 0) {
    c.fillStyle = paintOf(c, b.gradient, b.x, b.y, b.w, b.h, rgb(prop(n, "BackgroundColor3")), seen);
    c.beginPath();
    if (r) rectPath(c, b.x, b.y, b.w, b.h, r);
    else c.rect(b.x, b.y, b.w, b.h);
    c.fill();
  }
  if (IMAGE.has(n.class)) {
    const uri = prop(n, "Image");
    if (uri && prop(n, "ImageTransparency") < 1 && b.w > 0 && b.h > 0) {
      if (!pictures.has(uri)) missing.add(uri);
      if (b.gradient) { const t = sheet(c, b.x, b.y, b.w, b.h, k => picture(k, b, uri, prop(n, "ImageColor3"))); shade(t, b.gradient, b, c); c.save(); stamp(c, t); c.restore(); }
      else picture(c, b, uri, prop(n, "ImageColor3"));
    }
  }
  if (n.class === "ViewportFrame" && opt.hints !== false) cube(c, b);
  if (!solid) for (const st of edges) border(c, b, st, false);
  if (isText && !opt.noText) letters(c, real);
}

function cube(c, b) { // stands in for a 3D model, which only the game can draw
  const s = Math.min(b.w, b.h) * .3, x = b.x + b.w / 2, y = b.y + b.h / 2, a = s * .866, q = s / 2;
  if (s < 3) return;
  const face = (f, p) => { c.fillStyle = f; c.beginPath(); p.forEach(([u, v], i) => i ? c.lineTo(x + u, y + v) : c.moveTo(x + u, y + v)); c.closePath(); c.fill(); };
  c.save(); c.globalAlpha *= .85;
  face("#dfe5ee", [[0, -s], [a, -q], [0, 0], [-a, -q]]); face("#aab4c4", [[-a, -q], [0, 0], [0, s], [-a, q]]); face("#8692a6", [[a, -q], [0, 0], [0, s], [a, q]]);
  c.restore();
}

function turned(c, b, fn) {
  const a = prop(b.n, "Rotation");
  if (!a) return fn();
  c.save(); const x = b.x + b.w / 2, y = b.y + b.h / 2;
  c.translate(x, y); c.rotate(a * Math.PI / 180); c.translate(-x, -y); fn(); c.restore();
}

const inOrder = kids => kids.map((k, i) => [k, i]).sort((a, z) => prop(a[0].n, "ZIndex") - prop(z[0].n, "ZIndex") || a[1] - z[1]).map(k => k[0]);

function bars(c, b) {
  const v = b.canvas, bar = prop(b.n, "ScrollBarThickness"), alpha = 1 - prop(b.n, "ScrollBarImageTransparency"), go = prop(b.n, "ScrollingDirection");
  if (!bar || alpha <= 0 || !prop(b.n, "ScrollingEnabled")) return;
  c.fillStyle = css(rgb(prop(b.n, "ScrollBarImageColor3")), alpha / 2); // half strength until it is touched, like in Studio
  if (v.h > v.vh + .5 && go !== "X") {
    const size = Math.max(bar * 2, v.vh * v.vh / v.h), at = (v.vh - size) * v.y / (v.h - v.vh || 1), left = prop(b.n, "VerticalScrollBarPosition") === "Left";
    c.beginPath(); c.roundRect(left ? b.x : b.x + b.w - bar, b.y + at, bar, size, bar / 2); c.fill();
  }
  if (v.w > v.vw + .5 && go !== "Y") {
    const size = Math.max(bar * 2, v.vw * v.vw / v.w), at = (v.vw - size) * v.x / (v.w - v.vw || 1);
    c.beginPath(); c.roundRect(b.x + at, b.y + b.h - bar, size, bar, bar / 2); c.fill();
  }
}

const isClip = b => b.n.class === "CanvasGroup" || prop(b.n, "ClipsDescendants") === true;

function paint(c, b, opt) {
  if (!b.visible) return;
  const group = b.n.class === "CanvasGroup";
  turned(c, b, () => {
    if (!group) {
      body(c, b, opt);
      if (!b.kids.length) { if (b.canvas) bars(c, b); return; }
      c.save();
      if (isClip(b)) { c.beginPath(); c.rect(b.x, b.y, b.w, b.h); c.clip(); }
      for (const k of inOrder(b.kids)) paint(c, k, opt);
      c.restore();
      if (b.canvas) bars(c, b);
      return;
    }
    const fade = 1 - prop(b.n, "GroupTransparency");
    if (fade <= 0) return;
    const edges = b.strokes; b.strokes = [];
    const t = sheet(c, b.x, b.y, b.w, b.h, k => {
      k.beginPath(); rectPath(k, b.x, b.y, b.w, b.h, radii(b)); k.clip();
      const g = b.gradient; b.gradient = null; body(k, b, opt); b.gradient = g;
      for (const kid of inOrder(b.kids)) paint(k, kid, opt);
    });
    b.strokes = edges;
    if (t && b.gradient) shade(t, b.gradient, b, c);
    const col = prop(b.n, "GroupColor3");
    if (t && col && col !== "#ffffff") t.s = multiply(t.s, t.s.width, t.s.height, rgb(col));
    c.save(); c.globalAlpha *= fade; stamp(c, t);
    for (const st of edges) border(c, b, st, false);
    c.restore();
  });
}

// The old Global order: every piece in one pile by ZIndex, still cut by the clips above it.
function paintGlobal(c, top, opt) {
  const all = [];
  const walk = (b, clips) => { if (!b.visible) return; if (GUI.has(b.n.class)) all.push([b, clips]); const next = isClip(b) && b.w ? [...clips, b] : clips; b.kids.forEach(k => walk(k, next)); };
  walk(top, []);
  all.map((a, i) => [...a, i]).sort((a, z) => prop(a[0].n, "ZIndex") - prop(z[0].n, "ZIndex") || a[2] - z[2]).forEach(([b, clips]) => {
    c.save(); for (const k of clips) { c.beginPath(); c.rect(k.x, k.y, k.w, k.h); c.clip(); }
    turned(c, b, () => body(c, b, opt)); if (b.canvas) bars(c, b); c.restore();
  });
}

function draw(c, top, opt = {}) {
  if (top.global) paintGlobal(c, top, opt);
  else if (GUI.has(top.n.class)) paint(c, top, opt);
  else for (const k of inOrder(top.kids)) paint(c, k, opt);
}

// ---------- loading ----------

function needs(root) {
  const faces = new Set(), uris = new Set();
  (function walk(n) {
    if (TEXT.has(n.class)) { const f = prop(n, "FontFace"); faces.add(f); if (prop(n, "RichText")) runsOf({ n }).forEach(r => faces.add(r.face)); }
    if (IMAGE.has(n.class) && prop(n, "Image")) uris.add(prop(n, "Image"));
    (n.children || []).forEach(walk);
  })(root);
  return { faces: [...faces], uris: [...uris] };
}
async function classes() { if (!Object.keys(CLASSES).length) { const j = await (await fetch("/classes.json")).json(); CLASSES = j.classes; UILab.enums = j.enums; UILab.classes = CLASSES; } }
async function load(doc) {
  await classes();
  const { faces, uris } = needs(doc.root);
  await Promise.all([
    ...faces.filter(f => !FONTS[f]).map(async f => {
      const info = await (await fetch("/fontinfo?face=" + encodeURIComponent(f))).json();
      const face = new FontFace(f, `url("/font?face=${encodeURIComponent(f)}")`);
      await face.load(); document.fonts.add(face); FONTS[f] = info;
    }),
    ...uris.filter(u => !pictures.has(u)).map(async u => {
      const r = await fetch("/picture?uri=" + encodeURIComponent(u));
      if (!r.ok) return;
      const bmp = await createImageBitmap(await r.blob(), { premultiplyAlpha: "default" });
      pictures.set(u, { bmp, w: +r.headers.get("X-Width") || bmp.width, h: +r.headers.get("X-Height") || bmp.height });
    }),
  ]);
  return { faces: faces.filter(f => !FONTS[f].exact), pictures: uris.filter(u => !pictures.has(u)) };
}

// Everything laid out, as {path: [x, y, w, h, textW, textH, textSize]}, to hold against Studio's own numbers.
function numbers(top) {
  const out = {};
  for (const p in top.byPath) { const b = top.byPath[p]; if (GUI.has(b.n.class)) out[p] = [b.x, b.y, b.w, b.h].concat(b.text ? [b.text.w, b.text.h, b.text.size] : []); }
  return out;
}

const UILab = { load, layout, draw, numbers, classes_: classes, prop, canvas, rgb, GUI, TEXT, IMAGE, BUTTON, isClip, missing, radii, thick, needs, inOrder };
window.UILab = UILab;
})();
