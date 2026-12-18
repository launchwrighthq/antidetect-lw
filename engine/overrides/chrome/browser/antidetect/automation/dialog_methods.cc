#include <algorithm>
#include <optional>
#include <string>
#include <utility>

#include "chrome/browser/antidetect/automation/automation_methods.h"
#include "chrome/browser/antidetect/automation/dialog_manager.h"
#include "chrome/browser/antidetect/automation/method_params.h"
#include "chrome/browser/antidetect/automation/tab_target.h"

// setDialogPolicy and readDialogs of browser-client spec 2.7 (D8).

namespace antidetect {

namespace {

// DIALOG_DELAY_MS of contracts/src/engineIpc.ts.
constexpr double kDelayDefaultMin = 800;
constexpr double kDelayDefaultMax = 2500;
constexpr double kDelayLimit = 60000;

}  // namespace

void SetDialogPolicy(const base::DictValue& params,
                     AutomationResponder responder) {
  const std::string* action = params.FindString("action");
  if (!action ||
      (*action != "accept" && *action != "dismiss" && *action != "show")) {
    responder.Fail(kInvalidParams, "action is accept, dismiss or show");
    return;
  }
  DialogPolicySpec policy;
  policy.action = *action;
  if (const base::Value* text = params.Find("promptText")) {
    if (!text->is_string()) {
      responder.Fail(kInvalidParams, "promptText is a string");
      return;
    }
    policy.prompt_text = text->GetString();
  }
  std::optional<double> min_ms;
  std::optional<double> max_ms;
  if (!ReadCount(params, "minDelayMs", &min_ms, responder) ||
      !ReadCount(params, "maxDelayMs", &max_ms, responder)) {
    return;
  }
  const double low = std::min(min_ms.value_or(kDelayDefaultMin), kDelayLimit);
  const double high = std::min(
      max_ms.value_or(std::max(kDelayDefaultMax, low)), kDelayLimit);
  if (low > high) {
    responder.Fail(kInvalidParams, "minDelayMs is above maxDelayMs");
    return;
  }
  policy.min_delay_ms = static_cast<int>(low);
  policy.max_delay_ms = static_cast<int>(high);
  content::WebContents* tab = ResolveTab(params, responder);
  if (!tab) {
    return;
  }
  ApplyDialogPolicy(tab, std::move(policy));
  responder.ReplyOk();
}

void ReadDialogs(const base::DictValue& params,
                 AutomationResponder responder) {
  CursorQuery query;
  if (!ReadCursor(params, &query, responder)) {
    return;
  }
  if (content::WebContents* tab = ResolveTab(params, responder)) {
    responder.Reply(base::Value(ReadDialogHistory(tab, query)));
  }
}

}  // namespace antidetect
