"""USB serial worker for the haptic mouse demo."""

from queue import Empty, Full, Queue
from threading import Event, Thread
import time

import serial


BAUD = 115200
FRICTION_INTERVAL = 0.04
INPUT_MAX_AGE = 0.15
CLICK_INTERVAL = 0.10  # The firmware needs 70 ms per pulse and 20 ms between pulses.
CLICK_MAX_AGE = 1.0
HELLO_INTERVAL = 0.25
HELLO_TIMEOUT = 5.0


class SerialLink:
    def __init__(self, device):
        self.events = Queue()
        self._device = device
        self._stop = Event()
        self._clicks = Queue(maxsize=8)
        self._desired = (0, 0.0)
        self._buffer = bytearray()
        Thread(target=self._run, name="Haptic USB").start()

    def set_duty(self, duty):
        self._desired = duty, time.monotonic()

    def click(self):
        try:
            self._clicks.put_nowait(time.monotonic())
            return True
        except Full:
            return False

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
        last_duty = 0
        cooling = False
        while not self._stop.is_set():
            for line in self._read(port):
                if line.startswith("F "):
                    cooling = line.endswith(" COOLDOWN")
                self.events.put(("line", line))

            now = time.monotonic()
            if now >= next_click:
                try:
                    clicked_at = self._clicks.get_nowait()
                except Empty:
                    pass
                else:
                    if now - clicked_at <= CLICK_MAX_AGE:
                        try:
                            self._send(port, "CLICK")
                            next_click = time.monotonic() + CLICK_INTERVAL
                        except serial.SerialTimeoutException:
                            self.events.put(("notice", "USB busy during click"))
                    else:
                        self.events.put(("notice", "Click expired waiting for USB"))

            if self._stop.is_set():
                break
            if now >= next_friction:
                duty, updated_at = self._desired
                if now - updated_at >= INPUT_MAX_AGE:
                    duty = 0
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
