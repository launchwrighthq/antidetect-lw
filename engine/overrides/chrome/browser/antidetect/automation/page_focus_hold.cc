#include "chrome/browser/antidetect/automation/page_focus_hold.h"

#include <string>

#include "base/command_line.h"
#include "base/functional/bind.h"
#include "base/strings/string_number_conversions.h"
#include "chrome/browser/ui/browser_active_state_manager/browser_active_state_manager.h"
#include "chrome/browser/ui/browser_tab_strip_tracker.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "content/public/browser/antidetect_automation.h"
#include "content/public/browser/web_contents.h"

namespace antidetect {

namespace {

constexpr base::TimeDelta kHoldWindow = base::Seconds(30);
constexpr char kTestHoldSwitch[] = "antidetect-test-focus-hold-ms";

// True while SetLastActiveKeepingHolds runs.
bool g_keep_holds = false;

}  // namespace

PageFocusHold::PageFocusHold() = default;

PageFocusHold::~PageFocusHold() {
  Release();
}

// static
base::TimeDelta PageFocusHold::Window() {
  const std::string value =
      base::CommandLine::ForCurrentProcess()->GetSwitchValueASCII(
          kTestHoldSwitch);
  int ms = 0;
  return base::StringToInt(value, &ms) && ms > 0 ? base::Milliseconds(ms)
                                                 : kHoldWindow;
}

// static
void PageFocusHold::SetLastActiveKeepingHolds(BrowserWindowInterface* browser) {
  // The pair moves `browser` to the front of the activation order and leaves
  // it inactive, as the OS shows it. BrowserView::Show makes the same call
  // before the OS activates the window.
  BrowserActiveStateManager* state = BrowserActiveStateManager::From(browser);
  if (state->IsActive()) {
    return;
  }
  g_keep_holds = true;
  state->DidBecomeActive();
  state->DidBecomeInactive();
  g_keep_holds = false;
}

void PageFocusHold::Hold(content::WebContents* tab) {
  if (held_.get() != tab) {
    Release();
  }
  if (!tab) {
    return;
  }
  if (!held_) {
    held_ = tab->GetWeakPtr();
    content::AntidetectHoldPageFocus(tab, true);
  }
  if (!draw_lock_ || !draw_lock_->IsOnWindowOf(tab)) {
    draw_lock_ = std::make_unique<WindowDrawLock>(tab);
  }
  if (!tab_strips_) {
    tab_strips_ = std::make_unique<BrowserTabStripTracker>(this, nullptr);
    tab_strips_->Init();
    browsers_.Observe(GlobalBrowserCollection::GetInstance());
  }
  // A gesture can outlast the window, such as a long text; the window
  // starts again when the replay ends (InputReplay::Complete).
  expiry_.Stop();
}

void PageFocusHold::Renew() {
  if (held_) {
    expiry_.Start(FROM_HERE, Window(),
                  base::BindOnce(&PageFocusHold::Release,
                                 base::Unretained(this)));
  }
}

void PageFocusHold::Release() {
  expiry_.Stop();
  draw_lock_.reset();
  content::WebContents* tab = held_.get();
  held_.reset();
  if (tab) {
    content::AntidetectHoldPageFocus(tab, false);
  }
}

void PageFocusHold::OnTabStripModelChanged(
    TabStripModel* tab_strip_model,
    const TabStripModelChange& change,
    const TabStripSelectionChange& selection) {
  if (held_ && selection.active_tab_changed() &&
      selection.old_contents == held_.get()) {
    Release();
  }
}

void PageFocusHold::OnBrowserActivated(BrowserWindowInterface* browser) {
  content::WebContents* active =
      browser->GetTabStripModel()->GetActiveWebContents();
  if (held_ && !g_keep_holds && active != held_.get() &&
      !content::AntidetectPageVisibilityHeld(active)) {
    Release();
  }
}

}  // namespace antidetect
