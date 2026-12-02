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


PORT = 57937
ADDRESS = f"127.0.0.1:{PORT}"
URL = f"http://{ADDRESS}/"
IDENTITY = b"haptic-mouse-browser-v13"
PROJECT_DIR = Path(__file__).resolve().parent.parent
PAGES = {
    "/demos/sound.js": PROJECT_DIR / "demos/sound.js",
    "/": PROJECT_DIR / "web/index.html",
    "/demos/salvage-crane/": PROJECT_DIR / "demos/salvage-crane/index.html",
    "/demos/salvage-crane/game.js": PROJECT_DIR / "demos/salvage-crane/game.js",
    "/demos/salvage-crane/style.css": PROJECT_DIR / "demos/salvage-crane/style.css",
    "/demos/terrain-sampler/": PROJECT_DIR / "demos/terrain-sampler/index.html",
    **{f"/demos/terrain-sampler/{name}": PROJECT_DIR / "demos/terrain-sampler" / name
       for name in ("style.css", "terrain.js", "textures.js", "field.js")},
    "/demos/maze/": PROJECT_DIR / "demos/maze/index.html",
    **{f"/demos/maze/{name}": PROJECT_DIR / "demos/maze" / name
       for name in ("style.css", "rooms.js", "engine.js", "render.js", "game.js")},
    "/demos/friction-pad/": PROJECT_DIR / "demos/friction-pad/index.html",
}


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
        if self.path == "/identity":
            return self.reply(IDENTITY, "text/plain")
        page = PAGES.get(self.path)
        if page is None:
            return self.send_error(404)
        self.reply(page.read_bytes(), mimetypes.guess_type(page.name)[0] + "; charset=utf-8")

    def do_POST(self):
        if (self.headers.get("Origin") != "http://" + ADDRESS
                or self.headers.get("Host") != ADDRESS):
            return self.send_error(403)
        with self.server.control_lock:
            self.handle_control()

    def handle_control(self):
        server = self.server
        if self.path == "/ports":
            ports = sorted(p.device for p in list_ports.comports())
            return self.reply(json.dumps(ports).encode(), "application/json")
        if self.path.startswith("/connect/") and server.link is None:
            device = unquote(self.path[len("/connect/"):])
            if device not in [p.device for p in list_ports.comports()]:
                return self.send_error(400)
            server.link = SerialLink(device)
            server.status = "Connecting"
        for _ in range(128):
            if server.link is None:
                break
            try:
                event, line = server.link.events.get_nowait()
            except Empty:
                break
            if line == "HAPTIC_MOUSE 1":
                server.ready = True
                server.status = "Connected"
            elif event == "closed":
                server.link = None
                server.drive = "0"
                server.ready = False
                server.status = line or "Disconnected"
            elif line == "V OK":
                server.pulses += 1
            elif line.startswith("F "):
                server.drive = line.split()[1]
            elif event == "notice" or line in ("V BUSY", "V UNAVAILABLE"):
                server.status = line
        if self.path == "/maze/status":
            pass
        elif self.path in ("/maze/stop", "/maze/zap"):
            if server.ready:
                server.link.maze_effect(self.path.split("/")[-1])
        elif self.path.startswith(("/maze/drive/", "/terrain/drive/")):
            levels = self.path.split("/")[3:]
            if len(levels) != 2 or not all(v.isascii() and v.isdigit() and len(v) <= 3 for v in levels):
                return self.send_error(400)
            duty, buzz = map(int, levels)
            max_duty, max_buzz = (85, 90) if self.path.startswith("/terrain/") else (24, 60)
            if duty > max_duty or buzz > max_buzz:
                return self.send_error(400)
            if server.ready:
                server.link.set_duty(duty, buzz)
        elif self.path.startswith("/maze/freeze/"):
            value = self.path.removeprefix("/maze/freeze/")
            if not value.isascii() or not value.isdigit() or len(value) > 3 or not 1 <= int(value) <= 100:
                return self.send_error(400)
            if server.ready and server.link.freeze_supported:
                server.link.maze_effect("freeze", int(value))
        elif self.path == "/click":
            if server.ready and not server.link.click():
                server.status = "Click queue full"
        elif self.path == "/terrain/click":
            if server.ready:
                server.link.terrain_click()
        elif self.path.startswith("/drive/") and self.path[7:].isdigit() and len(self.path) <= 10:
            if server.link is not None:
                server.link.set_duty(min(100, int(self.path[7:])) if server.ready else 0)
        elif not self.path.startswith("/connect/"):
            return self.send_error(404)
        self.reply(json.dumps(dict(selectPort=server.link is None, ready=server.ready, pulses=server.pulses,
                                   buzz=bool(server.ready and server.link.buzz_supported),
                                   freeze=bool(server.ready and server.link.freeze_supported),
                                   drive=server.drive, status=server.status)).encode(), "application/json")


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
                                 b"haptic-mouse-browser-v11", b"haptic-mouse-browser-v12"):
            raise SystemExit("The previous haptic demo is running. Stop it in Terminal with Ctrl+C, then launch this project.")
        if existing_identity != IDENTITY:
            raise SystemExit(f"Another service is using {URL}")
        webbrowser.open(URL)
        return

    with server:
        server.control_lock = Lock()
        ports = [p.device for p in list_ports.comports() if "usbmodem" in p.device]
        server.link = SerialLink(ports[0]) if len(ports) == 1 else None
        server.ready = False
        server.pulses = 0
        server.drive = "0"
        server.status = "Connecting" if server.link else "Select the ESP32 port to connect."
        print(URL, flush=True)
        webbrowser.open(URL)
        try:
            server.serve_forever()
        finally:
            if server.link is not None:
                server.link.stop()


if __name__ == "__main__":
    main()
