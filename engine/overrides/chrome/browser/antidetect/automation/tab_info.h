#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_TAB_INFO_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_TAB_INFO_H_

#include <optional>
#include <string_view>

#include "chrome/browser/antidetect/automation/automation_responder.h"
#include "chrome/browser/antidetect/automation/tab_target.h"

namespace content {
class WebContents;
}

namespace antidetect {

// The listTabs entry of `wanted`, or nullopt when no target is `wanted`.
std::optional<Target> TargetOf(const content::WebContents* wanted);

// Answers { tab: TabInfo } for `tab`, or fails with kInternal and `lost` when
// no open window holds it.
void ReplyTab(const content::WebContents* tab,
              std::string_view lost,
              AutomationResponder responder);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_TAB_INFO_H_
