# Haptic mouse prototype

## USB messages

The local web server and sketch share a USB serial connection at 115200 baud.
Each app command starts with `@` and ends with a newline. The existing
single-key commands still work in Arduino Serial Monitor.

| App sends | Firmware reply |
| --- | --- |
| `@HELLO` | `HAPTIC_MOUSE 1` |
| `@F 0` through `@F 100` | `F <applied duty> <ON/OFF/COOLDOWN/UNAVAILABLE>` |
| `@CLICK` | `V OK`, `V QUEUED` (then `V OK` when it plays), `V BUSY`, or `V UNAVAILABLE` |
| `@STOP` | `STOP OK` |

## Interface

| File | Responsibility |
| --- | --- |
| `FrictionActuator.h/.cpp` | `start(dutyPercent, durationMs)` and `setDuty(dutyPercent)` control timed pulses. `refreshLiveDuty(dutyPercent, timeoutMs)` supports live drive with a short timeout. Both expose `stop()`. |
| `HapticMotor.h/.cpp` | `play(intensityPercent, durationMs)` and `stop()` control the ERM motor. Intensity is a percentage of the configured drive ceiling from the working bench sketch. |
| `MouseFeedback.h/.cpp` | `setRegion(Region)`, `notify()`, and `stop()` translate events into actuator commands. `update()` services both actuators. |
| `HostControl.h/.cpp` | Receives desktop commands, acknowledges applied drive levels, and stops friction on a timeout. |
| `haptic_mouse.ino` | Configures the pins, starts the I²C bus, and routes the USB and Serial Monitor commands. |

A host demo can determine the region under the cursor, then send the matching
serial command. In firmware a caller can use the C++ interface directly:

```cpp
// Cursor enters a sticky target.
feedback.setRegion(MouseFeedback::Region::StickyTarget);
// Cursor leaves that target.
feedback.setRegion(MouseFeedback::Region::Free);
// A notification can arrive independently of the cursor.
feedback.notify();
// Keep calling this from loop() to service stop times.
feedback.update();
```

Region changes trigger a vibration cue and request a magnet drive level. Repeated
reports of the same region leave the cue and timer alone. Leaving the region
releases the magnet immediately. A cue that's already playing finishes before a
new one can start, so cursor jitter can't build up a queue of old cues. Use
`feedback.stop()` to clear both channels when resetting the demo or when the
event source goes away. A future host integration should send a stop on exit and
handle disconnects. This prototype already times out each effect.

## Try it on the ESP32-S3

Open `haptic_mouse.ino` in Arduino IDE and keep its `.h` and `.cpp` files in
the same folder. For the connected board, select **ESP32S3 Dev Module**,
**8 MB flash**, **OPI PSRAM**, **Hardware CDC and JTAG**, and enable
**USB CDC On Boot**. The board reported 8 MB of flash at startup. This
uses the Arduino ESP32 **3.x** core and the same **Adafruit DRV2605 Library**
and **Adafruit BusIO** libraries as the bench sketch.

Wire MOSFET **In** to GPIO 4 and power **V+** from the separate regulated 5 V
supply. Connect supply negative, MOSFET **GND**, and ESP32 **GND**. Connect the
coil across the MOSFET output **+** and **−** terminals. Power DRV **VIN** from
ESP32 **3V3**, with **SDA** on GPIO 8 and **SCL** on GPIO 9. Connect DRV **GND**
to ESP32 **GND** and the motor to the DRV's **Motor +** and **Motor −** pads.

At **115200 baud** in Serial Monitor:

| Send | Feel or check |
| --- | --- |
| `1`, `2`, `3`, `4` or `m` | 25%, 50%, 75%, or 100% magnet duty for up to two seconds. `m` is the shortcut for full drive. |
| `v` / `V` | 350 ms vibration at 40% / 100% of the configured ceiling. |
| `a` | Full-drive magnet and vibration bench pulses together. |
| `t` | Enter a sticky target. Starts with 55% duty and a 120 ms cue. |
| `b` | Enter a boundary. Starts with 85% duty and a 180 ms cue. |
| `e` | Exit the target or boundary and release its magnetic drag. |
| `n` | Play a 150 ms notification cue. |
| `x`, `s`, `h` | Stop all, show status, or show commands. |

The magnet starts off. A region gets up to one second of magnetic pull and
the bench command gets up to two seconds. A direct move between regions can
change the level within that window. After a stop, the magnet has a one-second
cooldown. An entry during cooldown can still vibrate, and its magnet request
is skipped. These are bench limits chosen for initial testing. Continuous
region effects will need coil and enclosure temperature measurements first.

## Tuning on the assembled mouse

Start with the output off and compare it with 25%, 50%, 75%, and 100% while
sliding over the steel-backed pad. PWM duty is the fraction of time the MOSFET
is on at the configured 200 Hz. The drag you feel depends on the gap to the
steel, the pad, the mouse feet, and how the coil responds to PWM. If you can
measure the force needed to slide the mouse, use those readings to choose
distinct levels before tuning the 55% and 85% presets in `MouseFeedback.cpp`.

The slides show an LRA. This version keeps the ERM configuration that worked
on the bench. If you move to an LRA, identify the actuator's voltage and
resonant frequency, configure the DRV2605L for that part in `HapticMotor`, and
retune the cues. The region calls can stay the same.

After calibrating the gradient and short click cue, add hit testing for
sticky targets and boundaries to a browser demo. Its existing USB link
can also carry events for terrain and grid experiments.

[ESP32 PWM API](https://docs.espressif.com/projects/arduino-esp32/en/latest/api/ledc.html)
· [DRV2605L datasheet](https://www.ti.com/lit/ds/symlink/drv2605l.pdf)

## Maze feedback

After the existing handshake, the bridge sends `@CAPS`. Firmware with timed
freeze support replies `CAPS FREEZE`. Earlier versions ignore the query.
`@FREEZE 1` through `@FREEZE 100` switch from live drag to one board-timed
1,500 ms hold and reply `FREEZE OK` or `FREEZE BUSY`. Timed holds retain their cooldown. After natural freeze expiry, fresh live
commands of at most 24% can supply thaw drag during that cooldown. `@STOP` releases an active hold immediately. The maze
suppresses live-drive updates during the hold. A zap sends `@STOP` and then
three `@CLICK` commands scheduled at 0, 150, and 300 ms by the serial worker.
Firmware also advertises `CAPS BUZZ`. The maze refreshes `@V 0` through
`@V 60` to set continuous ERM intensity. Zero releases the warning, and a
250 ms firmware timeout releases it if updates stop. The serial bridge clears
stale input after 150 ms. Click and zap pulses take priority over the warning.
Pausing, restarting, or swapping pucks cancels pending cues.

With the assembled mouse, verify the chosen lock strength on the steel-backed
pad, timed release while the host is silent, release on pause or swap, and
thaw without a cursor jump. Repeat the release check at both ends of the
calibration range before relying on the physical effect.
