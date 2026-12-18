#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_METHOD_PARAMS_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_METHOD_PARAMS_H_

#include <cstddef>
#include <optional>

#include "base/time/time.h"
#include "base/values.h"
#include "chrome/browser/antidetect/automation/automation_responder.h"

namespace antidetect {

// The param readers that several method files share. Each one returns false
// after it failed the responder with kInvalidParams, and leaves `out` as it
// was when the param is absent.

// A number of 0 or more, as an int or a double.
bool ReadCount(const base::DictValue& params,
               const char* key,
               std::optional<double>* out,
               AutomationResponder& responder);

// A size: the value is clamped to `max`.
bool ReadLimit(const base::DictValue& params,
               const char* key,
               size_t max,
               size_t* out,
               AutomationResponder& responder);

bool ReadBool(const base::DictValue& params,
              const char* key,
              bool* out,
              AutomationResponder& responder);

// since and limit of a cursor read: limit is 500 by default, 2,000 at most.
struct CursorQuery {
  double since = 0;
  size_t limit = 500;
};
bool ReadCursor(const base::DictValue& params,
                CursorQuery* out,
                AutomationResponder& responder);

// waitMs of a long-poll read, 0 to 30000. It fails with kInvalidArgument out
// of that range.
bool ReadWaitMs(const base::DictValue& params,
                base::TimeDelta* out,
                AutomationResponder& responder);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_METHOD_PARAMS_H_
