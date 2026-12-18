#ifndef CONTENT_PUBLIC_BROWSER_ANTIDETECT_INPUT_CAPTURE_H_
#define CONTENT_PUBLIC_BROWSER_ANTIDETECT_INPUT_CAPTURE_H_

#include <string>

#include "base/functional/callback.h"
#include "content/common/content_export.h"

namespace content {

class RenderWidgetHost;
class WebContents;

// The content half of the leader capture of window-synchronizer spec 2.3, in
// content/browser/antidetect/input_capture_hook.cc. Content cannot reach
// chrome, so chrome installs each hook while a capture runs and clears it
// with a null callback. A hook only reads: it never changes the commit or
// the drop.

// RenderWidgetHostImpl::ImeCommitText calls it on every desktop platform.
// Stock Chrome runs its IME text observers on Android only.
using AntidetectImeCommitHook =
    base::RepeatingCallback<void(RenderWidgetHost* widget,
                                 const std::u16string& text)>;
CONTENT_EXPORT void SetAntidetectImeCommitHook(AntidetectImeCommitHook hook);
CONTENT_EXPORT void AntidetectNotifyImeCommit(RenderWidgetHost* widget,
                                              const std::u16string& text);

// WebContentsViewAura::CompleteDrop calls it for a drop that carries files.
using AntidetectDropHook =
    base::RepeatingCallback<void(WebContents* web_contents)>;
CONTENT_EXPORT void SetAntidetectDropHook(AntidetectDropHook hook);
CONTENT_EXPORT void AntidetectNotifyDrop(WebContents* web_contents);

// True when the focused element of `web_contents` is a password field
// (ui::TEXT_INPUT_TYPE_PASSWORD), as the text input state of its active
// widget reports it.
CONTENT_EXPORT bool AntidetectFocusedFieldIsPassword(
    WebContents* web_contents);

}  // namespace content

#endif  // CONTENT_PUBLIC_BROWSER_ANTIDETECT_INPUT_CAPTURE_H_
