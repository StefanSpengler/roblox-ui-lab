"""UI lab: design Roblox screens without opening Studio.

    ui.py shot <name>... [--size pc,hd,phone] [--state S] [--bg blur|game|grey|none|#hex] [--scale 2] [--at Piece/Path]
    ui.py compare <before> <after> [--size pc]      both pictures side by side in one sheet
    ui.py check <name>... [--size hd,phone]  faults, with the piece named
    ui.py edit [name]                        the editor in the browser (127.0.0.1 only)
    ui.py push <name> [--to file.luau]       writes Luau that builds the screen (never runs it)
    ui.py kit                                the ready-made pieces, with a picture
    ui.py new <name> [--from NAME]           a new screen from the kit window, or a copy
    ui.py list

Screens are plain JSON in screens/. Your pictures go in art/. What it makes lands in output/.
"""
import argparse
import base64
import io
import json
import os
import re
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import docs  # noqa: E402

HERE = docs.HERE
OUT = os.path.join(HERE, "output")
# safe: what the notch and home bar take on the left, top, right and bottom. bar: Roblox's own top bar.
SIZES = {
    "pc": {"w": 1280, "h": 720, "bar": 58},
    "hd": {"w": 1920, "h": 1080, "bar": 58},
    "phone": {"w": 844, "h": 390, "bar": 58, "safe": [47, 0, 47, 21], "touch": True},
    "small": {"w": 667, "h": 375, "bar": 58, "touch": True},
    "tablet": {"w": 1180, "h": 820, "bar": 58, "safe": [0, 0, 0, 20], "touch": True},
}


def device(name):
    if name in SIZES:
        return dict(SIZES[name], name=name)
    found = re.fullmatch(r"(\d+)x(\d+)", name)
    if not found:
        raise SystemExit(f"no size called {name} (have {', '.join(SIZES)}, or WIDTHxHEIGHT)")
    w, h = int(found.group(1)), int(found.group(2))
    return {"w": w, "h": h, "bar": 58, "touch": min(w, h) < 500, "name": name}


class Lab:
    """A hidden Chrome with the engine loaded."""

    def __enter__(self):
        import server
        from playwright.sync_api import sync_playwright
        self.server, self.url = server.start()
        self.play = sync_playwright().start()
        try:
            self.browser = self.play.chromium.launch(channel="chrome", args=["--disable-gpu"])
        except Exception:
            self.browser = self.play.chromium.launch(channel="msedge", args=["--disable-gpu"])
        self.page = self.browser.new_page()
        self.errors = []
        self.page.on("pageerror", lambda e: self.errors.append(str(e)))
        self.page.goto(self.url + "/page.html")
        self.page.wait_for_function("window.ready")
        return self

    def run(self, **job):
        return self.page.evaluate("job => run(job)", job)

    def __exit__(self, *_):
        self.browser.close()
        self.play.stop()
        self.server.shutdown()


def warn(lost, name):
    if lost["pictures"]:
        print(f"  {name}: {len(lost['pictures'])} pictures missing (drawn as a pink cross): {', '.join(sorted(lost['pictures'])[:4])}")
    if lost["faces"]:
        print(f"  {name}: the nearest weight stands in for {', '.join(lost['faces'])}")


def shot(args):
    from PIL import Image
    os.makedirs(args.out, exist_ok=True)
    begin = time.time()
    with Lab() as lab:
        for name in args.names:
            doc = docs.load(name)
            for size in args.size.split(","):
                job = dict(doc=doc, device=device(size), state=args.state, bg=backdrop(args.bg), scale=args.scale)
                if args.at:
                    job["crop"] = around(lab, job, args.at)
                got = lab.run(**job)
                tail = ("-" + args.state if args.state else "") + ("-" + re.sub(r"\W+", "_", args.at) if args.at else "")
                file = os.path.join(args.out, f"{re.sub(r'[^A-Za-z0-9_.-]+', '_', os.path.basename(name))}-{size}{tail}.png")
                Image.open(io.BytesIO(base64.b64decode(got["png"]))).convert("RGB").save(file)
                print(file)
            warn(got["lost"], name)
        report(lab)
    print(f"{time.time() - begin:.1f} seconds")


