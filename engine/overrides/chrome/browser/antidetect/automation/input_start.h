#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_INPUT_START_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_INPUT_START_H_

#include <memory>
#include <string>

#include "base/functional/callback.h"
#include "base/values.h"
#include "chrome/browser/antidetect/automation/automation_responder.h"
#include "ui/gfx/geometry/rect_f.h"

namespace content {
class WebContents;
}

namespace antidetect {

class InputReplay;
struct AutomationSession;
struct TabDriver;

// The session, the tab and the tab's driver of an input call, when no gesture
// plays in that tab's window: the tabs of a window share one input lane. The
// tab is the one the call's tab param names, else the default tab. A tab that
// is not the active tab of its window becomes active first (spec D17, 2.13).
// Otherwise it answers the call and returns false.
bool InputTarget(const base::DictValue& params,
                 AutomationResponder& responder,
                 AutomationSession** session,
                 TabDriver** driver,
                 content::WebContents** tab);

// Runs `then` with the box of `ref` in viewport CSS pixels and whether `ref`
// holds keyboard focus, once a snapshot of `tab` answers. It answers
// no_such_ref itself, and gesture_in_progress when a gesture started in the
// tab's window in the meantime.
using RefCallback = base::OnceCallback<void(TabDriver* driver,
                                            content::WebContents* tab,
                                            const gfx::RectF& box,
                                            bool focused,
                                            AutomationResponder responder)>;
void WithRef(content::WebContents* tab,
             const std::string& ref,
             AutomationResponder responder,
             RefCallback then);

// Moves the page focus hold of `driver` to `tab` and plays `replay` (spec
// 2.5, D7).
void StartReplay(std::unique_ptr<InputReplay> replay,
                 TabDriver* driver,
                 content::WebContents* tab,
                 AutomationResponder responder);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_INPUT_START_H_
