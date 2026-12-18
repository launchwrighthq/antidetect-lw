#include <string>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/location.h"
#include "base/task/sequenced_task_runner.h"
#include "chrome/browser/antidetect/automation/extension_methods.h"
#include "chrome/browser/antidetect/extension_policy_provider.h"

// setExtensionPolicy of extension-settings spec 2.3 (D3). It replaces the
// whole bundle of the extension policy provider. Each policy service merges
// an update in a task that it posts to this sequence, so the answer, posted
// after it, goes out once the profile policy service holds the new bundle.

namespace antidetect {

// The core sets the policy before loadExtensions of a live load. That is
// profile management, so it runs with the switch off, as loadExtensions.
void SetExtensionPolicy(const base::DictValue& params,
                        AutomationResponder responder) {
  const base::DictValue* policy = params.FindDict("policy");
  if (!policy) {
    responder.Fail(kInvalidParams,
                   "setExtensionPolicy needs policy: an object keyed by "
                   "extension id");
    return;
  }
  ExtensionPolicyProvider* provider = ExtensionPolicyProvider::Get();
  if (!provider) {
    responder.Fail(kInternal, "the extension policy provider is not running");
    return;
  }
  // A skipped id has a log line, as in the file of the switch.
  std::vector<std::string> skipped;
  provider->Replace(ExtensionPolicyBundle(*policy, &skipped));
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, base::BindOnce(
                     [](AutomationResponder responder) { responder.ReplyOk(); },
                     std::move(responder)));
}

}  // namespace antidetect
