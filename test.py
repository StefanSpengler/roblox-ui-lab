"""Checks the lab itself: layout rules, the kit, the Luau it writes, the server's locks and every editor action.

    python test.py        (about 10 seconds, works on a throwaway folder)
"""
import copy
import glob
import http.client
import json
import os
import shutil
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import docs  # noqa: E402
import push  # noqa: E402
import ui  # noqa: E402

TEMP = tempfile.mkdtemp(prefix="ui-lab-")
docs.SCREENS = TEMP
results = []


def ok(name, good, note=""):
    results.append(good)
    print(("PASS  " if good else "FAIL  ") + name + (f"  ({note})" if note and not good else ""))


def gui(*children, **props):
    return {"root": {"class": "ScreenGui", "name": "T", "props": {"ZIndexBehavior": "Sibling", **props}, "children": list(children)}}


def box(name, size, children=(), cls="Frame", **props):
    return {"class": cls, "name": name, "props": {"Size": size, **props}, "children": list(children)}


def layout_tests(lab):
    def at(doc, path, w=1000, h=500):
        return [round(v, 2) for v in lab.run(doc=doc, device={"w": w, "h": h, "plain": True}, numbers=True, picture=False)["numbers"][path][:4]]
    half = {"class": "UIScale", "name": "S", "props": {"Scale": 0.5}}
    ok("anchor and share", at(gui(box("A", [.5, 0, 0, 100], AnchorPoint=[.5, .5], Position=[.5, 0, .5, 0])), "/0") == [250, 200, 500, 100])
    ok("UIScale shrinks what's inside", at(gui(box("A", [0, 200, 0, 100], [half, box("B", [.5, 10, 0, 20], Position=[0, 10, 0, 0])])), "/0/1") == [5, 0, 55, 10])
    ok("padding", at(gui(box("A", [0, 200, 0, 100], [{"class": "UIPadding", "name": "P", "props": {"PaddingLeft": [0, 20], "PaddingTop": [.1, 0]}}, box("B", [1, 0, 1, 0])])), "/0/1") == [20, 10, 180, 90])
    row = {"class": "UIListLayout", "name": "L", "props": {"FillDirection": "Horizontal", "HorizontalAlignment": "Center", "VerticalAlignment": "Center", "Padding": [0, 10], "SortOrder": "LayoutOrder"}}
    ok("list order, gap and centring", at(gui(box("A", [0, 200, 0, 100], [row, box("B", [0, 50, 0, 20], LayoutOrder=2), box("C", [0, 30, 0, 20], LayoutOrder=1)])), "/0/1") == [95, 40, 50, 20])
    grid = {"class": "UIGridLayout", "name": "G", "props": {"CellSize": [0, 40, 0, 40], "CellPadding": [0, 10, 0, 10], "SortOrder": "LayoutOrder"}}
    ok("grid wraps", at(gui(box("A", [0, 145, 0, 200], [grid, *[box(str(i), [0, 1, 0, 1]) for i in range(4)]])), "/0/4") == [0, 50, 40, 40])
    ok("aspect", at(gui(box("A", [0, 200, 0, 50], [{"class": "UIAspectRatioConstraint", "name": "R", "props": {"AspectRatio": 1}}])), "/0") == [0, 0, 50, 50])
    ok("grows round its children", at(gui(box("A", [0, 200, 0, 0], [dict(row, props={"Padding": [0, 5]}), box("B", [1, 0, 0, 30]), box("C", [1, 0, 0, 30])], AutomaticSize="Y")), "/0") == [0, 0, 200, 65])
    lines = lab.run(doc=gui({"class": "TextLabel", "name": "T", "props": {"Size": [0, 300, 0, 40], "Text": "Settings", "TextScaled": True, "FontFace": "Montserrat ExtraBold"}}), device={"w": 1000, "h": 500, "plain": True}, numbers=True, picture=False)["numbers"]["/0"]
    ok("scaled text fills its height", lines[6] == 40, lines)


