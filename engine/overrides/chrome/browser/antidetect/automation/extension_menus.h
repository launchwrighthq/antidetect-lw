#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_EXTENSION_MENUS_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_EXTENSION_MENUS_H_

#include <memory>

#include "base/values.h"
#include "chrome/browser/antidetect/automation/automation_responder.h"

class RenderViewContextMenuBase;

namespace antidetect {

// The context menu tools of extension-automation spec 2.7 (D13).
// ChromeWebContentsViewDelegateViews::ShowMenu and its Mac subclass call this
// with each built menu before it shows. It takes the menu that a right click
// of ExtensionMenuCall opened, which then never shows, and returns true.
bool TakeAgentContextMenu(std::unique_ptr<RenderViewContextMenuBase>& menu);

// listExtensionMenuItems with `run` false, runExtensionMenuItem with `run`
// true. The call replays a right click at x, y, takes the menu of that click,
// lists or runs its extension items, then tells the page that the menu
// closed.
void ExtensionMenuCall(const base::DictValue& params,
                       AutomationResponder responder,
                       bool run);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_EXTENSION_MENUS_H_
