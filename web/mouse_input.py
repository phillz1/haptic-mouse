"""Read and assign physical mice for local multiplayer demos."""
import json
from pathlib import Path
import subprocess
import sys
from threading import Lock, Thread
from time import monotonic


class MouseInput:
    def __init__(self):
        self.lock = Lock()
        self.worker = None
        self.process = None
        self.closed = False
        self.status = "Start mouse input to assign your mice."
        self.devices = {}
        self.motion = {}
        self.events = []
        self.click = None
        self.players = [None, None]
        self.last_motion_poll = float("-inf")
        self.last_pair_poll = float("-inf")

    def start(self):
        with self.lock:
            if self.closed or self.worker and self.worker.is_alive():
                return
            if sys.platform != "darwin":
                self.status = "Two-mouse input is available on macOS."
                return
            self.status = "Starting macOS mouse input…"
            self.worker = Thread(target=self._run, daemon=True)
            self.worker.start()

    def setup(self, capture=False, reset=False):
        with self.lock:
            click = None
            if capture:
                now = monotonic()
                if not reset and self.click and now - self.click[1] < .3:
                    click = self.click[0]
                self.last_pair_poll = now
                self.click = None
            return dict(status=self.status, deviceCount=len(self.devices), click=click,
                        players=[self.devices.get(device) for device in self.players])

    def assign(self, player, device):
        with self.lock:
            if device not in self.devices:
                return 400
            if self.players[1 - player] == device:
                return 409
            self.events.clear()
            self.players[player] = device
            self.motion.pop(device, None)
            return None

    def snapshot(self, reset=False):
        with self.lock:
            now = monotonic()
            fresh = not reset and now - self.last_motion_poll < .12
            state = dict(status=self.status, players=self.players.copy(),
                         motion=[self.motion.get(device) if fresh else None for device in self.players])
            state["fresh"] = fresh
            state["events"] = self.events.copy() if fresh else []
            self.events.clear()
            self.last_motion_poll = now
            self.motion.clear()
            return state

    def stop(self):
        with self.lock:
            self.closed = True
            if self.process and self.process.poll() is None:
                self.process.terminate()

    def _receive(self, event):
        with self.lock:
            if "status" in event:
                self.status = event["status"]
            elif "device" in event:
                self.devices[event["device"]] = event["name"]
            elif "removed" in event:
                device = event["removed"]
                self.devices.pop(device, None)
                self.motion.pop(device, None)
                if device in self.players:
                    self.players[self.players.index(device)] = None
            elif "input" in event:
                device, kind = event["input"], event["kind"]
                now = monotonic()
                if device in self.players and now - self.last_motion_poll < .12:
                    self.events.append((self.players.index(device), kind, event["value"]))
                if kind == "click" and now - self.last_pair_poll < .25 and device in self.devices:
                    self.click = device, now
                elif kind in ("x", "y") and now - self.last_motion_poll < .12 and device in self.players:
                    delta = self.motion.setdefault(device, [0, 0])
                    delta[int(kind == "y")] += event["value"]

    def _run(self):
        source = Path(__file__).with_name("maze_mouse_input.swift")
        build = source.parent / "build"
        helper = build / "maze-mouse-input"
        try:
            if not helper.exists() or helper.stat().st_mtime_ns < source.stat().st_mtime_ns:
                build.mkdir(exist_ok=True)
                subprocess.run(
                    ["/usr/bin/swiftc", "-module-cache-path", str(build / "swift-cache"),
                     str(source), "-o", str(helper)],
                    check=True, timeout=90,
                )
            with self.lock:
                if self.closed:
                    return
                self.process = subprocess.Popen([str(helper)], stdout=subprocess.PIPE, text=True)
            with self.process as process:
                for line in process.stdout:
                    self._receive(json.loads(line))
        except (OSError, subprocess.SubprocessError, ValueError) as error:
            print(f"Mouse input: {error}", file=sys.stderr, flush=True)
            with self.lock:
                self.status = "Mouse input could not start. Check the launcher’s Terminal output."
        finally:
            with self.lock:
                self.devices.clear()
                self.players[:] = [None, None]
                self.motion.clear()
                self.click = None
                self.process = None
                if self.status == "ready":
                    self.status = "Mouse input stopped. Select Start mouse input to reconnect."
