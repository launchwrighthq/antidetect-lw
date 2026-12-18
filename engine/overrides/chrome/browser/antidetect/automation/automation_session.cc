#include "chrome/browser/antidetect/automation/automation_session.h"

#include "chrome/browser/antidetect/automation/capture_hub.h"
#include "chrome/browser/antidetect/automation/dialog_manager.h"
#include "chrome/browser/antidetect/automation/held_input.h"
#include "chrome/browser/antidetect/automation/input_replay.h"
#include "chrome/browser/antidetect/automation/tab_driver.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/global_browser_collection.h"

namespace antidetect {

AutomationSession::AutomationSession(uint64_t client_id)
    : client_id(client_id) {}

// The capture, the response waits, the dialog policy and the held input end
// with the agent session.
AutomationSession::~AutomationSession() {
  for (auto& [window, held] : held_input) {
    content::WebContents* tab = held->web_contents();
    held->Release(tab ? FindDriver(tab) : nullptr);
  }
  ResetNetworkCapture();
  ResetDialogPolicy();
}

TabDriver& AutomationSession::DriverFor(content::WebContents* tab) {
  std::unique_ptr<TabDriver>& driver = drivers[TabKeyOf(tab)];
  if (!driver) {
    driver = std::make_unique<TabDriver>();
  }
  return *driver;
}

TabDriver* AutomationSession::FindDriver(content::WebContents* tab) {
  auto found = drivers.find(TabKeyOf(tab));
  return found == drivers.end() ? nullptr : found->second.get();
}

HeldInput& AutomationSession::HeldFor(content::WebContents* tab) {
  BrowserWindowInterface* browser =
      GlobalBrowserCollection::GetInstance()->FindBrowserWithTab(tab);
  std::unique_ptr<HeldInput>& held =
      held_input[browser ? browser->GetSessionID().id() : 0];
  if (!held) {
    held = std::make_unique<HeldInput>();
  }
  return *held;
}

void AutomationSession::ForgetTab(int32_t key) {
  auto found = drivers.find(key);
  if (found == drivers.end()) {
    return;
  }
  TabDriver& driver = *found->second;
  if (driver.replay) {
    driver.replay->Stop(kNoTab, "the tab closed during the gesture");
  }
  driver.file_slot.Clear();
  drivers.erase(found);
}

}  // namespace antidetect
