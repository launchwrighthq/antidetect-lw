#include <utility>

#include "chrome/browser/antidetect/automation/extension_menus.h"
#include "chrome/browser/antidetect/automation/extension_methods.h"

// runExtensionMenuItem of extension-automation spec 2.7 (D13).

namespace antidetect {

void RunExtensionMenuItem(const base::DictValue& params,
                          AutomationResponder responder) {
  ExtensionMenuCall(params, std::move(responder), /*run=*/true);
}

}  // namespace antidetect
