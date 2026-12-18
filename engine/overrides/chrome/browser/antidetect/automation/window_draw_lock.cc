#include "chrome/browser/antidetect/automation/window_draw_lock.h"

#include "content/public/browser/web_contents.h"

#if defined(USE_AURA)
#include "ui/aura/window.h"
#endif

namespace antidetect {

namespace {

#if defined(USE_AURA)
aura::WindowTreeHost* HostOf(content::WebContents* tab) {
  aura::Window* view = tab ? tab->GetNativeView() : nullptr;
  return view ? view->GetHost() : nullptr;
}
#endif

gfx::AcceleratedWidget WindowOf(content::WebContents* tab) {
#if defined(USE_AURA)
  if (aura::WindowTreeHost* host = HostOf(tab)) {
    return host->GetAcceleratedWidget();
  }
#endif
  return gfx::kNullAcceleratedWidget;
}

}  // namespace

WindowDrawLock::WindowDrawLock(content::WebContents* tab)
    : window_(WindowOf(tab)) {
#if defined(USE_AURA)
  if (aura::WindowTreeHost* host = HostOf(tab)) {
    lock_ = host->CreateVideoCaptureLock();
  }
#endif
}

WindowDrawLock::~WindowDrawLock() = default;

bool WindowDrawLock::IsOnWindowOf(content::WebContents* tab) const {
  return window_ == WindowOf(tab);
}

}  // namespace antidetect