def check_tests(lab):
    def faults(doc, size="phone"):
        got = lab.run(doc=doc, device=ui.device(size), check=True, picture=False, bg="#202020", rules=docs.rules())["faults"]
        return {f["rule"] for f in got if f["level"] == "fault"}
    label = dict(FontFace="Montserrat Bold", TextColor3="#ffffff", TextSize=24, BackgroundTransparency=1)

    def text(name, size, words, **more):
        return box(name, size, (), "TextLabel", Text=words, **{**label, **more})
    good = [text("Title", [0, 300, 0, 40], "All good", Position=[0, 100, 0, 100]), box("Go", [0, 120, 0, 60], (), "TextButton", Text="", Position=[0, 100, 0, 160])]
    ok("a clean screen has no faults", faults(gui(*good)) == set(), faults(gui(*good)))
    bad = {
        "text": box("Panel", [0, 90, 0, 40], [text("Long", [1, 0, 1, 0], "Far too long for this")], Position=[0, 200, 0, 100]),
        "small": text("Tiny", [0, 200, 0, 20], "tiny", TextSize=7, Position=[0, 100, 0, 100]),
        "touch": box("Dot", [0, 20, 0, 20], (), "TextButton", Text="", Position=[0, 100, 0, 100]),
        "faint": text("Grey", [0, 200, 0, 30], "faint", TextColor3="#333333", Position=[0, 100, 0, 100]),
        "screen": text("Off", [0, 200, 0, 30], "off the edge here", Position=[1, -60, 0, 100]),
        "overlap": box("Pile", [0, 300, 0, 60], [text("One", [1, 0, 0, 30], "First words"), text("Two", [1, 0, 0, 30], "Other words", Position=[0, 10, 0, 6])], BackgroundTransparency=1, Position=[0, 100, 0, 100]),
        "cut": box("Clip", [0, 90, 0, 60], [text("In", [0, 160, 0, 30], "Cut by its box", TextXAlignment="Left")], ClipsDescendants=True, Position=[0, 100, 0, 100]),
    }
    for rule, piece in bad.items():
        got = faults(gui(piece))
        ok(f"finds: {rule}", rule in got, got)


MOCK = """
local process, serde, fs = require("@lune/process"), require("@lune/serde"), require("@lune/fs")
local made
local function kind(name) return setmetatable({}, { __index = function(_, k) return function(...) return { [1] = name .. "." .. k, [2] = { ... } } end end }) end
local env = setmetatable({}, { __index = function(_, k)
	if k == "Enum" then return setmetatable({}, { __index = function(_, e) return setmetatable({}, { __index = function(_, i) return "Enum." .. e .. "." .. i end }) end }) end
	if k == "Instance" then return { new = function(c) local o = { class = c, props = {}, kids = {} } return setmetatable({}, { __index = function(_, key) if key == "raw" then return o end if key == "GetFullName" then return function() return "x" end end return o.props[key] end,
		__newindex = function(_, key, v) if key == "Parent" then if v.raw then table.insert(v.raw.kids, o) else made = o end else o.props[key] = v end end }) end } end
	if k == "game" then return { GetService = function() return { FindFirstChild = function() return nil end } end } end
	local real = ({ error = error, table = table, math = math })[k]
	return real or kind(k)
end })
local code = fs.readFile(process.args[1])
local run = require("@lune/luau").load(code, { environment = env, injectGlobals = false })
run()
local function show(v) if type(v) == "number" and math.abs(v) == math.huge then return "huge" end return v end
local function flat(o) local p = {} for k, v in o.props do p[k] = show(v) end local c = {} for i, k in o.kids do c[i] = flat(k) end return { class = o.class, props = p, kids = c } end
fs.writeFile(process.args[2], serde.encode("json", flat(made)))
"""


def push_tests():
    found = glob.glob(os.path.expanduser("~/.rokit/tool-storage/**/lune*.exe"), recursive=True)
    lune = found[-1] if found else shutil.which("lune")
    if not lune:
        print("SKIP  the written Luau was not run (no lune on this PC)")
        return
    script = os.path.join(TEMP, "mock.luau")
    with open(script, "w", encoding="utf-8") as f:
        f.write(MOCK)
    docs.asset_ids = lambda: {f"art/icons/{n}": i for i, n in enumerate(("star", "coin", "bolt", "heart"), 1)}
    for name in ["Kit test"]:
        doc = copy.deepcopy(STARTER)
        doc["root"] = docs.expand(doc["root"], docs.kit())
        code, notes = push.luau(name, doc)
        file, out = os.path.join(TEMP, "out.luau"), os.path.join(TEMP, "out.json")
        with open(file, "w", encoding="utf-8") as f:
            f.write(code)
        ran = subprocess.run([lune, "run", script, file, out], capture_output=True, text=True, timeout=60, cwd=TEMP)
        if ran.returncode:
            ok(f"{name}: the Luau runs", False, (ran.stderr or ran.stdout)[-400:])
            continue
        with open(out, encoding="utf-8") as f:
            made = json.load(f)
        wrong = []
        known = push.classes()

        def same(node, got, top=False):
            if node["class"] != got["class"] or len(node.get("children", [])) != len(got["kids"] or []):
                wrong.append(node["name"])
                return
            if not top and got["props"]["Name"] != node["name"]:
                wrong.append(node["name"] + " name")
            want = {k for k, v in node.get("props", {}).items() if v != known[node["class"]]["defaults"][k]} - {"Enabled"}
            have = set(got["props"]) - {"Name", "Enabled"}
            if want != have:
                wrong.append(f"{node['name']} {want ^ have}")
            for k in want & have:
                v = node["props"][k]
                if isinstance(v, (str, bool)) and known[node["class"]]["types"][k] in ("string", "boolean") and not (k in docs.IMAGE_PROPS and "://" not in v) and got["props"][k] != v:
                    wrong.append(f"{node['name']}.{k}")
                if known[node["class"]]["types"][k] in ("UDim2",) and sorted(abs(float(q)) for q in got["props"][k][1] if q) != sorted(abs(q) for q in v if q):
                    wrong.append(f"{node['name']}.{k}")
            for a, b in zip(node.get("children", []), got["kids"] or []):
                same(a, b)
        same(doc["root"], made, True)
        ok(f"{name}: the Luau builds the same {sum(1 for _ in docs.walk(doc['root']))} pieces", not wrong and not notes, (wrong or notes)[:4])


