#include "chrome/browser/antidetect/automation/extension_automation.h"
#include "chrome/browser/antidetect/automation/extension_methods.h"
#include "chrome/browser/antidetect/automation/extension_prompts.h"

// readExtensionPrompts of extension-automation spec 2.6 (D11).

namespace antidetect {

void ReadExtensionPrompts(const base::DictValue& params,
                          AutomationResponder responder) {
  if (!RequireExtensionAutomation(responder)) {
    return;
  }
  responder.Reply(
      base::Value(base::DictValue().Set("prompts", ReadHeldPrompts())));
}

}  // namespace antidetect
