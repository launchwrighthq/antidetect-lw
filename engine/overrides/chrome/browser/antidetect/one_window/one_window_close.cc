#include "chrome/browser/antidetect/one_window/one_window_close.h"

#include "base/values.h"
#include "chrome/browser/antidetect/automation/profile_bar_keys.h"
#include "chrome/browser/antidetect/one_window/one_window_state.h"
#include "chrome/browser/lifetime/browser_shutdown.h"
#include "chrome/browser/ui/browser_window/public/browser_collection.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/desktop_browser_window_capabilities.h"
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

// lastWindow tells the core that this engine holds only the close of the
// last normal window, so a popup in its tab list is no second window.
void ReportWindowClose() {
  ProfileBarKeys::Get().ReportNow(base::DictValue()
                                      .Set("action", "windowClose")
                                      .Set("lastWindow", true));
}

bool Closing(BrowserWindowInterface* browser) {
  return browser->capabilities()->IsAttemptingToCloseBrowser();
}

// One engine runs one profile, so each normal window of the process is a
// window of the profile.
bool OtherNormalWindowOpen(const BrowserWindowInterface* browser) {
  bool found = false;
  GlobalBrowserCollection::GetInstance()->ForEach(
      [&](BrowserWindowInterface* other) {
        found = other != browser &&
                other->GetType() == BrowserWindowInterface::Type::TYPE_NORMAL &&
                !Closing(other);
        return !found;
      });
  return found;
}

// Closing windows included: a window that closes closes its tabs last.
BrowserWindowInterface* WindowOfStrip(const TabStripModel* strip) {
  BrowserWindowInterface* found = nullptr;
  GlobalBrowserCollection::GetInstance()->ForEach(
      [&](BrowserWindowInterface* browser) {
        if (browser->GetTabStripModel() == strip) {
          found = browser;
        }
        return !found;
      });
  return found;
}

// A window that already closes, as a second window does after its close
// button, is no last window: its tabs and its frame go.
bool LastWindowOfProfile(BrowserWindowInterface* browser) {
  return browser && !Closing(browser) && !OtherNormalWindowOpen(browser);
}

}  // namespace

bool OneWindowHoldsClose(BrowserWindowInterface* browser) {
  if (!OneWindowEnabled()) {
    return false;
  }
  if (browser_shutdown::IsTryingToQuit()) {
    ReportExitingOnce();
    return false;
  }
  if (!LastWindowOfProfile(browser)) {
    return false;
  }
  ReportWindowClose();
  return true;
}

bool OneWindowKeepsLastTab(const TabStripModel* strip, bool by_person) {
  if (!OneWindowEnabled() || browser_shutdown::IsTryingToQuit() ||
      !LastWindowOfProfile(WindowOfStrip(strip))) {
    return false;
  }
  if (by_person && !AgentClosesTab()) {
    ReportWindowClose();
  }
  return true;
}

}  // namespace antidetect
