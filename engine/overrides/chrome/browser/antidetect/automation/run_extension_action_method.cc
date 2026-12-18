#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "base/time/time.h"
#include "chrome/browser/antidetect/automation/extension_automation.h"
#include "chrome/browser/antidetect/automation/extension_methods.h"
#include "chrome/browser/antidetect/automation/extension_surfaces.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/extensions/extensions_container.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/toolbar/toolbar_action_view_model.h"
#include "content/public/browser/web_contents.h"
#include "extensions/common/api/extension_action/action_info.h"
#include "extensions/common/extension.h"

// runExtensionAction of extension-automation spec 2.4 (D5, D6). It runs the
// path of a toolbar click, ToolbarActionViewModel::ExecuteUserAction: the
// ExtensionActionRunner::RunAction grant of activeTab, then the popup, the
// side panel toggle or action.onClicked. Chromium's own CDP
// Extensions.triggerAction takes the same path.

namespace antidetect {

namespace {

constexpr base::TimeDelta kPopupWait = base::Seconds(10);

void AnswerPopup(bool keep_open,
                 AutomationResponder responder,
                 content::WebContents* popup) {
  if (!popup) {
    responder.Fail(kPopupFailed, "the popup page did not commit within 10 s");
    return;
  }
  if (keep_open) {
    KeepPopupOpen(popup);
  }
  responder.Reply(base::Value(base::DictValue()
                                  .Set("outcome", "popup")
                                  .Set("tab", TabIdOf(popup))));
}

// Marks the popup of `extension_id` in `window` before its page shows, so a
// focus change while it loads leaves it open.
void KeepNewPopupOpen(BrowserWindowInterface* window,
                      const std::string& extension_id) {
  ForEachExtensionView(window, [&](const ExtensionView& view) {
    if (view.kind == SurfaceKind::kExtensionPopup &&
        view.extension_id == extension_id) {
      KeepPopupOpen(view.contents);
    }
  });
}

}  // namespace

void RunExtensionAction(const base::DictValue& params,
                        AutomationResponder responder) {
  if (!RequireExtensionAutomation(responder)) {
    return;
  }
  const extensions::Extension* extension =
      ReadLoadedExtension(params, responder);
  if (!extension) {
    return;
  }
  // A synthesized action stands for an extension whose manifest has none.
  const extensions::ActionInfo* info =
      extensions::ActionInfo::GetExtensionActionInfo(extension);
  if (!info || info->synthesized) {
    responder.Fail(kNoAction, extension->id() + " has no toolbar action");
    return;
  }
  BrowserWindowInterface* window = ReadToolbarWindow(params, responder);
  if (!window) {
    return;
  }
  const std::string extension_id = extension->id();
  ExtensionsContainer* toolbar = ExtensionsContainer::From(*window);
  ToolbarActionViewModel* action = toolbar->GetActionForId(extension_id);
  content::WebContents* active =
      window->GetTabStripModel()->GetActiveWebContents();
  if (!action || !active) {
    responder.Fail(kNoAction, "the toolbar of " + WindowIdOf(window) +
                                  " holds no action of " + extension_id);
    return;
  }
  if (!action->IsEnabled(active)) {
    responder.Fail(kActionDisabled, "the action of " + extension_id +
                                        " is off for " + TabIdOf(active));
    return;
  }
  // A popup that shows already answers with its id, and no second click
  // closes it.
  const bool opened_here = !action->IsShowingPopup();
  if (opened_here) {
    action->ExecuteUserAction(
        ToolbarActionViewModel::InvocationSource::kToolbarButton);
    action = toolbar->GetActionForId(extension_id);
    if (!action || !action->IsShowingPopup()) {
      responder.Reply(
          base::Value(base::DictValue().Set("outcome", "clicked")));
      return;
    }
    KeepNewPopupOpen(window, extension_id);
  }
  WaitForExtensionView(
      WindowIdOf(window), SurfaceKind::kExtensionPopup, extension_id,
      kPopupWait,
      base::BindOnce(&AnswerPopup, opened_here, std::move(responder)));
}

}  // namespace antidetect
