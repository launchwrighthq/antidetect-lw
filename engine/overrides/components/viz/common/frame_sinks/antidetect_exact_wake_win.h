#ifndef COMPONENTS_VIZ_COMMON_FRAME_SINKS_ANTIDETECT_EXACT_WAKE_WIN_H_
#define COMPONENTS_VIZ_COMMON_FRAME_SINKS_ANTIDETECT_EXACT_WAKE_WIN_H_

#include "base/time/time.h"
#include "base/win/object_watcher.h"
#include "base/win/scoped_handle.h"

namespace viz {

// Wakes the current sequence at an exact time, so a delayed task that is due
// runs then. The wait of a message pump ends on a timer interrupt, and on a
// battery base/time/time_win.cc asks for one each 8 ms only. A high resolution
// waitable timer does not depend on that interval, and it changes it for no
// other thread.
class AntidetectExactWake : public base::win::ObjectWatcher::Delegate {
 public:
  AntidetectExactWake();
  AntidetectExactWake(const AntidetectExactWake&) = delete;
  AntidetectExactWake& operator=(const AntidetectExactWake&) = delete;
  ~AntidetectExactWake() override;

  // Replaces the wake that is set.
  void SetAt(base::TimeTicks time);

 private:
  void OnObjectSignaled(HANDLE object) override;

  base::TimeTicks time_;
  base::win::ScopedHandle timer_;
  // Posts OnObjectSignaled to the sequence. It stops before `timer_` closes.
  base::win::ObjectWatcher watcher_;
};

}  // namespace viz

#endif  // COMPONENTS_VIZ_COMMON_FRAME_SINKS_ANTIDETECT_EXACT_WAKE_WIN_H_
