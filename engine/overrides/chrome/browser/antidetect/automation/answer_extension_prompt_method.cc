#include <optional>
#include <string>

#include "chrome/browser/antidetect/automation/extension_automation.h"
#include "chrome/browser/antidetect/automation/extension_methods.h"
#include "chrome/browser/antidetect/automation/extension_prompts.h"

// answerExtensionPrompt of extension-automation spec 2.6 (D11).

namespace antidetect {

void AnswerExtensionPrompt(const base::DictValue& params,
                           AutomationResponder responder) {
  if (!RequireExtensionAutomation(responder)) {
    return;
  }
  const std::string* id = params.FindString("id");
  const std::optional<bool> accept = params.FindBool("accept");
  if (!id || id->empty() || !accept) {
    responder.Fail(kInvalidParams,
                   "answerExtensionPrompt needs an id and a boolean accept");
    return;
  }
  if (!AnswerHeldPrompt(*id, *accept)) {
    responder.Fail(kNoPrompt, "no open prompt " + *id);
    return;
  }
  responder.Reply(base::Value(base::DictValue().Set("accepted", *accept)));
}

}  // namespace antidetect
