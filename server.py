"""The small local server behind the pictures and the editor. Only this PC can reach it (127.0.0.1)."""
import http.server
import io
import json
import os
import re
import sys
import threading
import urllib.parse

from PIL import Image, ImageDraw, ImageFilter

import docs
import fonts

HERE = docs.HERE
PAGES = {"/": "editor.html", "/page.html": "page.html", "/engine.js": "engine.js", "/check.js": "check.js",
         "/editor.js": "editor.js", "/editor.css": "editor.css", "/classes.json": "classes.json"}
TYPES = {"html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8", "css": "text/css; charset=utf-8", "json": "application/json"}
KINDS = (".png", ".jpg", ".jpeg", ".webp")
_faces, _backs, _thumbs = {}, {}, {}


def face(name):
    if name not in _faces:
        _faces[name] = fonts.find(name)
    return _faces[name]


def picture_path(uri):
    """A picture from the art folder, by its path ("art/icons/star.png") or by the Roblox id written down for it in art/assets.json."""
    if "://" in uri:
        found = re.search(r"(?:rbxassetid://|[?&]id=)(\d+)", uri)
        name = found and next((k for k, v in docs.asset_ids().items() if v == int(found.group(1))), None)
        if not name:
            return ""
        uri = next((name + end for end in KINDS if os.path.exists(os.path.join(HERE, name + end))), "")
    path, art_folder = os.path.realpath(os.path.join(HERE, uri)), os.path.realpath(docs.ART)
    inside = path.startswith(art_folder + os.sep)
    return path if inside and path.lower().endswith(KINDS) else ""


def backdrop(kind):
    """Something game-like to judge a window against: your own art/backdrop.png, or a plain sky and grass."""
    if kind not in _backs:
        own = os.path.join(docs.ART, "backdrop.png")
        if os.path.exists(own):
            image = Image.open(own).convert("RGB")
        else:
            image = Image.linear_gradient("L").resize((1280, 720))
            image = Image.composite(Image.new("RGB", image.size, "#bfe6f7"), Image.new("RGB", image.size, "#4aa8e8"), image)
            pen = ImageDraw.Draw(image)
            for x, y, r in ((180, 150, 50), (240, 130, 65), (310, 155, 48), (930, 220, 45), (985, 200, 60), (1050, 225, 42)):
                pen.ellipse((x - r, y - r, x + r, y + r), fill="#eef8fd")
            pen.ellipse((-300, 470, 800, 1100), fill="#4f9e48")
            pen.ellipse((500, 430, 1700, 1200), fill="#5fb053")
        if kind == "blur":
            image = image.filter(ImageFilter.GaussianBlur(6))
        held = io.BytesIO()
        image.save(held, "PNG")
        _backs[kind] = held.getvalue()
    return _backs[kind]


def art():
    """Every picture in the art folder."""
    out = []
    for folder, _, files in os.walk(docs.ART):
        out += [os.path.relpath(os.path.join(folder, f), HERE).replace("\\", "/") for f in files if f.lower().endswith(KINDS) and f != "backdrop.png"]
    return sorted(out)


def screen_name(path, start):
    name = urllib.parse.unquote(path[start:])
    if not re.fullmatch(r"[\w .-]+", name) or name.lower().endswith(".json"):
        raise ValueError("that name can't be a file name")
    return name


