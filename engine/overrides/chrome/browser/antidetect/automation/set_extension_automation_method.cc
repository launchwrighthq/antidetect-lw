#include <optional>

#include "chrome/browser/antidetect/automation/extension_automation.h"
#include "chrome/browser/antidetect/automation/extension_methods.h"
#include "chrome/browser/antidetect/automation/extension_surfaces.h"

// setExtensionAutomation of extension-automation spec 2.2 (D2). The core
// sends it after launch and at each save of a running profile.

namespace antidetect {

void SetExtensionAutomation(const base::DictValue& params,
                            AutomationResponder responder) {
  const std::optional<bool> enabled = params.FindBool("enabled");
  if (!enabled) {
    responder.Fail(kInvalidParams, "enabled is a boolean");
    return;
  }
  if (*enabled) {
    if (Profile* profile = ExtensionProfile()) {
      WatchExtensionViews(profile);
    }
  }
  SetExtensionAutomationOn(*enabled);
  responder.Reply(
      base::Value(base::DictValue().Set("enabled", *enabled)));
}

}  // namespace antidetect
