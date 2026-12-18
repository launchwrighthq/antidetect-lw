#include "chrome/browser/antidetect/one_window/one_window_close.h"

#include "base/values.h"
#include "chrome/browser/antidetect/automation/profile_bar_keys.h"
#include "chrome/browser/antidetect/one_window/one_window_state.h"
#include "chrome/browser/lifetime/browser_shutdown.h"
#include "chrome/browser/ui/browser_window/public/browser_collection.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/global_browser_collection.h"
#include "ui/base/base_window.h"
#include "ui/gfx/geometry/rect.h"

namespace antidetect {

namespace {

// The WindowShowState of contracts/src/engineInput.ts.
const char* ShowStateOf(const ui::BaseWindow* window) {
  if (window->IsFullscreen()) {
    return "fullscreen";
  }
  return window->IsMaximized() ? "maximized" : "normal";
}

base::DictValue BoundsDict(const gfx::Rect& rect) {
  return base::DictValue()
      .Set("x", rect.x())
      .Set("y", rect.y())
      .Set("width", rect.width())
      .Set("height", rect.height());
}

// The last active normal window, closing or not: the quit closes the windows
// one by one, so tab_target.h LastActiveNormalWindow can find none.
BrowserWindowInterface* LastNormalWindowOfQuit() {
  BrowserWindowInterface* found = nullptr;
  GlobalBrowserCollection::GetInstance()->ForEach(
      [&found](BrowserWindowInterface* browser) {
        if (browser->GetType() == BrowserWindowInterface::Type::TYPE_NORMAL) {
          found = browser;
        }
        return !found;
      },
      BrowserCollection::Order::kActivation);
  return found;
}

void ReportExitingOnce() {
  static bool reported = false;
  if (reported || StoppedByCore()) {
    return;
  }
  BrowserWindowInterface* browser = LastNormalWindowOfQuit();
  if (!browser || !browser->GetWindow()) {
    return;
  }
  reported = true;
  const ui::BaseWindow* window = browser->GetWindow();
  // No token wait: the process ends soon after.
  ProfileBarKeys::Get().ReportNow(
      base::DictValue()
          .Set("action", "exiting")
          .Set("restoredBounds", BoundsDict(window->GetRestoredBounds()))
          .Set("state", ShowStateOf(window)));
}

void ReportWindowClose() {
  ProfileBarKeys::Get().ReportNow(
      base::DictValue().Set("action", "windowClose"));
}

}  // namespace

bool OneWindowHoldsClose() {
  if (!OneWindowEnabled()) {
    return false;
  }
  if (browser_shutdown::IsTryingToQuit()) {
    ReportExitingOnce();
    return false;
  }
  ReportWindowClose();
  return true;
}

bool OneWindowKeepsLastTab(bool by_person) {
  if (!OneWindowEnabled() || browser_shutdown::IsTryingToQuit()) {
    return false;
  }
  if (by_person && !AgentClosesTab()) {
    ReportWindowClose();
  }
  return true;
}

}  // namespace antidetect