def thumb(uri):
    path = picture_path(uri)
    if not path:
        raise ValueError("no such picture")
    if path not in _thumbs:
        image = Image.open(path).convert("RGBA")
        image.thumbnail((96, 96), Image.LANCZOS)
        held = io.BytesIO()
        image.save(held, "WEBP", quality=85)
        _thumbs[path] = held.getvalue()
    return _thumbs[path]


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_):
        pass

    def reply(self, body, kind="application/json", code=200):
        if not isinstance(body, bytes):
            body = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def ours(self):
        """Another web page open in the browser must not be able to read or save through this server."""
        host = (self.headers.get("Host") or "").split(":")[0]
        origin = self.headers.get("Origin")
        return host in ("127.0.0.1", "localhost") and (not origin or urllib.parse.urlparse(origin).netloc == self.headers.get("Host"))

    def do_GET(self):
        url = urllib.parse.urlparse(self.path)
        ask = {k: v[0] for k, v in urllib.parse.parse_qs(url.query).items()}
        try:
            if not self.ours():
                return self.reply({"error": "only from this PC"}, code=403)
            if url.path in PAGES:
                name = PAGES[url.path]
                with open(os.path.join(HERE, name), "rb") as f:
                    return self.reply(f.read(), TYPES[name.rsplit(".", 1)[1]])
            if url.path == "/fontinfo":
                info = face(ask["face"])
                return self.reply({k: info[k] for k in ("up", "down", "exact")})
            if url.path == "/font":
                with open(face(ask["face"])["file"], "rb") as f:
                    return self.reply(f.read(), "font/ttf")
            if url.path == "/picture":
                path = picture_path(ask["uri"])
                if not path or not os.path.exists(path):
                    return self.reply({"error": "no such picture"}, code=404)
                with open(path, "rb") as f:
                    return self.reply(f.read(), "image/" + path.rsplit(".", 1)[1].lower().replace("jpg", "jpeg"))
            if url.path == "/backdrop":
                return self.reply(backdrop(ask.get("kind", "blur")), "image/png")
            if url.path == "/art":
                return self.reply(art())
            if url.path == "/thumb":
                return self.reply(thumb(ask["uri"]), "image/webp")
            if url.path.startswith("/stamp/"):
                return self.reply({"stamp": docs.stamp(screen_name(url.path, 7))})
            if url.path == "/screens":
                return self.reply(docs.listing())
            if url.path == "/rules":
                return self.reply(docs.rules())
            if url.path == "/kit":
                return self.reply(docs.kit())
            if url.path.startswith("/screen/"):
                name = screen_name(url.path, 8)
                return self.reply({"doc": docs.load(name), "stamp": docs.stamp(name)})
            return self.reply({"error": "nothing here"}, code=404)
        except (ConnectionError, BrokenPipeError):
            pass
        except SystemExit as e:
            self.reply({"error": str(e)}, code=400)
        except (KeyError, OSError, ValueError) as e:
            self.reply({"error": f"{type(e).__name__}: {e}"}, code=400)

    def do_POST(self):
        """Unfolds one kit piece for the editor."""
        try:
            if not self.ours() or not self.headers.get("Origin"):
                return self.reply({"error": "only from the editor"}, code=403)
            node = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)))
            self.reply(docs.expand(node, docs.kit(), "editor"))
        except SystemExit as e:
            self.reply({"error": str(e)}, code=400)
        except (KeyError, OSError, ValueError) as e:
            self.reply({"error": f"{type(e).__name__}: {e}"}, code=400)

    def do_PUT(self):
        url = urllib.parse.urlparse(self.path)
        try:
            if not self.ours() or not self.headers.get("Origin"):
                return self.reply({"error": "only from the editor"}, code=403)
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)))
            if url.path.startswith("/screen/"):
                name = screen_name(url.path, 8)
                if body.get("stamp") and docs.stamp(name) and body["stamp"] != docs.stamp(name):
                    return self.reply({"error": "changed on disk since you opened it", "stamp": docs.stamp(name)}, code=409)
                docs.save(name, body["doc"])
                return self.reply({"stamp": docs.stamp(name)})
            return self.reply({"error": "nothing here"}, code=404)
        except (KeyError, OSError, ValueError) as e:
            self.reply({"error": f"{type(e).__name__}: {e}"}, code=400)


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, request, client_address):
        """A closed browser tab drops its connections: that is not worth a page of text."""
        if not isinstance(sys.exc_info()[1], ConnectionError):
            super().handle_error(request, client_address)


def start(port=0):
    server = Server(("127.0.0.1", port), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, f"http://127.0.0.1:{server.server_address[1]}"
