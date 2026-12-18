#ifndef COMPONENTS_VIZ_COMMON_FRAME_SINKS_ANTIDETECT_STRICT_WAKE_MAC_H_
#define COMPONENTS_VIZ_COMMON_FRAME_SINKS_ANTIDETECT_STRICT_WAKE_MAC_H_

#include "base/apple/scoped_dispatch_object.h"
#include "base/time/time.h"

namespace viz {

// Wakes the current sequence at an exact time, so a delayed task that is due
// runs then. macOS fires the timers of a launchd job, and of each process that
// it starts, up to 75 ms late. A strict dispatch timer is exempt. The core
// runs as a launchd job, and a claimed frame rate draws from a timer.
class AntidetectStrictWake {
 public:
  AntidetectStrictWake();
  AntidetectStrictWake(const AntidetectStrictWake&) = delete;
  AntidetectStrictWake& operator=(const AntidetectStrictWake&) = delete;
  ~AntidetectStrictWake();

  // Replaces the wake that is set.
  void SetAt(base::TimeTicks time);

 private:
  base::apple::ScopedDispatchObject<dispatch_source_t> timer_;
};

}  // namespace viz

#endif  // COMPONENTS_VIZ_COMMON_FRAME_SINKS_ANTIDETECT_STRICT_WAKE_MAC_H_
