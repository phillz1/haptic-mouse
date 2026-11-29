#include "FrictionActuator.h"

namespace {
constexpr uint8_t PWM_BITS = 8;
constexpr uint16_t FULL_DUTY = (1U << PWM_BITS) - 1;
}

FrictionActuator::FrictionActuator(uint8_t pin, uint32_t maxOnMs,
                                   uint32_t cooldownMs, uint32_t pwmHz)
    : pin_(pin), maxOnMs_(maxOnMs), cooldownMs_(cooldownMs), pwmHz_(pwmHz) {}

bool FrictionActuator::begin() {
  if (ready_) return true;

  pinMode(pin_, OUTPUT);
  digitalWrite(pin_, LOW);
  ready_ = ledcAttach(pin_, pwmHz_, PWM_BITS);
  return ready_ && writeDuty(0);
}

bool FrictionActuator::writeDuty(uint8_t dutyPercent) {
  const uint32_t counts = (FULL_DUTY * dutyPercent + 50U) / 100U;
  if (ledcWrite(pin_, counts)) {
    dutyPercent_ = dutyPercent;
    return true;
  }

  // Fall back to a low GPIO output if the PWM channel stops responding.
  ledcDetach(pin_);
  pinMode(pin_, OUTPUT);
  digitalWrite(pin_, LOW);
  ready_ = false;
  dutyPercent_ = 0;
  return false;
}

bool FrictionActuator::start(uint8_t dutyPercent, uint32_t durationMs, bool thawAfter) {
  update();
  if (!ready_ || active_ || cooling_ || dutyPercent == 0 || dutyPercent > 100 ||
      durationMs == 0 || durationMs > maxOnMs_) {
    return false;
  }

  if (!writeDuty(dutyPercent)) return false;
  startedAt_ = millis();
  durationMs_ = durationMs;
  thawAfter_ = thawAfter;
  active_ = true;
  return true;
}

bool FrictionActuator::setDuty(uint8_t dutyPercent) {
  update();
  if (!ready_ || dutyPercent > 100) return false;
  if (dutyPercent == 0) {
    stop();
    return ready_;
  }
  if (!active_ || (cooling_ && dutyPercent > 24)) return false;
  if (dutyPercent == dutyPercent_) return true;
  if (writeDuty(dutyPercent)) return true;

  stop();
  return false;
}

bool FrictionActuator::refreshLiveDuty(uint8_t dutyPercent, uint32_t timeoutMs) {
  update();
  if (!ready_ || (cooling_ && !(allowThaw_ && dutyPercent <= 24)) || (active_ && !live_) || dutyPercent == 0 ||
      dutyPercent > 100 || timeoutMs == 0 || timeoutMs > maxOnMs_) {
    return false;
  }

  if (dutyPercent != dutyPercent_ && !writeDuty(dutyPercent)) {
    stop();
    return false;
  }
  startedAt_ = millis();
  durationMs_ = timeoutMs;
  active_ = live_ = true;
  return true;
}

void FrictionActuator::stop() {
  allowThaw_ = thawAfter_ = false;
  if (!active_) return;
  if (ready_) writeDuty(0);
  active_ = false;
  if (!live_) {
    stoppedAt_ = millis();
    cooling_ = cooldownMs_ > 0;
  }
  live_ = false;
}

void FrictionActuator::update() {
  const uint32_t now = millis();
  if (cooling_ && now - stoppedAt_ >= cooldownMs_) cooling_ = false;
  if (active_ && now - startedAt_ >= durationMs_) {
    const bool completedFreeze = thawAfter_;
    stop();
    // Only a naturally completed freeze permits low-duty drag in cooldown.
    allowThaw_ = completedFreeze;
  }
}
