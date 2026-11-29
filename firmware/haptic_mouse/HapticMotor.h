#pragma once

#include <Arduino.h>
#include <Wire.h>
#include <Adafruit_DRV2605.h>

class HapticMotor {
 public:
  explicit HapticMotor(uint32_t maxPulseMs = 500, uint8_t maxDrive = 100);

  // The caller owns and starts the I2C bus before calling begin().
  bool begin(TwoWire& bus);
  // Intensity is 1-100% of maxDrive. An active pulse cannot be extended.
  bool play(uint8_t intensityPercent, uint32_t durationMs);
  void refreshBuzz(uint8_t intensityPercent, uint32_t timeoutMs);
  void stopBuzz();
  void stop();
  void update();

  bool isReady() const { return ready_; }
  bool isActive() const { return active_; }
  bool isStopPending() const { return stopPending_; }

 private:
  bool writeRegister(uint8_t address, uint8_t value);

  const uint32_t maxPulseMs_;
  const uint8_t maxDrive_;
  Adafruit_DRV2605 driver_;
  TwoWire* bus_ = nullptr;
  bool ready_ = false;
  bool active_ = false;
  uint8_t buzzPercent_ = 0;
  bool stopPending_ = false;
  uint32_t startedAt_ = 0;
  uint32_t durationMs_ = 0;
  uint32_t lastStopAttemptAt_ = 0;
};
