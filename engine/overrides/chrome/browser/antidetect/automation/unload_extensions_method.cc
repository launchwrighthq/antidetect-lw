#include <string>
#include <utility>
#include <vector>

#include "chrome/browser/antidetect/automation/extension_automation.h"
#include "chrome/browser/antidetect/automation/extension_info.h"
#include "chrome/browser/antidetect/automation/extension_methods.h"
#include "chrome/browser/antidetect/automation/extension_surfaces.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "extensions/browser/extension_registrar.h"
#include "extensions/browser/extension_registry.h"
#include "extensions/browser/unloaded_extension_reason.h"
#include "extensions/common/extension.h"
#include "ui/base/base_window.h"

// unloadExtensions of extension-automation spec 2.8 (D15). It removes each
// extension from the running profile as a test unload does:
// ExtensionRegistrar::RemoveExtension with reason DISABLE. That writes no
// disable reason to the preferences, so the next launch loads exactly its
// --load-extension set, and the data of the extension stays. Chromium then
// closes the popup and the side panel (ExtensionPopup, the side panel
// manager) and the extension tabs of each normal window
// (ExtensionBrowserWindowHelper). It would load the new tab page into the
// last tab of a window that the extension opened, so this method closes
// those windows first.

namespace antidetect {

namespace {

// False after it failed the responder with invalid_params.
bool ReadIds(const base::DictValue& params,
             std::vector<std::string>* ids,
             AutomationResponder& responder) {
  const base::ListValue* list = params.FindList("ids");
  bool valid = list != nullptr;
  for (size_t index = 0; valid && index < list->size(); ++index) {
    const base::Value& id = (*list)[index];
    valid = id.is_string() && !id.GetString().empty();
    if (valid) {
      ids->push_back(id.GetString());
    }
  }
  if (!valid) {
    responder.Fail(kInvalidParams, "ids is a list of extension ids");
  }
  return valid;
}

void CloseExtensionWindows(const std::string& extension_id) {
  std::vector<BrowserWindowInterface*> windows;
  ForEachTarget([&](const Target& target) {
    if (target.kind == SurfaceKind::kExtensionWindow &&
        target.extension_id == extension_id) {
      windows.push_back(target.window);
    }
  });
  for (BrowserWindowInterface* window : windows) {
    window->GetWindow()->Close();
  }
}

}  // namespace

// The core unloads an extension that leaves the launch set (spec D15). That
// is profile management, so it runs with the switch off, as loadExtensions.
void UnloadExtensions(const base::DictValue& params,
                      AutomationResponder responder) {
  std::vector<std::string> ids;
  if (!ReadIds(params, &ids, responder)) {
    return;
  }
  Profile* profile = ExtensionProfile();
  base::ListValue unloaded;
  base::ListValue failed;
  for (const std::string& id : ids) {
    const extensions::Extension* extension =
        profile ? extensions::ExtensionRegistry::Get(profile)
                      ->enabled_extensions()
                      .GetByID(id)
                : nullptr;
    if (!extension) {
      failed.Append(base::DictValue().Set("id", id).Set(
          "reason", "no enabled extension " + id + " in the running profile"));
      continue;
    }
    if (!IsUserExtension(*extension)) {
      failed.Append(base::DictValue().Set("id", id).Set(
          "reason", id + " is a component of the browser"));
      continue;
    }
    CloseExtensionWindows(id);
    extensions::ExtensionRegistrar::Get(profile)->RemoveExtension(
        id, extensions::UnloadedExtensionReason::DISABLE);
    if (extensions::ExtensionRegistry::Get(profile)->GetInstalledExtension(
            id)) {
      failed.Append(base::DictValue().Set("id", id).Set(
          "reason", "the browser still holds " + id + " after the unload"));
      continue;
    }
    unloaded.Append(id);
  }
  responder.Reply(base::Value(base::DictValue()
                                  .Set("unloaded", std::move(unloaded))
                                  .Set("failed", std::move(failed))));
}

}  // namespace antidetect
