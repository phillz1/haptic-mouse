#include "HostControl.h"

#include <stdio.h>
#include <string.h>

namespace {
constexpr uint32_t HOST_TIMEOUT_MS = 250;
constexpr uint32_t FREEZE_MS = 1500;
constexpr uint32_t CLICK_MS = 70;
constexpr uint32_t RIDGE_CLICK_MS = 40;
constexpr uint32_t CLICK_GAP_MS = 10;
}

HostControl::HostControl(Stream& serial, MouseFeedback& feedback,
                         FrictionActuator& friction, HapticMotor& haptic)
    : serial_(serial), feedback_(feedback), friction_(friction), haptic_(haptic) {}

bool HostControl::consume(char byte) {
  if (byte == '@') {
    receiving_ = true;
    overflowed_ = false;
    length_ = 0;
    return true;
  }
  if (!receiving_) return false;

  if (byte == '\n') {
    receiving_ = false;
    if (!overflowed_) {
      command_[length_] = '\0';
      handleCommand();
    }
  } else if (byte != '\r') {
    if (length_ < sizeof(command_) - 1 && byte >= ' ' && byte <= '~' && !overflowed_) {
      command_[length_++] = byte;
    } else {
      overflowed_ = true;
    }
  }
  return true;
}

void HostControl::handleCommand() {
  if (strcmp(command_, "HELLO") == 0) {
    serial_.println("HAPTIC_MOUSE 1");
    return;
  }
  if (strcmp(command_, "CAPS") == 0) {
    serial_.println("CAPS FREEZE");
    serial_.println("CAPS BUZZ");
    serial_.print("CAPS CLICK_GAP ");
    serial_.println(CLICK_GAP_MS);
    serial_.println("CAPS TERRAIN_CLICK");
    return;
  }
  if (strncmp(command_, "FREEZE ", 7) == 0) {
    unsigned duty = 0;
    if (length_ < 8 || length_ > 10) return;
    for (size_t i = 7; i < length_; ++i) {
      if (command_[i] < '0' || command_[i] > '9') return;
      duty = duty * 10 + (command_[i] - '0');
    }
    if (duty == 0 || duty > 100) return;
    releaseFriction();
    haptic_.stopBuzz();
    serial_.println(friction_.start(duty, FREEZE_MS, true) ? "FREEZE OK" : "FREEZE BUSY");
    return;
  }
  if (strcmp(command_, "CLICK") == 0) {
    requestClick(CLICK_MS, 100, true);
    return;
  }
  if (strncmp(command_, "TERRAIN ", 8) == 0) {
    if (length_ < 12 || length_ > 14) return;
    uint32_t durationMs;
    if (strncmp(command_ + 8, "40 ", 3) == 0) durationMs = RIDGE_CLICK_MS;
    else if (strncmp(command_ + 8, "70 ", 3) == 0) durationMs = CLICK_MS;
    else return;
    unsigned intensity = 0;
    for (size_t i = 11; i < length_; ++i) {
      if (command_[i] < '0' || command_[i] > '9') return;
      intensity = intensity * 10 + (command_[i] - '0');
    }
    if (intensity >= 55 && intensity <= 100) requestClick(durationMs, intensity, false);
    return;
  }
  if (strcmp(command_, "STOP") == 0) {
    stop();
    serial_.println("STOP OK");
    return;
  }
  if (length_ < 3 || length_ > 5 || (command_[0] != 'F' && command_[0] != 'V') || command_[1] != ' ') return;

  unsigned duty = 0;
  for (size_t i = 2; i < length_; ++i) {
    if (command_[i] < '0' || command_[i] > '9') return;
    duty = duty * 10 + (command_[i] - '0');
  }
  if (duty > 100) return;
  if (command_[0] == 'F') applyFriction(duty);
  else if (!clickSpacingMs_ && !clickQueued_) haptic_.refreshBuzz(duty, HOST_TIMEOUT_MS);
}

void HostControl::applyFriction(uint8_t duty) {
  if (duty == 0) {
    releaseFriction();
    feedback_.setRegion(MouseFeedback::Region::Free);
    friction_.stop();
  } else {
    if (!streaming_) feedback_.setRegion(MouseFeedback::Region::Free);
    streaming_ = friction_.refreshLiveDuty(duty, HOST_TIMEOUT_MS);
  }

  const char* state;
  if (!friction_.isReady()) {
    state = "UNAVAILABLE";
  } else if (friction_.isActive()) {
    state = "ON";
  } else {
    state = friction_.isCoolingDown() ? "COOLDOWN" : "OFF";
  }
  char reply[24];
  snprintf(reply, sizeof(reply), "F %u %s", static_cast<unsigned>(friction_.dutyPercent()), state);
  serial_.println(reply);
}

void HostControl::releaseFriction() {
  if (!streaming_) return;
  friction_.stop();
  streaming_ = false;
}

void HostControl::requestClick(uint32_t durationMs, uint8_t intensity, bool allowQueue) {
  haptic_.stopBuzz();
  if (!haptic_.isReady()) {
    serial_.println("V UNAVAILABLE");
  } else if (clickQueued_) {
    serial_.println("V BUSY");
  } else if (haptic_.isActive() || clickSpacingMs_) {
    clickQueued_ = allowQueue;
    serial_.println(allowQueue ? "V QUEUED" : "V BUSY");
  } else {
    playClick(durationMs, intensity);
  }
}

void HostControl::playClick(uint32_t durationMs, uint8_t intensity) {
  clickQueued_ = false;
  if (haptic_.play(intensity, durationMs)) {
    clickStartedAt_ = millis();
    clickSpacingMs_ = durationMs + CLICK_GAP_MS;
    serial_.println("V OK");
  } else {
    serial_.println(haptic_.isReady() ? "V BUSY" : "V UNAVAILABLE");
  }
}

void HostControl::stop() {
  clickQueued_ = false;
  releaseFriction();
  feedback_.stop();
}

void HostControl::update() {
  const uint32_t now = millis();
  if (streaming_ && !friction_.isActive()) releaseFriction();
  if (clickSpacingMs_ && now - clickStartedAt_ >= clickSpacingMs_) {
    clickSpacingMs_ = 0;
  }
  if (clickQueued_ && !haptic_.isActive() && !clickSpacingMs_) playClick(CLICK_MS, 100);
}
