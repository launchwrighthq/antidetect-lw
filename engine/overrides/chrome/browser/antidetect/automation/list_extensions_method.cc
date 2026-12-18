#include <utility>

#include "base/memory/scoped_refptr.h"
#include "chrome/browser/antidetect/automation/extension_automation.h"
#include "chrome/browser/antidetect/automation/extension_info.h"
#include "chrome/browser/antidetect/automation/extension_methods.h"
#include "chrome/browser/profiles/profile.h"
#include "extensions/browser/extension_registry.h"
#include "extensions/common/extension.h"

// listExtensions of extension-automation spec 2.8 (D14): one entry per
// enabled extension of the running profile that is not a component of the
// browser. The core adds the launch-set fields.

namespace antidetect {

void ListExtensions(const base::DictValue& params,
                    AutomationResponder responder) {
  if (!RequireExtensionAutomation(responder)) {
    return;
  }
  base::ListValue entries;
  if (Profile* profile = ExtensionProfile()) {
    for (const scoped_refptr<const extensions::Extension>& extension :
         extensions::ExtensionRegistry::Get(profile)->enabled_extensions()) {
      if (IsUserExtension(*extension)) {
        entries.Append(ExtensionInfoOf(profile, *extension));
      }
    }
  }
  responder.Reply(base::Value(
      base::DictValue().Set("extensions", std::move(entries))));
}

}  // namespace antidetect
