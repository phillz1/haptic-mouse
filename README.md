# Haptic Mouse

This prototype adds programmable friction and vibration to a regular mouse.
The Arduino sketch controls a 49 N electromagnet through a STEMMA MOSFET
and an ERM vibration motor through a DRV2605L. Browser demos translate cursor
events into commands for both actuators.

## Run the demos without hardware

The launcher and server run in simulation mode by default. From this folder, run
`python3 web/server.py` or double-click **Launch Demo.command**, then open the
demo picker at <http://127.0.0.1:57937/>. Simulation does not need `pyserial` or
an ESP32: requested magnet drive and vibration taps are reflected in each demo's
on-screen readouts. Add a folder under `demos/` with an `index.html` to have it
appear automatically in the picker.

The eight studies include **Friction Field**, **Sticky Targets**, **Terrain
Explorer**, **Treasure Map**, **Material Sampler**, **Pinball Launcher** (pull,
charge, release, and hit bumpers), **Haptic Memory** (repeat force and vibration
sequences), and **Tug of War** (sweep against an opposing pull).

## Run the demos with hardware

1. If you need to upload the sketch, open `firmware/haptic_mouse/haptic_mouse.ino`
   in Arduino IDE and follow the [ESP32 setup](docs/prototype.md#try-it-on-the-esp32-s3).
   Close Arduino Serial Monitor before connecting the browser demo.
2. Install `pyserial` (`python3 -m pip install pyserial`) and run
   `python3 web/server.py --hardware`. The server opens the
   [demo picker](http://127.0.0.1:57937/).
3. The demo connects automatically when it finds one USB modem. Otherwise,
   plug in the ESP32, choose **Refresh ports**, select its port, and click
   **Connect** in the browser. Keep the magnet on its separate 5 V supply.
4. Open a demo. The Friction Field maps its left edge to 100% PWM and its right
   edge to 0%; the other demos map their regions or proximity to drive levels.
   The board's reported state appears beside the request. Click cues are sent
   as short vibration pulses; repeated clicks queue with a short gap.

Use **All demos** to return to the picker. The server keeps the USB connection
open while you switch pages. Press **Ctrl+C** in the server’s Terminal window
to stop it and release the port.

Moving off the pad, switching windows, or disconnecting releases the magnet.
When browser updates stop arriving, the firmware releases it after about
250 ms. While updates arrive, the magnet follows the cursor's requested duty.
Check coil and enclosure temperature before running at high duty for extended
periods.

Use **Magnet drive** to see the applied duty. At 100%, the ESP32 output is
held high. At intermediate duties, it switches at 200 Hz, which can be felt
or heard depending on the mounting.

## Project layout

- [firmware/haptic_mouse](firmware/haptic_mouse) contains the shared Arduino sketch and C++ actuator interfaces.
- [web](web) serves the demo picker and owns the USB connection.
- [demos](demos) contains one folder per browser demo.
- [docs/prototype.md](docs/prototype.md) covers wiring, firmware setup, and the USB protocol.
