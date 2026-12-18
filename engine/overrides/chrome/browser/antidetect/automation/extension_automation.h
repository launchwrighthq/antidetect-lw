#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_EXTENSION_AUTOMATION_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_EXTENSION_AUTOMATION_H_

#include "base/values.h"
#include "chrome/browser/antidetect/automation/automation_responder.h"

class BrowserWindowInterface;
class Profile;

namespace extensions {
class Extension;
}

namespace antidetect {

// The engine codes of extension-automation spec 2.13.
inline constexpr char kExtensionAutomationOff[] = "extension_automation_off";
inline constexpr char kExtensionNotLoaded[] = "extension_not_loaded";
inline constexpr char kNoAction[] = "no_action";
inline constexpr char kActionDisabled[] = "action_disabled";
inline constexpr char kNoToolbarWindow[] = "no_toolbar_window";
inline constexpr char kPopupFailed[] = "popup_failed";
inline constexpr char kNoOptionsPage[] = "no_options_page";
inline constexpr char kInvalidExtensionPath[] = "invalid_extension_path";
inline constexpr char kNoSidePanel[] = "no_side_panel";
inline constexpr char kNoWorker[] = "no_worker";
inline constexpr char kWorkerStartTimeout[] = "worker_start_timeout";
inline constexpr char kNoOffscreenDocument[] = "no_offscreen_document";
inline constexpr char kNoPrompt[] = "no_prompt";
inline constexpr char kNoHostPermissions[] = "no_host_permissions";
inline constexpr char kInvalidUrl[] = "invalid_url";
inline constexpr char kUnknownCommand[] = "unknown_command";
inline constexpr char kNoMenu[] = "no_menu";
inline constexpr char kUnknownMenuItem[] = "unknown_menu_item";
inline constexpr char kItemDisabled[] = "item_disabled";
// A registered method whose engine side is not written yet.
inline constexpr char kNotBuilt[] = "not_built";

// The switch of extension-automation spec 2.2 (D1, D2). It is off when the
// engine starts, and setExtensionAutomation changes it.
bool ExtensionAutomationOn();
void SetExtensionAutomationOn(bool on);

// True while the switch is on. Otherwise it fails the responder with
// extension_automation_off and returns false.
bool RequireExtensionAutomation(AutomationResponder& responder);

// The engine runs one profile per process, the profile of its windows. Null
// before the first normal window.
Profile* ExtensionProfile();

// The enabled extension that the "extension" param names. Null after it
// failed the responder with invalid_params or extension_not_loaded.
const extensions::Extension* ReadLoadedExtension(
    const base::DictValue& params,
    AutomationResponder& responder);

// The normal window that the "window" param names, else the last active
// normal window, when it shows a toolbar. Null after it failed the responder
// with invalid_params or no_toolbar_window.
BrowserWindowInterface* ReadToolbarWindow(const base::DictValue& params,
                                          AutomationResponder& responder);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_EXTENSION_AUTOMATION_H_
