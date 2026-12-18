#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_TAB_DRIVER_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_TAB_DRIVER_H_

#include <memory>

#include "base/containers/circular_deque.h"
#include "base/memory/raw_ptr.h"
#include "base/time/time.h"
#include "chrome/browser/antidetect/automation/file_chooser_slot.h"
#include "chrome/browser/antidetect/automation/page_focus_hold.h"
#include "ui/gfx/geometry/point_f.h"

namespace antidetect {

class HeldInput;
class InputReplay;

// The mark of the replay steps of one tab (window-synchronizer spec 2.3). The
// leader capture skips an event under the mark, so a gesture that the core
// sends into a capturing engine never comes back as person input. A step's
// events carry its planned time as their stamp; an event that reaches the
// observer after the step, as through an asynchronous hit test, still matches.
class ReplayMark {
 public:
  ReplayMark();
  ReplayMark(const ReplayMark&) = delete;
  ReplayMark& operator=(const ReplayMark&) = delete;
  ~ReplayMark();

  // A step with planned time `stamp` starts. End may run more than once.
  void Begin(base::TimeTicks stamp);
  void End();
  // True while a step runs, or for an event stamped with a recent step's time.
  bool Covers(base::TimeTicks stamp) const;
  // True while a step runs, or for 2 s after the last step began.
  bool Recent() const;

 private:
  bool stepping_ = false;
  base::TimeTicks last_begin_;
  // The planned times of the newest steps.
  base::circular_deque<base::TimeTicks> stamps_;
};

// The agent state of one tab (agent-control spec 2.13, D17). The session
// keeps one per tab it drove, so two tabs replay, hold page focus and keep an
// armed file selection each on their own.
struct TabDriver {
  TabDriver();
  TabDriver(const TabDriver&) = delete;
  TabDriver& operator=(const TabDriver&) = delete;
  ~TabDriver();

  // The gesture that plays now on the tab, or null (gesture_in_progress).
  std::unique_ptr<InputReplay> replay;
  PageFocusHold focus_hold;
  // The armed file selection of armFileChooser (spec 2.6).
  FileChooserSlot file_slot;
  // The last pointer position of a replay, in viewport CSS pixels.
  gfx::PointF pointer;
  // An input call activated the tab, so its next replay waits until the page
  // shows (spec 2.13).
  bool awaiting_shown = false;
  ReplayMark replay_mark;
  // The held input of the tab's window, set by each input call
  // (input_start.h).
  raw_ptr<HeldInput> held = nullptr;
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_TAB_DRIVER_H_