def around(lab, job, path):
    spot = lab.page.evaluate("""async ([job, path]) => { await UILab.load(job.doc); const t = UILab.layout(job.doc, job.device, job.state);
        const b = Object.values(t.byPath).find(b => b.label === path); return b && [b.x - 12, b.y - 12, b.w + 24, b.h + 24]; }""", [job, path])
    if not spot:
        raise SystemExit(f'nothing called "{path}" on this screen')
    return [round(v) for v in spot]


def backdrop(kind):
    return "#60646c" if kind == "grey" else kind


def report(lab):
    if lab.errors:
        raise SystemExit("the page broke: " + "; ".join(lab.errors[:3]))


def compare(args):
    from PIL import Image, ImageDraw, ImageFont
    import fonts
    os.makedirs(args.out, exist_ok=True)
    rows = []
    with Lab() as lab:
        sizes = args.size.split(",")
        for size in sizes:
            pair = []
            for name in (args.before, args.after):
                if re.search(r"\.(png|jpe?g|webp)$", name, re.I):
                    pair.append(Image.open(name).convert("RGB"))
                else:
                    got = lab.run(doc=docs.load(name), device=device(size), state=args.state, bg=backdrop(args.bg))
                    pair.append(Image.open(io.BytesIO(base64.b64decode(got["png"]))).convert("RGB"))
            tall = max(i.height for i in pair)
            rows.append([i if i.height == tall else i.resize((round(i.width * tall / i.height), tall), Image.LANCZOS) for i in pair])
        report(lab)
    font = ImageFont.truetype(fonts.find("Montserrat Bold")["file"], 26)
    gap, head = 20, 52
    sheet = Image.new("RGB", (max(r[0].width + r[1].width for r in rows) + 3 * gap, sum(r[0].height + head + gap for r in rows)), "#17181b")
    pen, y = ImageDraw.Draw(sheet), 0
    for size, row in zip(sizes, rows):
        x = gap
        for word, image in zip(("Before", "After"), row):
            pen.text((x, y + 12), f"{word}, {size}" if len(rows) > 1 else word, font=font, fill="#ffffff")
            sheet.paste(image, (x, y + head))
            x += image.width + gap
        y += head + row[0].height + gap
    file = os.path.join(args.out, f"{os.path.splitext(os.path.basename(args.before))[0]}-vs-{os.path.splitext(os.path.basename(args.after))[0]}.png")
    sheet.save(file)
    print(file)


def check(args):
    """Every state of every screen at every size, like clicking through it all."""
    begin, total, looks = time.time(), 0, 0
    with Lab() as lab:
        for name in args.names:
            doc = docs.load(name)
            for state in [None, *doc.get("states", {})]:
                for size in args.size.split(","):
                    got = lab.run(doc=doc, device=device(size), state=state, bg=backdrop("blur"), check=True, picture=False, rules=docs.rules())
                    faults = [f for f in got["faults"] if f["level"] == "fault"]
                    look = [f for f in got["faults"] if f["level"] == "look"]
                    total += len(faults)
                    looks += len(look)
                    print(f"{name}{', ' + state if state else ''}, {size}: {len(faults)} faults, {len(look)} to look at")
                    for level, rows in (("fault", faults), ("look ", look)):
                        show_faults(level, rows, args.all)
            warn(got["lost"], name)
        report(lab)
    print(f"{total} faults, {looks} to look at, {time.time() - begin:.1f} seconds")
    return 1 if total else 0


def show_faults(level, rows, every):
    """The same fault on every row of a list is said once, with a count."""
    groups = {}
    for f in rows:
        key = {"overlap": f["msg"].split(" (")[0], "touch": f["msg"]}.get(f["rule"], f["name"])
        key = (f["rule"], key)
        groups.setdefault(key, []).append(f)
    for same in groups.values():
        for f in same if every else same[:1]:
            more = f" (and {len(same) - 1} more like it)" if len(same) > 1 and not every else ""
            print(f"  {level} {f['path']}: {f['msg']}{more}")


def push(args):
    import push as writer
    code, notes = writer.luau(args.name, docs.load(args.name))
    file = args.to or os.path.join(OUT, re.sub(r"\W+", "", args.name) + ".luau")
    os.makedirs(os.path.dirname(os.path.abspath(file)), exist_ok=True)
    with open(file, "w", encoding="utf-8", newline="\n") as f:
        f.write(code)
    print(f"{file} ({code.count(chr(10))} lines, not run)")
    for note in notes:
        print("  needs you: " + note)


