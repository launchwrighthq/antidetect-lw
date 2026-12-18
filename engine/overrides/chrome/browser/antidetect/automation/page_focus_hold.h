#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_PAGE_FOCUS_HOLD_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_PAGE_FOCUS_HOLD_H_

#include <memory>

#include "base/memory/weak_ptr.h"
#include "base/scoped_observation.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "chrome/browser/antidetect/automation/window_draw_lock.h"
#include "chrome/browser/ui/browser_window/public/browser_collection_observer.h"
#include "chrome/browser/ui/browser_window/public/global_browser_collection.h"
#include "chrome/browser/ui/tabs/tab_strip_model_observer.h"

class BrowserTabStripTracker;
class BrowserWindowInterface;

namespace content {
class WebContents;
}

namespace antidetect {

// Keeps one driven tab focused and visible while an agent drives it
// (agent-control spec 2.5, D7, D17). Each tab driver has its own hold, so
// two tabs in two windows hold at the same time. A gesture starts the hold.
// While it holds, the page reads document.hasFocus() true, gets no blur when
// another application takes OS focus, and stays visible when another window
// covers it. No OS window is activated. The hold ends 30 s after the last
// gesture ends, when the person makes another tab of its window active or
// activates a window whose active tab no hold keeps, or with the session.
// The window of the held tab keeps drawing while the hold is on, also when it
// is minimized (frameless-windows spec D1).
class PageFocusHold : public TabStripModelObserver,
                      public BrowserCollectionObserver {
 public:
  PageFocusHold();
  PageFocusHold(const PageFocusHold&) = delete;
  PageFocusHold& operator=(const PageFocusHold&) = delete;
  ~PageFocusHold() override;

  // Starts the hold on `tab` at the start of a gesture, or moves it there
  // from another tab. The window stops while the gesture plays.
  void Hold(content::WebContents* tab);
  // Starts the window of the current hold when a gesture ends or fails.
  void Renew();

  // The window after the last gesture: 30 s, or the value of the test-only
  // switch --antidetect-test-focus-hold-ms.
  static base::TimeDelta Window();

  // Makes `browser` the last active window, as the default tab of spec 2.13
  // needs, and keeps every hold: the person activated no window.
  static void SetLastActiveKeepingHolds(BrowserWindowInterface* browser);

 private:
  void Release();

  // TabStripModelObserver:
  void OnTabStripModelChanged(
      TabStripModel* tab_strip_model,
      const TabStripModelChange& change,
      const TabStripSelectionChange& selection) override;
  // BrowserCollectionObserver:
  void OnBrowserActivated(BrowserWindowInterface* browser) override;

  base::WeakPtr<content::WebContents> held_;
  // On the window of held_. A gesture after a move to another window takes
  // the lock of the new window.
  std::unique_ptr<WindowDrawLock> draw_lock_;
  base::OneShotTimer expiry_;
  std::unique_ptr<BrowserTabStripTracker> tab_strips_;
  base::ScopedObservation<GlobalBrowserCollection, BrowserCollectionObserver>
      browsers_{this};
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_PAGE_FOCUS_HOLD_H_
