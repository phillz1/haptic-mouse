#pragma once

#include <Arduino.h>

// Drives an active-high MOSFET input. Duty is a drive setting, not a force.
class FrictionActuator {
 public:
  explicit FrictionActuator(uint8_t pin, uint32_t maxOnMs = 2000,
                            uint32_t cooldownMs = 1000, uint32_t pwmHz = 200);

  bool begin();
  // Starts a new interval. Rejects requests during an interval or cooldown.
  bool start(uint8_t dutyPercent, uint32_t durationMs, bool thawAfter = false);
  // Changes an active interval's duty without extending it. Zero stops it.
  bool setDuty(uint8_t dutyPercent);
  // Starts or refreshes a live stream. It stops if another update misses the deadline.
  bool refreshLiveDuty(uint8_t dutyPercent, uint32_t timeoutMs);
  void stop();
  void update();

  bool isReady() const { return ready_; }
  bool isActive() const { return active_; }
  bool isCoolingDown() const { return cooling_; }
  uint8_t dutyPercent() const { return dutyPercent_; }

 private:
  bool writeDuty(uint8_t dutyPercent);

  const uint8_t pin_;
  const uint32_t maxOnMs_;
  const uint32_t cooldownMs_;
  const uint32_t pwmHz_;
  bool ready_ = false;
  bool active_ = false;
  bool live_ = false;
  bool cooling_ = false;
  bool thawAfter_ = false;
  bool allowThaw_ = false;
  uint8_t dutyPercent_ = 0;
  uint32_t startedAt_ = 0;
  uint32_t durationMs_ = 0;
  uint32_t stoppedAt_ = 0;
};
