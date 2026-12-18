#ifndef CONTENT_PUBLIC_BROWSER_ANTIDETECT_MOBILE_EMULATION_H_
#define CONTENT_PUBLIC_BROWSER_ANTIDETECT_MOBILE_EMULATION_H_

#include "content/common/content_export.h"

namespace gfx {
class Insets;
}  // namespace gfx

namespace content {

class WebContents;

// With a mobile device config, keeps the tab at the phone viewport and turns
// mouse input into touch input (spec D38). With a desktop config, keeps the
// tab at the claimed screen and pixel ratio (hardware-leaks spec D1, D3).
// Without a config, does nothing.
CONTENT_EXPORT void AttachAntidetectMobileEmulation(WebContents* web_contents);

// The room that the profile bar of one-window mode takes of the window of
// `web_contents`. Its pages read the window less `insets`, so outerWidth,
// outerHeight, screenX and screenY leave the bar out (one-window-in-engine
// spec 2.9, D9). Empty insets end it.
CONTENT_EXPORT void SetAntidetectPageWindowInsets(WebContents* web_contents,
                                                  const gfx::Insets& insets);

}  // namespace content

#endif  // CONTENT_PUBLIC_BROWSER_ANTIDETECT_MOBILE_EMULATION_H_