def hostile_tests():
    """A screen file from a stranger must not be able to slip its own code into the Luau."""
    bad = {"colour": {"BackgroundColor3": '#fff") evil() --'}, "font": {"FontFace": 'x", evil()) Bold'}, "choice": {"TextXAlignment": "Left, evil()"}, "number": {"TextSize": "1, evil()"}}
    for what, props in bad.items():
        try:
            push.luau("T", gui({"class": "TextLabel", "name": "T", "props": props}))
            ok(f"refuses code in a {what}", False)
        except SystemExit:
            ok(f"refuses code in a {what}", True)
    code, _ = push.luau("T\nevil()", gui({"class": "ImageLabel", "name": "a\nevil()", "props": {"Image": "art/none.png"}}))
    ok("a name can't start a new line of code", not any(line.strip().startswith("evil") for line in code.splitlines()))


def server_tests(url):
    port = int(url.rsplit(":", 1)[1])

    def ask(method, path, headers, body=None):
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        c.request(method, path, body, headers)
        return c.getresponse().status
    good = {"Host": f"127.0.0.1:{port}", "Origin": f"http://127.0.0.1:{port}"}
    ok("another site can't read it", ask("GET", "/screens", {"Host": "evil.example"}) == 403 and ask("GET", "/screens", {**good, "Origin": "https://evil.example"}) == 403)
    ok("another site can't save", ask("PUT", "/screen/x", {**good, "Origin": "https://evil.example"}, "{}") == 403)
    ok("a name can't leave the folder", ask("PUT", "/screen/..%2F..%2Fx", good, '{"doc": {}}') == 400)
    ok("no other files", ask("GET", "/screen/C%3A%5Cx.json", good) == 400)
    ok("pictures only from the art folder", ask("GET", "/picture?uri=../../../../Windows/win.ini", good) == 404)


