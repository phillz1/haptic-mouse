#pragma once

#include "MouseFeedback.h"

// Handles framed desktop messages alongside the original Serial Monitor menu.
class HostControl {
 public:
  HostControl(Stream& serial, MouseFeedback& feedback, FrictionActuator& friction,
              HapticMotor& haptic);

  bool consume(char byte);
  void update();
  void releaseFriction();
  void stop();

 private:
  void handleCommand();
  void applyFriction(uint8_t duty);
  void requestClick(uint32_t durationMs, uint8_t intensity, bool allowQueue);
  void playClick(uint32_t durationMs, uint8_t intensity);

  Stream& serial_;
  MouseFeedback& feedback_;
  FrictionActuator& friction_;
  HapticMotor& haptic_;
  char command_[16] = {};
  size_t length_ = 0;
  bool receiving_ = false;
  bool overflowed_ = false;
  bool streaming_ = false;
  bool clickQueued_ = false;
  uint32_t clickSpacingMs_ = 0;
  uint32_t clickStartedAt_ = 0;
};
