#include <optional>
#include <utility>

#include "base/time/time.h"
#include "chrome/browser/antidetect/automation/automation_methods.h"
#include "chrome/browser/antidetect/automation/method_params.h"
#include "chrome/browser/antidetect/automation/profile_bar_keys.h"

// setProfileBarKeys and readProfileBarKeys of one-window spec 2.9 (D9). Both
// are process-wide and take no tab.

namespace antidetect {

void SetProfileBarKeys(const base::DictValue& params,
                       AutomationResponder responder) {
  const std::optional<bool> enabled = params.FindBool("enabled");
  if (!enabled) {
    responder.Fail(kInvalidParams, "enabled is a boolean");
    return;
  }
  ProfileBarKeys& keys = ProfileBarKeys::Get();
  keys.SetEnabled(*enabled);
  responder.Reply(base::Value(base::DictValue().Set("enabled", keys.enabled())));
}

void ReadProfileBarKeys(const base::DictValue& params,
                        AutomationResponder responder) {
  std::optional<double> since;
  if (!ReadCount(params, "since", &since, responder)) {
    return;
  }
  base::TimeDelta wait;
  if (!ReadWaitMs(params, &wait, responder)) {
    return;
  }
  ProfileBarKeys::Get().Read(since.value_or(0), wait, std::move(responder));
}

}  // namespace antidetect
