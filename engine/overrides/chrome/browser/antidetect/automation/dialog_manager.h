#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_DIALOG_MANAGER_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_DIALOG_MANAGER_H_

#include <cstdint>
#include <optional>
#include <string>

#include "base/values.h"
#include "chrome/browser/antidetect/automation/method_params.h"

namespace content {
class JavaScriptDialogManager;
class WebContents;
}  // namespace content

namespace antidetect {

// The dialog policy of browser-client spec 2.7 (D8). With the automation
// socket, BrowserWebContentsDelegate::GetJavaScriptDialogManager hands every
// dialog to this manager. While an agent session is attached, it answers a
// dialog of a tab per the policy of that tab after a random delay, or gives
// it to `stock`, and keeps the last 200 dialogs of each tab (agent-control
// spec 2.13). With no session, every dialog goes to `stock` unrecorded.
content::JavaScriptDialogManager* AutomationDialogManagerOr(
    content::WebContents* source,
    content::JavaScriptDialogManager* stock);

struct DialogPolicySpec {
  DialogPolicySpec();
  DialogPolicySpec(const DialogPolicySpec&);
  DialogPolicySpec& operator=(const DialogPolicySpec&);
  DialogPolicySpec(DialogPolicySpec&&);
  DialogPolicySpec& operator=(DialogPolicySpec&&);
  ~DialogPolicySpec();

  // "accept", "dismiss" or "show".
  std::string action = "show";
  std::optional<std::string> prompt_text;
  int min_delay_ms = 800;
  int max_delay_ms = 2500;
};

void ApplyDialogPolicy(content::WebContents* tab, DialogPolicySpec policy);
base::DictValue ReadDialogHistory(content::WebContents* tab,
                                    const CursorQuery& query);
// Every tab back to "show" with an empty history, at the end of an agent
// session. A dialog that waits for its delay still gets its answer.
void ResetDialogPolicy();
// Drops the policy and the history of a closed tab (tab_target.h key).
void ForgetDialogs(int32_t tab);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_DIALOG_MANAGER_H_
