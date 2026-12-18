#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_EXTENSION_INFO_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_EXTENSION_INFO_H_

#include <optional>
#include <string_view>

#include "base/values.h"

namespace content {
class BrowserContext;
}

namespace extensions {
class Extension;
}

namespace antidetect {

// True for an extension that a person or the core installed. A component
// extension of the browser never counts.
bool IsUserExtension(const extensions::Extension& extension);

// The commands of chrome.commands.getAll: {name, description, shortcut},
// shortcut "" when no key is set.
base::ListValue ExtensionCommandsOf(content::BrowserContext* context,
                                    const extensions::Extension& extension);

// The site access of the puzzle menu: "on_click", "on_site" or
// "on_all_sites", or nullopt for an extension that asks for no host.
std::optional<std::string_view> ExtensionSiteAccessOf(
    content::BrowserContext* context,
    const extensions::Extension& extension);

// The EngineExtensionInfo of contracts/src/engineIpc.ts.
base::DictValue ExtensionInfoOf(content::BrowserContext* context,
                                const extensions::Extension& extension);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_EXTENSION_INFO_H_
