#include "components/viz/common/frame_sinks/antidetect_exact_wake_win.h"

#include <windows.h>

#include <algorithm>

#include "base/location.h"
#include "base/logging.h"

namespace viz {

AntidetectExactWake::AntidetectExactWake()
    : timer_(::CreateWaitableTimerExW(nullptr,
                                      nullptr,
                                      CREATE_WAITABLE_TIMER_HIGH_RESOLUTION,
                                      TIMER_ALL_ACCESS)) {
  if (!timer_.is_valid()) {
    PLOG(ERROR) << "antidetect: no high resolution timer, a claimed frame rate "
                   "is uneven on a battery";
    return;
  }
  watcher_.StartWatchingMultipleTimes(timer_.get(), this, FROM_HERE);
}

AntidetectExactWake::~AntidetectExactWake() = default;

void AntidetectExactWake::SetAt(base::TimeTicks time) {
  if (!timer_.is_valid()) {
    return;
  }
  time_ = time;
  const base::TimeDelta wait =
      std::max(time - base::TimeTicks::Now(), base::TimeDelta());
  // A negative due time is relative, in units of 100 ns.
  LARGE_INTEGER due;
  due.QuadPart = -wait.InNanoseconds() / 100;
  if (!::SetWaitableTimerEx(timer_.get(), &due, /*lPeriod=*/0, nullptr, nullptr,
                            nullptr, /*TolerableDelay=*/0)) {
    PLOG(ERROR) << "antidetect: SetWaitableTimerEx failed";
  }
}

void AntidetectExactWake::OnObjectSignaled(HANDLE object) {
  // The timer can end a little early, and the pump then waits for an interrupt.
  if (base::TimeTicks::Now() < time_) {
    SetAt(time_);
  }
}

}  // namespace viz