def edit(args):
    import server
    import webbrowser
    name = args.name[0] if isinstance(args.name, list) else args.name
    if name:
        docs.load(name)
    try:
        _, url = server.start(args.port)
    except OSError:
        url = f"http://127.0.0.1:{args.port}"
        print("the editor is already running")
        webbrowser.open(f"{url}/#{name or ''}")
        return
    print(f"{url}/#{name or ''}  (stop it with Ctrl+C, or: taskkill /PID {os.getpid()} /F)", flush=True)
    if not args.quiet:
        webbrowser.open(f"{url}/#{name or ''}")
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        pass


def new(args):
    if not re.fullmatch(r"[A-Za-z][\w-]*(\.[B-Z])?", args.name):
        raise SystemExit("new: use letters, numbers and _ in the name (Quests, or Quests.B for a variant)")
    if os.path.exists(docs.path_of(args.name)):
        raise SystemExit(f"{args.name} already exists")
    with open(docs.path_of(args.copy) if args.copy else os.path.join(HERE, "starter.json"), encoding="utf-8") as f:
        doc = json.load(f)
    doc["name"] = args.name
    if not args.copy:
        doc["root"]["name"] = args.name
    print(docs.save(args.name, doc))


def kit(args):
    """Prints every piece with its options, and draws them all in one picture."""
    from PIL import Image
    pieces, boxes, y = docs.kit(), [], 24
    for name, piece in pieces.items():
        options = "; ".join(f"{k}: {'|'.join(v) if isinstance(v, dict) else 'any'}" for k, v in piece.get("options", {}).items())
        print(f"{name}: {piece['about']}" + (f"\n    {options}" if options else ""))
        if name in ("Window", "Dim"):
            continue
        colors = piece.get("options", {}).get("color")
        x, tall = 220, 0
        for color in colors if isinstance(colors, dict) else [None]:
            size = piece["node"]["props"]["Size"]
            w, h = size[1] or 600, size[3]
            node = {"use": name, "props": {"Position": [0, x, 0, y], "AnchorPoint": [0, 0], "Size": [0, 460 if name == "Header" else w, 0, h]}}
            if color:
                node["color"] = color
            if "icon" in piece.get("options", {}):
                node["icon"] = "art/icons/star.png"
            boxes.append(node)
            x, tall = x + (460 if name == "Header" else w) + 20, max(tall, h)
            if x > 1500 and color != list(colors or [None])[-1]:
                x, y = 220, y + h + 16
        boxes.append({"use": "Label", "text": name, "props": {"Position": [0, 24, 0, y + tall / 2 - 17]}})
        y += tall + 24
    sheet = {"root": {"class": "ScreenGui", "name": "Kit", "props": {"ZIndexBehavior": "Sibling"}, "children": boxes}}
    sheet["root"] = docs.expand(sheet["root"], pieces, "kit")
    os.makedirs(OUT, exist_ok=True)
    with Lab() as lab:
        got = lab.run(doc=sheet, device={"w": 1760, "h": round(y), "plain": True}, bg="#1a1f33")
        report(lab)
    file = os.path.join(OUT, "kit.png")
    Image.open(io.BytesIO(base64.b64decode(got["png"]))).convert("RGB").save(file)
    print(file)


def main():
    ask = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ask.add_subparsers(dest="job", required=True)

    def job(name, run, *names, **options):
        p = sub.add_parser(name)
        for n in names:
            p.add_argument(n if not n.endswith(("*", "+", "?")) else n[:-1], **({"nargs": n[-1]} if n.endswith(("*", "+", "?")) else {}))
        for key, value in options.items():
            p.add_argument("--" + key, default=value, type=type(value) if value is not None else str)
        p.set_defaults(run=run)
        return p
    job("shot", shot, "names+", size="pc", state=None, bg="blur", scale=1.0, at=None, out=OUT)
    job("compare", compare, "before", "after", size="pc", state=None, bg="blur", out=OUT)
    job("check", check, "names+", size="hd,phone").add_argument("--all", action="store_true", help="every single one, not grouped")
    job("push", push, "name", to=None)
    p = job("edit", edit, "name?", port=8737)
    p.add_argument("--quiet", action="store_true", help="don't open the browser")
    p = job("new", new, "name")
    p.add_argument("--from", dest="copy")
    job("kit", kit)
    job("list", lambda a: print("\n".join(docs.listing())))
    args = ask.parse_args()
    sys.exit(args.run(args) or 0)


if __name__ == "__main__":
    main()
