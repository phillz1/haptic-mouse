#include "HostControl.h"

#if !defined(CONFIG_IDF_TARGET_ESP32S3)
#error "Select an ESP32-S3 board for this sketch."
#endif

constexpr uint8_t MOSFET_PIN = 4;
constexpr uint8_t DRV_SDA_PIN = 8;
constexpr uint8_t DRV_SCL_PIN = 9;
constexpr uint32_t MAGNET_TEST_MS = 2000;
constexpr uint32_t MAGNET_COOLDOWN_MS = 1000;
constexpr uint32_t VIBRATION_TEST_MS = 350;

FrictionActuator friction(MOSFET_PIN, MAGNET_TEST_MS, MAGNET_COOLDOWN_MS);
HapticMotor haptic;
MouseFeedback feedback(friction, haptic);
HostControl host(Serial, feedback, friction, haptic);

void printStatus() {
  Serial.print("Magnet: ");
  if (!friction.isReady()) {
    Serial.println("unavailable");
  } else if (friction.isActive()) {
    Serial.print(friction.dutyPercent());
    Serial.println("% PWM duty");
  } else {
    Serial.println(friction.isCoolingDown() ? "cooling down" : "off");
  }

  Serial.print("Vibration: ");
  if (haptic.isStopPending()) {
    Serial.println("stop unconfirmed, retrying I2C");
  } else if (!haptic.isReady()) {
    Serial.println("unavailable; check wiring and reset");
  } else {
    Serial.println(haptic.isActive() ? "on" : "off");
  }
}

void printHelp() {
  Serial.println("1 / 2 / 3 / 4  Magnet at 25 / 50 / 75 / 100% duty");
  Serial.println("m              Magnet at 100% duty");
  Serial.println("v              Vibration at 40% of configured drive");
  Serial.println("V              Vibration at 100% of configured drive");
  Serial.println("a              Start both bench pulses at full drive");
  Serial.println("t / b / e      Sticky target / boundary / leave region");
  Serial.println("n              Notification vibration");
  Serial.println("x              Stop both");
  Serial.println("s              Show actuator status");
  Serial.println("h or ?         Show this menu");
  Serial.print("Magnet pulse (ms): "); Serial.println(MAGNET_TEST_MS);
  Serial.print("Vibration pulse (ms): "); Serial.println(VIBRATION_TEST_MS);
}

void runFrictionTest(uint8_t duty) {
  host.releaseFriction();
  feedback.setRegion(MouseFeedback::Region::Free);
  const bool accepted = friction.isActive() ? friction.setDuty(duty)
                                            : friction.start(duty, MAGNET_TEST_MS);
  if (!accepted) {
    Serial.println("Magnet command rejected.");
    return;
  }
  Serial.print("Magnet duty: ");
  Serial.print(duty);
  Serial.println("%");
}

void runVibrationTest(uint8_t intensity) {
  if (!haptic.play(intensity, VIBRATION_TEST_MS)) {
    Serial.println("Vibration command rejected.");
  }
}

void setup() {
  friction.begin();
  Serial.begin(115200);
#if ARDUINO_USB_CDC_ON_BOOT && ARDUINO_USB_MODE
  // Bound USB backpressure so serial replies can't stall actuator timers.
  Serial.setTxTimeoutMs(1);
#endif

  if (Wire.begin(DRV_SDA_PIN, DRV_SCL_PIN, 100000)) {
    Wire.setTimeOut(20);
    haptic.begin(Wire);
  }

  printHelp();
  printStatus();
}

void handleBenchCommand(char input) {
  switch (input) {
    case '1': runFrictionTest(25); break;
    case '2': runFrictionTest(50); break;
    case '3': runFrictionTest(75); break;
    case '4':
    case 'm': runFrictionTest(100); break;
    case 'v': runVibrationTest(40); break;
    case 'V': runVibrationTest(100); break;
    case 'a': runFrictionTest(100); runVibrationTest(100); break;
    case 't': host.releaseFriction(); feedback.setRegion(MouseFeedback::Region::StickyTarget); break;
    case 'b': host.releaseFriction(); feedback.setRegion(MouseFeedback::Region::Boundary); break;
    case 'e': host.releaseFriction(); feedback.setRegion(MouseFeedback::Region::Free); break;
    case 'n':
      if (!feedback.notify()) Serial.println("Notification cue unavailable or busy.");
      break;
    case 'x': host.stop(); break;
    case 's': printStatus(); break;
    case 'h':
    case '?': printHelp(); break;
    case '\r':
    case '\n':
    case ' ': break;
    default: Serial.println("Send h for the command list."); break;
  }
}

void loop() {
  feedback.update();
  host.update();

  // Drain several bytes each pass while continuing to service stop timers.
  for (int i = 0; i < 32 && Serial.available() > 0; ++i) {
    const char input = Serial.read();
    if (host.consume(input)) continue;
    handleBenchCommand(input);
  }
}
