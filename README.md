# Haptic Mouse

This prototype adds programmable friction and vibration to a regular mouse.
The Arduino sketch controls a 49 N electromagnet through a STEMMA MOSFET
and an ERM vibration motor through a DRV2605L. Browser demos translate cursor
events into commands for both actuators.

## Run the browser demos

1. If you need to upload the sketch, open `firmware/haptic_mouse/haptic_mouse.ino`
   in Arduino IDE and follow the [ESP32 setup](docs/prototype.md#try-it-on-the-esp32-s3).
   Close Arduino Serial Monitor before connecting the browser demo.
2. Double-click **Launch Demo.command** or run `python3 web/server.py` with `pyserial`
   installed (`python3 -m pip install pyserial`). The launcher opens the
   [demo picker](http://127.0.0.1:57937/). Choose **Friction Pad**.
3. The demo connects automatically when it finds one USB modem. Otherwise,
   plug in the ESP32, choose **Refresh ports**, select its port, and click
   **Connect** in the browser. Keep the magnet on its separate 5 V supply.
4. Move over the colored pad. Its left edge requests 100% PWM and its right
   edge requests 0%. The board's reported state appears beside the request.
   Press **Click to vibrate** for a 70 ms pulse. The click count increments
   as soon as the button receives a press. A quick second click queues one
   pulse with a short gap so the cues can be felt separately.

Use **All demos** to return to the picker. The server keeps the USB connection
open while you switch pages. Press **Ctrl+C** in the launcher’s Terminal
window to stop it and release the port.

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

### Salvage Crane

Open `demos/salvage-crane/index.html` directly for laptop play, or choose
**Salvage Crane** in the local demo picker to use the ESP32. If needed,
**Connect mouse** opens the existing port controls on the Friction Pad.
Pick a profile before starting a shift. Drag ten conveyor pods to the matching
docks. A delivery earns 100 points, doubled inside the central bullseye.
The center ramp reaches a provisional 15% magnet duty at the bullseye.
Fixed requests 15% anywhere inside the matching dock, and Off disables both
actuators. Each shift repeats the same cargo sequence for comparison.

### Terrain Sampler

Open `demos/terrain-sampler/index.html` for laptop play or launch **Terrain
Sampler** from the demo picker for USB feedback. Scroll freely between six
full-screen materials, then move the pointer to disturb the surface. Scroll
halfway between sections to explore a seam. **Feedback** shows the terrain,
requested magnet duty, and most recent vibration cue, even without hardware.
The initial profiles span 0–18% duty. Stones, knots, ribs, and stretched jelly
can trigger the existing short vibration pulse. Stopping the pointer releases
the magnet. Tune these provisional levels on the assembled mouse.
