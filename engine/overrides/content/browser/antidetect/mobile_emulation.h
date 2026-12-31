// Antidetect LW device emulation (spec D38, hardware-leaks spec D1 and D3).
// A device config with navigator.userAgentData.mobile true makes every tab a
// phone: the page lays out at the phone viewport, scaled to fit the real
// window, and reads a coarse touch pointer. A desktop config with a screen
// block keeps mouse input and hover, reports the claimed screen and pixel
// ratio, and caps the page area at the claimed available screen. A launch
// without a config gets no change.

#ifndef CONTENT_BROWSER_ANTIDETECT_MOBILE_EMULATION_H_
#define CONTENT_BROWSER_ANTIDETECT_MOBILE_EMULATION_H_

#include <optional>

#include "ui/display/mojom/screen_orientation.mojom.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/geometry/size.h"

namespace content {
class RenderWidgetHostImpl;
class WebContents;
}  // namespace content

namespace content::antidetect {

// Chrome Android's top toolbar in CSS px. The phone viewport is
// screen.availHeight minus this bar, the reading on a phone with the toolbar
// shown.
inline constexpr int kMobileToolbarHeight = 56;

struct MobileProfile {
  gfx::Size screen_size;
  gfx::Size viewport_size;
  float device_scale_factor = 1;
  display::mojom::ScreenOrientation orientation_type =
      display::mojom::ScreenOrientation::kUndefined;
  int orientation_angle = 0;
  int max_touch_points = 0;
};

struct DesktopProfile {
  gfx::Size screen_size;
  gfx::Size available_size;
  float device_scale_factor = 1;
  display::mojom::ScreenOrientation orientation_type =
      display::mojom::ScreenOrientation::kUndefined;
  int orientation_angle = 0;
};

// The phone of --antidetect-device-config, or null for a desktop config and
// for a launch without a config.
const MobileProfile* GetMobileProfile();

// The desktop of --antidetect-device-config, or null for a phone config and
// for a launch without a config.
const DesktopProfile* GetDesktopProfile();

// navigator.maxTouchPoints of a desktop config, for the pointer types of the
// claimed device (fingerprint-consistency spec 2.4). Null for a phone config,
// for a config without the key and for a launch without a config.
std::optional<int> GetDesktopMaxTouchPoints();

// screen.devicePixelRatio of the config, for the Sec-CH-DPR request header.
std::optional<double> GetConfigDevicePixelRatio();

// What prefers-reduced-motion reads: media.prefersReducedMotion of the config,
// false when the config has no such key. Empty with no config.
std::optional<bool> GetConfigPrefersReducedMotion();

// The window rect that the page of `widget` reads. After a move on or off the
// desktop it keeps the size of the browser frame, until the person resizes the
// window. Otherwise it is `window`.
gfx::Rect PageWindowRect(RenderWidgetHostImpl* widget, const gfx::Rect& window);

// The scale at which the desktop emulation draws the page of `web_contents`.
// It is not 1 while the page area is capped or held. 1 for a phone config and
// with no config.
float DesktopPageScale(WebContents* web_contents);

}  // namespace content::antidetect

#endif  // CONTENT_BROWSER_ANTIDETECT_MOBILE_EMULATION_H_