def editor_tests(lab):
    docs.save("Demo", json.loads(json.dumps(STARTER)))
    page = lab.browser.new_page(viewport={"width": 1680, "height": 950})
    broke = []
    page.on("pageerror", lambda e: broke.append(str(e)))
    page.goto(lab.url + "/#Demo")
    page.wait_for_function("window.editorReady")
    page.wait_for_timeout(200)

    def spot(path):
        return page.evaluate("""p => { const b = Object.values(board().top.byPath).find(b => b.label === p), r = board().c.getBoundingClientRect(), z = zoom();
            return b && [r.left + (b.x + b.w / 2) * z, r.top + (b.y + b.h / 2) * z, b.x, b.y, b.w, b.h, z]; }""", path)
    picked = lambda: page.evaluate("S.sel && boxOf(S.sel) && boxOf(S.sel).label")  # noqa: E731
    inner = "Window/Body/Content/"
    title = "Window/Header/Heading/Title"
    page.mouse.click(*spot(title)[:2])
    ok("click selects", picked() == title, picked())
    page.fill("#right textarea", "Changed")
    page.wait_for_timeout(80)
    ok("text changes", page.evaluate("S.sel.props.Text") == "Changed")
    page.click("#undo")
    ok("undo", page.evaluate("JSON.stringify(doc())").count("Changed") == 0)
    page.click("#redo")
    ok("redo", page.evaluate("JSON.stringify(doc())").count("Changed") == 1)
    head = "Window/Header"
    page.evaluate("p => pickRaw(Object.values(board().top.byPath).find(b => b.label === p).raw)", head + "/Close")
    a = spot(head + "/Close")
    page.mouse.move(*a[:2])
    page.mouse.down()
    page.mouse.move(a[0] - 60, a[1] + 1, steps=4)
    page.keyboard.down("Alt")
    page.mouse.move(a[0] - 100, a[1], steps=4)
    page.keyboard.up("Alt")
    page.mouse.up()
    b = spot(head + "/Close")
    ok("drag moves it with the mouse", abs((a[2] - b[2]) * a[6] - 100) < 2, [a, b])
    page.locator("#stage").focus()
    page.keyboard.press("ArrowRight")
    page.keyboard.press("Shift+ArrowDown")
    page.wait_for_timeout(60)
    c = spot(head + "/Close")
    ok("arrows nudge by 1 and 10", abs(c[2] - b[2] - 1) < .05 and abs(c[3] - b[3] - 10) < .05, [b, c])
    grip = page.locator(".grip").last.bounding_box()
    page.mouse.move(grip["x"] + 5, grip["y"] + 5)
    page.mouse.down()
    page.mouse.move(grip["x"] + 45, grip["y"] + 25, steps=4)
    page.mouse.up()
    d = spot(head + "/Close")
    ok("a corner resizes and the other corner stays", abs((d[4] - c[4]) * c[6] - 40) < 2 and abs(d[2] - c[2]) < .1, [c, d])
    e, f = spot(inner + "Tiles/Tile"), spot(inner + "Tiles/Tile[3]")
    page.evaluate("p => pickRaw(Object.values(board().top.byPath).find(b => b.label === p).raw)", inner + "Tiles/Tile")
    page.mouse.move(*e[:2])
    page.mouse.down()
    page.mouse.move(*f[:2], steps=6)
    page.mouse.up()
    ok("dragging in a list changes the order", spot(inner + "Tiles/Tile")[2] > e[2] + 100)
    page.evaluate("p => pickRaw(Object.values(board().top.byPath).find(b => b.label === p).raw)", inner + "Spins/Right/Button")
    many = page.evaluate("Object.keys(board().top.byPath).length")
    page.locator("#stage").focus()
    page.keyboard.press("Control+d")
    page.wait_for_timeout(60)
    more = page.evaluate("Object.keys(board().top.byPath).length")
    page.keyboard.press("Delete")
    page.wait_for_timeout(60)
    ok("duplicate and delete", more > many and page.evaluate("Object.keys(board().top.byPath).length") == many)
    page.click("#tabPieces")
    page.click("[aria-label='Add Button']")
    page.wait_for_timeout(250)
    ok("adds a kit piece", page.evaluate("Object.keys(board().top.byPath).length") > many and page.evaluate("S.sel.name") == "Button")
    page.keyboard.press("Control+s")
    page.wait_for_function("!dirty(S.name)")
    ok("save writes the file", "Changed" in open(docs.path_of("Demo"), encoding="utf-8").read())
    outside = docs.load("Demo")
    outside["states"] = {"Closed": {"hide": ["Window"]}}
    docs.find(outside["root"], head + "/Close")["goto"] = "Closed"
    docs.save("Demo", outside)
    page.wait_for_function("doc().states", timeout=6000)
    ok("a change on disk shows up by itself", True)
    page.click("#modeTry")
    page.mouse.click(*spot(head + "/Close")[:2])
    page.wait_for_timeout(80)
    ok("Try mode follows a button", page.evaluate("S.state") == "Closed")
    page.click("#modeEdit")
    page.select_option("#state", "")
    page.click("#addVariant")
    page.wait_for_function("S.name === 'Demo.B'")
    page.click("#side")
    page.wait_for_timeout(200)
    ok("variants side by side", page.locator(".board canvas").count() == 2)
    for one in ("Full HD", "Phone", "Tablet", "Computer"):
        page.click(f"#devices >> text='{one}'")
    page.click("#checkNow")
    ok("check lists faults", page.locator("#faults").is_visible())
    ok("no errors in the page", not broke, broke[:2])
    if "--picture" in sys.argv:
        page.screenshot(path=sys.argv[sys.argv.index("--picture") + 1])
    page.close()


with open(os.path.join(docs.HERE, "starter.json"), encoding="utf-8") as handle:
    STARTER = json.load(handle)
try:
    push_tests()
    hostile_tests()
    with ui.Lab() as shared_lab:
        layout_tests(shared_lab)
        check_tests(shared_lab)
        server_tests(shared_lab.url)
        editor_tests(shared_lab)
        ok("no errors in the engine", not shared_lab.errors, shared_lab.errors)
finally:
    shutil.rmtree(TEMP, ignore_errors=True)
print(f"{sum(results)} of {len(results)} passed")
sys.exit(0 if all(results) else 1)
