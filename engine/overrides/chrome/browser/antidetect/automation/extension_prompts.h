#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_EXTENSION_PROMPTS_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_EXTENSION_PROMPTS_H_

#include <string_view>

#include "base/values.h"
#include "chrome/browser/extensions/extension_install_prompt.h"

namespace extensions {
class Extension;
class PermissionSet;
}  // namespace extensions

namespace antidetect {

// The permission prompts of extension-automation spec 2.6 (D11).
// ExtensionInstallPrompt::ConfirmPermissions, the dialog of
// chrome.permissions.request, shows its dialog through this callback. It
// shows the stock dialog and holds the prompt until the first answer, of the
// person or of AnswerHeldPrompt. Each prompt shows whatever the switch is.
ExtensionInstallPrompt::ShowDialogCallback HoldPermissionPrompt(
    const extensions::Extension& extension,
    const extensions::PermissionSet& permissions);

// The open prompts, oldest first, as ExtensionPrompt of engineIpc.ts.
base::ListValue ReadHeldPrompts();

// Answers the open prompt `id` and closes its dialog. False when no open
// prompt has that id.
bool AnswerHeldPrompt(std::string_view id, bool accept);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_EXTENSION_PROMPTS_H_
