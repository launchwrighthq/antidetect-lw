#include <optional>
#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "base/time/time.h"
#include "base/types/expected.h"
#include "chrome/browser/antidetect/automation/extension_automation.h"
#include "chrome/browser/antidetect/automation/extension_methods.h"
#include "chrome/browser/antidetect/automation/extension_surfaces.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "chrome/browser/extensions/api/side_panel/side_panel_service.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "components/sessions/content/session_tab_helper.h"
#include "content/public/browser/web_contents.h"
#include "extensions/common/extension.h"

// openExtensionSidePanel of extension-automation spec 2.4 (D8). It opens the
// panel through SidePanelService::OpenSidePanelForTab, the path of
// chrome.sidePanel.open({tabId}), which picks the contextual panel of the
// active tab, else the global panel of the window.

namespace antidetect {

namespace {

constexpr base::TimeDelta kPanelWait = base::Seconds(10);

void AnswerPanel(AutomationResponder responder, content::WebContents* panel) {
  if (!panel) {
    responder.Fail(kTimeout,
                   "the side panel page did not commit within 10 s");
    return;
  }
  responder.Reply(base::Value(base::DictValue().Set("tab", TabIdOf(panel))));
}

}  // namespace

void OpenExtensionSidePanel(const base::DictValue& params,
                            AutomationResponder responder) {
  if (!RequireExtensionAutomation(responder)) {
    return;
  }
  const extensions::Extension* extension =
      ReadLoadedExtension(params, responder);
  if (!extension) {
    return;
  }
  BrowserWindowInterface* window = ReadToolbarWindow(params, responder);
  if (!window) {
    return;
  }
  content::WebContents* active =
      window->GetTabStripModel()->GetActiveWebContents();
  if (!active) {
    responder.Fail(kNoToolbarWindow,
                   WindowIdOf(window) + " has no active tab");
    return;
  }
  Profile* profile = window->GetProfile();
  extensions::SidePanelService* service =
      extensions::SidePanelService::Get(profile);
  if (!service) {
    responder.Fail(kNoSidePanel, "the profile has no side panel service");
    return;
  }
  // A panel of this extension that shows already answers with its id.
  const int tab_id = sessions::SessionTabHelper::IdForTab(active).id();
  const base::expected<bool, std::string> opened =
      service->OpenSidePanelForTab(*extension, profile, tab_id,
                                   /*window_id=*/std::nullopt,
                                   /*include_incognito_information=*/false);
  if (!opened.has_value()) {
    responder.Fail(kNoSidePanel, extension->id() + " has no side panel for " +
                                     TabIdOf(active) + ": " + opened.error());
    return;
  }
  WaitForExtensionView(WindowIdOf(window), SurfaceKind::kSidePanel,
                       extension->id(), kPanelWait,
                       base::BindOnce(&AnswerPanel, std::move(responder)));
}

}  // namespace antidetect
