#include "chrome/browser/antidetect/automation/extension_automation.h"

#include <string>

#include "chrome/browser/antidetect/automation/tab_target.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/global_browser_collection.h"
#include "chrome/browser/ui/extensions/extensions_container.h"
#include "extensions/browser/extension_registry.h"
#include "extensions/common/extension.h"

namespace antidetect {

namespace {

// One engine process serves one launch, so the process holds the switch.
bool g_extension_automation_on = false;

}  // namespace

bool ExtensionAutomationOn() {
  return g_extension_automation_on;
}

void SetExtensionAutomationOn(bool on) {
  g_extension_automation_on = on;
}

bool RequireExtensionAutomation(AutomationResponder& responder) {
  if (g_extension_automation_on) {
    return true;
  }
  responder.Fail(kExtensionAutomationOff,
                 "extension automation is off for this profile; turn on "
                 "\"Let agents drive extensions\" in the Automation group of "
                 "the profile editor");
  return false;
}

Profile* ExtensionProfile() {
  Profile* profile = nullptr;
  GlobalBrowserCollection::GetInstance()->ForEach(
      [&](BrowserWindowInterface* browser) {
        if (browser->GetType() == BrowserWindowInterface::TYPE_NORMAL) {
          profile = browser->GetProfile()->GetOriginalProfile();
        }
        return !profile;
      });
  return profile;
}

const extensions::Extension* ReadLoadedExtension(
    const base::DictValue& params,
    AutomationResponder& responder) {
  const std::string* id = params.FindString("extension");
  if (!id || id->empty()) {
    responder.Fail(kInvalidParams, "extension is an extension id string");
    return nullptr;
  }
  Profile* profile = ExtensionProfile();
  const extensions::Extension* extension =
      profile ? extensions::ExtensionRegistry::Get(profile)
                    ->enabled_extensions()
                    .GetByID(*id)
              : nullptr;
  if (!extension) {
    responder.Fail(kExtensionNotLoaded,
                   "no enabled extension " + *id + " in the running profile");
  }
  return extension;
}

BrowserWindowInterface* ReadToolbarWindow(const base::DictValue& params,
                                          AutomationResponder& responder) {
  const base::Value* id = params.Find("window");
  if (id && !id->is_string()) {
    responder.Fail(kInvalidParams, "window is a window id string");
    return nullptr;
  }
  BrowserWindowInterface* window =
      id ? FindWindow(id->GetString()) : LastActiveNormalWindow();
  if (!window || window->GetType() != BrowserWindowInterface::TYPE_NORMAL ||
      !ExtensionsContainer::From(*window)) {
    responder.Fail(kNoToolbarWindow,
                   id ? "no open window " + id->GetString() +
                            " that shows a toolbar"
                      : std::string("no open normal window shows a toolbar"));
    return nullptr;
  }
  return window;
}

}  // namespace antidetect
