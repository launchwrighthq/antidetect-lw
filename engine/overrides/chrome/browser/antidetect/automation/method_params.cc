#include "chrome/browser/antidetect/automation/method_params.h"

#include <algorithm>
#include <string>

namespace antidetect {

namespace {

constexpr size_t kCursorLimitMax = 2000;
// INPUT_WAIT_MAX_MS of contracts/src/engineInput.ts.
constexpr double kWaitMaxMs = 30000;

}  // namespace

bool ReadCount(const base::DictValue& params,
               const char* key,
               std::optional<double>* out,
               AutomationResponder& responder) {
  const base::Value* value = params.Find(key);
  if (!value) {
    return true;
  }
  if ((!value->is_int() && !value->is_double()) || value->GetDouble() < 0) {
    responder.Fail(kInvalidParams,
                   std::string(key) + " is a number of 0 or more");
    return false;
  }
  *out = value->GetDouble();
  return true;
}

bool ReadLimit(const base::DictValue& params,
               const char* key,
               size_t max,
               size_t* out,
               AutomationResponder& responder) {
  std::optional<double> value;
  if (!ReadCount(params, key, &value, responder)) {
    return false;
  }
  if (value) {
    *out = static_cast<size_t>(std::min(*value, static_cast<double>(max)));
  }
  return true;
}

bool ReadBool(const base::DictValue& params,
              const char* key,
              bool* out,
              AutomationResponder& responder) {
  const base::Value* value = params.Find(key);
  if (!value) {
    return true;
  }
  if (!value->is_bool()) {
    responder.Fail(kInvalidParams, std::string(key) + " is a boolean");
    return false;
  }
  *out = value->GetBool();
  return true;
}

bool ReadCursor(const base::DictValue& params,
                CursorQuery* out,
                AutomationResponder& responder) {
  std::optional<double> since;
  if (!ReadCount(params, "since", &since, responder) ||
      !ReadLimit(params, "limit", kCursorLimitMax, &out->limit, responder)) {
    return false;
  }
  out->since = since.value_or(0);
  return true;
}

bool ReadWaitMs(const base::DictValue& params,
                base::TimeDelta* out,
                AutomationResponder& responder) {
  const base::Value* wait = params.Find("waitMs");
  if (!wait) {
    return true;
  }
  if (!wait->is_int() && !wait->is_double()) {
    responder.Fail(kInvalidParams, "waitMs is a number");
    return false;
  }
  const double wait_ms = wait->GetDouble();
  if (wait_ms < 0 || wait_ms > kWaitMaxMs) {
    responder.Fail(kInvalidArgument, "waitMs is 0 to 30000");
    return false;
  }
  *out = base::Milliseconds(wait_ms);
  return true;
}

}  // namespace antidetect
