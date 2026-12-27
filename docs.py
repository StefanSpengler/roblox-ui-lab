"""Screens and kit pieces on disk: finding, reading, writing, and unfolding "use" pieces into real ones."""
import copy
import json
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
SCREENS = os.path.join(HERE, "screens")
KIT = os.path.join(HERE, "kit")
ART = os.path.join(HERE, "art")
IMAGE_PROPS = ("Image", "HoverImage", "PressedImage")


def _text(value, depth=0):
    """JSON a person can read: one short line per property list, children indented."""
    pad = "  " * depth
    if isinstance(value, dict) and value and ("children" in value or "root" in value or depth == 0):
        rows = [f'{pad}  {json.dumps(k)}: {_text(v, depth + 1).lstrip()}' for k, v in value.items()]
        return pad + "{\n" + ",\n".join(rows) + "\n" + pad + "}"
    if isinstance(value, list) and value and isinstance(value[0], dict):
        return pad + "[\n" + ",\n".join(_text(v, depth + 1) for v in value) + "\n" + pad + "]"
    return pad + json.dumps(value, ensure_ascii=False)


def path_of(name):
    if name.endswith(".json") and os.path.exists(name):
        return os.path.abspath(name)
    return os.path.join(SCREENS, name + ".json")


def listing():
    os.makedirs(SCREENS, exist_ok=True)
    return sorted(f[:-5] for f in os.listdir(SCREENS) if f.endswith(".json"))


def stamp(name):
    path = path_of(name)
    return str(os.stat(path).st_mtime_ns) if os.path.exists(path) else ""


def save(name, doc):
    os.makedirs(SCREENS, exist_ok=True)
    path = path_of(name)
    with open(path + ".new", "w", encoding="utf-8", newline="\n") as f:
        f.write(_text(doc) + "\n")
    os.replace(path + ".new", path)
    return path


def rules():
    with open(os.path.join(HERE, "rules.json"), encoding="utf-8") as f:
        return json.load(f)


def kit():
    """Every kit piece by name: {about, node, options}."""
    out = {}
    if os.path.isdir(KIT):
        for name in sorted(os.listdir(KIT)):
            if name.endswith(".json"):
                with open(os.path.join(KIT, name), encoding="utf-8") as f:
                    out[name[:-5]] = json.load(f)
    return out


def find(node, path):
    """The piece at "Header/Title" inside node ("" is node itself)."""
    for part in [p for p in path.split("/") if p]:
        found = re.fullmatch(r"(.*?)(?:\[(\d+)\])?", part)
        same = [c for c in node.get("children", []) if c["name"] == found.group(1)]
        at = int(found.group(2) or 1) - 1
        if at >= len(same):
            return None
        node = same[at]
    return node


def _change(node, changes, where):
    for key, value in changes.items():
        path, _, prop = key.rpartition(".")
        target = find(node, path)
        if target is None:
            raise SystemExit(f'{where}: nothing called "{path}" to set {prop} on')
        target.setdefault("props", {})[prop] = value


def expand(node, pieces, where="screen", deep=0):
    if deep > 12:
        raise SystemExit(f"{where}: kit pieces use each other in a circle")
    if "use" in node:
        piece = pieces.get(node["use"])
        if not piece:
            raise SystemExit(f'{where}: no kit piece called "{node["use"]}" (have {", ".join(pieces)})')
        made = copy.deepcopy(piece["node"])
        for option, choices in piece.get("options", {}).items():
            if option not in node:
                continue
            if isinstance(choices, list):  # a plain value that goes to one or more places
                for spot in choices:
                    _change(made, {spot: node[option]}, node["use"])
            elif node[option] in choices:
                _change(made, choices[node[option]], node["use"])
            else:
                raise SystemExit(f'{where}: {node["use"]} has no {option} "{node[option]}" (have {", ".join(choices)})')
        unknown = set(node) - {"use", "name", "props", "set", "children", "goto"} - set(piece.get("options", {}))
        if unknown:
            raise SystemExit(f'{where}: {node["use"]} has no option {", ".join(sorted(unknown))}')
        if "name" in node:
            made["name"] = node["name"]
        if "goto" in node:
            made["goto"] = node["goto"]
        made.setdefault("props", {}).update(node.get("props", {}))
        _change(made, node.get("set", {}), node["use"])
        if node.get("children"):
            inside = find(made, piece.get("inside", ""))
            inside.setdefault("children", []).extend(node["children"])
        return expand(made, pieces, where, deep + 1)
    if "class" not in node:
        raise SystemExit(f'{where}: a piece has no "class" (or "use"): {json.dumps(node)[:120]}')
    node.setdefault("name", node["class"])
    if node.get("children"):
        node["children"] = [expand(c, pieces, f'{where}/{node["name"]}', deep) for c in node["children"]]
    return node


def load(name):
    path = path_of(name)
    if not os.path.exists(path):
        near = [s for s in listing() if name.lower() in s.lower()]
        raise SystemExit(f'no screen called "{name}"' + (f", did you mean {', '.join(near)}?" if near else f" (have {', '.join(listing()) or 'none'})"))
    with open(path, encoding="utf-8") as f:
        try:
            doc = json.load(f)
        except ValueError as e:
            raise SystemExit(f"{path}: {e}") from None
    doc["root"] = expand(doc["root"], kit(), name)
    return doc


def walk(node, path=""):
    yield node, path
    seen = {}
    for child in node.get("children", []):
        seen[child["name"]] = seen.get(child["name"], 0) + 1
        label = child["name"] + (f"[{seen[child['name']]}]" if seen[child["name"]] > 1 else "")
        yield from walk(child, f"{path}/{label}" if path else label)


def pictures(node):
    return {n["props"][k] for n, _ in walk(node) for k in IMAGE_PROPS if n.get("props", {}).get(k)}


def asset_ids():
    """{"art/icons/star": 123} from art/assets.json: which of your pictures are on Roblox, and their ids."""
    path = os.path.join(ART, "assets.json")
    if not os.path.exists(path):
        return {}
    with open(path, encoding="utf-8") as f:
        ids = json.load(f)
    return {k.replace("\\", "/"): int(v) for k, v in ids.items()}
