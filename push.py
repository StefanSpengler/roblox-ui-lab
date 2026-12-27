"""Turns a screen's JSON into Luau that builds the same instances. Only writes a file: running it in Studio is a separate, deliberate step."""
import json
import os
import re

import docs


def classes():
    with open(os.path.join(docs.HERE, "classes.json"), encoding="utf-8") as f:
        return json.load(f)["classes"]


def num(v):
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        raise SystemExit(f"push: {v!r} should be a number")
    if abs(v) >= 1e9:
        return "math.huge" if v > 0 else "-math.huge"
    return f"{v:.5f}".rstrip("0").rstrip(".") if isinstance(v, float) else str(v)


def text(v):
    out = json.dumps(v, ensure_ascii=False)  # JSON and Luau agree on quotes, backslashes and \n
    return re.sub(r"\\u([0-9a-fA-F]{4})", lambda m: "\\u{" + m.group(1) + "}", out)


def color(v):
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", str(v)):
        raise SystemExit(f"push: {v!r} is not a colour like #ff8800")
    return f'Color3.fromHex("{v}")'


def font(v):
    if not re.fullmatch(r"[\w ]+", str(v)):
        raise SystemExit(f"push: {v!r} is not a font like Montserrat Bold")
    words = v.split(" ")
    italic = words[-1] == "Italic"
    words = words[:-1] if italic else words
    return f'Font.new("rbxasset://fonts/families/{" ".join(words[:-1])}.json", Enum.FontWeight.{words[-1]}{", Enum.FontStyle.Italic" if italic else ""})'


def asset_of(path):
    """The Roblox id of a picture in the art folder, from art/assets.json."""
    found = docs.asset_ids().get(os.path.splitext(path)[0].replace("\\", "/"))
    return f"rbxassetid://{found}" if found else None


def value(kind, enum, v):
    if kind == "UDim2":
        return "UDim2.fromScale({}, {})".format(num(v[0]), num(v[2])) if v[1] == 0 == v[3] else \
            "UDim2.fromOffset({}, {})".format(num(v[1]), num(v[3])) if v[0] == 0 == v[2] else f"UDim2.new({', '.join(map(num, v))})"
    if kind in ("UDim", "Vector2", "Rect"):
        return f"{kind}.new({', '.join(map(num, v))})"
    if kind == "Color3":
        return color(v)
    if kind == "EnumItem":
        if not re.fullmatch(r"\w+", str(v)):
            raise SystemExit(f"push: {v!r} is not a choice of {enum}")
        return f"Enum.{enum}.{v}"
    if kind == "Font":
        return font(v)
    if kind == "ColorSequence":
        return "ColorSequence.new({ " + ", ".join(f"ColorSequenceKeypoint.new({num(t)}, {color(c)})" for t, c in v) + " })"
    if kind == "NumberSequence":
        return "NumberSequence.new({ " + ", ".join(f"NumberSequenceKeypoint.new({num(t)}, {num(c)})" for t, c in v) + " })"
    if kind == "boolean":
        return "true" if v else "false"
    if kind == "number":
        return num(v)
    return text(v)


def luau(name, doc):
    known, notes, lines = classes(), [], []
    root = doc["root"]

    def write(node, depth, path):
        pad = "\t" * depth
        info = known.get(node["class"])
        if not info:
            raise SystemExit(f"push: {path} is a {node['class']}, which the lab doesn't know")
        props = {}
        for key, v in node.get("props", {}).items():
            if key not in info["types"]:
                raise SystemExit(f"push: {node['class']} has no property {key} ({path})")
            if key in docs.IMAGE_PROPS and v and "://" not in v:
                found = asset_of(v)
                if not found:
                    notes.append(f"{path}: {v} is not on Roblox yet, upload it and set {key}")
                    continue
                v = found
            if v != info["defaults"][key]:
                props[key] = value(info["types"][key], (info["enums"] or {}).get(key) if isinstance(info["enums"], dict) else None, v)
        order = sorted(props, key=lambda k: (k not in ("Position", "Size", "AnchorPoint"), k))
        body = ", ".join(f"{k} = {props[k]}" for k in order)
        kids = node.get("children", [])
        head = f'{pad}make("{node["class"]}", {text(node["name"])}, {{{" " + body + " " if body else ""}}}'
        if not kids:
            lines.append(head + ")")
            return
        lines.append(head + ", {")
        for child in kids:
            write(child, depth + 1, f"{path}/{child['name']}")
            lines[-1] += ","
        lines.append(pad + "})")

    if root["class"] not in ("ScreenGui", "BillboardGui", "SurfaceGui"):
        root = {"class": "ScreenGui", "name": name, "props": {"ZIndexBehavior": "Sibling", "ResetOnSpawn": False}, "children": [root]}
    new = re.sub(r"\W+", "", name) + "Lab"
    root = dict(root, name=new, props=dict(root.get("props", {})))
    root["props"].pop("Enabled", None)
    write(root, 1, new)
    name = re.sub(r"\s+", " ", name)
    todo = "".join("-- TODO " + re.sub(r"\s+", " ", n) + "\n" for n in notes)
    return f"""-- {name}, built by Roblox UI Lab (ui.py push). Change the design there, not here.
-- Makes a new, switched-off screen called {new} in StarterGui and touches nothing else. Scripts are not included.
{todo}
local StarterGui = game:GetService("StarterGui")

local function make(class: string, name: string, props: {{ [string]: any }}, children: {{ Instance }}?): Instance
	local made: any = Instance.new(class)
	made.Name = name
	for key, value in props do
		made[key] = value
	end
	for _, child in children or {{}} do
		child.Parent = made
	end
	return made
end

if StarterGui:FindFirstChild("{new}") then
	error("StarterGui already has a {new}: rename or remove it first")
end

local screen: any =
{chr(10).join(lines)}
screen.Enabled = false
screen.Parent = StarterGui
return screen:GetFullName()
""", notes
