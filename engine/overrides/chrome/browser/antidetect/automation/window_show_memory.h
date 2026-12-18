#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_WINDOW_SHOW_MEMORY_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_WINDOW_SHOW_MEMORY_H_

#include <string>

#include "ui/gfx/geometry/rect.h"

class BrowserWindowInterface;

namespace antidetect {

// The show state and the normal-state bounds of a browser window, for
// getWindowBounds and the switch of one-window spec 2.4. A minimized window
// gives the values from before it minimized: ui::BaseWindow reports no state
// to restore to, and X11 drops the restored bounds of a maximized window that
// minimizes.
struct WindowShow {
  // "normal", "maximized" or "fullscreen".
  std::string state;
  bool minimized = false;
  // Screen DIP.
  gfx::Rect restored_bounds;
};

// Starts to record the show state of every browser window. Call it once on
// the UI thread at startup; a later call does nothing.
void WatchWindowShows();

WindowShow WindowShowOf(BrowserWindowInterface* browser);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_WINDOW_SHOW_MEMORY_H_
