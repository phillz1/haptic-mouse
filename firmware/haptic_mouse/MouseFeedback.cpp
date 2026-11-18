#include "MouseFeedback.h"

namespace {
// Starting values for testing on the assembled mouse and steel-backed pad.
constexpr uint32_t REGION_FRICTION_MS = 1000;
constexpr uint8_t TARGET_DUTY = 55;
constexpr uint8_t BOUNDARY_DUTY = 85;
constexpr uint32_t TARGET_CUE_MS = 120;
constexpr uint32_t BOUNDARY_CUE_MS = 180;
constexpr uint32_t NOTIFICATION_CUE_MS = 150;
}

MouseFeedback::MouseFeedback(FrictionActuator& friction, HapticMotor& haptic)
    : friction_(friction), haptic_(haptic) {}

void MouseFeedback::setRegion(Region region) {
  if (region == region_) return;
  region_ = region;

  if (region == Region::Free) {
    friction_.stop();
    return;
  }

  const bool boundary = region == Region::Boundary;
  const uint8_t duty = boundary ? BOUNDARY_DUTY : TARGET_DUTY;
  if (friction_.isActive()) {
    friction_.setDuty(duty);
  } else {
    friction_.start(duty, REGION_FRICTION_MS);
  }
  haptic_.play(boundary ? 100 : 80, boundary ? BOUNDARY_CUE_MS : TARGET_CUE_MS);
}

bool MouseFeedback::notify() {
  return haptic_.play(100, NOTIFICATION_CUE_MS);
}

void MouseFeedback::stop() {
  region_ = Region::Free;
  friction_.stop();
  haptic_.stop();
}

void MouseFeedback::update() {
  friction_.update();
  haptic_.update();
}
