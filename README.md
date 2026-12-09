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

Interaction sounds play through the browser after a click or keypress. Use the
sound button to mute them across demos. In Haptic Maze it’s under **Settings**.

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
Choose a level and friction profile before starting. The three shifts have
10, 15, and 20 pods on progressively faster belts. Striped heavy pods add
12 percentage points of magnet duty while carried with friction enabled.
Drag each pod to its matching dock. A delivery earns 100 points, doubled inside the central bullseye.
The center ramp reaches a provisional 15% magnet duty at the bullseye.
Fixed adds 15% anywhere inside the matching dock, and Off disables both
actuators. The shift reports average time from grabbing a pod to releasing it
in the correct dock, alongside the number sorted and the score.

Choose **Compare friction on fixed targets** for a click-to-click timing run.
After five unscored practice hits, click back and forth between the same two
positions for two randomly ordered blocks of 15 correct hits. One block uses
zero drive, the other requests 15% duty only inside the active target.
The results show mean milliseconds and misses for each block. A missed click
keeps the timer running. An offline run displays timings for practice.

The [2004 friction mouse experiment, §3](https://www.researchgate.net/publication/228713738_A_magnetically-actuated_friction_feedback_mouse)
used five voltage levels on its own hardware. This two-condition adaptation
uses the crane prototype’s existing fixed duty.

### Terrain Sampler

Open `demos/terrain-sampler/index.html` for laptop play or launch **Terrain
Sampler** from the demo picker for USB feedback. Scroll freely between seven
full-screen materials, then move the pointer to disturb the surface. Scroll
halfway between sections to explore a seam. **Feedback** shows the terrain,
requested magnet duty, and most recent vibration cue, even without hardware.
The first six materials span 0–30% duty. Mud holds at 22% when the pointer
stops and as it moves into fresh mud. Retracing a visible furrow releases the
magnet after the first 8 pixels of travel from rest. The other five materials
release the magnet when the pointer stops.
Stones, knots, ribs, and stretched jelly can trigger a short vibration pulse.
The electric field starts at 25% vibration and 15% magnetic duty at entry.
It reaches 90% vibration and 40% magnetic duty at the coil center and holds while
the pointer stays in the field. Tune these provisional levels on the assembled mouse.

If both mice are assigned in **Multiplayer Setup**, open **Terrain Sampler**
from the demo selector to use them together. Each mouse moves its own numbered
cursor and sends feedback to its assigned ESP32. Click the terrain or **Capture
mice** to start, and press **Esc** to bring back the system pointer. Both players
share the terrain and scroll position. Cursors can gently push each other
at contact, and both mice give a short vibration. Open **Feedback** to see each player's requested drag,
buzz, and last pulse. Use **Two mice** in the footer to switch back to a
single pointer or re-enable both mice. Your device assignments stay in place.

### Haptic Maze

Open `demos/maze/index.html` directly to play offline, or select **Haptic
Maze** in the demo picker for hardware feedback. Click the board and move the
mouse or trackpad to steer. If cursor capture is unavailable, drag on the
board and lift to reposition. **Esc** pauses. In the three co-op rooms,
**Tab** parks Sprig or Ember and transfers control to the other traveler. Both
pucks must reach separate checkered exits. Plates are circles, permanent
latches are diamonds, and each key shares a color with the locks it opens.

Each of the five solo and three co-op puzzles unlocks its own precision
replay. Clears, best time, and fewest contacts are saved in the browser.
Striped electric rails reset the active puck to its checkpoint and request
three pulses. A frost tile freezes the traveler for 1.5 seconds, followed by two seconds of fading drag (up to 9 additional duty points). For the physical hold, upload the updated sketch and set the duty under
**Settings** (initially 45%). Older firmware provides ordinary
drag and vibration while frost remains visible on screen.

Cold Storage, Thaw Line, and Cold Vault have clock pads. Touch a clock to
start the shutter countdown, then cross the matching clock gate before it closes. Frost
costs time even while frozen. When time expires the shutter closes. Walk back onto the clock pad to retry.
Mud applies 22% drag at rest and when cutting fresh ground. Moving along a
visible furrow releases the mud drag. The continuous vibration warning starts
at 25% on entering a live rail’s warning range and rises more sharply near
the rail, reaching 100% of the motor’s configured ceiling. A collision
triggers the stronger three-pulse zap. The earlier, shorter courses' clears unlock replays
on the redesigned courses; each new layout has its own precision records.

#### Play together with two mice

On one Mac, plug in two physical mice and connect each mouse's ESP32 with its
own USB data cable. Close Arduino Serial Monitor if it has either port open.
Use the same Haptic Mouse sketch on both boards.

1. Open **Multiplayer Setup** on the demo selector and click **Start mouse
   input**. The launcher builds the mouse reader on first use with the Xcode
   Command Line Tools. If macOS asks for Input Monitoring, allow the app it
   identifies in **System Settings → Privacy & Security → Input Monitoring**,
   then quit and relaunch the demo. If the build reports missing Command Line
   Tools, install them with `xcode-select --install`.
2. Under **Player 1**, click **Assign mouse**, then left-click with that
   player's mouse when prompted. Repeat for **Player 2**.
3. Select each player's ESP32 port and click **Connect**. Use **Test
   vibration** under each player to check which mouse buzzes. If the ports
   are hard to tell apart, plug in one ESP32 at a time and use **Refresh
   ports** to see which port appears.
4. Open **Haptic Maze** from the demo selector, choose **Co-op path**, and
   click **Start room**. The maze detects the assignments automatically.
   Player 1 steers Sprig and Player 2 steers Ember. **Esc** pauses both. Use **Device
   setup** to reassign a mouse after unplugging it. Both assignments are
   shared across pages for as long as the launcher is running. The ESP32s
   are optional for visual play.

Select **Two mice** in a co-op room to switch between two-mouse play and
Tab handoffs.
