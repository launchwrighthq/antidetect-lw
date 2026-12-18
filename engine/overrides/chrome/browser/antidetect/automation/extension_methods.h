#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_EXTENSION_METHODS_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_EXTENSION_METHODS_H_

#include "base/values.h"
#include "chrome/browser/antidetect/automation/automation_responder.h"

// The methods of extension-automation spec 2.2 to 2.8, one file each,
// <method_snake>_method.cc. Every one but SetExtensionAutomation starts with
// RequireExtensionAutomation (extension_automation.h).

namespace antidetect {

void SetExtensionAutomation(const base::DictValue& params,
                            AutomationResponder responder);
void ListExtensions(const base::DictValue& params,
                    AutomationResponder responder);
void RunExtensionAction(const base::DictValue& params,
                        AutomationResponder responder);
void OpenExtensionPage(const base::DictValue& params,
                       AutomationResponder responder);
void OpenExtensionSidePanel(const base::DictValue& params,
                            AutomationResponder responder);
void EvaluateExtensionBackground(const base::DictValue& params,
                                 AutomationResponder responder);
void ReadExtensionPrompts(const base::DictValue& params,
                          AutomationResponder responder);
void AnswerExtensionPrompt(const base::DictValue& params,
                           AutomationResponder responder);
void SetExtensionSiteAccess(const base::DictValue& params,
                            AutomationResponder responder);
void RunExtensionCommand(const base::DictValue& params,
                         AutomationResponder responder);
void ListExtensionMenuItems(const base::DictValue& params,
                            AutomationResponder responder);
void RunExtensionMenuItem(const base::DictValue& params,
                          AutomationResponder responder);
void UnloadExtensions(const base::DictValue& params,
                      AutomationResponder responder);
// setExtensionPolicy of extension-settings spec 2.3, in
// set_extension_policy_method.cc.
void SetExtensionPolicy(const base::DictValue& params,
                        AutomationResponder responder);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_EXTENSION_METHODS_H_
