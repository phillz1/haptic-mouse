"""Serve the haptic controls on a private loopback port."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from http.client import HTTPConnection, HTTPException
from threading import Lock
import mimetypes
import errno
from pathlib import Path
from queue import Empty
import json
import webbrowser
from urllib.parse import unquote

from serial.tools import list_ports
from haptic_link import SerialLink
from mouse_input import MouseInput


PORT = 57937
ADDRESS = f"127.0.0.1:{PORT}"
URL = f"http://{ADDRESS}/"
IDENTITY = b"haptic-mouse-browser-v20"
DISABLED_DEMOS = frozenset({"haptic-memory", "material-sampler", "terrain", "sticky-target"})
PROJECT_DIR = Path(__file__).resolve().parent.parent
PAGES = {
    "/demos/sound.js": PROJECT_DIR / "demos/sound.js",
    "/": PROJECT_DIR / "web/index.html",
    "/web/home.css": PROJECT_DIR / "web/home.css",
    **{f"/web/previews/{name}.webp": PROJECT_DIR / "web/previews" / (name + ".webp")
       for name in ("terrain", "maze", "crane")},
    "/web/players.js": PROJECT_DIR / "web/players.js",
    "/web/setup.js": PROJECT_DIR / "web/setup.js",
    "/demos/salvage-crane/": PROJECT_DIR / "demos/salvage-crane/index.html",
    **{f"/demos/salvage-crane/{name}": PROJECT_DIR / "demos/salvage-crane" / name
       for name in ("index.html", "style.css", "game.js", "feedback.js", "targets.html", "targets.js")},
    "/demos/terrain-sampler/": PROJECT_DIR / "demos/terrain-sampler/index.html",
    **{f"/demos/terrain-sampler/{name}": PROJECT_DIR / "demos/terrain-sampler" / name
       for name in ("style.css", "terrain.js", "textures.js", "field.js")},
    "/demos/maze/": PROJECT_DIR / "demos/maze/index.html",
    **{f"/demos/maze/{name}": PROJECT_DIR / "demos/maze" / name
       for name in ("style.css", "rooms.js", "engine.js", "render.js", "game.js")},
    "/demos/friction-pad/": PROJECT_DIR / "demos/friction-pad/index.html",
}


class BoardConnection:
    def __init__(self, device=None):
        self.device = device
        self.link = SerialLink(device) if device else None
        self.ready = False
        self.closing = False
        self.pulses = 0
        self.drive = "0"
        self.status = "Connecting" if device else "Select the ESP32 port to connect."

    def drain(self):
        for _ in range(128):
            if self.link is None:
                break
            try:
                event, line = self.link.events.get_nowait()
            except Empty:
                break
            if event == "closed":
                self.link = self.device = None
                self.drive = "0"
                self.ready = self.closing = False
                self.status = line or "Disconnected"
            elif self.closing:
                continue
            elif line == "HAPTIC_MOUSE 1":
                self.ready = True
                self.status = "Connected"
            elif line == "V OK":
                self.pulses += 1
            elif line.startswith("F "):
                self.drive = line.split()[1]
            elif event == "notice" or line in ("V BUSY", "V UNAVAILABLE"):
                self.status = line

    def disconnect(self):
        if self.link is not None:
            self.closing = True
            self.ready = False
            self.status = "Disconnecting"
            self.link.stop()

    def snapshot(self):
        return dict(selectPort=self.link is None, ready=self.ready, pulses=self.pulses,
                    buzz=bool(self.ready and self.link.buzz_supported),
                    freeze=bool(self.ready and self.link.freeze_supported),
                    drive=self.drive, status=self.status, device=self.device)


class Demo(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, data, kind):
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.headers.get("Host") != ADDRESS:
            return self.send_error(404)
        path = self.path.partition("?")[0]
        if path == "/identity":
            return self.reply(IDENTITY, "text/plain")
        if path.startswith("/demos/") and path[len("/demos/"):].split("/", 1)[0] in DISABLED_DEMOS:
            return self.send_error(404)
        page = PAGES.get(path)
        if page is None and path.startswith("/demos/"):
            relative = unquote(path[len("/demos/"):])
            if relative.endswith("/"):
                relative += "index.html"
            demos_root = (PROJECT_DIR / "demos").resolve()
            candidate = (demos_root / relative).resolve()
            try:
                candidate.relative_to(demos_root)
            except ValueError:
                return self.send_error(404)
            if candidate.is_file() and not any(
                    part.startswith(".") for part in candidate.relative_to(demos_root).parts):
                page = candidate
        if page is None:
            return self.send_error(404)
        kind = mimetypes.guess_type(page.name)[0] or "application/octet-stream"
        if kind.startswith("text/") or kind == "application/javascript":
            kind += "; charset=utf-8"
        return self.reply(page.read_bytes(), kind)

    def do_POST(self):
        if (self.headers.get("Origin") != "http://" + ADDRESS
                or self.headers.get("Host") != ADDRESS):
            return self.send_error(403)
        with self.server.control_lock:
            self.handle_control()

    def handle_control(self):
        server = self.server
        path = self.path
        if path == "/ports":
            ports = sorted(p.device for p in list_ports.comports())
            return self.json_reply(ports)
        mouse_input = server.mouse_input
        if path in ("/players/input", "/players/input/reset"):
            return self.json_reply(mouse_input.snapshot(reset=path.endswith("/reset")))
        if path in ("/players/input/setup", "/players/input/start", "/players/input/arm", "/players/input/click"):
            if path.endswith("/start"):
                mouse_input.start()
            return self.json_reply(mouse_input.setup(
                capture=path.endswith(("/arm", "/click")), reset=path.endswith("/arm"),
            ))

        player = 0
        if path.startswith(("/players/1/", "/players/2/")):
            _, _, number, action = path.split("/", 3)
            player = int(number) - 1
            if action.startswith("mouse/"):
                code = mouse_input.assign(player, unquote(action.removeprefix("mouse/")))
                if code:
                    return self.send_error(code, "Mouse already assigned" if code == 409 else "Mouse unavailable")
                return self.json_reply(mouse_input.setup())
            path = "/" + action if action.startswith("terrain/") else "/maze/" + action
        elif path.startswith("/maze/ember/"):
            player = 1
            path = "/maze/" + path.removeprefix("/maze/ember/")
        for board in server.boards:
            board.drain()
        board = server.boards[player]
        if path.startswith(("/connect/", "/maze/connect/")):
            device = unquote(path.split("/connect/", 1)[1])
            if board.link is None:
                if device not in [p.device for p in list_ports.comports()]:
                    return self.send_error(400, "Serial port unavailable")
                if any(other.device == device for other in server.boards):
                    return self.send_error(409, "ESP32 already assigned")
                board = server.boards[player] = BoardConnection(device)
        elif path == "/maze/disconnect":
            board.disconnect()
        elif path == "/maze/status":
            pass
        elif path in ("/maze/stop", "/maze/zap", "/terrain/stop"):
            if board.ready:
                board.link.maze_effect(path.split("/")[-1])
        elif path.startswith(("/maze/drive/", "/terrain/drive/")):
            levels = path.split("/")[3:]
            if len(levels) != 2 or not all(v.isascii() and v.isdigit() and len(v) <= 3 for v in levels):
                return self.send_error(400)
            duty, buzz = map(int, levels)
            max_duty, max_buzz = (85, 90) if path.startswith("/terrain/") else (24, 100)
            if duty > max_duty or buzz > max_buzz:
                return self.send_error(400)
            if board.ready:
                board.link.set_duty(duty, buzz)
        elif path.startswith("/maze/freeze/"):
            value = path.removeprefix("/maze/freeze/")
            if not value.isascii() or not value.isdigit() or len(value) > 3 or not 1 <= int(value) <= 100:
                return self.send_error(400)
            if board.ready and board.link.freeze_supported:
                board.link.maze_effect("freeze", int(value))
        elif path in ("/click", "/maze/click"):
            if board.ready and not board.link.click():
                board.status = "Click queue full"
        elif path == "/terrain/click":
            if board.ready:
                board.link.terrain_click()
        elif path.startswith("/drive/") and path[7:].isdigit() and len(path) <= 10:
            if board.link is not None:
                board.link.set_duty(min(100, int(path[7:])) if board.ready else 0)
        else:
            return self.send_error(404)
        return self.json_reply(board.snapshot())

    def json_reply(self, value):
        return self.reply(json.dumps(value).encode(), "application/json")


def main():
    try:
        server = ThreadingHTTPServer(("127.0.0.1", PORT), Demo)
    except OSError as error:
        if error.errno != errno.EADDRINUSE:
            raise
        connection = HTTPConnection("127.0.0.1", PORT, timeout=4)
        try:
            connection.request("GET", "/identity")
            reply = connection.getresponse()
            existing_identity = reply.read(64) if reply.status == 200 else None
        except (OSError, HTTPException):
            existing_identity = None
        finally:
            connection.close()
        if existing_identity in (b"haptic-mouse-browser-v1", b"haptic-mouse-browser-v2",
                                 b"haptic-mouse-browser-v3", b"haptic-mouse-browser-v4",
                                 b"haptic-mouse-browser-v5", b"haptic-mouse-browser-v6",
                                 b"haptic-mouse-browser-v7", b"haptic-mouse-browser-v8",
                                 b"haptic-mouse-browser-v9", b"haptic-mouse-browser-v10",
                                 b"haptic-mouse-browser-v11", b"haptic-mouse-browser-v12",
                                 b"haptic-mouse-browser-v13", b"haptic-mouse-browser-v14",
                                 b"haptic-mouse-browser-v15", b"haptic-mouse-browser-v16",
                                 b"haptic-mouse-browser-v17", b"haptic-mouse-browser-v18",
                                 b"haptic-mouse-browser-v19"):
            raise SystemExit("The previous haptic demo is running. Stop it in Terminal with Ctrl+C, then launch this project.")
        if existing_identity != IDENTITY:
            raise SystemExit(f"Another service is using {URL}")
        webbrowser.open(URL)
        return

    with server:
        server.control_lock = Lock()
        ports = [p.device for p in list_ports.comports() if "usbmodem" in p.device]
        server.boards = [BoardConnection(ports[0] if len(ports) == 1 else None),
                         BoardConnection()]
        server.mouse_input = MouseInput()
        print(URL, flush=True)
        webbrowser.open(URL)
        try:
            server.serve_forever()
        finally:
            server.mouse_input.stop()
            for board in server.boards:
                board.disconnect()


if __name__ == "__main__":
    main()
