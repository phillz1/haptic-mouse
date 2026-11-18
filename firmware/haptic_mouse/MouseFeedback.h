#pragma once

#include "FrictionActuator.h"
#include "HapticMotor.h"

// Translates cursor events into effects. The host owns cursor hit testing.
class MouseFeedback {
 public:
  enum class Region { Free, StickyTarget, Boundary };

  MouseFeedback(FrictionActuator& friction, HapticMotor& haptic);

  // Report the region under the cursor. Repeated reports do not replay cues.
  void setRegion(Region region);
  bool notify();
  void stop();
  void update();

 private:
  FrictionActuator& friction_;
  HapticMotor& haptic_;
  Region region_ = Region::Free;
};
