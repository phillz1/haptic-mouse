#include "HapticMotor.h"

namespace {
constexpr uint32_t STOP_RETRY_MS = 50;
}

HapticMotor::HapticMotor(uint32_t maxPulseMs, uint8_t maxDrive)
    : maxPulseMs_(maxPulseMs), maxDrive_(constrain(maxDrive, 1, 127)) {}

bool HapticMotor::begin(TwoWire& bus) {
  if (ready_) return true;

  bus_ = &bus;
  if (!driver_.begin(bus_)) return false;
  // Adafruit begin() configures an open-loop ERM. Start RTP with zero drive.
  // A checked write lets the sketch report a failed stop and retry it.
  stopPending_ = !writeRegister(DRV2605_REG_RTPIN, 0);
  lastStopAttemptAt_ = millis();
  if (stopPending_) return false;

  active_ = false;
  ready_ = writeRegister(DRV2605_REG_MODE, DRV2605_MODE_REALTIME);
  return ready_;
}

bool HapticMotor::play(uint8_t intensityPercent, uint32_t durationMs) {
  update();
  if (!ready_ || active_ || intensityPercent == 0 || intensityPercent > 100 ||
      durationMs == 0 || durationMs > maxPulseMs_) {
    return false;
  }

  // Round up so even the lowest nonzero command sends a nonzero drive.
  const uint8_t drive = (maxDrive_ * intensityPercent + 99U) / 100U;
  if (!writeRegister(DRV2605_REG_RTPIN, drive)) {
    ready_ = false;
    stopPending_ = true;
    stop();
    return false;
  }

  startedAt_ = millis();
  durationMs_ = durationMs;
  active_ = true;
  return true;
}

void HapticMotor::stop() {
  if (!active_ && !stopPending_) return;
  lastStopAttemptAt_ = millis();
  stopPending_ = !writeRegister(DRV2605_REG_RTPIN, 0);
  active_ = false;
  if (stopPending_) ready_ = false;
}

void HapticMotor::update() {
  const uint32_t now = millis();
  if (stopPending_ && now - lastStopAttemptAt_ >= STOP_RETRY_MS) {
    stop();
  }
  if (active_ && now - startedAt_ >= durationMs_) stop();
}

bool HapticMotor::writeRegister(uint8_t address, uint8_t value) {
  bus_->beginTransmission(DRV2605_ADDR);
  bus_->write(address);
  bus_->write(value);
  return bus_->endTransmission() == 0;
}
