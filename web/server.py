"""Serve the haptic controls on a private loopback port."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from http.client import HTTPConnection, HTTPException
from threading import Lock
import errno
from pathlib import Path
from queue import Empty
import json
import argparse
import webbrowser
import time
from urllib.parse import unquote



PORT = 57937
ADDRESS = f"127.0.0.1:{PORT}"
URL = f"http://{ADDRESS}/"
IDENTITY = b"haptic-mouse-browser-v2"
PROJECT_DIR = Path(__file__).resolve().parent.parent
PAGES = {
    "/": PROJECT_DIR / "web/index.html",
    "/demos/friction-pad/": PROJECT_DIR / "demos/friction-pad/index.html",
}


def available_pages():
    pages = dict(PAGES)
    for page in (PROJECT_DIR / "demos").glob("*/index.html"):
        pages[f"/demos/{page.parent.name}/"] = page
    return pages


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
        page = available_pages().get(self.path)
        if page is None:
            return self.send_error(404)
        self.reply(page.read_bytes(), "text/html; charset=utf-8")

    def do_POST(self):
        if (self.headers.get("Origin") != "http://" + ADDRESS
                or self.headers.get("Host") != ADDRESS):
            return self.send_error(403)
        with self.server.control_lock:
            self.handle_control()

    def handle_control(self):
        server = self.server
        if self.path == "/ports":
            ports = [] if server.simulate else sorted(p.device for p in serial_ports())
            return self.reply(json.dumps(ports).encode(), "application/json")
        if self.path.startswith("/connect/") and server.link is None and not server.simulate:
            device = unquote(self.path[len("/connect/"):])
            if device not in [p.device for p in serial_ports()]:
                return self.send_error(400)
            server.link = serial_link()(device)
            server.status = "Connecting"
        if server.simulate:
            self.handle_simulation()
            return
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
        if self.path == "/click":
            if server.ready and not server.link.click():
                server.status = "Click queue full"
        elif self.path.startswith("/drive/") and self.path[7:].isdigit() and len(self.path) <= 10:
            if server.link is not None:
                server.link.set_duty(min(100, int(self.path[7:])) if server.ready else 0)
        elif not self.path.startswith("/connect/"):
            return self.send_error(404)
        self.reply(json.dumps(dict(selectPort=server.link is None, ready=server.ready, pulses=server.pulses,
                                   drive=server.drive, status=server.status)).encode(), "application/json")

    def handle_simulation(self):
        server = self.server
        now = time.monotonic()
        if self.path == "/click":
            server.pulses += 1
            server.status = "Simulated vibration pulse"
        elif self.path.startswith("/drive/") and self.path[7:].isdigit() and len(self.path) <= 10:
            server.drive = str(min(100, int(self.path[7:])))
            server.drive_updated_at = now
            server.status = "Simulation mode · effects shown on screen"
        elif self.path != "/ports" and not self.path.startswith("/connect/"):
            return self.send_error(404)
        if now - server.drive_updated_at >= 0.25:
            server.drive = "0"
        self.reply(json.dumps(dict(selectPort=False, ready=True, pulses=server.pulses,
                                   drive=server.drive, status=server.status, simulated=True)).encode(),
                   "application/json")


def serial_ports():
    from serial.tools import list_ports
    return list_ports.comports()


def serial_link():
    from haptic_link import SerialLink
    return SerialLink


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--hardware", action="store_true", help="connect to ESP32 over USB instead of simulating")
    args = parser.parse_args()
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
        if existing_identity == b"haptic-mouse-browser-v1":
            raise SystemExit("The previous haptic demo is running. Stop it in Terminal with Ctrl+C, then launch this project.")
        if existing_identity != IDENTITY:
            raise SystemExit(f"Another service is using {URL}")
        webbrowser.open(URL)
        return

    with server:
        server.control_lock = Lock()
        server.simulate = not args.hardware
        ports = [] if server.simulate else [p.device for p in serial_ports() if "usbmodem" in p.device]
        server.link = serial_link()(ports[0]) if len(ports) == 1 else None
        server.ready = False
        server.pulses = 0
        server.drive = "0"
        server.drive_updated_at = time.monotonic()
        server.status = ("Simulation mode · effects shown on screen" if server.simulate else
                         "Connecting" if server.link else "Select the ESP32 port to connect.")
        print(URL, flush=True)
        webbrowser.open(URL)
        try:
            server.serve_forever()
        finally:
            if server.link is not None:
                server.link.stop()


if __name__ == "__main__":
    main()
