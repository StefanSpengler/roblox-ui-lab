"""Finds the fonts Roblox itself draws with, on this PC.

Plain fonts sit in the installed Roblox. Some weights (Montserrat ExtraBold, for one) are only
in Roblox's download cache, which gets emptied now and then, so those are kept in %LOCALAPPDATA%/ui-lab/fonts,
never in this folder.
"""
import glob
import json
import os
import re
import struct

LOCAL = os.environ.get("LOCALAPPDATA", "")
KEEP = os.path.join(LOCAL, "ui-lab", "fonts")
SFNT = re.compile(rb"(?:\x00\x01\x00\x00|OTTO)\x00[\x05-\x28]..\x00.\x00.(?:DSIG|GDEF|GPOS|GSUB|OS/2|BASE|CFF |FFTM|avar|HVAR|STAT|MVAR)", re.S)
WEIGHTS = {"Thin": 100, "ExtraLight": 200, "Light": 300, "Regular": 400, "Medium": 500, "SemiBold": 600, "Bold": 700, "ExtraBold": 800, "Heavy": 900}


def _content():
    found = [d for d in glob.glob(LOCAL + "/Roblox/Versions/*/content/fonts") if os.path.exists(d + "/families/SourceSansPro.json") and os.path.exists(d + "/families/Montserrat.json")]
    if not found:
        raise SystemExit("fonts: no installed Roblox found. The lab draws with Roblox's own fonts, so install Roblox Studio first (Windows only).")
    return max(found, key=os.path.getmtime)


def _tables(data):
    count = struct.unpack(">H", data[4:6])[0]
    return {data[12 + 16 * i:16 + 16 * i]: struct.unpack(">II", data[20 + 16 * i:28 + 16 * i]) for i in range(count)}


def _postscript(data):
    start, _ = _tables(data)[b"name"]
    _, count, strings = struct.unpack(">HHH", data[start:start + 6])
    for i in range(count):
        platform, _, _, name, size, at = struct.unpack(">6H", data[start + 6 + 12 * i:start + 18 + 12 * i])
        if name == 6:
            raw = data[start + strings + at:start + strings + at + size]
            return raw.decode("utf-16-be" if platform in (0, 3) else "latin1", "ignore")
    return ""


def _scan_cache():
    """Every font in Roblox's download cache, copied out under its own name."""
    os.makedirs(KEEP, exist_ok=True)
    for folder, _, files in os.walk(LOCAL + "/Roblox/rbx-storage"):
        for name in files:
            path = os.path.join(folder, name)
            try:
                if not 20000 < os.path.getsize(path) < 3000000:
                    continue
                with open(path, "rb") as f:
                    found = SFNT.search(f.read(3000))
                    if not found:
                        continue
                    f.seek(found.start())
                    data = f.read()
                title = re.sub(r"[^\w-]", "", _postscript(data))
            except (OSError, KeyError, struct.error, IndexError):
                continue
            if title:
                with open(os.path.join(KEEP, title + ".ttf"), "wb") as f:
                    f.write(data)
    with open(os.path.join(KEEP, "scanned"), "w") as f:
        f.write("ok")


def find(face, log=print):
    """face is "Montserrat ExtraBold" or "Montserrat Bold Italic". Gives {file, line, exact}."""
    words = face.split(" ")
    italic = words[-1] == "Italic"
    if italic:
        words.pop()
    weight = WEIGHTS.get(words[-1], 400)
    family = " ".join(words[:-1]) if words[-1] in WEIGHTS else " ".join(words)
    content = _content()
    listing = os.path.join(content, "families", family + ".json")
    if not os.path.exists(listing):
        listing = os.path.join(content, "families", "SourceSansPro.json")
    with open(listing, encoding="utf-8") as f:
        faces = json.load(f)["faces"]
    faces.sort(key=lambda a: (abs(a["weight"] - weight), (a["style"] == "italic") != italic))
    for one in faces:
        asset = one["assetId"]
        if asset.startswith("rbxasset://"):
            path = os.path.join(os.path.dirname(content), asset[len("rbxasset://"):])
        else:
            title = family.replace(" ", "") + "-" + one["name"].replace(" ", "")
            path = os.path.join(KEEP, title + ".ttf")
            if not os.path.exists(path) and not os.path.exists(os.path.join(KEEP, "scanned")):
                log("fonts: looking through Roblox's download cache once (up to 2 minutes)")
                _scan_cache()
        if os.path.exists(path):
            with open(path, "rb") as f:
                data = f.read()
            at, _ = _tables(data)[b"hhea"]
            up, down, gap = struct.unpack(">hhh", data[at + 4:at + 10])
            em = struct.unpack(">H", data[_tables(data)[b"head"][0] + 18:_tables(data)[b"head"][0] + 20])[0]
            exact = one["weight"] == weight and (one["style"] == "italic") == italic
            return {"file": path, "up": up / em, "down": -down / em, "gap": gap / em, "exact": exact}
    raise SystemExit("fonts: nothing usable for " + face)


if __name__ == "__main__":
    for name in ("Montserrat ExtraBold", "Montserrat Bold", "Montserrat Heavy", "BuilderSans Bold", "FredokaOne Regular", "LegacyArial Regular"):
        print(name, find(name))
