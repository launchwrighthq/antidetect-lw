#ifndef UI_BASE_ANTIDETECT_DESKTOP_PRESENCE_H_
#define UI_BASE_ANTIDETECT_DESKTOP_PRESENCE_H_

#include "base/callback_list.h"
#include "base/component_export.h"
#include "base/functional/callback_forward.h"

namespace ui::antidetect {

// Starts the browser with its windows off the desktop.
inline constexpr char kOffDesktopSwitch[] = "antidetect-off-desktop";

// True while the windows of this browser run with no surface on the desktop.
// The state is one per browser process. Read and change it on the UI thread.
COMPONENT_EXPORT(UI_BASE) bool IsOffDesktop();
COMPONENT_EXPORT(UI_BASE) void SetOffDesktop(bool off);

// Runs `callback` after each change, with the new state.
COMPONENT_EXPORT(UI_BASE)
base::CallbackListSubscription AddOffDesktopCallback(
    base::RepeatingCallback<void(bool)> callback);

// Runs `callback` before each change, while every window is as it was.
COMPONENT_EXPORT(UI_BASE)
base::CallbackListSubscription AddBeforeMoveCallback(
    base::RepeatingClosure callback);

// Runs `open` now, or after the next return while the browser is off the
// desktop. For a dialog of the system, which no window edit can move.
COMPONENT_EXPORT(UI_BASE) void RunOnDesktop(base::OnceClosure open);

}  // namespace ui::antidetect

#endif  // UI_BASE_ANTIDETECT_DESKTOP_PRESENCE_H_
