"""USB serial worker for the haptic mouse demo."""

from queue import Empty, Full, Queue
from threading import Event, Lock, Thread
import time

import serial


BAUD = 115200
FREEZE_SECONDS = 1.5
FRICTION_INTERVAL = 0.04
INPUT_MAX_AGE = 0.15
CLICK_INTERVAL = 0.10  # 70 ms pulse, 20 ms legacy gap, and 10 ms margin.
TERRAIN_CLICK_GAP_AND_MARGIN = 0.02  # 10 ms firmware gap and 10 ms margin.
TERRAIN_FULL_CLICK_MS = 70
TERRAIN_SHORT_CLICK_MS = 40
TERRAIN_FULL_INTERVAL = TERRAIN_FULL_CLICK_MS / 1000 + TERRAIN_CLICK_GAP_AND_MARGIN
CLICK_MAX_AGE = 1.0
TERRAIN_CLICK_MAX_AGE = 0.03
HELLO_INTERVAL = 0.25
HELLO_TIMEOUT = 5.0


class SerialLink:
    def __init__(self, device):
        self.events = Queue()
        self._device = device
        self._stop = Event()
        self._clicks = Queue(maxsize=8)
        self.buzz_supported = False
        self.freeze_supported = False
        self._effect_lock = Lock()
        self._pending_stop = False
        self._effect = None
        self._terrain_click = None
        self._desired = (0, 0, 0.0)
        self._buffer = bytearray()
        Thread(target=self._run, name="Haptic USB").start()

    def set_duty(self, duty, buzz=0):
        self._desired = duty, buzz, time.monotonic()

    def click(self):
        try:
            self._clicks.put_nowait(time.monotonic())
            return True
        except Full:
            return False

    def terrain_click(self):
        with self._effect_lock:
            self._terrain_click = time.monotonic(), self._terrain_click is not None

    def maze_effect(self, name, duty=0):
        with self._effect_lock:
            self._desired = (0, 0, 0.0)
            if name == "stop":
                self._pending_stop = True
                self._effect = None
                while True:
                    try:
                        self._clicks.get_nowait()
                    except Empty:
                        break
            else:
                self._effect = (name, duty, time.monotonic())

    def stop(self):
        self._stop.set()

    @staticmethod
    def _send(port, command):
        port.write(f"@{command}\n".encode("ascii"))

    def _read(self, port):
        self._buffer.extend(port.read(4096))
        *complete, rest = self._buffer.split(b"\n")
        self._buffer = rest if len(rest) <= 256 else bytearray()
        return [line.decode("ascii", errors="replace").strip() for line in complete]

    def _handshake(self, port):
        next_hello = 0
        deadline = time.monotonic() + HELLO_TIMEOUT
        while not self._stop.is_set():
            if "HAPTIC_MOUSE 1" in self._read(port):
                return True
            now = time.monotonic()
            if now >= deadline:
                return False
            if now >= next_hello:
                try:
                    self._send(port, "HELLO")
                except serial.SerialTimeoutException:
                    # A board may reset briefly as the port opens.
                    pass
                next_hello = now + HELLO_INTERVAL
            self._stop.wait(0.01)
        return False

    def _session(self, port):
        next_friction = 0
        next_click = 0
        self._send(port, "CAPS")
        burst = []
        hold_until = 0
        last_duty = last_buzz = 0
        cooling = False
        short_click_gap = terrain_profiles = False
        last_terrain_click = float("-inf")
        terrain_duration = TERRAIN_FULL_CLICK_MS
        while not self._stop.is_set():
            for line in self._read(port):
                if line == "CAPS FREEZE":
                    self.freeze_supported = True
                if line == "CAPS BUZZ":
                    self.buzz_supported = True
                if line == "CAPS CLICK_GAP 10":
                    short_click_gap = True
                if line == "CAPS TERRAIN_CLICK":
                    terrain_profiles = True
                if line.startswith("F "):
                    cooling = line.endswith(" COOLDOWN")
                self.events.put(("line", line))

            with self._effect_lock:
                stop, effect = self._pending_stop, self._effect
                # Consume the latest terrain cue on this pass, even if USB is busy.
                terrain_click = self._terrain_click
                self._pending_stop = False
                self._effect = None
                self._terrain_click = None
            now = time.monotonic()
            if stop:
                self._send(port, "STOP")
                burst.clear()
                hold_until = last_duty = last_buzz = 0
                cooling = False
                last_terrain_click = float("-inf")
                terrain_duration = TERRAIN_FULL_CLICK_MS
            if effect and now - effect[2] < INPUT_MAX_AGE:
                name, duty, _ = effect
                if name == "freeze" and self.freeze_supported:
                    self._send(port, f"FREEZE {duty}")
                    hold_until = now + FREEZE_SECONDS
                    burst.clear()
                    last_duty = 0
                elif name == "zap":
                    self._send(port, "STOP")
                    burst = [now, now + 0.15, now + 0.30]
                    hold_until = last_duty = last_buzz = 0
            if burst and now >= burst[0]:
                scheduled = burst.pop(0)
                if now - scheduled < 0.06:
                    self._send(port, "CLICK")
                    next_click = now + CLICK_INTERVAL

            terrain_clicked_at = None
            if terrain_click is not None and not stop and not burst and now >= hold_until:
                arrived_at, replaced_cue = terrain_click
                if now - arrived_at <= TERRAIN_CLICK_MAX_AGE:
                    # Once a cue is missed, stay fast while new cues arrive faster
                    # than full-length taps could play.
                    if replaced_cue:
                        terrain_duration = TERRAIN_SHORT_CLICK_MS
                    elif arrived_at - last_terrain_click >= TERRAIN_FULL_INTERVAL:
                        terrain_duration = TERRAIN_FULL_CLICK_MS
                    elif arrived_at < next_click:
                        terrain_duration = TERRAIN_SHORT_CLICK_MS
                    last_terrain_click = terrain_clicked_at = arrived_at

            if not burst and now >= next_click:
                command = "CLICK"
                click_interval = CLICK_INTERVAL
                try:
                    clicked_at = self._clicks.get_nowait()
                except Empty:
                    clicked_at = terrain_clicked_at
                    if clicked_at is not None:
                        duration = TERRAIN_FULL_CLICK_MS
                        if terrain_profiles:
                            duration = terrain_duration
                            command = f"TERRAIN {duration} 100"
                        if short_click_gap:
                            click_interval = duration / 1000 + TERRAIN_CLICK_GAP_AND_MARGIN
                if clicked_at is not None:
                    if now - clicked_at <= CLICK_MAX_AGE:
                        try:
                            self._send(port, command)
                            next_click = time.monotonic() + click_interval
                        except serial.SerialTimeoutException:
                            self.events.put(("notice", "USB busy during click"))
                    else:
                        self.events.put(("notice", "Click expired waiting for USB"))

            if self._stop.is_set():
                break
            if now >= next_friction and now >= hold_until:
                duty, buzz, updated_at = self._desired
                if now - updated_at >= INPUT_MAX_AGE:
                    duty = buzz = 0
                if burst or now < next_click:
                    buzz = 0
                if self.buzz_supported and (buzz or last_buzz):
                    self._send(port, f"V {buzz}")
                    last_buzz = buzz
                if duty or last_duty or cooling:
                    try:
                        self._send(port, f"F {duty}")
                    except serial.SerialTimeoutException:
                        # Try the latest value next time. The ESP32 times out stale drive.
                        pass
                    else:
                        last_duty = duty
                next_friction = now + FRICTION_INTERVAL
            self._stop.wait(0.01)

    def _run(self):
        error = None
        try:
            with serial.Serial(
                self._device, baudrate=BAUD, timeout=0, write_timeout=0.1, exclusive=True,
            ) as port:
                if self._handshake(port):
                    self.events.put(("line", "HAPTIC_MOUSE 1"))
                    try:
                        self._session(port)
                    finally:
                        try:
                            self._send(port, "STOP")
                        except (serial.SerialException, OSError):
                            pass
                elif not self._stop.is_set():
                    error = "The USB port opened, but the haptic firmware did not reply."
        except (serial.SerialException, OSError) as exc:
            error = f"USB connection to {self._device} failed: {exc}"
        self.events.put(("closed", error))
