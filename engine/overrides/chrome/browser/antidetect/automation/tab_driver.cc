#include "chrome/browser/antidetect/automation/tab_driver.h"

#include <algorithm>

#include "chrome/browser/antidetect/automation/input_replay.h"

namespace antidetect {

namespace {

// A gesture plays at most a few hundred steps; the newest 256 stamps cover
// the events that the input router still holds.
constexpr size_t kMarkedStamps = 256;
constexpr base::TimeDelta kRecentStep = base::Seconds(2);

}  // namespace

ReplayMark::ReplayMark() = default;
ReplayMark::~ReplayMark() = default;

void ReplayMark::Begin(base::TimeTicks stamp) {
  stepping_ = true;
  last_begin_ = base::TimeTicks::Now();
  stamps_.push_back(stamp);
  if (stamps_.size() > kMarkedStamps) {
    stamps_.pop_front();
  }
}

void ReplayMark::End() {
  stepping_ = false;
}

bool ReplayMark::Covers(base::TimeTicks stamp) const {
  return stepping_ ||
         (!stamp.is_null() &&
          std::find(stamps_.begin(), stamps_.end(), stamp) != stamps_.end());
}

bool ReplayMark::Recent() const {
  return stepping_ || (!last_begin_.is_null() &&
                       base::TimeTicks::Now() - last_begin_ < kRecentStep);
}

TabDriver::TabDriver() = default;
TabDriver::~TabDriver() = default;

}  // namespace antidetect
