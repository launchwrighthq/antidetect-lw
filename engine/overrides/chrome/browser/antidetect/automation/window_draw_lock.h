#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_WINDOW_DRAW_LOCK_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_WINDOW_DRAW_LOCK_H_

#include <memory>

#include "ui/gfx/native_ui_types.h"

#if defined(USE_AURA)
#include "ui/aura/window_tree_host.h"
#endif

namespace content {
class WebContents;
}

namespace antidetect {

// Keeps the OS window of a tab drawing while it lives (frameless-windows spec
// D1, D2). It holds one aura::WindowTreeHost::VideoCaptureLock. Under that
// lock the Wayland frame code stops waiting for the frame callback of the
// compositor, which a minimized window never gets. The lock is on the window,
// so the page reads no capture state. macOS has no aura and takes no lock.
class WindowDrawLock {
 public:
  // Takes no lock when the view of `tab` is in no window.
  explicit WindowDrawLock(content::WebContents* tab);
  WindowDrawLock(const WindowDrawLock&) = delete;
  WindowDrawLock& operator=(const WindowDrawLock&) = delete;
  ~WindowDrawLock();

  // True when the lock is on the window that shows `tab` now.
  bool IsOnWindowOf(content::WebContents* tab) const;

 private:
  gfx::AcceleratedWidget window_ = gfx::kNullAcceleratedWidget;
#if defined(USE_AURA)
  std::unique_ptr<aura::WindowTreeHost::VideoCaptureLock> lock_;
#endif
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_WINDOW_DRAW_LOCK_H_
