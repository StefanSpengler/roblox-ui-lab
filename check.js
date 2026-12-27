// Finds faults a person would see: cut or tiny text, things on top of each other, off the screen, too small to tap, too faint.
// level "fault" is wrong as it stands; "look" may be on purpose, so a person decides.
(() => {
"use strict";
const { prop, TEXT, IMAGE, BUTTON, isClip, canvas, rgb, thick } = window.UILab;
const cross = (a, b) => { const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y); return { x, y, w: Math.min(a.x + a.w, b.x + b.w) - x, h: Math.min(a.y + a.h, b.y + b.h) - y }; };
const inside = (a, b, t = 1) => a.x >= b.x - t && a.y >= b.y - t && a.x + a.w <= b.x + b.w + t && a.y + a.h <= b.y + b.h + t;
const past = (a, b) => Math.max(b.x - a.x, b.y - a.y, a.x + a.w - b.x - b.w, a.y + a.h - b.y - b.h);
const px = v => Math.round(v);

function ink(b) { // the box the letters really take
  const t = b.text, [x, y, w, h] = b.inner, ax = prop(b.n, "TextXAlignment"), ay = prop(b.n, "TextYAlignment");
  const tall = Math.min(t.tall, t.wrap ? Math.max(h, t.size) : t.tall), left = ax === "Left" ? x : ax === "Right" ? x + w - t.shown : x + (w - t.shown) / 2;
  const top = ay === "Top" ? y : ay === "Bottom" ? y + h - tall : y + (h - tall) / 2;
  return { x: left, y: top + t.size * .12, w: t.shown, h: Math.max(1, tall - t.size * .24) };
}
const words = b => b.text ? b.text.lines.map(l => l.bits.map(x => x.t).join("")).join(" ").trim() : "";
const light = c => { const f = c.map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * f[0] + .7152 * f[1] + .0722 * f[2]; };
const contrast = (a, b) => { const x = light(a), y = light(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };

window.check = (doc, top, device, rules, _, opt) => {
  const out = [], W = device.w, H = device.h, screen = { x: 0, y: 0, w: W, h: H };
  const add = (level, rule, b, msg, box) => out.push({ level, rule, path: b.label || b.n.name, name: b.n.name, msg, box: [px((box || b).x), px((box || b).y), px((box || b).w), px((box || b).h)] });
  const texts = [], buttons = [], all = [];
  const isShadow = b => /Shadow$/.test(b.n.name);
  (function walk(b, clip, scroller, faded, turned) {
    if (!b.visible) return;
    if (b.n.class === "CanvasGroup" && prop(b.n, "GroupTransparency") >= .99) return;
    if (window.UILab.GUI.has(b.n.class)) {
      turned = turned || prop(b.n, "Rotation") % 360 !== 0;
      const item = { b, clip, scroller, turned };
      const seen = prop(b.n, "BackgroundTransparency") < .95 || (IMAGE.has(b.n.class) && prop(b.n, "Image") && prop(b.n, "ImageTransparency") < .95);
      item.seen = seen && b.w > 1 && b.h > 1;
      all.push(item);
      if (TEXT.has(b.n.class) && words(b) && prop(b.n, "TextTransparency") < .95) { item.ink = ink(b); if (!(b.w < 2 && b.h < 2)) texts.push(item); }
      if (BUTTON.has(b.n.class) && b.w > 1 && b.h > 1) buttons.push(item);
      if (isClip(b)) clip = { ...cross(clip, b), by: b };
      if (b.n.class === "ScrollingFrame") scroller = b;
    }
    b.kids.forEach(k => walk(k, clip, scroller, faded, turned));
  })(top, { ...screen, by: null }, null, false, false);

  const shown = i => { const c = cross(i.ink || i.b, i.clip); return c.w > 1 && c.h > 1; };
  const slides = (i, box) => { // hidden only because its list is scrolled
    const s = i.scroller; if (!s) return false;
    const go = prop(s.n, "ScrollingDirection"), yes = s.canvas.h > s.canvas.vh + 1 && go !== "X", xes = s.canvas.w > s.canvas.vw + 1 && go !== "Y";
    return (yes && (box.y < s.y || box.y + box.h > s.y + s.h) && box.x >= s.x - 1 && box.x + box.w <= s.x + s.w + 1) || (xes && (box.x < s.x || box.x + box.w > s.x + s.w));
  };

  // Text: cut, dropped or tiny.
  const least = device.touch ? rules.minPhoneText || 10 : 12;
  for (const i of texts) {
    if (isShadow(i.b)) continue;
    const t = i.b.text, say = `"${words(i.b).slice(0, 28)}"`;
    if (t.cut) add("fault", "text", i.b, `${say} is cut short with "…"`);
    else if (t.wrap && !t.scaled && t.h > i.b.inner[3] + 1) add("fault", "text", i.b, `${say} needs ${px(t.h)} px of height and has ${px(i.b.inner[3])}, so lines are missing`);
    else if (!t.wrap && t.w > i.b.inner[2] + 1 && prop(i.b.n, "AutomaticSize") === "None") {
      const over = i.b.parent && i.b.parent.w ? past(i.ink, i.b.parent) : 0;
      if (over > 1) add("fault", "text", i.b, `${say} runs ${px(over)} px out of ${i.b.parent.n.name || "its parent"}`, i.ink);
      else if (t.w > i.b.inner[2] + 4) add("look", "text", i.b, `${say} is ${px(t.w - i.b.inner[2])} px wider than its box`, i.ink);
    }
    if (t.size < least && shown(i)) add("fault", "small", i.b, `${say} is ${Math.floor(t.size)} px tall, under ${least}`);
  }

  // Off the screen, or cut by a box that clips.
  const told = new Set();
  for (const i of all) {
    const box = i.ink || (i.seen || BUTTON.has(i.b.n.class) ? i.b : null);
    if (!box || i.turned || isShadow(i.b)) continue;
    const up = (function find(p) { return p ? told.has(p) || find(p.parent) : false; })(i.b.parent);
    const c = cross(box, screen), covers = box.x <= 0 && box.y <= 0 && box.x + box.w >= W && box.y + box.h >= H;
    const off = past(box, screen);
    if (!covers && off > 2 && !up && !slides(i, box) && box.w <= W * 1.5 && !(i.clip.by && !cross(box, i.clip).w)) {
      told.add(i.b);
      if (c.w <= 1 || c.h <= 1) { if (i.ink || BUTTON.has(i.b.n.class)) add("look", "screen", i.b, "is completely off the screen"); }
      else add(i.ink || BUTTON.has(i.b.n.class) || !i.b.parent || !i.b.parent.w ? "fault" : "look", "screen", i.b, `is ${px(off)} px off the screen`, box);
      continue;
    }
    if (i.clip.by && (i.ink || BUTTON.has(i.b.n.class)) && !up && !slides(i, box) && !slides({ scroller: i.clip.by.n.class === "ScrollingFrame" ? i.clip.by : null }, box)) {
      const lost = past(box, i.clip);
      if (lost > 2 && shown(i)) { told.add(i.b); add("fault", "cut", i.b, `is cut off ${px(lost)} px by ${i.clip.by.n.name}`, box); }
    }
    if (i.ink || BUTTON.has(i.b.n.class)) {
      const p = i.b.parent;
      if (p && p.w && prop(p.n, "BackgroundTransparency") < .95 && !isClip(p) && past(box, p) > 3 && !up) add("look", "parent", i.b, `hangs ${px(past(box, p))} px out of ${p.n.name}`, box);
    }
  }

  // On top of each other.
  const above = (a, b) => { for (let p = b.parent; p; p = p.parent) if (p === a) return true; return false; };
  const bits = [...texts.filter(i => !isShadow(i.b)).map(i => ({ i, box: i.ink, text: true })), ...buttons.map(i => ({ i, box: i.b, text: false }))].filter(e => !e.i.turned && shown(e.i));
  const pairs = new Set();
  for (let a = 0; a < bits.length; a++) for (let z = a + 1; z < bits.length; z++) {
    const p = bits[a], q = bits[z];
    if (p.i.b === q.i.b || above(p.i.b, q.i.b) || above(q.i.b, p.i.b)) continue;
    const c = cross(cross(p.box, p.i.clip), cross(q.box, q.i.clip));
    if (c.w < 4 || c.h < 4) continue;
    if (p.text && q.text) { if (words(p.i.b) === words(q.i.b)) continue; }
    else if (inside(p.box, q.box, 2) || inside(q.box, p.box, 2)) continue; // a label on a button, or a hit area over one
    const key = [p.i.b.label, q.i.b.label].join(); if (pairs.has(key)) continue; pairs.add(key);
    const name = e => e.text ? `"${words(e.i.b).slice(0, 20)}"` : e.i.b.n.name;
    add("fault", "overlap", p.i.b, `${name(p)} and ${name(q)} (${q.i.b.label}) are on top of each other by ${px(c.w)} x ${px(c.h)} px`, c);
  }

  // Too small for a thumb.
  if (device.touch) for (const i of buttons) {
    if (Math.min(i.b.w, i.b.h) >= 47.5 || !shown(i)) continue;
    if (buttons.some(o => o !== i && inside(i.b, o.b) && (above(o.b, i.b) || above(i.b, o.b)) && Math.min(o.b.w, o.b.h) >= 47.5)) continue;
    add("fault", "touch", i.b, `is ${px(i.b.w)} x ${px(i.b.h)} px to tap, under 48 x 48`);
  }

  // Gaps: uneven ones between equal things, and list gaps off the spacing scale (judged at full HD, where screens are drawn).
  const scale = [0, 2, 4, 6, ...(rules.spacingScale || [8, 12, 16, 24]), 20, 32, 40, 48];
  for (const i of all) {
    const p = i.b;
    if (!p.list && !p.grid) {
      for (const [at, size, o] of [["x", "w", "y"], ["y", "h", "x"]]) {
        const kids = p.kids.filter(k => k.visible && k.w > 8 && k.h > 8 && !isShadow(k));
        const rows = {};
        kids.forEach(k => { const key = [px(k[o] / 2), px(k.w / 2), px(k.h / 2), k.n.class].join(); (rows[key] = rows[key] || []).push(k); });
        for (const key in rows) {
          const r = rows[key].sort((a, b) => a[at] - b[at]); if (r.length < 3) continue;
          const g = r.slice(1).map((k, j) => k[at] - r[j][at] - r[j][size]).filter(v => v > -1);
          if (g.length > 1 && Math.max(...g) - Math.min(...g) > 1.5) add("look", "gap", p, `the gaps between ${r[0].n.name} and its row are uneven: ${g.map(v => v.toFixed(0)).join(", ")} px`);
        }
      }
    } else if (H === 1080 && p.kids.filter(k => k.visible).length > 1) {
      const pad = p.list ? prop(p.list, "Padding") : null; let g = pad ? pad[0] * (prop(p.list, "FillDirection") === "Horizontal" ? p.w : p.h) + pad[1] * p.s : prop(p.grid, "CellPadding")[0] * p.w + prop(p.grid, "CellPadding")[1] * p.s;
      if (doc.fit) g /= p.s; // a window drawn in its own pixels is judged in those
      const near = scale.reduce((a, v) => Math.abs(v - g) < Math.abs(a - g) ? v : a, 0);
      if (Math.abs(near - g) > 1) add("look", "gap", p, `its ${g.toFixed(1)} px gap is off the scale, ${near} is the nearest step`);
    }
  }

  // Faint text, measured on the picture itself with the letters left out.
  const bare = canvas(W, H).getContext("2d", { willReadFrequently: true });
  opt.under(bare, W, H); window.UILab.draw(bare, top, { noText: true });
  const D = bare.getImageData(0, 0, W, H).data;
  for (const i of texts) {
    if (isShadow(i.b) || i.turned || !shown(i)) continue;
    const c = cross(i.ink, i.clip), x0 = Math.max(0, px(c.x)), y0 = Math.max(0, px(c.y)), x1 = Math.min(W, px(c.x + c.w)), y1 = Math.min(H, px(c.y + c.h));
    let col = rgb(i.b.text.lines[0].bits[0] ? i.b.text.lines[0].bits[0].r.color : prop(i.b.n, "TextColor3"));
    if (i.b.gradient) { const g = prop(i.b.gradient, "Color"), m = rgb(g[g.length >> 1][1]); col = col.map((v, k) => v * m[k] / 255); }
    const edge = i.b.strokes.find(s => prop(s, "ApplyStrokeMode") !== "Border" && prop(s, "Transparency") < .5 && thick(s, i.b, true) >= Math.max(.8, i.b.text.size * .035));
    let r = 0, g = 0, b = 0, n = 0;
    for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) { const k = (y * W + x) * 4; r += D[k]; g += D[k + 1]; b += D[k + 2]; n++; }
    if (!n) continue;
    const back = [r / n, g / n, b / n], fade = 1 - prop(i.b.n, "TextTransparency");
    const front = col.map((v, k) => v * fade + back[k] * (1 - fade));
    const least = i.b.text.size >= 24 ? 3 : 4.5;
    const best = Math.max(contrast(front, back), edge ? contrast(front, rgb(prop(edge, "Color"))) : 0);
    if (best < least) add("fault", "faint", i.b, `"${words(i.b).slice(0, 28)}" has ${best.toFixed(1)}:1 contrast, under ${least}:1`);
  }
  const order = { fault: 0, look: 1 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
};
})();
